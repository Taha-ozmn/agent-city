import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

/* ============================================================
   Agent City — your repo as a living 3D city, your agent inside it
   ============================================================ */

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const params = new URLSearchParams(location.search);

/* ---------------- renderer / scene ---------------- */
const canvas = $('#scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;

const scene = new THREE.Scene();
const FOG = new THREE.Color(0x060816);
scene.background = FOG.clone();
const camera = new THREE.PerspectiveCamera(42, innerWidth / innerHeight, 0.1, 3000);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.maxPolarAngle = 1.42;
controls.minDistance = 3;
controls.maxDistance = 900;
controls.autoRotateSpeed = 0.35;

scene.add(new THREE.HemisphereLight(0x9cc0ff, 0x10101e, 1.1));
const sun = new THREE.DirectionalLight(0xffffff, 1.4);
sun.position.set(30, 60, 20);
scene.add(sun);

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.75, 0.5, 0.28);
composer.addPass(bloom);
composer.addPass(new OutputPass());

addEventListener('resize', () => {
  viewOff = viewOff ? viewOff - 0.01 : 0;
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  composer.setSize(innerWidth, innerHeight);
});

/* ---------------- shared uniforms ---------------- */
const MAX_LIGHTS = 8;
const U = {
  uTime: { value: 0 },
  uFogColor: { value: FOG },
  uFogDensity: { value: 0.012 },
  uAgentPos: { value: Array.from({ length: MAX_LIGHTS }, () => new THREE.Vector3()) },
  uAgentCol: { value: Array.from({ length: MAX_LIGHTS }, () => new THREE.Vector3()) },
  uAgentCount: { value: 0 },
};

const GLSL_COMMON = /* glsl */ `
  uniform float uTime; uniform vec3 uFogColor; uniform float uFogDensity;
  uniform vec3 uAgentPos[${MAX_LIGHTS}]; uniform vec3 uAgentCol[${MAX_LIGHTS}]; uniform int uAgentCount;
  float hash(vec3 p){ p = fract(p*0.3183099+.1); p *= 17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
  vec3 agentLight(vec3 pos, vec3 n){
    vec3 acc = vec3(0.0);
    for (int i = 0; i < ${MAX_LIGHTS}; i++) {
      if (i >= uAgentCount) break;
      vec3 d = uAgentPos[i] - pos; float dist = length(d);
      float a = 1.0 / (1.0 + dist*dist*0.45);
      acc += uAgentCol[i] * a * (0.18 + 1.1*max(dot(n, d/dist), 0.0));
    }
    return acc;
  }
  vec3 applyFog(vec3 col){
    float depth = gl_FragCoord.z / gl_FragCoord.w;
    float f = 1.0 - exp(-uFogDensity*uFogDensity*depth*depth);
    return mix(col, uFogColor, clamp(f, 0.0, 1.0));
  }
`;

const buildingMat = new THREE.ShaderMaterial({
  uniforms: U,
  vertexShader: /* glsl */ `
    attribute float aGlow; attribute vec3 aGlowCol; attribute float aSeed;
    varying vec3 vWorld; varying vec3 vN; varying vec3 vCol; varying float vGlow; varying vec3 vGlowCol;
    varying float vSeed; varying float vH; varying vec3 vLocal; varying vec2 vFoot;
    void main(){
      mat4 im = instanceMatrix;
      vec4 w = modelMatrix * im * vec4(position, 1.0);
      vWorld = w.xyz; vN = normalize(mat3(im) * normal);
      vCol = instanceColor; vGlow = aGlow; vGlowCol = aGlowCol; vSeed = aSeed;
      vH = im[1][1]; vFoot = vec2(im[0][0], im[2][2]); vLocal = position;
      gl_Position = projectionMatrix * viewMatrix * w;
    }`,
  fragmentShader: /* glsl */ `
    ${GLSL_COMMON}
    varying vec3 vWorld; varying vec3 vN; varying vec3 vCol; varying float vGlow; varying vec3 vGlowCol;
    varying float vSeed; varying float vH; varying vec3 vLocal; varying vec2 vFoot;
    void main(){
      vec3 n = normalize(vN);
      vec3 base = vCol;
      float hW = vLocal.y * vH;
      float diff = max(dot(n, normalize(vec3(0.4,1.0,0.3))), 0.0)*0.5 + 0.5;
      vec3 col = base * 0.16 * diff * (0.45 + 0.55*clamp(vLocal.y, 0.0, 1.0));
      if (abs(n.y) < 0.5) {
        bool xFace = abs(n.x) > 0.5;
        float u = xFace ? vWorld.z : vWorld.x;
        float side = xFace ? vLocal.z * vFoot.y : vLocal.x * vFoot.x;
        float halfW = xFace ? vFoot.y*0.5 : vFoot.x*0.5;
        vec2 cell = vec2(u / 0.2, hW / 0.27);
        vec2 id = floor(cell); vec2 f = fract(cell);
        float win = step(0.2,f.x)*step(f.x,0.8)*step(0.28,f.y)*step(f.y,0.72);
        win *= step(0.12, halfW - abs(side)) * step(0.2, hW) * step(hW, vH - 0.12);
        float r = hash(vec3(id, vSeed*37.0 + (xFace ? 1.0 : 2.0) + sign(n.x+n.z)));
        float lit = step(0.64, r);
        float flick = 0.8 + 0.2*sin(uTime*0.6 + r*60.0);
        vec3 warm = mix(vec3(1.0,0.86,0.66), base*1.5 + 0.08, 0.35 + 0.5*step(0.86, r));
        col += warm * win * lit * flick * 0.95;
        col += base * win * (1.0 - lit) * 0.06;
        col += vGlowCol * win * vGlow * 3.0;
        float corner = 1.0 - smoothstep(0.0, 0.035, halfW - abs(side));
        col += base * corner * 0.9;
      } else if (n.y > 0.5) {
        vec2 e = (0.5 - abs(vLocal.xz)) * vFoot;
        float edge = 1.0 - smoothstep(0.0, 0.05, min(e.x, e.y));
        col = base*0.12 + base*edge*1.4 + vGlowCol*vGlow*1.2;
      }
      col += vGlowCol * vGlow * 0.35;
      col += agentLight(vWorld, n);
      gl_FragColor = vec4(applyFog(col), 1.0);
    }`,
});

const plateMat = new THREE.ShaderMaterial({
  uniforms: U,
  vertexShader: /* glsl */ `
    attribute float aGlow;
    varying vec3 vWorld; varying vec3 vCol; varying vec3 vLocal; varying vec2 vScale; varying float vGlow; varying vec3 vN; varying float vEdge;
    void main(){
      vEdge = clamp(1.25 - instanceMatrix[3][1] / 0.08 * 0.3, 0.35, 1.0);
      vec4 w = modelMatrix * instanceMatrix * vec4(position,1.0);
      vWorld = w.xyz; vCol = instanceColor; vLocal = position; vGlow = aGlow; vN = normal;
      vScale = vec2(instanceMatrix[0][0], instanceMatrix[2][2]);
      gl_Position = projectionMatrix * viewMatrix * w;
    }`,
  fragmentShader: /* glsl */ `
    ${GLSL_COMMON}
    varying vec3 vWorld; varying vec3 vCol; varying vec3 vLocal; varying vec2 vScale; varying float vGlow; varying vec3 vN; varying float vEdge;
    void main(){
      vec2 e = (0.5 - abs(vLocal.xz)) * vScale;
      float d = min(e.x, e.y);
      float edge = (1.0 - smoothstep(0.0, 0.09, d)) * vEdge;
      float inner = 1.0 - smoothstep(0.0, 0.9, d);
      vec3 col = vCol*0.05 + vCol*edge*(0.9 + vGlow*2.0) + vCol*inner*0.05;
      col += vCol * vGlow * 0.35;
      col += agentLight(vWorld, vec3(0.0,1.0,0.0))*0.5;
      if (vN.y < 0.5) col = vCol*0.25 + vCol*vGlow;
      gl_FragColor = vec4(applyFog(col), 1.0);
    }`,
});

