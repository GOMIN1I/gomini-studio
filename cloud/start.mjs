#!/usr/bin/env node
// Cloud entrypoint: pulls data from a private git repo, runs the studio app + remote MCP, pushes data changes back.
//   env: GOMINI_DATA_REPO (git@github.com:owner/repo.git) · GOMINI_DEPLOY_KEY (private ssh key text) · GOMINI_MCP_KEY · PORT
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync, chmodSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const DATA = process.env.GOMINI_DATA || '/data/gomini';
const REPO = process.env.GOMINI_DATA_REPO;
const log = (...a) => console.log('[cloud]', ...a);

if (process.env.GOMINI_DEPLOY_KEY) {
  const dir = join(homedir(), '.ssh'); mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'id'), process.env.GOMINI_DEPLOY_KEY.replace(/\\n/g, '\n').trim() + '\n'); chmodSync(join(dir, 'id'), 0o600);
  process.env.GIT_SSH_COMMAND = `ssh -i ${join(dir, 'id')} -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR`;
}
const git = (...args) => spawnSync('git', args, { cwd: DATA, encoding: 'utf8', env: process.env });

mkdirSync(DATA, { recursive: true });
if (REPO && !existsSync(join(DATA, '.git'))) {
  const r = spawnSync('git', ['clone', REPO, DATA], { encoding: 'utf8', env: process.env });
  log('clone', r.status, (r.stderr || '').slice(0, 300));
  if (r.status !== 0) process.exit(1);
  git('config', 'user.name', 'GOMINI Cloud'); git('config', 'user.email', 'cloud@gomini.local');
}
mkdirSync(join(DATA, 'media'), { recursive: true });

const env = { ...process.env, GOMINI_DATA: DATA, GOMINI_PORT: '4745', GOMINI_REMOTE: '1', GOMINI_UI: '1', GOMINI_APP_URL: 'http://127.0.0.1:4745' };
const run = (file) => { const c = spawn(process.execPath, [file], { env, stdio: 'inherit' }); c.on('exit', (code) => { log(file, 'exited', code); process.exit(code || 1); }); return c; };
run('server/index.mjs');
await new Promise((r) => setTimeout(r, 1500));
run('mcp/http.mjs');

// push data changes back to git (the sync backbone: Mac / iPhone / cloud all pull from the same repo)
let busy = false;
function push() {
  if (!REPO || busy) return; busy = true;
  try {
    const db = new DatabaseSync(join(DATA, 'studio.db')); db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); db.close();
    if (!git('status', '--porcelain').stdout.trim()) return;
    git('add', '-A'); git('commit', '-m', `cloud ${new Date().toISOString()}`);
    let p = git('push', 'origin', 'HEAD');
    if (p.status !== 0) { git('pull', '--rebase', '-X', 'theirs', 'origin', 'HEAD'); p = git('push', 'origin', 'HEAD'); }
    log('push', p.status);
  } catch (e) { log('push error', e.message); } finally { busy = false; }
}
setInterval(push, 60e3);
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => { push(); process.exit(0); });
