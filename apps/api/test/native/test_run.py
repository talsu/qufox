import os
import select
import signal
import subprocess as sp
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import run


class CleanupTests(unittest.TestCase):
    def test_failures_preserve_root_without_skipping_later_fixtures(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            owners = {}
            for i, name in enumerate(
                ("pg-a/data", "pg-b/data", "cache-b", "cache-c"), 10
            ):
                directory = root / name
                directory.mkdir(parents=True)
                pidfile = "postmaster.pid" if name.startswith("pg") else "valkey.pid"
                (directory / pidfile).write_text(
                    f"{i}\n{directory}\n" if i < 12 else str(i)
                )
                owners[str(i)] = directory
            (root / "cache-a").mkdir()
            (root / "cache-a/valkey.pid").write_text("stale")
            owners["12"] = root / "not-owned"
            attempted = []

            def command(args, **kwargs):
                if args[0] == "lsof":
                    return sp.CompletedProcess(args, 0, f"n{owners[args[3]]}\n")
                self.assertEqual(args[0], "pg_ctl")
                attempted.append(Path(args[2]))
                if attempted[-1] == owners["10"]:
                    raise sp.CalledProcessError(1, args)
                (attempted[-1] / "postmaster.pid").unlink()

            with patch.object(sp, "run", command), patch.object(os, "kill") as kill:
                kill.side_effect = lambda *_: (root / "cache-c/valkey.pid").unlink()
                with self.assertRaises(RuntimeError) as error:
                    run.cleanup(root, {})
                kill.assert_called_once_with(13, signal.SIGTERM)
            self.assertCountEqual(attempted, [owners["10"], owners["11"]])
            for name in (
                "pg-a/data/postmaster.pid",
                "cache-a/valkey.pid",
                "cache-b/valkey.pid",
            ):
                self.assertTrue((root / name).exists())
                self.assertIn(name.split("/")[0], str(error.exception))


class CancellationTests(unittest.TestCase):
    def test_worker_ignoring_term_outlives_leader(self):
        worker = """
import signal, time
signal.signal(signal.SIGTERM, signal.SIG_IGN)
print('ready', flush=True)
time.sleep(30)
"""
        leader = """
import subprocess, sys, time
subprocess.Popen([sys.executable, '-c', sys.argv[1]])
time.sleep(30)
"""
        with sp.Popen(
            [sys.executable, "-c", leader, worker],
            stdout=sp.PIPE,
            start_new_session=True,
        ) as child:
            try:
                assert child.stdout is not None
                self.assertTrue(select.select([child.stdout], [], [], 5)[0])
                self.assertEqual(child.stdout.readline(), b"ready\n")
                run.stop_group(child, grace=0.1)
                self.assertIsNotNone(child.returncode)
                with self.assertRaises(ProcessLookupError):
                    os.killpg(child.pid, 0)
            finally:
                try:
                    os.killpg(child.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
                child.wait(timeout=5)

    def test_denied_probe_is_not_proof_of_exit(self):
        with patch.object(
            os, "killpg", side_effect=[PermissionError(), ProcessLookupError()]
        ):
            self.assertTrue(run.group_exists(123))
            self.assertFalse(run.group_exists(123))

    def test_group_already_gone(self):
        with sp.Popen([sys.executable, "-c", "pass"], start_new_session=True) as child:
            child.wait(timeout=5)
            run.stop_group(child)

    def test_group_still_present_after_kill_is_an_error(self):
        with sp.Popen([sys.executable, "-c", "pass"], start_new_session=True) as child:
            child.wait(timeout=5)
            with patch.object(os, "killpg") as killpg:
                with self.assertRaisesRegex(RuntimeError, "did not exit"):
                    run.stop_group(child, grace=0, kill_timeout=0)
                killpg.assert_any_call(child.pid, signal.SIGKILL)