const groundMat = new THREE.ShaderMaterial({
  uniforms: U,
  vertexShader: `varying vec3 vWorld; void main(){ vec4 w = modelMatrix*vec4(position,1.0); vWorld=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
  fragmentShader: /* glsl */ `
    ${GLSL_COMMON}
    varying vec3 vWorld;
    void main(){
      vec2 p = vWorld.xz / 2.0;
      vec2 g = abs(fract(p - 0.5) - 0.5) / fwidth(p);
      float line = 1.0 - min(min(g.x, g.y), 1.0);
      vec3 col = vec3(0.012,0.018,0.045) + vec3(0.12,0.3,0.6)*line*0.18;
      col += agentLight(vWorld, vec3(0.0,1.0,0.0))*0.35;
      gl_FragColor = vec4(applyFog(col), 1.0);
    }`,
});

/* ---------------- colors ---------------- */
const EXT_COLORS = {
  ts: '#3b82f6', tsx: '#38bdf8', js: '#facc15', jsx: '#fde047', mjs: '#facc15', cjs: '#facc15',
  py: '#60a5fa', go: '#22d3ee', rs: '#fb923c', rb: '#ef4444', java: '#f97316', kt: '#a78bfa',
  swift: '#fb7185', c: '#94a3b8', h: '#94a3b8', cpp: '#818cf8', cc: '#818cf8', cs: '#a855f7',
  php: '#8b5cf6', vue: '#4ade80', svelte: '#fb7185', css: '#c084fc', scss: '#f472b6', html: '#fb923c',
  md: '#cbd5e1', mdx: '#cbd5e1', json: '#fbbf24', yml: '#f87171', yaml: '#f87171', toml: '#fca5a5',
  sh: '#a3e635', sql: '#2dd4bf', txt: '#94a3b8', svg: '#f0abfc', lock: '#64748b',
};
const NEON = ['#22d3ee', '#f472b6', '#a3e635', '#c084fc', '#facc15', '#60a5fa', '#fb923c', '#34d399', '#f87171'];
function strHash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
function extColor(name) {
  const ext = name.includes('.') ? name.split('.').pop().toLowerCase() : '';
  return new THREE.Color(EXT_COLORS[ext] || NEON[strHash(ext || name) % NEON.length]);
}
const AGENT_COLORS = ['#ff8a3d', '#22d3ee', '#f472b6', '#a3e635', '#facc15', '#c084fc', '#60a5fa', '#34d399'];
const ACTION_COLOR = {
  read: new THREE.Color('#22d3ee'), edit: new THREE.Color('#ff9a3c'), write: new THREE.Color('#a3e635'),
  search: new THREE.Color('#e879f9'), fail: new THREE.Color('#ff3355'), touch: new THREE.Color('#e2e8f0'),
};

/* ---------------- layout ---------------- */
const FILE_GAP = 0.42, DIR_GAP = 0.7, PAD = 0.65, PLATE_H = 0.08;
const footprint = (l) => 0.72 + Math.min(1, Math.log10(l + 1) / 3.4) * 0.8;
const heightOf = (l) => 0.35 + Math.log2(l + 1) * 0.6;

function layoutNode(n) {
  if (!n.dir) {
    n.w = n.d = footprint(n.lines);
    return;
  }
  n.children.forEach(layoutNode);
  if (!n.children.length) {
    n.w = n.d = 1.2;
    return;
  }
  const kids = [...n.children].sort((a, b) => (b.dir - a.dir) || b.w * b.d - a.w * a.d || a.name.localeCompare(b.name));
  const gap = (k) => (k.dir ? DIR_GAP : FILE_GAP);
  const area = kids.reduce((s, k) => s + (k.w + gap(k)) * (k.d + gap(k)), 0);
  const maxKid = Math.max(...kids.map((k) => k.w + gap(k)));
  // Skyline bottom-left packing at several widths; keep the most compact, squarest result.
  const pack = (W, commit) => {
    let sky = [{ x: 0, y: 0, w: W }];
    let maxW = 0, maxD = 0;
    for (const k of kids) {
      const rw = k.w + gap(k), rd = k.d + gap(k);
      let bx = 0, by = Infinity;
      for (const s of sky) {
        if (s.x + rw > W + 1e-6) break;
        let y = 0;
        for (const t of sky) if (t.x < s.x + rw - 1e-6 && t.x + t.w > s.x + 1e-6) y = Math.max(y, t.y);
        if (y < by - 1e-6) {
          by = y;
          bx = s.x;
        }
      }
      if (by === Infinity) {
        bx = 0;
        by = Math.max(...sky.map((s) => s.y));
      }
      if (commit) {
        k.ox = bx;
        k.oz = by;
      }
      maxW = Math.max(maxW, bx + k.w);
      maxD = Math.max(maxD, by + k.d);
      // update skyline
      const next = [];
      for (const s of sky) {
        const s0 = s.x, s1 = s.x + s.w, a0 = bx, a1 = bx + rw;
        if (s1 <= a0 + 1e-6 || s0 >= a1 - 1e-6) next.push(s);
        else {
          if (s0 < a0) next.push({ x: s0, y: s.y, w: a0 - s0 });
          if (s1 > a1) next.push({ x: a1, y: s.y, w: s1 - a1 });
        }
      }
      next.push({ x: bx, y: by + rd, w: rw });
      next.sort((p, q) => p.x - q.x);
      sky = [];
      for (const s of next) {
        const last = sky[sky.length - 1];
        if (last && Math.abs(last.y - s.y) < 1e-6) last.w += s.w;
        else sky.push({ ...s });
      }
    }
    return [maxW, maxD];
  };
  const finish = (w, d) => finishLayout(n, kids, w, d);
  const orders = [
    (a, b) => b.d - a.d || b.w - a.w,
    (a, b) => b.w * b.d - a.w * a.d,
    (a, b) => b.w - a.w || b.d - a.d,
  ];
  if (n._layout && kids.length >= n._layout.order.length) {
    // Stable re-layout: keep the original order & width so existing buildings stay put.
    const idx = new Map(n._layout.order.map((p, i) => [p, i]));
    kids.sort((a, b) => (idx.get(a.path) ?? 1e9) - (idx.get(b.path) ?? 1e9));
    const [w, d] = pack(Math.max(n._layout.W, maxKid), true);
    return finish(w, d);
  }
  let best = null;
  for (let o = 0; o < orders.length; o++) {
    kids.sort(orders[o]);
    for (let f = 0.8; f <= 1.8; f += 0.1) {
      const W = Math.max(Math.sqrt(area) * f, maxKid);
      const [w, d] = pack(W, false);
      const aspect = Math.max(w, d) / Math.min(w, d);
      const score = w * d * (1 + Math.max(0, aspect - 1.3) * 0.6);
      if (!best || score < best.score) best = { score, W, o };
    }
  }
  kids.sort(orders[best.o]);
  const [w, d] = pack(best.W, true);
  n._layout = { W: best.W, order: kids.map((k) => k.path) };
  return finish(w, d);
}

function finishLayout(n, kids, w, d) {
  const pad = Math.min(PAD, 0.3 + kids.length * 0.02);
  for (const k of kids) {
    k.ox += pad - PAD;
    k.oz += pad - PAD;
  }
  n.w = w + pad * 2;
  n.d = d + pad * 2;
}

function placeNode(n, x0, z0, depth, top) {
  n.x = x0;
  n.z = z0;
  n.depth = depth;
  n.top = top;
  n.cx = x0 + n.w / 2;
  n.cz = z0 + n.d / 2;
  if (n.dir) for (const k of n.children) placeNode(k, x0 + PAD + k.ox, z0 + PAD + k.oz, depth + 1, top || (depth === 0 ? k : null));
}

/* ---------------- city state ---------------- */
let tree = null;
const buildings = new Map(); // path -> state
const dirs = new Map(); // path -> node
let buildingMesh = null, plateMesh = null;
let cityRadius = 20;
let firstBuild = true;
const animating = new Set();
const ground = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), groundMat);
ground.rotation.x = -Math.PI / 2;
scene.add(ground);

const boxGeo = new THREE.BoxGeometry(1, 1, 1);
boxGeo.translate(0, 0.5, 0);
const tmpM = new THREE.Matrix4();

function rebuildCity() {
  layoutNode(tree);
  placeNode(tree, -tree.w / 2, -tree.d / 2, 0, null);
  cityRadius = Math.max(tree.w, tree.d) / 2;
  U.uFogDensity.value = 0.75 / (cityRadius * 2.4 + 30);
  ground.scale.set(cityRadius * 14 + 200, cityRadius * 14 + 200, 1);

  const fileNodes = [], dirNodes = [];
  dirs.clear();
  (function walk(n) {
    if (n.dir) {
      dirNodes.push(n);
      dirs.set(n.path, n);
      n.children.forEach(walk);
    } else fileNodes.push(n);
  })(tree);

  // --- plates (districts) ---
  if (plateMesh) {
    scene.remove(plateMesh);
    plateMesh.dispose();
  }
  plateMesh = new THREE.InstancedMesh(boxGeo, plateMat, Math.max(1, dirNodes.length));
  plateMesh.geometry = boxGeo.clone();
  const pGlow = new THREE.InstancedBufferAttribute(new Float32Array(dirNodes.length || 1), 1);
  plateMesh.geometry.setAttribute('aGlow', pGlow);
  dirNodes.forEach((n, i) => {
    if (n.depth === 0) tmpM.makeScale(0.0001, 0.0001, 0.0001).setPosition(0, -1, 0);
    else tmpM.makeScale(n.w, PLATE_H, n.d).setPosition(n.cx, n.depth * PLATE_H, n.cz);
    plateMesh.setMatrixAt(i, tmpM);
    const top = n.depth === 0 ? null : n.depth === 1 ? n : n.top;
    const c = n.depth === 0 ? new THREE.Color('#3b5bdb') : new THREE.Color(NEON[strHash(top.path) % NEON.length]);
    plateMesh.setColorAt(i, c.multiplyScalar(n.depth === 0 ? 0.5 : 0.85 - Math.min(0.4, (n.depth - 1) * 0.15)));
    n.plateIndex = i;
    n.glow = n.glow || 0;
  });
  plateMesh.count = dirNodes.length;
  scene.add(plateMesh);

  // --- buildings ---
  if (buildingMesh) {
    scene.remove(buildingMesh);
    buildingMesh.geometry.dispose();
    buildingMesh.dispose();
  }
  const N = Math.max(1, fileNodes.length);
  buildingMesh = new THREE.InstancedMesh(boxGeo.clone(), buildingMat, N);
  buildingMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const aGlow = new THREE.InstancedBufferAttribute(new Float32Array(N), 1).setUsage(THREE.DynamicDrawUsage);
  const aGlowCol = new THREE.InstancedBufferAttribute(new Float32Array(N * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const aSeed = new THREE.InstancedBufferAttribute(new Float32Array(N), 1);
  buildingMesh.geometry.setAttribute('aGlow', aGlow);
  buildingMesh.geometry.setAttribute('aGlowCol', aGlowCol);
  buildingMesh.geometry.setAttribute('aSeed', aSeed);

  const seen = new Set();
  fileNodes.forEach((n, i) => {
    seen.add(n.path);
    const tx = n.cx, tz = n.cz, ty = (n.depth) * PLATE_H, th = heightOf(n.lines);
    let b = buildings.get(n.path);
    if (!b) {
      b = { path: n.path, glow: 0, glowCol: new THREE.Color(), x: tx, z: tz, y: ty, h: 0, w: n.w, d: n.d, delay: 0 };
      if (firstBuild) b.delay = Math.hypot(tx, tz) * 0.035 + Math.random() * 0.35;
      else {
        b.glow = 1.2;
        b.glowCol.copy(ACTION_COLOR.write);
      }
      buildings.set(n.path, b);
    }
    Object.assign(b, { i, node: n, tx, tz, ty, th, tw: n.w, td: n.d, color: extColor(n.name) });
    buildingMesh.setColorAt(i, b.color);
    aSeed.array[i] = (strHash(n.path) % 1000) / 1000;
    animating.add(b);
  });
  for (const [p, b] of buildings) if (!seen.has(p)) {
    buildings.delete(p);
    animating.delete(b);
  }
  buildingMesh.count = fileNodes.length;
  scene.add(buildingMesh);
  for (const b of animating) writeBuilding(b);

  terminal.place(tree);
  rebuildLabels(dirNodes);
  $('#count').textContent = fileNodes.length.toLocaleString();
  if (firstBuild) introCamera();
  firstBuild = false;
}

function writeBuilding(b) {
  if (!buildingMesh || b.i == null) return;
  tmpM.makeScale(b.w, Math.max(0.001, b.h), b.d).setPosition(b.x, b.y, b.z);
  buildingMesh.setMatrixAt(b.i, tmpM);
  const g = buildingMesh.geometry.attributes;
  g.aGlow.array[b.i] = b.glow;
  g.aGlowCol.array[b.i * 3] = b.glowCol.r;
  g.aGlowCol.array[b.i * 3 + 1] = b.glowCol.g;
  g.aGlowCol.array[b.i * 3 + 2] = b.glowCol.b;
}

function updateBuildings(dt) {
  if (!buildingMesh) return;
  let dirty = false;
  const k = 1 - Math.exp(-dt * 7);
  for (const b of animating) {
    if (b.delay > 0) {
      b.delay -= dt;
      continue;
    }
    b.x += (b.tx - b.x) * k;
    b.z += (b.tz - b.z) * k;
    b.y += (b.ty - b.y) * k;
    b.w += (b.tw - b.w) * k;
    b.d += (b.td - b.d) * k;
    // springy height
    b.hv = (b.hv || 0) + (b.th - b.h) * dt * 60;
    b.hv *= Math.exp(-dt * 9);
    b.h += b.hv * dt;
    b.glow *= Math.exp(-dt * 1.1);
    if (b.glow < 0.002) b.glow = 0;
    writeBuilding(b);
    dirty = true;
    const settled = Math.abs(b.tx - b.x) + Math.abs(b.tz - b.z) + Math.abs(b.th - b.h) + Math.abs(b.hv) + Math.abs(b.tw - b.w) < 0.002;
    if (settled && b.glow === 0) {
      b.h = b.th;
      writeBuilding(b);
      animating.delete(b);
    }
  }
  if (dirty) {
    buildingMesh.instanceMatrix.needsUpdate = true;
    buildingMesh.geometry.attributes.aGlow.needsUpdate = true;
    buildingMesh.geometry.attributes.aGlowCol.needsUpdate = true;
  }
  // plate glow
  if (plateMesh) {
    const a = plateMesh.geometry.attributes.aGlow;
    let pd = false;
    for (const n of dirs.values()) {
      if (n.glow > 0) {
        n.glow *= Math.exp(-dt * 1.4);
        if (n.glow < 0.003) n.glow = 0;
        a.array[n.plateIndex] = n.glow;
        pd = true;
      }
    }
    if (pd) a.needsUpdate = true;
  }
}

function glowBuilding(path, color, amount = 1) {
  const b = buildings.get(path);
  if (!b) return;
  b.glow = Math.max(b.glow, amount);
  b.glowCol.copy(color);
  animating.add(b);
}

/* tree mutation for live fs events */
function addFile(path, lines) {
  if (buildings.has(path)) return;
  const parts = path.split('/');
  let node = tree;
  for (let i = 0; i < parts.length - 1; i++) {
    const p = parts.slice(0, i + 1).join('/');
    let next = node.children.find((c) => c.dir && c.path === p);
    if (!next) {
      next = { name: parts[i], path: p, dir: true, children: [] };
      node.children.push(next);
    }
    node = next;
  }
  if (!node.children.some((c) => c.path === path)) node.children.push({ name: parts.at(-1), path, lines });
  scheduleRebuild();
}
function removeFile(path) {
  (function walk(n) {
    if (!n.dir) return;
    n.children = n.children.filter((c) => c.path !== path);
    n.children.forEach(walk);
    n.children = n.children.filter((c) => !c.dir || c.children.length);
  })(tree);
  scheduleRebuild();
}
let rebuildTimer = null;
function scheduleRebuild() {
  clearTimeout(rebuildTimer);
  rebuildTimer = setTimeout(rebuildCity, 250);
}

/* ---------------- labels ---------------- */
const labelsEl = $('#labels');
let districtLabels = [];
function rebuildLabels(dirNodes) {
  districtLabels.forEach((l) => l.el.remove());
  let cands = dirNodes.filter((n) => n.depth === 1);
  if (cands.length < 4) cands = cands.concat(dirNodes.filter((n) => n.depth === 2));
  const rootArea = tree.w * tree.d;
  cands = cands.sort((a, b) => b.w * b.d - a.w * a.d).filter((n, i) => i < 5 || n.w * n.d > rootArea * 0.012).slice(0, 24);
  districtLabels = cands.map((n) => {
    const el = document.createElement('div');
    el.className = 'district';
    el.textContent = n.name;
    labelsEl.appendChild(el);
    return { el, pos: new THREE.Vector3(n.cx, n.depth * PLATE_H + 0.2, n.z + n.d + 0.15), size: n.w };
  });
}
const _v = new THREE.Vector3();
function project(pos, el, dy = 0) {
  _v.copy(pos).project(camera);
  if (_v.z > 1 || _v.z < -1) {
    el.style.opacity = 0;
    return false;
  }
  const x = (_v.x * 0.5 + 0.5) * innerWidth;
  const y = (-_v.y * 0.5 + 0.5) * innerHeight + dy;
  el.style.transform = `translate(-50%, -100%) translate(${x}px, ${y}px)`;
  return true;
}
function updateLabels() {
  for (const l of districtLabels) {
    if (!project(l.pos, l.el, 18)) continue;
    const d = camera.position.distanceTo(l.pos);
    l.el.style.opacity = clamp(1.6 - d / (cityRadius * 3.2 + 20), 0, 0.9);
  }
}

/* ---------------- particles ---------------- */
const dotTex = (() => {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.3, 'rgba(255,255,255,.6)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
})();
const bursts = [];
function burst(origin, { count = 80, colors = ['#fff'], speed = 6, life = 1.8, gravity = 5, size = 0.45, spread = 1 } = {}) {
  const pos = new Float32Array(count * 3), col = new Float32Array(count * 3), vel = [];
  const cols = colors.map((c) => new THREE.Color(c).multiplyScalar(2.2));
  for (let i = 0; i < count; i++) {
    pos.set([origin.x, origin.y, origin.z], i * 3);
    const v = new THREE.Vector3().randomDirection().multiplyScalar(speed * rand(0.55, 1));
    v.y = v.y * spread + (spread < 1 ? speed * 0.6 : 0);
    vel.push(v);
    const c = cols[i % cols.length];
    col.set([c.r, c.g, c.b], i * 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const mat = new THREE.PointsMaterial({ size, map: dotTex, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  const pts = new THREE.Points(geo, mat);
  scene.add(pts);
  bursts.push({ pts, vel, age: 0, life, gravity });
}
function updateBursts(dt) {
  for (let j = bursts.length - 1; j >= 0; j--) {
    const b = bursts[j];
    b.age += dt;
    const p = b.pts.geometry.attributes.position;
    for (let i = 0; i < b.vel.length; i++) {
      const v = b.vel[i];
      v.y -= b.gravity * dt;
      v.multiplyScalar(Math.exp(-dt * 0.9));
      p.array[i * 3] += v.x * dt;
      p.array[i * 3 + 1] += v.y * dt;
      p.array[i * 3 + 2] += v.z * dt;
    }
    p.needsUpdate = true;
    b.pts.material.opacity = Math.pow(1 - b.age / b.life, 1.5);
    if (b.age >= b.life) {
      scene.remove(b.pts);
      b.pts.geometry.dispose();
      b.pts.material.dispose();
      bursts.splice(j, 1);
    }
  }
}
function fireworks(n = 7) {
  const pal = [['#f472b6', '#fde047'], ['#22d3ee', '#a78bfa'], ['#a3e635', '#fff'], ['#fb923c', '#facc15'], ['#60a5fa', '#f0abfc']];
  for (let i = 0; i < n; i++) {
    setTimeout(() => {
      const o = new THREE.Vector3(rand(-cityRadius, cityRadius) * 0.8, rand(9, 15) + cityRadius * 0.25, rand(-cityRadius, cityRadius) * 0.8);
      burst(o, { count: 140, colors: pal[i % pal.length], speed: rand(5, 8), life: 2.2, gravity: 3.2, size: 0.55 });
    }, i * 260 + rand(0, 150));
  }
}

/* scan rings (read) & radar pings (search) */
const rings = [];
const ringGeo = new THREE.RingGeometry(0.46, 0.5, 4, 1, Math.PI / 4);
ringGeo.rotateX(-Math.PI / 2);
const discGeo = new THREE.RingGeometry(0.9, 1, 64);
discGeo.rotateX(-Math.PI / 2);
function addRing(kind, b, color) {
  const mat = new THREE.MeshBasicMaterial({ color: color.clone().multiplyScalar(2.5), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
  const m = new THREE.Mesh(kind === 'scan' ? ringGeo : discGeo, mat);
  scene.add(m);
  rings.push({ m, kind, b, age: 0, life: kind === 'scan' ? 1.6 : 1.4 });
}
function updateRings(dt) {
  for (let i = rings.length - 1; i >= 0; i--) {
    const r = rings[i];
    r.age += dt;
    const t = r.age / r.life;
    if (r.kind === 'scan') {
      const b = r.b;
      const s = 1.38;
      r.m.scale.set(b.w * s, 1, b.d * s);
      const tt = (t * 2) % 1;
      r.m.position.set(b.x, b.y + b.h * (1 - tt), b.z);
      r.m.material.opacity = Math.sin(Math.PI * Math.min(1, t * 1.1));
    } else if (r.kind === 'ping') {
      const n = r.b;
      const R = Math.max(n.w, n.d) * 0.75 * (0.15 + t);
      r.m.scale.set(R, 1, R);
      r.m.position.set(n.cx, n.depth * PLATE_H + 0.12, n.cz);
      r.m.material.opacity = 1 - t;
    }
    if (r.age >= r.life) {
      scene.remove(r.m);
      r.m.material.dispose();
      rings.splice(i, 1);
    }
  }
}

/* ---------------- terminal tower ---------------- */
const terminal = (() => {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(1.6, 5.5, 1.6), new THREE.MeshStandardMaterial({ color: 0x0b1020, roughness: 0.4, metalness: 0.6 }));
  body.position.y = 2.75;
  g.add(body);
  const edgeMat = new THREE.LineBasicMaterial({ color: new THREE.Color('#34d399').multiplyScalar(2) });
  const edges = new THREE.LineSegments(new THREE.EdgesGeometry(body.geometry), edgeMat);
  edges.position.copy(body.position);
  g.add(edges);
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 320;
  const ctx = c.getContext('2d');
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const screenMat = new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(1.4, 1.4, 1.4) });
  const screens = [];
  for (let s = 0; s < 4; s++) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1.36, 1.7), screenMat);
    m.rotation.y = (s * Math.PI) / 2;
    m.position.set(Math.sin(m.rotation.y) * 0.81, 3.9, Math.cos(m.rotation.y) * 0.81);
    g.add(m);
    screens.push(m);
  }
  const pad = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 2.6, 0.12, 48), new THREE.MeshStandardMaterial({ color: 0x0a1222, emissive: new THREE.Color('#34d399'), emissiveIntensity: 0.15 }));
  pad.position.y = 0.06;
  g.add(pad);
  scene.add(g);
  const lines = ['agent-city v0.1', '', '$ waiting for', '  commands…'];
  let flash = 0, flashCol = new THREE.Color('#34d399');
  function draw() {
    ctx.fillStyle = '#020a08';
    ctx.fillRect(0, 0, 256, 320);
    ctx.fillStyle = 'rgba(52,211,153,.08)';
    for (let y = 0; y < 320; y += 4) ctx.fillRect(0, y, 256, 1);
    ctx.font = 'bold 20px ui-monospace, Menlo, Consolas, monospace';
    ctx.fillStyle = '#34d399';
    ctx.fillText('TERMINAL', 16, 34);
    ctx.fillRect(16, 44, 224, 2);
    ctx.font = '17px ui-monospace, Menlo, Consolas, monospace';
    lines.slice(-12).forEach((l, i) => {
      ctx.fillStyle = l.startsWith('✓') ? '#a3e635' : l.startsWith('✗') ? '#ff4d6d' : l.startsWith('$') ? '#e6fff5' : '#34d399';
      ctx.fillText(l, 16, 74 + i * 21);
    });
    tex.needsUpdate = true;
  }
  draw();
  return {
    group: g,
    top: new THREE.Vector3(),
    place(t) {
      g.position.set(t.w / 2 + 4.5, 0, 0);
      this.top.set(g.position.x, 5.5, g.position.z);
    },
    print(cmd) {
      const wrapped = ('$ ' + cmd).match(/.{1,22}/g) || [];
      lines.push(...wrapped.slice(0, 3));
      draw();
      flash = 1;
      flashCol.set('#34d399');
    },
    result(ok) {
      lines.push(ok ? '✓ passed' : '✗ failed', '');
      draw();
      flash = 1.5;
      flashCol.set(ok ? '#a3e635' : '#ff3355');
    },
    update(dt) {
      flash *= Math.exp(-dt * 2);
      edgeMat.color.copy(flashCol).multiplyScalar(1.5 + flash * 4);
      pad.material.emissive.copy(flashCol);
      pad.material.emissiveIntensity = 0.15 + flash * 0.8;
      screenMat.color.setScalar(1.3 + flash * 1.5);
    },
  };
})();

/* ---------------- agents ---------------- */
const agents = new Map();
let activeAgent = null;
let lastActionAt = 0;
const VERBS = { read: 'reads', edit: 'edits', write: 'creates', bash: 'runs', test: 'tests', search: 'searches', think: 'thinks', spawn: 'spawns', web: 'browses', plan: 'plans', tool: 'uses', fail: 'hit an error in', touch: 'changed' };

function makeBot(color) {
  const c = new THREE.Color(color);
  const g = new THREE.Group();
  const shell = new THREE.MeshStandardMaterial({ color: 0xe8eeff, roughness: 0.3, metalness: 0.25, emissive: c, emissiveIntensity: 0.25 });
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.2, 6, 16), shell);
  body.position.y = 0.36;
  g.add(body);
  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.12, 0.08), new THREE.MeshBasicMaterial({ color: 0x050814 }));
  visor.position.set(0, 0.45, 0.165);
  g.add(visor);
  const eyeMat = new THREE.MeshBasicMaterial({ color: c.clone().multiplyScalar(4) });
  for (const s of [-1, 1]) {
    const e = new THREE.Mesh(new THREE.SphereGeometry(0.032, 10, 8), eyeMat);
    e.position.set(0.065 * s, 0.45, 0.21);
    g.add(e);
  }
  const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.16), shell);
  ant.position.y = 0.66;
  g.add(ant);
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.05, 12, 10), eyeMat);
  bulb.position.y = 0.76;
  g.add(bulb);
  const halo = new THREE.Mesh(new THREE.RingGeometry(0.24, 0.31, 32), new THREE.MeshBasicMaterial({ color: c.clone().multiplyScalar(3), transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }));
  halo.rotation.x = -Math.PI / 2;
  halo.position.y = 0.02;
  g.add(halo);
  g.userData = { body, halo, bulb };
  g.scale.setScalar(1.35);
  return g;
}

class Agent {
  constructor(id, name, sub, color) {
    this.id = id;
    this.name = name;
    this.sub = sub;
    this.color = new THREE.Color(color);
    this.colorHex = color;
    this.obj = makeBot(color);
    scene.add(this.obj);
    this.pos = new THREE.Vector3(0, 0.5, 0);
    this.queue = [];
    this.hop = null;
    this.dwell = 0;
    this.spawnT = 0;
    this.leaving = false;
    this.el = document.createElement('div');
    this.el.className = 'bubble';
    this.el.style.setProperty('--c', color);
    labelsEl.appendChild(this.el);
    this.say('joined the city');
  }
  say(text) {
    this.el.innerHTML = `<span class="n">${esc(this.name)}</span>${esc(text)}`;
  }
  enqueue(ev) {
    this.queue.push(ev);
    while (this.queue.length > 6) {
      const i = this.queue.findIndex((e) => e.action !== 'test-result');
      if (i < 0) break;
      this.queue.splice(i, 1);
    }
  }
  hopTo(target, onArrive) {
    const from = this.pos.clone();
    const dist = from.distanceTo(target);
    if (dist < 0.05) {
      onArrive?.();
      return;
    }
    const fast = this.queue.length > 2 ? 0.5 : this.queue.length > 0 ? 0.7 : 1;
    const dur = clamp(0.38 + dist * 0.045, 0.4, 1.5) * fast;
    const apex = Math.max(from.y, target.y) + 0.9 + Math.min(dist * 0.18, 6);
    this.hop = { from, to: target.clone(), t: 0, dur, apex, onArrive };
    const dx = target.x - from.x, dz = target.z - from.z;
    if (Math.abs(dx) + Math.abs(dz) > 0.01) this.yaw = Math.atan2(dx, dz);
  }
  update(dt, t) {
    const o = this.obj;
    const ud = o.userData;
    this.spawnT = Math.min(1, this.spawnT + dt * 2.5);
    if (this.hop) {
      const h = this.hop;
      h.t += dt / h.dur;
      const k = Math.min(1, h.t);
      const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      this.pos.lerpVectors(h.from, h.to, e);
      const mid = (h.from.y + h.to.y) / 2;
      this.pos.y += (h.apex - mid) * 4 * k * (1 - k);
      ud.body.scale.set(0.9, 1.15, 0.9);
      if (k >= 1) {
        this.hop = null;
        ud.body.scale.set(1.25, 0.7, 1.25);
        burst(this.pos.clone().add(new THREE.Vector3(0, 0.05, 0)), { count: 14, colors: [this.colorHex], speed: 2, life: 0.5, gravity: 2, size: 0.2, spread: 0.3 });
        h.onArrive?.();
      }
    } else {
      this.dwell -= dt;
      ud.body.scale.lerp(new THREE.Vector3(1, 1, 1), 1 - Math.exp(-dt * 10));
      if (this.dwell <= 0 && this.queue.length) this.next();
    }
    const bob = this.hop ? 0 : Math.sin(t * 4 + this.id.length) * 0.03;
    const work = this.working > 0 ? Math.abs(Math.sin(t * 16)) * 0.08 : 0;
    this.working = Math.max(0, (this.working || 0) - dt);
    o.position.set(this.pos.x, this.pos.y + bob + work, this.pos.z);
    if (this.yaw != null) o.rotation.y += (((this.yaw - o.rotation.y + Math.PI * 3) % (Math.PI * 2)) - Math.PI) * (1 - Math.exp(-dt * 10));
    const s = botScale() * (this.leaving ? Math.max(0, 1 - this.leaveT) : 1 - Math.pow(1 - this.spawnT, 3));
    o.scale.setScalar(Math.max(0.001, s));
    ud.halo.rotation.z += dt * 2;
    ud.halo.material.opacity = 0.5 + 0.4 * Math.sin(t * 5);
    if (this.leaving) {
      this.leaveT += dt * 1.5;
      if (this.leaveT >= 1) this.destroy();
    }
    const vis = project(o.position.clone().add(new THREE.Vector3(0, 1.08 * botScale(), 0)), this.el, 0);
    if (vis) this.el.style.opacity = this.leaving ? 0 : 1;
  }
  targetFor(ev) {
    if (ev.action === 'bash' || ev.action === 'test') return terminal.top.clone().add(new THREE.Vector3(rand(-0.3, 0.3), 0, rand(-0.3, 0.3)));
    if (ev.path) {
      const b = buildings.get(ev.path);
      if (b) return new THREE.Vector3(b.tx, b.ty + b.th, b.tz);
      let p = ev.path;
      while (p) {
        const d = dirs.get(p);
        if (d) return new THREE.Vector3(d.cx + rand(-0.4, 0.4), d.depth * PLATE_H + PLATE_H, d.cz + rand(-0.4, 0.4));
        p = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '';
      }
    }
    return null;
  }
  next() {
    const ev = this.queue.shift();
    const target = this.targetFor(ev);
    const go = () => this.perform(ev);
    if (target) this.hopTo(target, go);
    else go();
    this.dwell = (ev.action === 'think' ? 1.2 : ev.action === 'test-result' ? 1.6 : 0.7) * (this.queue.length ? 0.4 : 1);
  }
  perform(ev) {
    const b = ev.path ? buildings.get(ev.path) : null;
    this.working = 0.6;
    switch (ev.action) {
      case 'read':
        if (b) {
          glowBuilding(ev.path, ACTION_COLOR.read, 0.7);
          addRing('scan', b, ACTION_COLOR.read);
        }
        this.say(`reading ${short(ev.path)}`);
        break;
      case 'edit':
      case 'write':
        if (b) {
          glowBuilding(ev.path, ACTION_COLOR[ev.action], 1.3);
          b.hv = (b.hv || 0) + 6;
          animating.add(b);
          burst(new THREE.Vector3(b.tx, b.ty + b.th + 0.1, b.tz), { count: 40, colors: [ev.action === 'edit' ? '#ffb347' : '#bef264', '#fff'], speed: 3.2, life: 0.9, gravity: 6, size: 0.28, spread: 0.6 });
        }
        this.say(`${ev.action === 'edit' ? 'editing' : 'creating'} ${short(ev.path)}`);
        this.working = 1.2;
        break;
      case 'search': {
        const d = dirs.get(ev.path || '') || tree;
        d.glow = 1;
        addRing('ping', d, ACTION_COLOR.search);
        this.say(`searching ${ev.detail ? `“${ev.detail}”` : short(ev.path) || 'the codebase'}`);
        break;
      }
      case 'bash':
      case 'test':
        terminal.print(ev.detail || (ev.action === 'test' ? 'npm test' : 'command'));
        this.say(`${ev.action === 'test' ? '🧪' : '$'} ${ev.detail || ''}`);
        break;
      case 'think':
        this.say(`💭 ${ev.detail || '…'}`);
        break;
      case 'plan':
        this.say('📋 updating the plan');
        break;
      case 'spawn':
        this.say(`🧬 spawning a subagent: ${ev.detail || ''}`);
        burst(this.pos.clone().add(new THREE.Vector3(0, 0.8, 0)), { count: 50, colors: [this.colorHex, '#fff'], speed: 3, life: 1, gravity: 1, size: 0.3 });
        break;
      case 'web':
        this.say(`🌐 ${ev.detail || 'browsing the web'}`);
        beam(this);
        break;
      case 'test-result':
        testResult(this, ev.ok);
        this.working = 0;
        break;
      case 'fail':
        if (b) glowBuilding(ev.path, ACTION_COLOR.fail, 1.6);
        this.say(`⚠ error in ${short(ev.path)}`);
        break;
      case 'touch':
        if (b) glowBuilding(ev.path, ACTION_COLOR.touch, 0.8);
        this.say(`changed ${short(ev.path)}`);
        break;
      default:
        this.say(`🔧 ${ev.detail || ev.action}`);
    }
  }
  leave() {
    this.leaving = true;
    this.leaveT = 0;
    burst(this.pos.clone().add(new THREE.Vector3(0, 0.5, 0)), { count: 60, colors: [this.colorHex, '#fff'], speed: 3, life: 1, gravity: 0.5, size: 0.3 });
  }
  destroy() {
    scene.remove(this.obj);
    this.el.remove();
    agents.delete(this.id);
    if (activeAgent === this) activeAgent = [...agents.values()].at(-1) || null;
  }
}
const botScale = () => 1.35 * clamp(cityRadius / 16, 1, 2.4);
const short = (p) => (p ? (p.length > 42 ? '…' + p.slice(-41) : p) : '');

function beam(agent) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.18, 30, 12, 1, true), new THREE.MeshBasicMaterial({ color: agent.color.clone().multiplyScalar(2.5), transparent: true, opacity: 0.8, depthWrite: false, blending: THREE.AdditiveBlending }));
  m.position.copy(agent.pos).add(new THREE.Vector3(0, 15.5, 0));
  scene.add(m);
  rings.push({ m, kind: 'beam', age: 0, life: 1.4, b: null });
}

function testResult(a, ok) {
  terminal.result(ok);
  if (ok) {
    celebrateUntil = performance.now() + 5000;
    fireworks(8);
    banner('✓ TESTS PASSED', '#a3e635');
    a?.say('🎉 all tests passed');
  } else {
    banner('✗ TESTS FAILED', '#ff3355');
    for (const [p, t] of recentAgentPaths) if (Date.now() - t < 20000) glowBuilding(p, ACTION_COLOR.fail, 1.2);
    a?.say('😬 tests failed');
  }
}

function getAgent(id, name, sub = false, parent) {
  let a = agents.get(id);
  if (!a) {
    a = new Agent(id, name || id, sub, AGENT_COLORS[agents.size % AGENT_COLORS.length]);
    const p = parent && agents.get(parent);
    if (p) a.pos.copy(p.pos);
    else if (tree) a.pos.set(0, PLATE_H, tree.d / 2 + 1.5);
    agents.set(id, a);
    document.body.classList.add('has-agent');
  }
  return a;
}

/* ---------------- HUD ---------------- */
const stats = { read: 0, edit: 0, cmd: 0, tok: 0, start: 0 };
function bump(id, v) {
  const el = $(id);
  el.textContent = v;
  el.classList.remove('bump');
  void el.offsetWidth;
  el.classList.add('bump');
}
const fmt = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : String(n));
function feed(agent, ev) {
  const ul = $('#feed');
  const li = document.createElement('li');
  const what = ev.path ? `<b>${esc(short(ev.path))}</b>` : `<b>${esc(ev.detail || '')}</b>`;
  li.innerHTML = `<span class="who" style="color:${agent.colorHex}">${esc(agent.name)}</span><span class="what">${VERBS[ev.action] || ev.action} ${what}</span>`;
  ul.prepend(li);
  while (ul.children.length > 6) ul.lastChild.remove();
}
let bannerTimer;
function banner(text, color) {
  const el = $('#banner');
  el.textContent = text;
  el.style.color = color;
  el.classList.add('show');
  clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

/* ---------------- events ---------------- */
const recentAgentPaths = new Map(); // path -> time
function onEvent(ev) {
  if (ev.type === 'reload') return setTimeout(() => location.reload(), 150);
  if (!tree) return;
  switch (ev.type) {
    case 'agent-join':
      getAgent(ev.agent, ev.name, ev.sub, ev.parent);
      break;
    case 'agent-leave':
      agents.get(ev.agent)?.leave();
      break;
    case 'agent': {
      const a = getAgent(ev.agent, ev.name);
      a.enqueue(ev);
      activeAgent = a;
      lastActionAt = performance.now();
      if (!stats.start) stats.start = Date.now();
      if (ev.path) recentAgentPaths.set(ev.path, Date.now());
      if (ev.action === 'read') bump('#s-read', ++stats.read);
      if (ev.action === 'edit' || ev.action === 'write') bump('#s-edit', ++stats.edit);
      if (ev.action === 'bash' || ev.action === 'test') bump('#s-cmd', ++stats.cmd);
      if (ev.action !== 'think') feed(a, ev);
      break;
    }
    case 'tokens':
      stats.tok += ev.n;
      $('#s-tok').textContent = fmt(stats.tok);
      break;
    case 'test': {
      const a = agents.get(ev.agent);
      if (a) a.enqueue({ action: 'test-result', ok: ev.ok });
      else testResult(null, ev.ok);
      break;
    }
    case 'fail': {
      const a = agents.get(ev.agent);
      a?.enqueue({ action: 'fail', path: ev.path });
      break;
    }
    case 'fs': {
      if (ev.change === 'add') addFile(ev.path, ev.lines);
      else if (ev.change === 'unlink') removeFile(ev.path);
      else {
        const b = buildings.get(ev.path);
        if (b) {
          b.node.lines = ev.lines;
          b.th = heightOf(ev.lines);
          glowBuilding(ev.path, ACTION_COLOR.edit, 0.6);
        }
      }
      // Changes not explained by a known agent → someone else (you, Cursor, Codex…)
      const t = recentAgentPaths.get(ev.path);
      if (!t || Date.now() - t > 6000) {
        const g = getAgent('ghost', 'Someone');
        g.enqueue({ action: ev.change === 'unlink' ? 'touch' : ev.change === 'add' ? 'write' : 'edit', path: ev.path });
        feed(g, { action: ev.change === 'add' ? 'write' : 'edit', path: ev.path });
        activeAgent = activeAgent || g;
      }
      break;
    }
    case 'status':
      setStatus(ev.source === 'demo' ? 'demo' : 'live', ev.text);
      break;
    case 'chat':
      addMsg(ev);
      break;
    case 'claude-state':
      setClaudeState(ev);
      break;
  }
}

function setStatus(kind, text) {
  const s = $('#status');
  s.className = `status ${kind}`;
  s.querySelector('span').textContent = text || kind;
}

/* ---------------- camera ---------------- */
let mode = 'orbit'; // orbit | follow | cinematic
let lastInteract = performance.now();
let intro = null;
controls.addEventListener('start', () => {
  lastInteract = performance.now();
  intro = null;
  if (mode === 'cinematic') setMode('orbit');
});
function homeView() {
  const r = cityRadius + 4;
  const wide = camera.aspect < 1 ? 1.5 : 1;
  return { pos: new THREE.Vector3(r * 0.8 * wide, (r * 0.9 + 5) * wide, (r * 1.3 + 6) * wide), target: new THREE.Vector3(r * 0.08, 0, 0) };
}
function introCamera() {
  const h = homeView();
  camera.position.set(h.pos.x * 0.2, h.pos.y * 3.2, h.pos.z * 0.35);
  controls.target.copy(h.target);
  intro = { from: camera.position.clone(), to: h.pos, t: 0 };
}
function setMode(m) {
  mode = m;
  document.body.classList.toggle('cinematic', m === 'cinematic');
  controls.enabled = m !== 'cinematic';
}
addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.target.closest && e.target.closest('input, textarea, select')) return;
  const k = e.key.toLowerCase();
  if (k === 'k') toggleConsole();
  if (k === '/' || k === 'enter') {
    e.preventDefault();
    toggleConsole(true);
    $('#c-input').focus();
  }
  if (k === 'escape') selectBuilding(null);
  if (k === 'c') setMode(mode === 'cinematic' ? 'orbit' : 'cinematic');
  if (k === 'f') setMode(mode === 'follow' ? 'orbit' : 'follow');
  if (k === 'h') document.body.classList.toggle('hide-ui');
  if (k === 'r') {
    setMode('orbit');
    const h = homeView();
    intro = { from: camera.position.clone(), to: h.pos, t: 0 };
    controls.target.copy(h.target);
  }
});
if (params.has('cinematic')) setMode('cinematic');
if (params.has('clean')) document.body.classList.add('hide-ui');

let cineAngle = 0.6;
let celebrateUntil = 0;
const camTarget = new THREE.Vector3();
let camFly = null;
function flyTo(path) {
  const b = buildings.get(path);
  const d = !b && dirs.get(path);
  if (!b && !d) return;
  const tt = b ? new THREE.Vector3(b.tx, b.ty + b.th * 0.45, b.tz) : new THREE.Vector3(d.cx, 0, d.cz);
  const span = b ? b.th : Math.max(d.w, d.d) * 0.5;
  const dist = clamp(span * 2.2 + 9, 9, 60);
  const dir = camera.position.clone().sub(controls.target).normalize();
  if (dir.y < 0.35) dir.y = 0.35;
  dir.normalize();
  camFly = { t: 0, fp: camera.position.clone(), tp: tt.clone().add(dir.multiplyScalar(dist)), ft: controls.target.clone(), tt };
  intro = null;
  if (mode === 'cinematic') setMode('orbit');
  lastInteract = performance.now();
}
let viewOff = 0, viewOffY = 0;
function updateViewOffset(dt) {
  const b = document.body.classList;
  const open = !b.contains('console-closed') && !b.contains('cinematic') && !b.contains('hide-ui');
  const narrow = innerWidth <= 900;
  const con = document.getElementById('console');
  const tx = open && !narrow ? (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--cw')) || 430) / 2 + 10 : 0;
  const ty = open && narrow && con ? con.getBoundingClientRect().height / 2 + 6 : 0;
  if (viewOff === tx && viewOffY === ty) return;
  const k = 1 - Math.exp(-dt * 6);
  viewOff += (tx - viewOff) * k;
  viewOffY += (ty - viewOffY) * k;
  if (Math.abs(tx - viewOff) < 0.5) viewOff = tx;
  if (Math.abs(ty - viewOffY) < 0.5) viewOffY = ty;
  if (!viewOff && !viewOffY) camera.clearViewOffset();
  else camera.setViewOffset(innerWidth, innerHeight, viewOff, viewOffY, innerWidth, innerHeight);
}
function updateCamera(dt, now) {
  updateViewOffset(dt);
  if (camFly) {
    camFly.t = Math.min(1, camFly.t + dt / 1.1);
    const e = 1 - Math.pow(1 - camFly.t, 3);
    camera.position.lerpVectors(camFly.fp, camFly.tp, e);
    controls.target.lerpVectors(camFly.ft, camFly.tt, e);
    if (camFly.t >= 1) camFly = null;
    controls.update();
    return;
  }
  if (intro) {
    intro.t = Math.min(1, intro.t + dt / 3.2);
    const e = 1 - Math.pow(1 - intro.t, 3);
    camera.position.lerpVectors(intro.from, intro.to, e);
    if (intro.t >= 1) intro = null;
  }
  const focus = activeAgent && !activeAgent.leaving ? activeAgent.obj.position : null;
  if (mode === 'cinematic') {
    cineAngle += dt * 0.16;
    const party = now < celebrateUntil;
    const c = party ? new THREE.Vector3(0, cityRadius * 0.35, 0) : focus ? focus.clone().lerp(new THREE.Vector3(0, 0, 0), 0.35) : new THREE.Vector3();
    camTarget.lerp(c, 1 - Math.exp(-dt * (party ? 2.2 : 1.5)));
    const r = Math.max(10, cityRadius * 0.9 + 6) * (party ? 1.9 : 1) * (camera.aspect < 1 ? 1.25 : 1);
    const desired = new THREE.Vector3(camTarget.x + Math.sin(cineAngle) * r, camTarget.y + r * (party ? 0.35 : 0.55) + Math.sin(cineAngle * 0.7) * 2, camTarget.z + Math.cos(cineAngle) * r);
    camera.position.lerp(desired, 1 - Math.exp(-dt * (party ? 1.8 : 1.2)));
    camera.lookAt(camTarget);
    controls.target.copy(camTarget);
    return;
  }
  if (mode === 'follow' && focus) {
    const d = focus.clone().sub(controls.target);
    controls.target.add(d.multiplyScalar(1 - Math.exp(-dt * 3)));
    camera.position.add(d);
  }
  controls.autoRotate = mode === 'orbit' && !intro && now - lastInteract > 9000;
  controls.update();
}

/* ---------------- hover tooltip ---------------- */
const ray = new THREE.Raycaster();
const mouse = new THREE.Vector2();
const tip = $('#tooltip');
let hoverPending = false;
canvas.addEventListener('pointermove', (e) => {
  mouse.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  tip.style.left = e.clientX + 14 + 'px';
  tip.style.top = e.clientY + 14 + 'px';
  hoverPending = true;
});
canvas.addEventListener('pointerleave', () => (tip.style.opacity = 0));
const byIndex = () => {
  const arr = [];
  for (const b of buildings.values()) arr[b.i] = b;
  return arr;
};
function updateHover() {
  if (!hoverPending || !buildingMesh) return;
  hoverPending = false;
  ray.setFromCamera(mouse, camera);
  const hit = ray.intersectObject(buildingMesh, false)[0];
  if (hit && hit.instanceId != null) {
    const b = byIndex()[hit.instanceId];
    if (b) {
      tip.innerHTML = `${esc(b.path)} <span class="dim">· ${b.node.lines.toLocaleString()} lines · click</span>`;
      tip.style.opacity = 1;
      return;
    }
  }
  tip.style.opacity = 0;
}

/* ---------------- stars ---------------- */
{
  const n = 1400, pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const v = new THREE.Vector3().randomDirection();
    v.y = Math.abs(v.y) * 0.9 + 0.08;
    v.normalize().multiplyScalar(rand(700, 1000));
    pos.set([v.x, v.y, v.z], i * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  scene.add(new THREE.Points(g, new THREE.PointsMaterial({ size: 1.6, color: 0x9fb8ff, transparent: true, opacity: 0.7, sizeAttenuation: false, depthWrite: false })));
}

/* ---------------- loop ---------------- */
const timer = new THREE.Timer();
function frame(ts) {
  timer.update(ts);
  const dt = Math.min(timer.getDelta(), 0.05);
  const t = timer.getElapsed();
  U.uTime.value = t;
  updateBuildings(dt);
  let li = 0;
  for (const a of agents.values()) {
    a.update(dt, t);
    if (li < MAX_LIGHTS && !a.leaving) {
      U.uAgentPos.value[li].copy(a.obj.position).add(new THREE.Vector3(0, 0.6, 0));
      U.uAgentCol.value[li].set(a.color.r, a.color.g, a.color.b).multiplyScalar(1.6);
      li++;
    }
  }
  U.uAgentCount.value = li;
  updateSelection(t);
  updateBursts(dt);
  updateRings(dt);
  for (const r of rings) if (r.kind === 'beam') r.m.material.opacity = 0.8 * (1 - r.age / r.life);
  terminal.update(dt);
  updateCamera(dt, performance.now());
  updateLabels();
  updateHover();
  if (stats.start) {
    const s = Math.floor((Date.now() - stats.start) / 1000);
    $('#s-time').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }
  composer.render();
  requestAnimationFrame(frame);
}

/* ---------------- Claude Code console ---------------- */
const cLog = $('#c-log');
const cInput = $('#c-input');
const cMode = $('#c-mode');
const cSend = $('#c-send');
const cStop = $('#c-stop');
let claudeState = { available: true, running: false };
let thinkingEl = null;
try {
  const m = localStorage.getItem('ac-mode');
  if (m) cMode.value = m;
  if (localStorage.getItem('ac-console') === 'closed') document.body.classList.add('console-closed');
} catch {}
cMode.addEventListener('change', () => {
  try {
    localStorage.setItem('ac-mode', cMode.value);
  } catch {}
});

function toggleConsole(force) {
  const closed = force === undefined ? !document.body.classList.contains('console-closed') : !force;
  document.body.classList.toggle('console-closed', closed);
  try {
    localStorage.setItem('ac-console', closed ? 'closed' : 'open');
  } catch {}
}
$('#c-collapse').onclick = () => toggleConsole(false);
$('#c-open').onclick = () => toggleConsole(true);
$('#c-new').onclick = () => fetch('/api/claude/new', { method: 'POST' });
cStop.onclick = () => fetch('/api/claude/stop', { method: 'POST' });

const STARTERS = [
  'Give me a tour of this codebase',
  'Find and fix one bug',
  'Add tests for the most important module',
  'Write a better README',
];
$('#c-starters').innerHTML = STARTERS.map((t) => `<button type="button">${esc(t)}</button>`).join('');
$('#c-starters').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (b) sendPrompt(b.textContent);
});

function mdLite(text) {
  const parts = String(text).split(/```[\w-]*\n?/);
  return parts
    .map((p, i) => {
      if (i % 2) return `<pre><code>${esc(p.replace(/\n$/, ''))}</code></pre>`;
      return esc(p)
        .replace(/`([^`\n]+)`/g, (_, c) => {
          const clean = c.replace(/^@/, '');
          return buildings.has(clean) || dirs.has(clean.replace(/\/$/, '')) ? `<code class="lnk" data-path="${esc(clean.replace(/\/$/, ''))}">${c}</code>` : `<code>${c}</code>`;
        })
        .replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>')
        .replace(/^#{1,4} (.+)$/gm, '<b>$1</b>')
        .replace(/\n/g, '<br>');
    })
    .join('');
}

const TOOL_ICON = { Read: '📖', Edit: '✏️', MultiEdit: '✏️', Write: '🆕', NotebookEdit: '✏️', Bash: '⌘', Grep: '🔎', Glob: '🔎', LS: '📂', Task: '🧬', Agent: '🧬', WebFetch: '🌐', WebSearch: '🌐', TodoWrite: '📋' };

function nearBottom() {
  return cLog.scrollHeight - cLog.scrollTop - cLog.clientHeight < 80;
}
function append(el) {
  const stick = nearBottom();
  cLog.querySelector('.c-hello')?.remove();
  if (thinkingEl && thinkingEl.parentNode) cLog.insertBefore(el, thinkingEl);
  else cLog.appendChild(el);
  while (cLog.children.length > 300) cLog.firstChild.remove();
  if (stick) cLog.scrollTop = cLog.scrollHeight;
}
function msgEl(cls, html) {
  const d = document.createElement('div');
  d.className = `m ${cls}`;
  d.innerHTML = html;
  return d;
}

function addMsg(ev) {
  const sub = ev.sub ? ' sub' : '';
  switch (ev.role) {
    case 'user':
      append(msgEl('m-user', `${esc(ev.text)}<span class="mode">${esc({ plan: 'plan · read-only', acceptEdits: 'edit files', bypassPermissions: 'full auto' }[ev.mode] || '')}</span>`));
      break;
    case 'assistant':
      append(msgEl('m-assistant' + sub, mdLite(ev.text)));
      break;
    case 'tool': {
      const p = ev.path && (buildings.has(ev.path) || dirs.has(ev.path)) ? `<span class="lnk" data-path="${esc(ev.path)}">${esc(ev.path)}</span>` : esc(ev.path || '');
      append(msgEl('m-tool' + sub, `<span>${TOOL_ICON[ev.name] || '🔧'}</span><span class="tn">${esc(ev.name)}</span><span class="td">${p}${ev.path && ev.detail ? ' · ' : ''}${esc(ev.detail || '')}</span>`));
      break;
    }
    case 'tool-error': {
      const el = msgEl('m-err' + sub, esc(ev.text));
      if (/permission|haven't granted|not allowed/i.test(ev.text) && cMode.value !== 'bypassPermissions' && !ev.replay) {
        el.insertAdjacentHTML('beforeend', `<div class="m-hint">This mode blocks it.<button type="button" data-mode="bypassPermissions">⚡ Switch to Full auto</button></div>`);
        el.querySelector('button').onclick = () => {
          cMode.value = 'bypassPermissions';
          cMode.dispatchEvent(new Event('change'));
          el.querySelector('.m-hint').textContent = 'Full auto on — ask again and Claude can run commands.';
        };
      }
      append(el);
      break;
    }
    case 'error':
      append(msgEl('m-err', esc(ev.text)));
      break;
    case 'system':
      append(msgEl('m-system', esc(ev.text)));
      break;
    case 'result': {
      const bits = [ev.ok ? '✓ done' : '✗ ' + (ev.text || 'error')];
      if (ev.turns) bits.push(`${ev.turns} turns`);
      if (ev.ms) bits.push(`${(ev.ms / 1000).toFixed(1)}s`);
      if (ev.cost) bits.push(`$${ev.cost.toFixed(3)}`);
      append(msgEl('m-result' + (ev.ok ? '' : ' bad'), esc(bits.join(' · '))));
      if (ev.ok && !ev.replay && mode !== 'cinematic') banner('✓ DONE', '#a3e635');
      break;
    }
    case 'diff': {
      const body = ev.diff
        ? ev.diff
            .split('\n')
            .map((l) => {
              const c = l.startsWith('+++') || l.startsWith('---') || l.startsWith('diff') || l.startsWith('index') ? 'meta' : l[0] === '+' ? 'add' : l[0] === '-' ? 'del' : l.startsWith('@@') ? 'hunk' : '';
              return `<span class="${c}">${esc(l)}</span>`;
            })
            .join('\n')
        : '<span class="meta">No changes since last commit.</span>';
      append(msgEl('m-diff', `<div class="m-head">diff · <span class="lnk" data-path="${esc(ev.path)}">${esc(ev.path)}</span></div><pre>${body}</pre>`));
      break;
    }
    case 'code':
      append(msgEl('m-code', `<div class="m-head">${esc(ev.path)} · ${ev.total || '?'} lines</div><pre>${esc(ev.text)}</pre>`));
      break;
  }
}

function setClaudeState(st) {
  claudeState = st;
  const dot = $('#c-dot');
  dot.className = !st.available ? 'off' : st.running ? 'busy' : '';
  cStop.hidden = !st.running;
  cSend.disabled = !st.available || st.running;
  cSend.textContent = st.running ? 'Working…' : 'Send ⏎';
  $('#c-session').textContent = st.sessionId ? `session ${st.sessionId.slice(0, 8)}${st.cost ? ` · $${st.cost.toFixed(2)}` : ''}` : 'new session';
  if (st.running && !thinkingEl) {
    thinkingEl = msgEl('m-thinking', '<i></i>Claude is working…');
    cLog.appendChild(thinkingEl);
    cLog.scrollTop = cLog.scrollHeight;
  } else if (!st.running && thinkingEl) {
    thinkingEl.remove();
    thinkingEl = null;
  }
  if (!st.available && !$('#c-missing')) {
    const el = msgEl('m-err', `Claude Code CLI not found on this machine.<br>Install it, then restart Agent City:<pre>npm install -g @anthropic-ai/claude-code</pre>`);
    el.id = 'c-missing';
    append(el);
  }
}

async function sendPrompt(text, modeOverride) {
  text = String(text || '').trim();
  if (!text) return;
  if (claudeState.running) {
    addMsg({ role: 'error', text: 'Claude is still working — wait or press Stop.' });
    return;
  }
  toggleConsole(true);
  cInput.value = '';
  autosize();
  try {
    const r = await fetch('/api/claude/send', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: text, mode: modeOverride || cMode.value }) });
    if (!r.ok) addMsg({ role: 'error', text: (await r.json().catch(() => ({}))).error || `Error ${r.status}` });
  } catch (e) {
    addMsg({ role: 'error', text: 'Agent City server is not reachable.' });
  }
}

$('#c-form').addEventListener('submit', (e) => {
  e.preventDefault();
  sendPrompt(cInput.value);
});
function autosize() {
  cInput.style.height = 'auto';
  cInput.style.height = Math.min(160, cInput.scrollHeight + 2) + 'px';
}
cInput.addEventListener('input', autosize);
cInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    sendPrompt(cInput.value);
  }
  if (e.key === 'Escape') cInput.blur();
});

// clickable file paths in the log → select + fly
cLog.addEventListener('click', (e) => {
  const l = e.target.closest('.lnk');
  if (!l) return;
  const p = l.dataset.path;
  if (buildings.has(p)) selectBuilding(p);
  flyTo(p);
});

/* ---------------- building selection + file card ---------------- */
let selected = null;
const selTag = document.createElement('div');
selTag.className = 'seltag';
selTag.style.opacity = 0;
labelsEl.appendChild(selTag);
const WHITE = new THREE.Color(1, 1, 1);

function insertMention(p) {
  const tok = `@${p} `;
  const s = cInput.selectionStart ?? cInput.value.length;
  cInput.value = cInput.value.slice(0, s) + tok + cInput.value.slice(cInput.selectionEnd ?? s);
  toggleConsole(true);
  cInput.focus();
  cInput.selectionStart = cInput.selectionEnd = s + tok.length;
  autosize();
}

function selectBuilding(p) {
  selected = p && buildings.has(p) ? p : null;
  const card = $('#c-file');
  if (!selected) {
    card.hidden = true;
    selTag.style.opacity = 0;
    return;
  }
  const b = buildings.get(selected);
  selTag.textContent = '📍 ' + b.node.name;
  card.hidden = false;
  card.innerHTML = `
    <div class="fp"><span class="sw" style="background:#${b.color.getHexString()}"></span>${esc(selected)}<button class="ghost x" data-a="close" title="Close">✕</button></div>
    <div class="fm">${b.node.lines.toLocaleString()} lines</div>
    <div class="acts">
      <button data-a="mention">@ Mention</button>
      <button data-a="explain">💡 Explain</button>
      <button data-a="tests">🧪 Write tests</button>
      <button data-a="bugs">🐞 Find bugs</button>
      <button data-a="diff">± Diff</button>
      <button data-a="view">👁 View</button>
    </div>`;
  toggleConsole(true);
}
$('#c-file').addEventListener('click', async (e) => {
  const a = e.target.closest('button')?.dataset.a;
  if (!a || !selected) return;
  const p = selected;
  if (a === 'close') return selectBuilding(null);
  if (a === 'mention') return insertMention(p);
  if (a === 'explain') return sendPrompt(`Explain what @${p} does and how it fits into the project. Be concise.`, 'plan');
  if (a === 'tests') return sendPrompt(`Write focused tests for @${p}, following this project's existing test setup. Run them if you can.`);
  if (a === 'bugs') return sendPrompt(`Review @${p} for bugs. Fix the most important one and explain the fix in two sentences.`);
  if (a === 'diff') {
    const r = await fetch('/api/diff?path=' + encodeURIComponent(p)).then((r) => r.json());
    return addMsg({ role: 'diff', path: p, diff: r.diff });
  }
  if (a === 'view') {
    const r = await fetch('/api/file?path=' + encodeURIComponent(p)).then((r) => r.json());
    return addMsg({ role: 'code', path: p, text: r.text || r.error, total: r.total });
  }
});

