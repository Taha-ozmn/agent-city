// Drives Claude Code headlessly (`claude -p … --output-format stream-json`)
// so the whole session can be controlled from the city UI.
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function findClaude() {
  if (process.env.CLAUDE_BIN) return process.env.CLAUDE_BIN;
  try {
    const lines = execFileSync(process.platform === 'win32' ? 'where' : 'which', ['claude'], { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const pick = process.platform === 'win32' ? lines.find((l) => /\.(exe|cmd|bat)$/i.test(l)) || lines[0] : lines[0];
    if (pick) return pick;
  } catch {}
  const h = os.homedir();
  const cands = [
    path.join(h, '.claude', 'local', 'claude'),
    path.join(h, '.local', 'bin', 'claude'),
    '/opt/homebrew/bin/claude',
    '/usr/local/bin/claude',
    path.join(h, '.npm-global', 'bin', 'claude'),
    path.join(h, 'AppData', 'Roaming', 'npm', 'claude.cmd'),
    path.join(h, '.local', 'bin', 'claude.exe'),
    path.join(h, 'AppData', 'Local', 'Programs', 'claude', 'claude.exe'),
  ];
  try {
    const nvm = path.join(h, '.nvm', 'versions', 'node');
    for (const v of fs.readdirSync(nvm).sort().reverse()) cands.push(path.join(nvm, v, 'bin', 'claude'));
  } catch {}
  return cands.find((c) => fs.existsSync(c)) || null;
}

const textOf = (content) =>
  typeof content === 'string' ? content : Array.isArray(content) ? content.map((c) => (typeof c === 'string' ? c : c?.text || '')).join('\n') : '';

export const MODES = ['plan', 'acceptEdits', 'bypassPermissions'];

export class ClaudeRunner {
  constructor(root, emit, mapper) {
    this.root = path.resolve(root);
    this.emit = emit;
    this.mapper = mapper; // ClaudeWatcher, used to turn stream events into city events
    this.bin = findClaude();
    this.sessionId = null;
    this.proc = null;
    this.log = [];
    this.totalCost = 0;
  }

  chat(msg) {
    msg = { type: 'chat', t: Date.now(), ...msg };
    this.log.push(msg);
    if (this.log.length > 400) this.log.shift();
    this.emit(msg);
  }

  state() {
    return { type: 'claude-state', available: !!this.bin, running: !!this.proc, sessionId: this.sessionId, cost: this.totalCost };
  }

  pushState() {
    this.emit(this.state());
  }

  rel(p) {
    if (!p) return undefined;
    const r = path.relative(this.root, path.resolve(this.root, p));
    return r.startsWith('..') ? p : r.split(path.sep).join('/');
  }

  send(prompt, mode = 'acceptEdits', model) {
    if (!this.bin) throw Object.assign(new Error('Claude Code CLI not found'), { code: 404 });
    if (this.proc) throw Object.assign(new Error('Claude is already working'), { code: 409 });
    if (!MODES.includes(mode)) mode = 'acceptEdits';
    // The prompt goes in over stdin, never on the command line: safe on Windows (.cmd shims need a shell) and for any text.
    const args = ['-p', '--output-format', 'stream-json', '--verbose', '--permission-mode', mode];
    if (this.sessionId) args.push('--resume', this.sessionId);
    if (model) args.push('--model', model);
    this.chat({ role: 'user', text: prompt, mode });
    let proc;
    try {
      const needsShell = process.platform === 'win32' && /\.(cmd|bat)$/i.test(this.bin);
      proc = spawn(needsShell ? `"${this.bin}"` : this.bin, args, { cwd: this.root, env: process.env, stdio: ['pipe', 'pipe', 'pipe'], shell: needsShell, windowsHide: true });
      proc.stdin.on('error', () => {});
      proc.stdin.end(prompt);
    } catch (e) {
      this.chat({ role: 'error', text: e.message });
      return;
    }
    this.proc = proc;
    this.gotResult = false;
    this.pushState();
    let buf = '';
    let err = '';
    proc.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        if (!line.trim()) continue;
        try {
          this.onStream(JSON.parse(line));
        } catch {}
      }
    });
    proc.stderr.on('data', (d) => (err += d));
    proc.on('error', (e) => this.chat({ role: 'error', text: `Could not start Claude Code: ${e.message}` }));
    proc.on('close', (code, signal) => {
      if (this.proc === proc) this.proc = null;
      if (!this.gotResult && !this.stopped) {
        const msg = err.trim().split('\n').filter((l) => !/no stdin data/i.test(l)).join('\n');
        this.chat({ role: 'error', text: (msg || `Claude exited (${signal || code})`).slice(0, 1200) });
      }
      this.stopped = false;
      this.pushState();
    });
  }

  stop() {
    const p = this.proc;
    if (!p) return;
    this.stopped = true;
    if (process.platform === 'win32') {
      try {
        execFileSync('taskkill', ['/pid', String(p.pid), '/T', '/F'], { stdio: 'ignore' });
      } catch {}
    } else p.kill('SIGINT');
    setTimeout(() => {
      if (p.exitCode == null) p.kill('SIGKILL');
    }, 2500);
    this.chat({ role: 'system', text: 'Stopped' });
  }

  reset() {
    this.stop();
    this.sessionId = null;
    this.chat({ role: 'system', text: 'New session' });
    this.pushState();
  }

  onStream(m) {
    if (m.session_id) this.mapper?.ignoreSession(m.session_id);
    if (m.type === 'system' && m.subtype === 'init') {
      const fresh = this.sessionId !== m.session_id;
      this.sessionId = m.session_id;
      if (fresh) this.chat({ role: 'system', text: `Session ${m.session_id.slice(0, 8)} · ${m.model || ''} · ${m.permissionMode || ''}` });
      this.pushState();
      return;
    }
    if (m.type === 'assistant' || m.type === 'user') {
      const sub = !!m.parent_tool_use_id;
      // City events (robots, buildings) — same mapping as transcript tailing.
      this.mapper?.handle(
        { type: m.type, message: m.message, sessionId: m.session_id, isSidechain: sub, agentId: m.parent_tool_use_id || undefined },
        sub ? 'panel-subagent' : 'panel',
        true,
      );
      for (const c of m.message?.content || []) {
        if (m.type === 'assistant' && c.type === 'text' && c.text?.trim()) this.chat({ role: 'assistant', text: c.text, sub });
        else if (m.type === 'assistant' && c.type === 'tool_use') {
          const i = c.input || {};
          this.chat({
            role: 'tool',
            name: c.name,
            sub,
            path: this.rel(i.file_path || i.notebook_path || i.path),
            detail: String(i.command || i.pattern || i.description || i.query || i.url || '').slice(0, 300),
          });
        } else if (m.type === 'user' && c.type === 'tool_result' && c.is_error) {
          this.chat({ role: 'tool-error', text: textOf(c.content).slice(0, 500), sub });
        }
      }
      return;
    }
    if (m.type === 'result') {
      this.gotResult = true;
      if (typeof m.total_cost_usd === 'number') this.totalCost += m.total_cost_usd;
      this.chat({
        role: 'result',
        ok: !m.is_error && m.subtype === 'success',
        turns: m.num_turns,
        ms: m.duration_ms,
        cost: m.total_cost_usd,
        text: m.is_error || m.subtype !== 'success' ? String(m.result || m.subtype || '').slice(0, 500) : '',
      });
      this.pushState();
    }
  }
}
