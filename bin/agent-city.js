#!/usr/bin/env node
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../src/server.js';

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const opt = (n, d) => {
  const i = args.indexOf(n);
  return i >= 0 && args[i + 1] ? args[i + 1] : d;
};

if (flag('-h') || flag('--help')) {
  console.log(`
  agent-city — watch your AI agent build your code, as a living 3D city.

  Usage
    npx agent-city [dir] [options]      (no dir from Agent City's own folder → project picker)

  Options
    --demo          Simulated agent session over your repo (no agent needed)
    --port <n>      Port to serve on (default 4321)
    --no-open       Don't open the browser
    --no-claude     Don't watch Claude Code transcripts (files only)
    -h, --help      Show this help

  Keys (in the city)
    C  cinematic camera     F  follow agent     H  hide UI     R  reset camera
`);
  process.exit(0);
}

const dir = args.find((a, i) => !a.startsWith('-') && args[i - 1] !== '--port');
const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// No folder given and started from Agent City's own folder or the home folder → show the project picker.
const cwd = path.resolve(process.cwd());
const picker = !dir && (cwd === pkgRoot || cwd === path.resolve(os.homedir()) || cwd === path.parse(cwd).root);
const root = picker ? null : path.resolve(dir || '.');
if (root && (!fs.existsSync(root) || !fs.statSync(root).isDirectory())) {
  console.error(`  Not a directory: ${root}`);
  process.exit(1);
}

const c = (code, s) => (process.stdout.isTTY ? `\x1b[${code}m${s}\x1b[0m` : s);

const srv = await startServer({
  root,
  port: Number(opt('--port', 4321)),
  demo: flag('--demo'),
  watchClaude: !flag('--no-claude'),
});

const m = srv.meta;
console.log(`
  ${c('1;36', '▟▙ AGENT CITY')}  ${root ? `${c('2', path.basename(root))} · ${m.fileCount} buildings${m.truncated ? c('33', ` (capped from ${m.truncated})`) : ''}` : c('2', 'pick a project in the browser')}

  ${c('1', '→')} ${c('4', srv.url)}
  ${!root ? c('36', '● Choose a project folder in the browser') : m.mode === 'demo' ? c('35', '● DEMO — simulated agent') : c('32', '● LIVE — give Claude a task in the console, or run Claude Code in this folder')}
  ${c('2', 'Keep this window open · Ctrl+C to stop')}
`);

if (!flag('--no-open')) {
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
  const a = process.platform === 'win32' ? ['/c', 'start', '', srv.url] : [srv.url];
  try {
    spawn(cmd, a, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
  } catch {}
}

process.on('SIGINT', () => {
  srv.close();
  process.exit(0);
});