function updateSelection(t) {
  if (!selected) return;
  const b = buildings.get(selected);
  if (!b) return selectBuilding(null);
  const g = 0.5 + 0.25 * Math.sin(t * 4);
  if (b.glow < g) {
    b.glow = g;
    b.glowCol.copy(WHITE);
    animating.add(b);
  }
  if (project(new THREE.Vector3(b.x, b.y + b.h + 0.4, b.z), selTag, -6)) selTag.style.opacity = 1;
}

// click (not drag) on a building selects it; double-click flies to it
let downAt = null;
canvas.addEventListener('pointerdown', (e) => (downAt = { x: e.clientX, y: e.clientY, t: performance.now() }));
canvas.addEventListener('pointerup', (e) => {
  if (!downAt || Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 5 || performance.now() - downAt.t > 450) return;
  const m = new THREE.Vector2((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  ray.setFromCamera(m, camera);
  const hit = buildingMesh && ray.intersectObject(buildingMesh, false)[0];
  const b = hit && hit.instanceId != null ? byIndex()[hit.instanceId] : null;
  selectBuilding(b ? b.path : null);
});
canvas.addEventListener('dblclick', () => selected && flyTo(selected));

/* ---------------- boot ---------------- */
/* ---------------- project picker ---------------- */
function connectEvents(meta) {
  const es = new EventSource('/events');
  es.onmessage = (m) => {
    try {
      onEvent(JSON.parse(m.data));
    } catch (e) {
      console.error(e);
    }
  };
  es.onerror = () => meta.mode !== 'picker' && setStatus('', 'reconnecting');
  es.onopen = () => meta.mode !== 'picker' && setStatus(meta.mode === 'demo' ? 'demo' : 'live', meta.mode === 'demo' ? 'demo' : 'live');
}
const ago = (ms) => {
  const s = (Date.now() - ms) / 1000;
  return s < 3600 ? `${Math.max(1, Math.round(s / 60))} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} d ago`;
};
async function openFolder(path, demo) {
  const err = $('#pk-err');
  err.hidden = true;
  const r = await fetch('/api/open', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path, demo: demo ?? $('#pk-demo').checked }) });
  if (!r.ok) {
    err.textContent = (await r.json().catch(() => ({}))).error || 'Could not open folder';
    err.hidden = false;
    return;
  }
  try {
    localStorage.setItem('ac-last', path);
  } catch {}
  location.reload();
}
async function showPicker() {
  document.body.classList.add('picker');
  $('#picker').hidden = false;
  const isWin = /win/i.test(navigator.platform);
  $('#pk-path').placeholder = isWin ? 'C:\\Users\\you\\projects\\my-app' : '~/projects/my-app';
  $('#pk-tip').textContent = isWin ? 'Tip: Shift + right-click a folder → "Copy as path", then paste here.' : 'Tip: right-click a folder in Finder, hold ⌥ Option → "Copy … as Pathname", then paste here.';
  try {
    $('#pk-path').value = localStorage.getItem('ac-last') || '';
  } catch {}
  const d = await fetch('/api/projects').then((r) => r.json());
  $('#pk-claude').innerHTML = d.claude
    ? '<span class="ok">●</span> Claude Code found — the console will use your own Claude account.'
    : '<span class="bad">●</span> Claude Code not found. The city still works; to command Claude from it, install it: <code>npm install -g @anthropic-ai/claude-code</code>';
  const list = $('#pk-list');
  list.innerHTML = d.recent.length
    ? d.recent.map((p) => `<button class="pk-item" data-path="${esc(p.path)}"><b>${esc(p.name)}</b><span>${esc(p.path)}</span><i>${ago(p.lastUsed)}</i></button>`).join('')
    : '<div class="dim pk-none">No Claude Code projects yet — type a folder path below.</div>';
  list.onclick = (e) => {
    const b = e.target.closest('.pk-item');
    if (b) openFolder(b.dataset.path);
  };
  $('#pk-form').onsubmit = (e) => {
    e.preventDefault();
    if ($('#pk-path').value.trim()) openFolder($('#pk-path').value.trim());
  };
  cityRadius = 26;
  camera.position.set(30, 22, 44);
  controls.target.set(0, 0, 0);
  controls.autoRotate = true;
}
$('#switch').onclick = () => fetch('/api/close', { method: 'POST' });

