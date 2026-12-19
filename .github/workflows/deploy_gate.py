"""Approve only a complete set of main push checks on this exact deployment SHA."""
import json
import os
import subprocess
import time

# A successful workflow can still contain skipped jobs or steps.
REQUIRED_STEPS = {
    'e2e': {'Open Chromium', 'Seed beta invite', 'Enable closed beta', 'Closed Chromium'},
    'e2e-mobile': {'Run mobile Playwright suite', 'Run iPhone WebKit smoke'},
}
REQUIRED = {
    '.github/workflows/ci.yml': {'verify'},
    '.github/workflows/integration.yml': {'integration', 'dist-css-link-smoke', 'docker-umask-smoke'},
    '.github/workflows/e2e.yml': {'e2e'},
    '.github/workflows/e2e-mobile.yml': {'e2e-mobile'},
    '.github/workflows/security.yml': {'gitleaks'},
}


def api(path):
    repo = os.environ['GITHUB_REPOSITORY']
    return json.loads(subprocess.check_output(['gh', 'api', f'repos/{repo}/{path}'], timeout=30))


def current(sha):
    if api('git/ref/heads/main')['object']['sha'] != sha:
        raise RuntimeError(f'stale deployment: main no longer points at {sha}')


def pending_checks(sha):
    data = api(f'actions/runs?head_sha={sha}&branch=main&event=push&per_page=100')
    if data['total_count'] != len(data['workflow_runs']):
        raise RuntimeError('incomplete workflow listing')
    runs = {}
    for run in data['workflow_runs']:
        path = run['path']
        if path not in REQUIRED:
            continue
        if (path in runs or run['head_sha'] != sha or run['event'] != 'push'
                or run['head_branch'] != 'main'):
            raise RuntimeError(f'ambiguous or mismatched run: {path}')
        runs[path] = run
        if run['status'] == 'completed' and run['conclusion'] != 'success':
            raise RuntimeError(f"{path} run {run['id']}: {run['conclusion']}")

    pending = [p for p in REQUIRED if p not in runs or runs[p]['status'] != 'completed']
    if pending:
        return pending

    for path, run in runs.items():
        data = api(f"actions/runs/{run['id']}/jobs?filter=latest&per_page=100")
        jobs = data['jobs']
        if (data['total_count'] != len(jobs) or len(jobs) != len(REQUIRED[path])
                or {job['name'] for job in jobs} != REQUIRED[path]):
            raise RuntimeError(f'unexpected or missing jobs for {path}')
        for job in jobs:
            if (job['head_sha'] != sha or job['status'] != 'completed'
                    or job['conclusion'] != 'success'):
                raise RuntimeError(f"{path}: {job['name']} not successful on {sha}")
            if job['name'] in REQUIRED_STEPS:
                passed = {step['name'] for step in job['steps']
                          if step['status'] == 'completed' and step['conclusion'] == 'success'}
                if missing := REQUIRED_STEPS[job['name']] - passed:
                    raise RuntimeError(f'e2e phases missing or unsuccessful: {missing}')
    return []


def check(sha, event, ref, wait_seconds=0):
    if ref != 'refs/heads/main' or event not in ('push', 'workflow_dispatch'):
        raise RuntimeError('only main pushes and main dispatches can deploy')
    deadline = time.monotonic() + wait_seconds
    current(sha)
    while pending := pending_checks(sha):
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise RuntimeError(f'missing or unfinished checks: {pending}')
        print(f'Waiting for {pending}', flush=True)
        time.sleep(min(30, remaining))
        current(sha)
    current(sha)
    print(f'All required checks passed on main at {sha}')


if __name__ == '__main__':
    env = os.environ
    check(env['GITHUB_SHA'], env['GITHUB_EVENT_NAME'], env['GITHUB_REF'],
          int(env.get('WAIT_SECONDS', '0')))
