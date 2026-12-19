// Only the Vitest native profile resolves `testcontainers` here. Each fixture
// uses its own real, ephemeral server. Unknown images/ports fail closed.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { Server } from 'node:http';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';

const host = '127.0.0.1';
// Nest's integration helpers use listen(0). Do not expose test APIs on the LAN.
const listen = Server.prototype.listen;
Server.prototype.listen = function (...args) {
  if (args[0] === 0 && (args.length === 1 || typeof args[1] === 'function'))
    args.splice(1, 0, host);
  return listen.apply(this, args);
};

function ownsCache(dir, port) {
  const pid = readFileSync(join(dir, 'valkey.pid'), 'utf8').trim();
  return run('valkey-cli', '-h', host, '-p', port, 'info', 'server')
    .split(/\r?\n/)
    .includes('process_id:' + pid);
}
function run(cmd, ...args) {
  return execFileSync(cmd, args, {
    encoding: 'utf8',
    timeout: 30000,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}
async function allocate() {
  const server = createServer();
  await new Promise((ok, fail) => server.once('error', fail).listen(0, host, ok));
  const { port } = server.address();
  await new Promise((ok) => server.close(ok));
  return port;
}
export class GenericContainer {
  constructor(image) {
    this.image = image;
    this.pg = image === 'postgres:16-alpine';
    if (!this.pg && image !== 'redis:7-alpine')
      throw new Error(`Unsupported native fixture: ${image}`);
  }
  withEnvironment(env) {
    this.env = env;
    return this;
  }
  withExposedPorts(...ports) {
    if (ports.length !== 1 || ports[0] !== (this.pg ? 5432 : 6379)) throw new Error('Invalid port');
    this.port = ports[0];
    return this;
  }
  async start() {
    const root = process.env.QUFOX_NATIVE_ROOT;
    if (!root || !this.port || process.env.NODE_ENV !== 'test')
      throw new Error('Use the native test runner');
    const port = String(await allocate());
    const dir = mkdtempSync(join(root, this.pg ? 'pg-' : 'cache-'));
    const data = join(dir, 'data');
    if (this.pg) {
      const { POSTGRES_DB: db, POSTGRES_USER: user, POSTGRES_PASSWORD: password } = this.env;
      if (!/^qufox_[a-z0-9_]+$/.test(db) || user !== 'qufox' || !password)
        throw new Error('Invalid test DB');
      const pw = join(dir, 'pw');
      writeFileSync(pw, password + '\n', { mode: 0o600 });
      run(
        'initdb',
        '-D',
        data,
        '-U',
        user,
        '--locale=C',
        '-E',
        'UTF8',
        '--no-sync',
        '--auth-host=scram-sha-256',
        '--auth-local=reject',
        `--pwfile=${pw}`,
      );
      run(
        'pg_ctl',
        '-D',
        data,
        '-w',
        '-l',
        join(dir, 'postgres.log'),
        '-o',
        `-h ${host} -p ${port} -k '' -c shared_buffers=16MB`,
        'start',
      );
      execFileSync('createdb', ['-h', host, '-p', port, '-U', user, db], {
        env: { ...process.env, PGPASSWORD: password },
        timeout: 15000,
      });
    } else {
      run(
        'valkey-server',
        '--bind',
        host,
        '--port',
        port,
        '--dir',
        dir,
        '--save',
        '',
        '--appendonly',
        'no',
        '--daemonize',
        'yes',
        '--pidfile',
        join(dir, 'valkey.pid'),
        '--logfile',
        join(dir, 'valkey.log'),
      );
      for (let i = 0; i < 100; i++) {
        try {
          if (ownsCache(dir, port)) break;
        } catch {
          /* daemon still starting */
        }
        if (i === 99) throw new Error('Valkey startup failed');
        await pause(30);
      }
    }
    let stopped = false;
    return {
      getHost: () => host,
      getMappedPort: (p) => {
        if (p !== this.port) throw new Error('Port not exposed');
        return Number(port);
      },
      stop: async () => {
        if (stopped) return;
        if (this.pg) run('pg_ctl', '-D', data, '-w', '-m', 'fast', 'stop');
        else {
          if (!ownsCache(dir, port)) throw new Error('Cache ownership changed');
          run('valkey-cli', '-h', host, '-p', port, 'shutdown', 'nosave');
        }
        stopped = true;
        rmSync(dir, { recursive: true, force: true });
      },
    };
  }
}
