"""Run native Vitest integration fixtures in a unique, private root."""

import os
import pathlib
import shutil
import signal
import subprocess as sp
import sys
import tempfile
import time


def run():
    os.umask(0o077)
    os.chdir(pathlib.Path(__file__).resolve().parents[2])
    for tool in ("initdb", "pg_ctl", "createdb", "valkey-server", "valkey-cli", "pnpm"):
        if not shutil.which(tool):
            raise SystemExit("Missing native prerequisite: " + tool)
    if " 16." not in sp.check_output(["initdb", "--version"], text=True):
        raise SystemExit("PostgreSQL 16 required")
    root = pathlib.Path(tempfile.mkdtemp(prefix="qfox-int-")).resolve()
    env = {
        k: v
        for k, v in os.environ.items()
        if not k.startswith(
            (
                "PG",
                "DOCKER_",
                "TESTCONTAINERS_",
                "REDIS_",
                "S3_",
                "SMTP_",
                "SSO_",
                "VAPID_",
                "AWS_",
            )
        )
    }
    env.update(
        QUFOX_NATIVE_ROOT=str(root),
        LC_ALL="C",
        # The Linux test images use UTC. Prisma timestamps without timezone
        # must not inherit the Mac user's timezone from initdb.
        TZ="UTC",
        NODE_ENV="test",
        DATABASE_URL="postgresql://127.0.0.1:1/unconfigured",
        REDIS_URL="redis://127.0.0.1:1",
    )
    print("Native PG16 + Valkey:", root, flush=True)
    cancelled = False

    def interrupt(*_):
        # Never interrupt Popen before we own its handle, or interrupt teardown.
        nonlocal cancelled
        cancelled = True

    handlers = {s: signal.signal(s, interrupt) for s in (signal.SIGINT, signal.SIGTERM)}
    try:
        child = sp.Popen(
            [
                "pnpm",
                "exec",
                "vitest",
                "run",
                "--config",
                "vitest.native.config.ts",
                *sys.argv[1:],
            ],
            env=env,
            start_new_session=True,
        )
        while not cancelled and child.poll() is None:
            time.sleep(0.1)
        # The leader can exit concurrently with cancellation. Never tear down
        # fixtures while a surviving worker could still be creating them.
        if cancelled or group_exists(child.pid):
            stop_group(child)
        cleanup(root, env)
        return 130 if cancelled else child.returncode
    finally:
        for sig, handler in handlers.items():
            signal.signal(sig, handler)


def group_exists(pgid):
    try:
        os.killpg(pgid, 0)
    except PermissionError:
        # macOS may deny the probe while the last worker is being reaped.
        # Only ESRCH proves exit. Keep waiting within stop_group's deadline.
        return True
    except ProcessLookupError:
        return False
    return True


def stop_group(child, grace=10, kill_timeout=5):
    for sig, timeout in ((signal.SIGTERM, grace), (signal.SIGKILL, kill_timeout)):
        try:
            os.killpg(child.pid, sig)
        except ProcessLookupError:
            child.wait(timeout=kill_timeout)
            return
        deadline = time.monotonic() + timeout
        while True:
            # Reap the leader so it cannot keep the group alive as a zombie.
            if child.poll() is not None and not group_exists(child.pid):
                return
            if time.monotonic() >= deadline:
                break
            time.sleep(0.05)
    raise RuntimeError(f"Process group {child.pid} did not exit; skipping cleanup")


def cleanup(root, env):
    errors = []
    for pattern in ("pg-*/data/postmaster.pid", "cache-*/valkey.pid"):
        for pidfile in sorted(root.glob(pattern)):
            try:
                stop_fixture(pidfile, env)
            except (
                OSError,
                ValueError,
                OverflowError,
                RuntimeError,
                sp.SubprocessError,
            ) as exc:
                errors.append(f"{pidfile}: {exc}")
    if errors:
        raise RuntimeError(f"Cleanup failed; kept {root}:\n" + "\n".join(errors))
    shutil.rmtree(root)


def stop_fixture(pidfile, env):
    postgres = pidfile.name == "postmaster.pid"
    contents = pidfile.read_text().strip()
    pid = int(contents.partition("\n")[0] if postgres else contents)
    if pid <= 1:
        raise RuntimeError("Invalid fixture pid")
    # pg_ctl also signals the PID from disk, so verify both daemon types.
    cwd = sp.run(
        ["lsof", "-a", "-p", str(pid), "-d", "cwd", "-Fn"],
        check=False,
        capture_output=True,
        text=True,
        timeout=5,
    )
    if (
        cwd.returncode
        or "n" + str(pidfile.parent) not in cwd.stdout.splitlines()
        or pidfile.read_text().strip() != contents
    ):
        raise RuntimeError("Cannot verify fixture ownership")
    if postgres:
        sp.run(
            ["pg_ctl", "-D", str(pidfile.parent), "-m", "fast", "-w", "stop"],
            env=env,
            check=True,
            timeout=30,
        )
    else:
        os.kill(pid, signal.SIGTERM)
        for _ in range(100):
            if not pidfile.exists():
                return
            time.sleep(0.05)
    if pidfile.exists():
        raise RuntimeError("Fixture did not exit")


if __name__ == "__main__":
    sys.exit(run())
