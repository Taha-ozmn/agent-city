// One open project: scan + file watcher + Claude transcript watcher + console runner (+ demo).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { scanRepo, countLines, isIgnored } from './scan.js';
import { ClaudeWatcher, claudeProjectsDir } from './claude.js';
import { startDemo } from './demo.js';
import { ClaudeRunner } from './runner.js';

export function openProject(root, emit, { demo = false, watchClaude = true, log = console.log } = {}) {
  root = path.resolve(root);
  const scan = scanRepo(root);
  const files = scan.files;
  const meta = { repo: path.basename(root), root, mode: demo ? 'demo' : 'live', fileCount: files.size, truncated: scan.truncated };

  // --- filesystem watcher (works for any agent / editor) ---
  const watchers = [];
  if (!demo) {
    const timers = new Map();
    const onChange = (rel) => {
      if (isIgnored(rel) || rel.split('/').some((p) => p.startsWith('.') && p !== '.github')) return;
      clearTimeout(timers.get(rel));
      timers.set(
        rel,
        setTimeout(() => {
          timers.delete(rel);
          const abs = path.join(root, rel);
          let isFile = false;
          try {
            isFile = fs.statSync(abs).isFile();
          } catch {}
          if (!isFile) {
            if (files.has(rel)) {
              files.delete(rel);
              emit({ type: 'fs', change: 'unlink', path: rel });
            }
            return;
          }
          const lines = countLines(abs) ?? 1;
          const change = files.has(rel) ? 'change' : 'add';
          if (change === 'change' && files.get(rel) === lines) return emit({ type: 'fs', change: 'touch', path: rel, lines });
          files.set(rel, lines);
          emit({ type: 'fs', change, path: rel, lines });
        }, 120),
      );
    };
    try {
      if (process.platform === 'linux') {
        // Linux recursive fs.watch walks node_modules too; watch only project dirs instead.
        const watched = new Set();
        const watchDir = (relDir) => {
          if (watched.has(relDir) || watched.size > 4000 || isIgnored(relDir)) return;
          watched.add(relDir);
          try {
            const w = fs.watch(path.join(root, relDir), (_t, name) => {
              if (!name) return;
              const rel = relDir ? `${relDir}/${name}` : String(name);
              try {
                if (fs.statSync(path.join(root, rel)).isDirectory()) {
                  watchDir(rel);
                  for (const e of fs.readdirSync(path.join(root, rel))) onChange(`${rel}/${e}`);
                  return;
                }
              } catch {}
              onChange(rel);
            });
            w.on('error', () => {});
            watchers.push(w);
          } catch {}
        };
        const dirsOf = new Set(['']);
        for (const f of files.keys()) {
          const parts = f.split('/');
          for (let i = 1; i < parts.length; i++) dirsOf.add(parts.slice(0, i).join('/'));
        }
        for (const d of dirsOf) watchDir(d);
      } else {
        const w = fs.watch(root, { recursive: true }, (_t, filename) => {
          if (filename) onChange(filename.toString().split(path.sep).join('/'));
        });
        w.on('error', () => {});
        watchers.push(w);
      }
    } catch (e) {
      log(`  (file watching unavailable: ${e.message})`);
    }
  }

  const claude = new ClaudeWatcher(root, emit);
  if (!demo && watchClaude) claude.start();
  const runner = new ClaudeRunner(root, emit, claude);
  const stopDemo = demo ? startDemo(files, emit) : null;

  return {
    root,
    meta,
    files,
    runner,
    inRoot(rel) {
      const abs = path.resolve(root, String(rel || ''));
      return abs === root || abs.startsWith(root + path.sep) ? abs : null;
    },
    rescan() {
      const fresh = scanRepo(root);
      if (!demo) for (const [k, v] of fresh.files) files.set(k, v);
      return { meta: { ...meta, fileCount: fresh.files.size }, tree: fresh.tree };
    },
    close() {
      watchers.forEach((w) => w.close());
      claude.stop();
      runner.stop();
      stopDemo?.();
    },
  };
}

export function expandPath(p) {
  p = String(p || '').trim().replace(/^["']|["']$/g, '');
  if (p === '~' || p.startsWith('~/') || p.startsWith('~\\')) p = path.join(os.homedir(), p.slice(1));
  return path.resolve(p);
}

/** Folders the user recently used Claude Code in (from ~/.claude/projects transcripts). */
export function recentProjects(limit = 24) {
  const base = claudeProjectsDir();
  const out = new Map();
  let dirs = [];
  try {
    dirs = fs.readdirSync(base, { withFileTypes: true }).filter((d) => d.isDirectory());
  } catch {
    return [];
  }
  for (const d of dirs) {
    const dir = path.join(base, d.name);
    let newest = null;
    try {
      for (const f of fs.readdirSync(dir)) {
        if (!f.endsWith('.jsonl')) continue;
        const st = fs.statSync(path.join(dir, f));
        if (!newest || st.mtimeMs > newest.mtime) newest = { file: path.join(dir, f), mtime: st.mtimeMs };
      }
    } catch {}
    if (!newest) continue;
    let cwd = null;
    try {
      const fd = fs.openSync(newest.file, 'r');
      const buf = Buffer.alloc(64 * 1024);
      const n = fs.readSync(fd, buf, 0, buf.length, 0);
      fs.closeSync(fd);
      const m = buf.slice(0, n).toString('utf8').match(/"cwd":"((?:[^"\\]|\\.)*)"/);
      if (m) cwd = JSON.parse(`"${m[1]}"`);
    } catch {}
    if (!cwd || !fs.existsSync(cwd)) continue;
    const prev = out.get(cwd);
    if (!prev || prev.lastUsed < newest.mtime) out.set(cwd, { path: cwd, name: path.basename(cwd) || cwd, lastUsed: newest.mtime });
  }
  const home = path.resolve(os.homedir());
  return [...out.values()]
    .filter((p) => path.resolve(p.path) !== home && path.resolve(p.path) !== path.parse(p.path).root)
    .sort((a, b) => b.lastUsed - a.lastUsed)
    .slice(0, limit);
}
