// Tails Claude Code session transcripts (~/.claude/projects/<encoded-cwd>/*.jsonl)
// and turns tool calls into city events. No hooks or config needed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TEST_RE = /\b(test|tests|jest|vitest|pytest|mocha|ava|tap|rspec|phpunit|go test|cargo test|npm t|pnpm t|yarn t|bun test|deno test|playwright)\b/i;
const FAIL_RE = /(\b[1-9]\d* (failed|failing|errors?)\b|\bFAIL\b|✗|Tests?:\s+[1-9]\d* failed|AssertionError)/;

export function claudeProjectsDir() {
  const base = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  return path.join(base, 'projects');
}

export function encodeCwd(cwd) {
  return cwd.replace(/[^a-zA-Z0-9]/g, '-');
}

function textOf(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((c) => (typeof c === 'string' ? c : c?.text || '')).join('\n');
  return '';
}

function shorten(s, n = 80) {
  s = String(s || '').replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}

export class ClaudeWatcher {
  constructor(root, emit, { pollMs = 400 } = {}) {
    this.root = path.resolve(root);
    this.emit = emit;
    this.pollMs = pollMs;
    this.files = new Map(); // abs -> { offset, partial }
    this.pending = new Map(); // tool_use_id -> { agent, kind, command }
    this.agents = new Map(); // key -> { id, name }
    this.subCount = 0;
    this.startedAt = Date.now();
    this.firstPoll = true;
    this.seenSession = false;
    this.ignored = new Set(); // sessions driven from the in-app console (already streamed)
  }

  ignoreSession(id) {
    this.ignored.add(id);
  }

  start() {
    this.timer = setInterval(() => this.poll(), this.pollMs);
    this.poll();
    return this;
  }

  stop() {
    clearInterval(this.timer);
  }

  candidateDirs() {
    const projects = claudeProjectsDir();
    const enc = encodeCwd(this.root);
    let names;
    try {
      names = fs.readdirSync(projects);
    } catch {
      return [];
    }
    return names
      .filter((n) => n === enc || n.startsWith(enc + '-'))
      .map((n) => path.join(projects, n));
  }

