"""Offline regression tests. Run from root: python3 scripts/ci/test_deploy_gate.py."""
import importlib.util
import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import yaml

WORKFLOWS = Path(__file__).resolve().parents[2] / '.github/workflows'
SHA = 'a' * 40
REQUIRED = {
    'ci': ['verify'],
    'integration': ['integration', 'dist-css-link-smoke', 'docker-umask-smoke'],
    'security': ['gitleaks'],
    'e2e': ['e2e'],
    'e2e-mobile': ['e2e-mobile'],
}


class DeployGate(unittest.TestCase):
    def test_wiring(self):
        workflow = yaml.load((WORKFLOWS / 'deploy.yml').read_text(), Loader=yaml.BaseLoader)
        self.assertEqual(set(workflow['on']), {'push', 'workflow_dispatch'})
        self.assertIn('k8s/**', workflow['on']['push']['paths-ignore'])
        jobs = workflow['jobs']
        self.assertEqual(jobs['build'].get('needs'), ['gate'])
        self.assertEqual(jobs['merge-deploy']['needs'], ['gate', 'build'])
        for name in ['gate', 'build', 'merge-deploy']:
            steps = jobs[name]['steps']
            self.assertEqual(steps[0]['with']['ref'], '${{ github.sha }}')
            self.assertIn('deploy_gate.py', steps[1]['run'])
            self.assertNotIn('continue-on-error', steps[1])
            self.assertNotIn('always()', jobs[name].get('if', ''))
        merge = jobs['merge-deploy']['steps'][-1]['run']
        self.assertIn('git push origin HEAD:refs/heads/main', merge)
        self.assertNotIn('git pull', merge)

    def test_check_commands_propagate_failures(self):
        def commands(name, job):
            workflow = yaml.load((WORKFLOWS / f'{name}.yml').read_text(), Loader=yaml.BaseLoader)
            self.assertIn('main', workflow['on']['push']['branches'])
            self.assertNotIn('workflow_run', workflow['on'])
            steps = workflow['jobs'][job]['steps']
            return [s['run'] for s in steps if 'run' in s and 'if' not in s
                    and 'continue-on-error' not in s]

        self.assertIn('pnpm audit --prod --audit-level=high', commands('ci', 'verify'))
        for name in ['e2e', 'e2e-mobile']:
            steps = commands(name, name)
            self.assertLess(steps.index('bash .github/workflows/build-test-storage.sh'),
                            steps.index('docker compose up -d --wait test-postgres test-redis test-minio'))
            init = 'docker compose run --rm --no-deps test-minio-init'
            self.assertEqual(steps.count(init), 1)
            self.assertLess(steps.index('docker compose up -d --wait test-postgres test-redis test-minio'),
                            steps.index(init))
            self.assertLess(steps.index(init), steps.index('docker compose up -d test-api test-web'))
            if name == 'e2e-mobile':
                for args in ('--project=chromium e2e/mobile', '--project=webkit-iphone'):
                    self.assertTrue(any(s.startswith('pnpm exec playwright test ' + args) for s in steps))

    def test_required_workflows_match_main_push(self):
        spec = importlib.util.spec_from_file_location('gate', WORKFLOWS / 'deploy_gate.py')
        assert spec and spec.loader
        gate = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(gate)
        self.assertEqual(gate.REQUIRED, {f'.github/workflows/{n}.yml': set(j) for n, j in REQUIRED.items()})
        for path, expected in gate.REQUIRED.items():
            workflow = yaml.load((WORKFLOWS.parents[1] / path).read_text(), Loader=yaml.BaseLoader)
            push = workflow['on']['push']
            self.assertEqual(set(push), {'branches'})
            self.assertIn('main', push['branches'])
            jobs = workflow['jobs']
            self.assertCountEqual([job.get('name', key) for key, job in jobs.items()], expected)
            for key, job in jobs.items():
                self.assertNotIn('matrix', job.get('strategy', {}))
                self.assertNotIn('if', job)
                self.assertNotIn('continue-on-error', job)
                required = gate.REQUIRED_STEPS.get(job.get('name', key), set())
                names = [s.get('name') for s in job['steps'] if 'if' not in s and 'continue-on-error' not in s]
                self.assertFalse(required - set(names))

    def test_mobile_reports_fail_closed(self):
        job = yaml.safe_load((WORKFLOWS / 'e2e-mobile.yml').read_text())['jobs']['e2e-mobile']
        reports = set()
        for step in job['steps']:
            if step.get('name') not in ('Run mobile Playwright suite', 'Run iPhone WebKit smoke'):
                continue
            reports.add(step['env']['PLAYWRIGHT_JSON_OUTPUT_FILE'])
            self.assertIn('--reporter=list,html,json', step['run'])
            check = step['run'].strip().splitlines()[-1]
            self.assertTrue(check.startswith('jq '))
            with tempfile.TemporaryDirectory() as tmp:
                report = Path(tmp) / 'report.json'
                for data, ok in [({'expected': 1, 'skipped': 0, 'unexpected': 0}, True),
                                 ({'expected': 1, 'skipped': 1, 'unexpected': 0}, False),
                                 ({'expected': 0, 'skipped': 0, 'unexpected': 0}, False),
                                 ({'expected': 1, 'skipped': 0, 'unexpected': 1}, False),
                                 ({}, False), (None, False)]:
                    report.write_text(json.dumps({'stats': data}) if data is not None else '')
                    result = subprocess.run(['bash', '-ec', check], capture_output=True,
                                            env=dict(os.environ, PLAYWRIGHT_JSON_OUTPUT_FILE=str(report)))
                    self.assertEqual(result.returncode == 0, ok, (data, result.stderr))
        self.assertEqual(len(reports), 2)

    def test_minio_init_shell(self):
        services = yaml.safe_load((WORKFLOWS.parents[1] / 'docker-compose.test.yml').read_text())['services']
        init = services['test-minio-init']
        self.assertEqual(init['profiles'], ['init'])
        self.assertNotIn('test-minio-init', services['test-api']['depends_on'])
        self.assertEqual(len(init['command']), 1)
        # Compose unescapes $$ before executing the single command argument.
        command = init['command'][0].replace('$$', '$')
        stub = '''#!/bin/sh
set -eu
echo "$*" >> calls
if [ "$*" = "$FAIL" ]; then exit 41; fi
case "$1" in
  pipe) cat > object ;;
  cat) if [ "$FAIL" = corrupt ]; then echo wrong; else cat object; fi ;;
  rm) rm object ;;
esac
'''
        with tempfile.TemporaryDirectory() as tmp:
            mc = Path(tmp) / 'mc'
            mc.write_text(stub)
            mc.chmod(0o700)
            calls = Path(tmp) / 'calls'

            def execute(fail):
                calls.write_text('')
                return subprocess.run([*init['entrypoint'], command], cwd=tmp, capture_output=True,
                                      env={'PATH': f'{tmp}:/usr/bin:/bin', 'FAIL': fail})

            success = execute('')
            self.assertEqual(success.returncode, 0, success.stderr)
            self.assertIn(b'test-minio-init: ok', success.stdout)
            self.assertFalse((Path(tmp) / 'object').exists())
            trace = calls.read_text().splitlines()
            api = services['test-api']['environment']
            policy = json.loads((Path(tmp) / 'policy.json').read_text())
            self.assertEqual({resource for stmt in policy['Statement'] for resource in stmt['Resource']},
                             {f"arn:aws:s3:::{api['S3_BUCKET']}{suffix}" for suffix in ('', '/*')})
            self.assertIn(f"alias set app {api['S3_ENDPOINT']} {api['S3_ACCESS_KEY_ID']} {api['S3_SECRET_ACCESS_KEY']}", trace)
            for prefix in ('admin user add ', 'admin policy create ', 'admin policy attach ',
                           'pipe app/', 'cat app/', 'ls app/', 'rm app/'):
                self.assertTrue(any(call.startswith(prefix) for call in trace), prefix)
            for failure in [*trace, 'corrupt']:
                result = execute(failure)
                self.assertNotEqual(result.returncode, 0, failure.split()[0])
                self.assertNotIn(b'test-minio-init: ok', result.stdout)

    def test_beta_sequence(self):
        compose = yaml.safe_load((WORKFLOWS.parents[1] / 'docker-compose.test.yml').read_text())
        env = compose['services']['test-api']['environment']
        self.assertEqual(env['BETA_INVITE_REQUIRED'], '${BETA_INVITE_REQUIRED:-false}')
        job = yaml.safe_load((WORKFLOWS / 'e2e.yml').read_text())['jobs']['e2e']
        self.assertNotIn('strategy', job)
        self.assertEqual(job['env']['BETA_INVITE_REQUIRED'], 'false')
        steps = {s['name']: s for s in job['steps'] if 'name' in s}
        names = ['Open Chromium', 'Seed beta invite', 'Enable closed beta', 'Closed Chromium']
        self.assertEqual([n for n in steps if n in names], names)
        for name in names:
            self.assertNotIn('if', steps[name])
            self.assertNotIn('continue-on-error', steps[name])
        self.assertIn('--grep-invert', steps[names[0]]['run'])
        self.assertIn('node e2e/auth/seed-beta.mjs', steps[names[1]]['run'])
        self.assertIn('--no-deps --force-recreate --wait test-api', steps[names[2]]['run'])
        for name in names[2:]:
            self.assertEqual(steps[name]['env']['BETA_INVITE_REQUIRED'], 'true')
        for name in [names[0], names[3]]:
            self.assertIn('--project=chromium', steps[name]['run'])
            self.assertIn('.stats.skipped == 0', steps[name]['run'])
        self.assertIn('E2E_SEED_INVITE_CODE', steps[names[3]]['run'])
        self.assertIn('.stats.expected >= 2', steps[names[3]]['run'])

    def test_timeout_headroom(self):
        gate = yaml.safe_load((WORKFLOWS / 'deploy.yml').read_text())['jobs']['gate']
        wait = int(gate['steps'][1]['env']['WAIT_SECONDS'])
        for name in REQUIRED:
            jobs = yaml.safe_load((WORKFLOWS / f'{name}.yml').read_text())['jobs']
            for job in jobs.values():
                self.assertGreaterEqual(wait, (job['timeout-minutes'] + 15) * 60)
        self.assertGreaterEqual(gate['timeout-minutes'] * 60, wait + 300)

    def setUp(self):
        self.runs = []
        self.jobs: dict[int, list[dict]] = {}
        for i, (name, jobs) in enumerate(REQUIRED.items(), start=1):
            status = dict(status='completed', conclusion='success', head_sha=SHA)
            self.runs.append(dict(status, id=i, path=f'.github/workflows/{name}.yml',
                                  event='push', head_branch='main'))
            self.jobs[i] = [dict(status, name=job) for job in jobs]
        self.jobs[4][0]['steps'] = [dict(name=name, status='completed', conclusion='success')
                                   for name in ('Open Chromium', 'Seed beta invite',
                                                'Enable closed beta', 'Closed Chromium')]
        self.jobs[5][0]['steps'] = [dict(name=name, status='completed', conclusion='success')
                                   for name in ('Run mobile Playwright suite', 'Run iPhone WebKit smoke')]

    def api(self, path):
        if path == 'git/ref/heads/main':
            return {'object': {'sha': SHA}}
        if path.startswith('actions/runs?'):
            self.assertIn(f'head_sha={SHA}', path)
            return {'total_count': len(self.runs), 'workflow_runs': self.runs}
        jobs = self.jobs[int(path.split('/')[2])]
        return {'total_count': len(jobs), 'jobs': jobs}

    def check(self, event='push', ref='refs/heads/main', **kwargs):
        spec = importlib.util.spec_from_file_location('gate', WORKFLOWS / 'deploy_gate.py')
        assert spec and spec.loader
        gate = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(gate)
        with patch.object(gate, 'api', side_effect=self.api):
            gate.check(SHA, event, ref, **kwargs)

    def test_success(self):
        self.check()
        self.check('workflow_dispatch')

    def test_failed_or_skipped_run_or_job(self):
        for item in self.runs + sum(self.jobs.values(), []):
            for result in ['failure', 'skipped', 'cancelled', 'timed_out', 'neutral', None]:
                with self.subTest(item=item, result=result), patch.dict(item, conclusion=result):
                    with self.assertRaises(RuntimeError):
                        self.check('workflow_dispatch')

    def test_api_errors_and_head_moving_during_checks(self):
        api = self.api
        with patch.object(self, 'api', side_effect=TimeoutError), self.assertRaises(TimeoutError):
            self.check()
        heads = iter([SHA, 'b' * 40])

        def moving_main(path):
            if path == 'git/ref/heads/main':
                return {'object': {'sha': next(heads)}}
            return api(path)

        with patch.object(self, 'api', side_effect=moving_main), self.assertRaisesRegex(RuntimeError, 'stale'):
            self.check()

    def test_poll_until_success(self):
        run = self.runs[0]
        run.update(status='queued', conclusion=None)
        with patch('time.sleep', side_effect=lambda _: run.update(status='completed', conclusion='success')):
            self.check(wait_seconds=60)

    def test_local_storage_release_pins(self):
        compose = yaml.safe_load((WORKFLOWS.parents[1] / 'docker-compose.test.yml').read_text())
        script = (WORKFLOWS / 'build-test-storage.sh').read_text()
        for name in ['test-minio', 'test-minio-init']:
            self.assertIn('docker build -t ' + compose['services'][name]['image'], script)

    def test_wrong_identity_or_stale(self):
        for key, value in [('head_branch', 'develop'), ('event', 'pull_request'),
                           ('head_sha', 'b' * 40), ('path', 'lookalike.yml')]:
            with patch.dict(self.runs[0], {key: value}), self.assertRaises(RuntimeError):
                self.check()
        with self.assertRaises(RuntimeError):
            self.check('workflow_dispatch', 'refs/tags/main')
        with patch.object(self, 'api', return_value={'object': {'sha': 'b' * 40}}):
            with self.assertRaisesRegex(RuntimeError, 'stale'):
                self.check()

    def test_skipped_or_missing_beta_phase(self):
        steps = self.jobs[4][0]['steps']
        for step in steps:
            with patch.dict(step, conclusion='skipped'), self.assertRaises(RuntimeError):
                self.check()
        steps.pop()
        with self.assertRaises(RuntimeError):
            self.check()

    def test_required_mobile_browser_steps(self):
        steps = self.jobs[5][0]['steps']
        for step in steps:
            with patch.dict(step, conclusion='skipped'), self.assertRaises(RuntimeError):
                self.check()
        steps.pop()
        with self.assertRaises(RuntimeError):
            self.check('workflow_dispatch')

    def test_incomplete_timeout_duplicate_and_missing_job(self):
        with patch.dict(self.runs[0], status='in_progress'), self.assertRaises(RuntimeError):
            self.check(wait_seconds=0)
        self.runs.append(self.runs[0])
        with self.assertRaises(RuntimeError):
            self.check()
        self.runs.pop()
        self.jobs[4].pop()
        with self.assertRaises(RuntimeError):
            self.check()
        self.runs.pop()
        with self.assertRaises(RuntimeError):
            self.check()


if __name__ == '__main__':
    unittest.main()
