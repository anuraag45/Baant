// Starts a real local PostgreSQL (npm `embedded-postgres`, no Docker or system install needed).
//
//   npm run db:local                 start a dev database in .data/pg and print its DATABASE_URL
//   node scripts/pg-dev.mjs --temp -- <cmd> [args]
//                                    start a throwaway database, apply migrations, run <cmd> with
//                                    DATABASE_URL, DIRECT_URL and TEST_DATABASE_URL set, then stop
//                                    and delete it
//
// PG_PORT picks a fixed port (default: any free port). Data lives under .data/ (git-ignored).
//
// PostgreSQL refuses to run as root. When this script runs as root (some containers and CI), the
// database server is started in a child process that drops to PG_RUN_AS_UID (default 1000) with
// setpriv. Everything else (prisma, your command) keeps running as the current user.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

const args = process.argv.slice(2);
const temp = args.includes('--temp');
const asServer = args.includes('--server');
const sep = args.indexOf('--');
const command = sep >= 0 ? args.slice(sep + 1) : [];
const root = process.cwd();
const DB = 'baant';
const USER = 'baant';
const PASSWORD = 'baant';
const isRoot = process.getuid?.() === 0;

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

function run(cmd, cmdArgs, env) {
  return new Promise((resolve) => {
    const child = spawn(cmd, cmdArgs, { stdio: 'inherit', env: { ...process.env, ...env }, cwd: root });
    child.on('exit', (code) => resolve(code ?? 1));
    child.on('error', () => resolve(1));
  });
}

/** Runs PostgreSQL in this process until SIGINT/SIGTERM. Prints "PG_READY <url>" once it accepts connections. */
async function serve() {
  const { default: EmbeddedPostgres } = await import('embedded-postgres');
  const dir = process.env.PG_DIR;
  const port = Number(process.env.PG_PORT);
  const pg = new EmbeddedPostgres({
    databaseDir: dir,
    user: USER,
    password: PASSWORD,
    port,
    // The parent removes a --temp directory once this process is gone.
    persistent: true,
    // TCP only. Unix sockets would go to /tmp, which is not always writable.
    postgresFlags: ['-c', 'unix_socket_directories='],
    onLog: (m) => {
      if (process.env.PG_VERBOSE) console.error(String(m));
    },
    onError: (e) => {
      if (process.env.PG_VERBOSE) console.error(String(e));
    },
  });
  if (!fs.existsSync(path.join(dir, 'PG_VERSION'))) {
    await pg.initialise();
  }
  await pg.start();
  try {
    await pg.createDatabase(DB);
  } catch {
    // Already exists from an earlier run.
  }
  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    await pg.stop();
    process.exit(0);
  };
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, stop);
  }
  console.log(`PG_READY postgresql://${USER}:${PASSWORD}@127.0.0.1:${port}/${DB}`);
}

if (asServer) {
  await serve();
} else {
  const port = Number(process.env.PG_PORT) || (await freePort());
  const dir = path.join(root, '.data', temp ? `pg-temp-${process.pid}` : 'pg');
  fs.mkdirSync(dir, { recursive: true });
  const uid = Number(process.env.PG_RUN_AS_UID) || 1000;
  let cmd = process.execPath;
  let cmdArgs = [process.argv[1], '--server', ...(temp ? ['--temp'] : [])];
  const env = { ...process.env, PG_PORT: String(port), PG_DIR: dir };
  if (isRoot) {
    // The dropped user cannot write to a root-owned /tmp, so give it its own scratch directory.
    const scratch = `${dir}-tmp`;
    fs.mkdirSync(scratch, { recursive: true });
    fs.chownSync(scratch, uid, fs.statSync(scratch).gid);
    env.TMPDIR = scratch;
    process.on('exit', () => fs.rmSync(scratch, { recursive: true, force: true }));
    fs.chownSync(dir, uid, fs.statSync(dir).gid);
    for (const entry of fs.readdirSync(dir)) fs.chownSync(path.join(dir, entry), uid, fs.statSync(dir).gid);
    cmdArgs = ['--reuid', String(uid), '--keep-groups', cmd, ...cmdArgs];
    cmd = 'setpriv';
  }
  const server = spawn(cmd, cmdArgs, {
    stdio: ['ignore', 'pipe', 'inherit'],
    env,
  });
  const exited = new Promise((resolve) => server.on('exit', resolve));
  const url = await new Promise((resolve, reject) => {
    let buf = '';
    server.stdout.on('data', (chunk) => {
      buf += chunk;
      const m = /PG_READY (\S+)/.exec(buf);
      if (m) resolve(m[1]);
    });
    server.on('exit', () => reject(new Error('PostgreSQL exited before it was ready (set PG_VERBOSE=1 for logs).')));
  });
  const stop = async () => {
    server.kill('SIGTERM');
    await exited;
    if (temp) fs.rmSync(dir, { recursive: true, force: true });
  };

  if (command.length > 0) {
    let code = 1;
    try {
      const env = { DATABASE_URL: url, DIRECT_URL: url, TEST_DATABASE_URL: url };
      code = await run('npx', ['prisma', 'migrate', 'deploy'], env);
      if (code === 0) code = await run(command[0], command.slice(1), env);
    } finally {
      await stop();
    }
    process.exit(code);
  }

  console.log(`PostgreSQL ready. Put this in .env.local, then run "npm run db:migrate":\n\nDATABASE_URL=${url}\n`);
  console.log('Press Ctrl+C to stop.');
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => stop().then(() => process.exit(0)));
  }
  await exited;
}