  listJsonl(dir, depth = 0, out = []) {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return out;
    }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory() && depth < 3) this.listJsonl(p, depth + 1, out);
      else if (e.isFile() && e.name.endsWith('.jsonl')) out.push(p);
    }
    return out;
  }

  poll() {
    for (const dir of this.candidateDirs()) {
      for (const file of this.listJsonl(dir)) {
        let st;
        try {
          st = fs.statSync(file);
        } catch {
          continue;
        }
        let state = this.files.get(file);
        if (!state) {
          // Existing transcripts: start at the end (don't replay history).
          // New transcripts created after launch: read from the beginning.
          const isNew = !this.firstPoll;
          state = { offset: isNew ? 0 : st.size, partial: '' };
          this.files.set(file, state);
        }
        if (st.size < state.offset) state.offset = 0; // truncated / rotated
        if (st.size > state.offset) this.readNew(file, state, st.size);
      }
    }
    this.firstPoll = false;
  }

  readNew(file, state, size) {
    const fd = fs.openSync(file, 'r');
    try {
      const len = Math.min(size - state.offset, 8 * 1024 * 1024);
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, state.offset);
      state.offset += len;
      const text = state.partial + buf.toString('utf8');
      const lines = text.split('\n');
      state.partial = lines.pop();
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          this.handle(JSON.parse(line), file);
        } catch {
          /* ignore malformed */
        }
      }
    } finally {
      fs.closeSync(fd);
    }
  }

  agentFor(entry, file) {
    const sub = entry.isSidechain || /subagent|agent-/.test(path.basename(file));
    const key = sub ? entry.agentId || file : entry.sessionId || file;
    let a = this.agents.get(key);
    if (!a) {
      const id = sub ? `sub-${++this.subCount}` : `claude-${(entry.sessionId || 'main').slice(0, 6)}`;
      const mains = [...this.agents.values()].filter((x) => !x.sub).length;
      a = { id, sub, name: sub ? `Subagent ${this.subCount}` : mains ? `Claude #${mains + 1}` : 'Claude' };
      this.agents.set(key, a);
      this.emit({ type: 'agent-join', agent: a.id, name: a.name, sub, parent: sub ? this.lastMain : undefined });
    }
    if (!sub) this.lastMain = a.id;
    return a;
  }

  rel(p) {
    if (!p) return '';
    const abs = path.resolve(this.root, p);
    const r = path.relative(this.root, abs);
    if (r.startsWith('..')) return null;
    return r.split(path.sep).join('/');
  }

  handle(entry, file, fromPanel = false) {
    if (!entry || !entry.message) return;
    if (!fromPanel && this.ignored.has(entry.sessionId)) return;
    const content0 = Array.isArray(entry.message.content) ? entry.message.content : [];
    if (entry.type === 'user' && !content0.some((c) => c.type === 'tool_result')) return;
    if (entry.type !== 'user' && entry.type !== 'assistant') return;
    const agent = this.agentFor(entry, file);
    if (!this.seenSession) {
      this.seenSession = true;
      this.emit({ type: 'status', source: 'claude', text: 'Claude Code session detected' });
    }
    const msg = entry.message;
    const usage = msg.usage;
    if (usage && entry.type === 'assistant') {
      const n = (usage.output_tokens || 0) + (usage.input_tokens || 0) + (usage.cache_creation_input_tokens || 0);
      if (n) this.emit({ type: 'tokens', agent: agent.id, n });
    }
    const content = Array.isArray(msg.content) ? msg.content : [];
    for (const c of content) {
      if (entry.type === 'assistant' && c.type === 'tool_use') this.onToolUse(agent, c);
      else if (entry.type === 'assistant' && (c.type === 'thinking' || c.type === 'text') && (c.text || c.thinking)) {
        this.emit({ type: 'agent', agent: agent.id, action: 'think', detail: shorten(c.text || c.thinking, 60) });
      } else if (entry.type === 'user' && c.type === 'tool_result') this.onToolResult(agent, c);
    }
  }

  onToolUse(agent, c) {
    const input = c.input || {};
    const name = c.name || '';
    let ev = null;
    switch (name) {
      case 'Read':
      case 'NotebookRead':
        ev = { action: 'read', path: this.rel(input.file_path || input.notebook_path) };
        break;
      case 'Edit':
      case 'MultiEdit':
      case 'NotebookEdit':
        ev = { action: 'edit', path: this.rel(input.file_path || input.notebook_path) };
        break;
      case 'Write':
        ev = { action: 'write', path: this.rel(input.file_path) };
        break;
      case 'Bash':
      case 'BashOutput': {
        const command = input.command || '';
        const isTest = TEST_RE.test(command);
        ev = { action: isTest ? 'test' : 'bash', detail: shorten(command || input.description) };
        this.pending.set(c.id, { agent: agent.id, kind: isTest ? 'test' : 'bash' });
        break;
      }
      case 'Grep':
      case 'Glob':
      case 'LS':
        ev = { action: 'search', path: this.rel(input.path || '.'), detail: shorten(input.pattern || input.path) };
        break;
      case 'Task':
      case 'Agent':
        ev = { action: 'spawn', detail: shorten(input.description || input.prompt, 60) };
        break;
      case 'WebFetch':
      case 'WebSearch':
        ev = { action: 'web', detail: shorten(input.query || input.url) };
        break;
      case 'TodoWrite':
        ev = { action: 'plan', detail: 'Updating the plan' };
        break;
      default:
        ev = { action: 'tool', detail: shorten(name.replace(/^mcp__/, '').replace(/__/g, ' › ')) };
    }
    if (ev.path === null) ev = { action: 'tool', detail: `${name} (outside repo)` };
    if (ev.action === 'edit' || ev.action === 'write') this.pending.set(c.id, { agent: agent.id, kind: ev.action, path: ev.path });
    this.emit({ type: 'agent', agent: agent.id, ...ev });
  }

  onToolResult(agent, c) {
    const p = this.pending.get(c.tool_use_id);
    if (!p) return;
    this.pending.delete(c.tool_use_id);
    const text = textOf(c.content);
    const failed = !!c.is_error || (p.kind === 'test' && FAIL_RE.test(text));
    if (p.kind === 'test') this.emit({ type: 'test', agent: p.agent, ok: !failed });
    else if (failed) this.emit({ type: 'fail', agent: p.agent, path: p.path });
  }
}
