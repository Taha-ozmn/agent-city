// Simulated agent session over the real repo, for trying Agent City
// without Claude Code (and for recording README GIFs / Reels).
const CODE_EXT = /\.(ts|tsx|js|jsx|mjs|py|go|rs|rb|java|kt|swift|c|cc|cpp|h|cs|php|vue|svelte|css|scss|html|sql)$/i;

const pick = (a) => a[Math.floor(Math.random() * a.length)];

const THOUGHTS = [
  'Let me look at how this is wired up…',
  'I see the bug — the cache key ignores the locale.',
  'Planning: refactor, then add tests.',
  'This function is doing too much. Splitting it.',
  'Checking the callers before I change the signature.',
  'Tests are red. Reading the stack trace…',
  'Good, that narrows it down.',
];
const COMMANDS = ['git status', 'npm run build', 'ls -la', 'git diff --stat', 'npm run lint', 'node scripts/check.js'];
const NEW_FILES = ['utils/retry.ts', 'lib/cache.ts', 'hooks/useAgent.ts', 'services/queue.ts', 'tests/cache.test.ts'];

export function startDemo(filesMap, emit, { speed = 1 } = {}) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms / speed));
  let files = [...filesMap.keys()];
  let code = files.filter((f) => CODE_EXT.test(f));
  if (code.length < 8) code = files;
  if (!code.length) code = ['README.md'];
  const dirs = [...new Set(code.map((f) => (f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : '')))];
  let stopped = false;
  let subN = 0;

  const agent = (id, action, extra = {}) => emit({ type: 'agent', agent: id, action, ...extra });
  const tokens = (id) => emit({ type: 'tokens', agent: id, n: 800 + Math.floor(Math.random() * 6000) });

  async function subagent(parent) {
    const id = `sub-${++subN}`;
    emit({ type: 'agent-join', agent: id, name: `Subagent ${subN}`, sub: true, parent });
    await sleep(900);
    const dir = pick(dirs);
    const inDir = code.filter((f) => f.startsWith(dir));
    agent(id, 'search', { path: dir, detail: pick(['TODO', 'export function', 'useEffect', 'class ', 'import ']) });
    await sleep(1800);
    for (let i = 0; i < 4 && !stopped; i++) {
      agent(id, 'read', { path: pick(inDir.length ? inDir : code) });
      tokens(id);
      await sleep(1500 + Math.random() * 900);
    }
    agent(id, 'think', { detail: 'Found 3 call sites. Reporting back.' });
    await sleep(1600);
    emit({ type: 'agent-leave', agent: id });
  }

  async function loop() {
    const main = 'claude-demo';
    emit({ type: 'status', source: 'demo', text: 'Demo session — simulated agent' });
    emit({ type: 'agent-join', agent: main, name: 'Claude', sub: false });
    await sleep(1200);
    let round = 0;
    while (!stopped) {
      round++;
      agent(main, 'plan', { detail: 'Updating the plan' });
      await sleep(1400);
      agent(main, 'think', { detail: pick(THOUGHTS) });
      tokens(main);
      await sleep(1600);
      agent(main, 'search', { path: pick(dirs), detail: pick(['handleRequest', 'TODO', 'cache', 'auth']) });
      await sleep(1700);
      const focus = pick(dirs);
      const local = code.filter((f) => f.startsWith(focus));
      for (let i = 0; i < (round === 1 ? 2 : 3) && !stopped; i++) {
        agent(main, 'read', { path: pick(local.length ? local : code) });
        tokens(main);
        await sleep(1300 + Math.random() * 700);
      }
      if (round % 2 === 1) subagent(main);
      agent(main, 'think', { detail: pick(THOUGHTS) });
      await sleep(1500);
      for (let i = 0; i < 2 && !stopped; i++) {
        const f = pick(local.length ? local : code);
        agent(main, 'edit', { path: f });
        tokens(main);
        await sleep(500);
        emit({ type: 'fs', change: 'change', path: f, lines: (filesMap.get(f) || 50) + Math.floor(Math.random() * 40) });
        await sleep(1300);
      }
      if (round % 2 === 1) {
        const base = pick(dirs);
        const nf = (base ? base + '/' : '') + pick(NEW_FILES).split('/').pop().replace('.', `-${round}.`);
        agent(main, 'write', { path: nf });
        await sleep(600);
        emit({ type: 'fs', change: 'add', path: nf, lines: 60 + Math.floor(Math.random() * 200) });
        code.push(nf);
        await sleep(1500);
      }
      agent(main, 'bash', { detail: pick(COMMANDS) });
      await sleep(1800);
      agent(main, 'test', { detail: 'npm test' });
      await sleep(2200);
      const ok = round % 3 !== 2;
      emit({ type: 'test', agent: main, ok });
      await sleep(ok ? 3500 : 1800);
      if (!ok) {
        agent(main, 'think', { detail: '1 failing test. Fixing the edge case.' });
        await sleep(1500);
      }
    }
  }
  loop();
  return () => {
    stopped = true;
  };
}
