import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const IGNORE_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', '.next', '.nuxt', 'out', 'coverage',
  '.cache', '__pycache__', '.venv', 'venv', 'env', 'target', '.idea', '.vscode',
  '.turbo', '.svelte-kit', '.parcel-cache', '.pytest_cache', '.mypy_cache',
  '.gradle', 'Pods', 'DerivedData', '.expo', '.vercel', '.netlify',
]);

const BINARY_EXT = new Set([
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'ico', 'bmp', 'tiff', 'psd', 'mp4', 'mov',
  'webm', 'mp3', 'wav', 'ogg', 'zip', 'gz', 'tar', 'rar', '7z', 'pdf', 'woff',
  'woff2', 'ttf', 'otf', 'eot', 'exe', 'dll', 'so', 'dylib', 'bin', 'glb', 'gltf',
  'fbx', 'obj', 'blend', 'class', 'jar', 'pyc', 'lock', 'sqlite', 'db',
]);

export const MAX_FILES = 3000;

export function isIgnored(rel) {
  return rel.split(/[\\/]/).some((p) => IGNORE_DIRS.has(p));
}

function gitFiles(root) {
  try {
    const out = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], {
      cwd: root,
      maxBuffer: 512 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const files = out.toString('utf8').split('\0').filter(Boolean);
    return files.length ? files : null;
  } catch {
    return null;
  }
}

function walkFiles(root) {
  const out = [];
  const stack = [''];
  while (stack.length && out.length < MAX_FILES * 4) {
    const rel = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      if (e.name.startsWith('.') && e.name !== '.github') continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (!IGNORE_DIRS.has(e.name)) stack.push(r);
      } else if (e.isFile()) out.push(r);
    }
  }
  return out;
}

export function countLines(abs) {
  try {
    const st = fs.statSync(abs);
    if (!st.isFile()) return null;
    const ext = path.extname(abs).slice(1).toLowerCase();
    if (BINARY_EXT.has(ext)) return Math.max(1, Math.round(st.size / 2000));
    if (st.size > 2 * 1024 * 1024) return Math.round(st.size / 40);
    const buf = fs.readFileSync(abs);
    let n = 1;
    for (let i = 0; i < buf.length; i++) if (buf[i] === 10) n++;
    return n;
  } catch {
    return null;
  }
}

/** Returns { tree, files: Map<relPath, lines>, truncated } */
export function scanRepo(root) {
  let list = (gitFiles(root) || walkFiles(root)).filter((f) => !isIgnored(f));
  list = list.map((f) => f.split(path.sep).join('/'));
  let truncated = false;
  if (list.length > MAX_FILES) {
    truncated = list.length;
    list = list.slice(0, MAX_FILES);
  }
  const files = new Map();
  const tree = { name: path.basename(root), path: '', dir: true, children: [] };
  const dirIndex = new Map([['', tree]]);

  const ensureDir = (rel) => {
    if (dirIndex.has(rel)) return dirIndex.get(rel);
    const parentRel = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
    const parent = ensureDir(parentRel);
    const node = { name: rel.slice(rel.lastIndexOf('/') + 1), path: rel, dir: true, children: [] };
    parent.children.push(node);
    dirIndex.set(rel, node);
    return node;
  };

  for (const rel of list) {
    const lines = countLines(path.join(root, rel));
    if (lines == null) continue;
    files.set(rel, lines);
    const dirRel = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
    ensureDir(dirRel).children.push({
      name: rel.slice(rel.lastIndexOf('/') + 1),
      path: rel,
      lines,
    });
  }
  return { tree, files, truncated };
}
