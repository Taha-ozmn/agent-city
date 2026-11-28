import http from 'node:http';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openProject, recentProjects, expandPath } from './project.js';
import { findClaude } from './runner.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(here, '..', 'public');
const THREE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.resolve('three'))), '..');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
};

/** root may be null → start on the project picker. */
export async function startServer({ root, port = 4321, demo = false, watchClaude = true, log = console.log }) {
  const clients = new Set();
  let history = []; // agent joins/leaves for late joiners
  let project = null;

  const emit = (ev) => {
    ev.t = Date.now();
    if (ev.type === 'agent-join' || ev.type === 'agent-leave') {
      history.push(ev);
      if (history.length > 50) history.shift();
    }
    const data = `data: ${JSON.stringify(ev)}\n\n`;
    for (const res of clients) res.write(data);
  };

  const open = (dir, opts = {}) => {
    project?.close();
    project = null;
    history = [];
    if (dir) project = openProject(dir, emit, { demo, watchClaude, log, ...opts });
    emit({ type: 'reload' });
    if (dir) log(`  → opened ${dir}${opts.demo ?? demo ? ' (demo)' : ''}`);
  };
  if (root) open(root);

  const readBody = (req) =>
    new Promise((resolve) => {
      let b = '';
      req.on('data', (c) => (b += c));
      req.on('end', () => {
        try {
          resolve(JSON.parse(b || '{}'));
        } catch {
          resolve({});
        }
      });
    });
  const json = (res, code, obj) => {
    res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(obj));
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const p = decodeURIComponent(url.pathname);
    // Only accept same-origin writes (a web page elsewhere must not drive Claude on this machine).
    if (req.method === 'POST') {
      const origin = req.headers.origin;
      if (origin && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return json(res, 403, { error: 'forbidden origin' });
    }

    if (p === '/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      res.write(`retry: 1000\n\n`);
      for (const ev of history) res.write(`data: ${JSON.stringify(ev)}\n\n`);
      if (project) {
        res.write(`data: ${JSON.stringify({ ...project.runner.state(), replay: true })}\n\n`);
        for (const ev of project.runner.log) res.write(`data: ${JSON.stringify({ ...ev, replay: true })}\n\n`);
      }
      clients.add(res);
      const ping = setInterval(() => res.write(': ping\n\n'), 15000);
      req.on('close', () => {
        clearInterval(ping);
        clients.delete(res);
      });
      return;
    }

    // --- projects ---
    if (p === '/api/city') {
      if (!project) return json(res, 200, { meta: { mode: 'picker', claude: !!findClaude() } });
      return json(res, 200, project.rescan());
    }
    if (p === '/api/projects') return json(res, 200, { recent: recentProjects(), claude: !!findClaude(), current: project?.root || null });
    if (p === '/api/open' && req.method === 'POST') {
      const b = await readBody(req);
      const dir = expandPath(b.path);
      try {
        if (!fs.statSync(dir).isDirectory()) throw new Error();
      } catch {
        return json(res, 400, { error: `Folder not found: ${dir}` });
      }
      open(dir, { demo: !!b.demo });
      return json(res, 200, { ok: true, root: dir });
    }
    if (p === '/api/close' && req.method === 'POST') {
      open(null);
      return json(res, 200, { ok: true });
    }

    // --- in-app Claude Code console ---
    if (p.startsWith('/api/claude/') || p === '/api/diff' || p === '/api/file') {
      if (!project) return json(res, 409, { error: 'No project open' });
    }
    const runner = project?.runner;
    if (p === '/api/claude/send' && req.method === 'POST') {
      const b = await readBody(req);
      const prompt = String(b.prompt || '').trim();
      if (!prompt) return json(res, 400, { error: 'empty prompt' });
      try {
        runner.send(prompt, b.mode, b.model || undefined);
        return json(res, 202, runner.state());
      } catch (e) {
        return json(res, e.code || 500, { error: e.message });
      }
    }
    if (p === '/api/claude/stop' && req.method === 'POST') {
      runner.stop();
      return json(res, 200, runner.state());
    }
    if (p === '/api/claude/new' && req.method === 'POST') {
      runner.reset();
      return json(res, 200, runner.state());
    }
    if (p === '/api/diff') {
      const rel = url.searchParams.get('path') || '';
      const abs = project.inRoot(rel);
      if (!abs) return json(res, 400, { error: 'bad path' });
      const opts = { cwd: project.root, maxBuffer: 8e6, stdio: ['ignore', 'pipe', 'ignore'] };
      let diff = '';
      try {
        diff = execFileSync('git', ['diff', '--no-color', 'HEAD', '--', rel], opts).toString();
      } catch {}
      if (!diff) {
        try {
          const tracked = execFileSync('git', ['ls-files', '--', rel], opts).toString().trim();
          if (!tracked && fs.existsSync(abs)) diff = fs.readFileSync(abs, 'utf8').split('\n').slice(0, 200).map((l) => '+' + l).join('\n');
        } catch {
          diff = '';
        }
      }
      const lines = diff.split('\n');
      return json(res, 200, { path: rel, diff: lines.slice(0, 400).join('\n'), truncated: lines.length > 400 });
    }
    if (p === '/api/file') {
      const rel = url.searchParams.get('path') || '';
      const abs = project.inRoot(rel);
      if (!abs) return json(res, 400, { error: 'bad path' });
      try {
        const st = fs.statSync(abs);
        if (st.size > 2e6) return json(res, 200, { path: rel, text: '(file too large to preview)' });
        const lines = fs.readFileSync(abs, 'utf8').split('\n');
        return json(res, 200, { path: rel, text: lines.slice(0, 160).join('\n'), total: lines.length });
      } catch (e) {
        return json(res, 404, { error: e.message });
      }
    }

    // Generic hook endpoint: any agent can POST {agent, action, path, detail}
    if (p === '/event' && req.method === 'POST') {
      const ev = await readBody(req);
      if (!ev || typeof ev !== 'object') return res.writeHead(400).end();
      if (project && ev.path && path.isAbsolute(ev.path)) ev.path = path.relative(project.root, ev.path).split(path.sep).join('/');
      emit({ type: ev.type || 'agent', ...ev });
      return res.writeHead(204).end();
    }

    let file;
    if (p === '/demo.js') file = path.join(here, 'demo.js');
    else if (p.startsWith('/vendor/three/')) {
      const sub = path.normalize(p.slice('/vendor/three/'.length));
      if (!/^(build|examples[\\/]jsm)[\\/]/.test(sub)) return res.writeHead(404).end();
      file = path.join(THREE_ROOT, sub);
    } else {
      file = path.join(PUBLIC, path.normalize(p === '/' ? 'index.html' : p));
      if (!file.startsWith(PUBLIC)) return res.writeHead(403).end();
    }
    fs.readFile(file, (err, data) => {
      if (err) return res.writeHead(404).end('not found');
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
      res.end(data);
    });
  });

  const actualPort = await listen(server, port);
  return {
    url: `http://localhost:${actualPort}`,
    get meta() {
      return project?.meta || { mode: 'picker' };
    },
    close() {
      project?.close();
      for (const c of clients) c.end();
      server.close();
    },
  };
}

function listen(server, port, tries = 20) {
  return new Promise((resolve, reject) => {
    const attempt = (p, left) => {
      server.once('error', (e) => {
        if (e.code === 'EADDRINUSE' && left > 0) attempt(p + 1, left - 1);
        else reject(e);
      });
      server.listen(p, '127.0.0.1', () => resolve(p));
    };
    attempt(port, tries);
  });
}