async function boot() {
  const res = await fetch('/api/city');
  const { meta, tree: t } = await res.json();
  connectEvents(meta);
  if (meta.mode === 'picker') {
    showPicker();
    frame();
    return;
  }
  tree = t;
  $('#repo').textContent = meta.repo;
  document.title = `${meta.repo} · Agent City`;
  setStatus(meta.mode === 'demo' ? 'demo' : 'live', meta.mode === 'demo' ? 'demo' : 'live');
  if (params.has('record')) {
    // Hooks for scripted recordings (promo videos). Inactive unless ?record is in the URL.
    window.__ac = { agents, onEvent, flyTo, selectBuilding, addMsg, setClaudeState, setMode, toggleConsole, fireworks, banner, buildings, camera, controls, build: rebuildCity, setStatus };
  }
  if (!params.has('hold')) rebuildCity();
  if (params.get('demo') === 'local') {
    // In-browser demo (used for deterministic recordings)
    const { startDemo } = await import('/demo.js');
    const files = new Map();
    for (const b of buildings.values()) files.set(b.path, b.node.lines);
    setStatus('demo', 'demo');
    startDemo(files, (ev) => onEvent(ev), { speed: Number(params.get('speed')) || 1 });
    frame();
    return;
  }
  frame();
}
boot();
