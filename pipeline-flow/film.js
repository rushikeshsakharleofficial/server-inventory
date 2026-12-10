// Cluster data pipeline in 10 s, silent. Swiss Motion Graphics: grid, one typeface, one signal colour.
// One orange square = one cluster record travelling cloud → Python → Postgres → TypeScript table.
import { E, seg, lerp, clamp, snap, lin } from './ease.js';
const cv = document.getElementById('c'), g = cv.getContext('2d');
const W = 1920, H = 1080, M = 96, GU = 24, CW = (W - 2 * M - 11 * GU) / 12, cx = i => M + i * (CW + GU);
const C = { page: '#F2F0EA', paper: '#FFFFFF', ink: '#141414', g1: '#E2DFD8', g2: '#C9C5BB', g3: '#8A867D', sig: '#FF5A00' };
const E8 = .25, DUR = 10;
await Promise.all(['400', '500', '700', '900'].map(w => document.fonts.load(`${w} 40px Archivo`)));

const SRC = { aws: 'aws.svg', gcp: 'gcp.svg', azure: 'azure_a.png', do: 'digitalocean_a.png', linode: 'linode_a.png' };
const LOGO = {};
await Promise.all(Object.entries(SRC).map(([k, f]) => new Promise((ok, bad) => {
  const im = new Image(); im.onload = () => {
    const h = 200, w = Math.round(h * (im.naturalWidth || 128) / (im.naturalHeight || 128)), c = document.createElement('canvas'); c.width = w; c.height = h;
    const x = c.getContext('2d'); x.drawImage(im, 0, 0, w, h); x.globalCompositeOperation = 'source-in'; x.fillStyle = C.ink; x.fillRect(0, 0, w, h); LOGO[k] = c; ok();
  }; im.onerror = () => bad(new Error(f)); im.src = 'logos/' + f;
})));

let T = 0;
const rect = (x, y, w, h, c) => { g.fillStyle = c; g.fillRect(x, y, w, h); };
function txt(s, x, y, w, sz, col = C.ink, al = 'left') { g.font = `${w} ${sz}px Archivo`; g.letterSpacing = (sz >= 90 ? -sz * .02 : 0) + 'px'; g.fillStyle = col; g.textAlign = al; g.fillText(s, x, y); g.letterSpacing = '0px'; g.textAlign = 'left'; }
function rt(s, x, y, w, sz, tin, col = C.ink, tout = 1e9) {            // clip-reveal: rises from below the baseline, leaves upward
  const p = snap(T, tin, E8), o = snap(T, tout, E8); if (p <= 0 || o >= 1) return;
  g.font = `${w} ${sz}px Archivo`; const ww = g.measureText(s).width + 16;
  g.save(); g.beginPath(); g.rect(x - 8, y - sz * 1.02, ww, sz * 1.3); g.clip(); txt(s, x, y + (1 - p) * sz * 1.15 - o * sz * 1.3, w, sz, col); g.restore();
}
const bar = (x, y, w, h, tin, col = C.ink) => { const p = snap(T, tin, E8); if (p > 0) rect(x, y, w * p, h, col); };
const cell = (x, y, w, h, tin, col = C.paper) => { const p = snap(T, tin, E8); if (p > 0) rect(x, y, w, h * p, col); };
function line(x0, y0, x1, y1, tin, d = .4, lw = 2) { const p = lin(T, tin, tin + d); if (p <= 0) return; g.strokeStyle = C.ink; g.lineWidth = lw; g.beginPath(); g.moveTo(x0, y0); g.lineTo(lerp(x0, x1, p), lerp(y0, y1, p)); g.stroke(); }
function logo(k, x, y, w, h, tin) { const p = snap(T, tin, E8); if (p <= 0) return; const L = LOGO[k], s = Math.min(w / L.width, h / L.height); g.save(); g.beginPath(); g.rect(x, y, w, h * p); g.clip(); g.drawImage(L, x + (w - L.width * s) / 2, y + (h - L.height * s) / 2, L.width * s, L.height * s); g.restore(); }

// timeline (s): collect 0–2.5, store 2.5–5, show 5–7.5, recap 7.5–10
const S = [0, 2.5, 5, 7.5], STAGE = ['01  Collect', '02  Store', '03  Show', 'One flow'];
const Y0 = 300;                                                      // content top
// positions
const CL = [['aws', 'EKS'], ['gcp', 'GKE'], ['azure', 'AKS'], ['do', 'DOKS'], ['linode', 'LKE']];
const clX = cx(5), clW = 2 * CW + GU, clH = 76, clY = i => Y0 - 10 + i * 88;
const PY = { x: cx(8), y: Y0 - 10, w: 4 * CW + 3 * GU, h: 440 };    // Python block
const DB = { x: cx(5), y: Y0 - 10, w: 7 * CW + 6 * GU, h: 450 };    // Postgres table
const UI = { x: cx(5), y: Y0 - 10, w: 7 * CW + 6 * GU, h: 450 };    // React table
const ROWS = [['prod-eks', 'AWS', 'eu-west-1', '1.29', 'running', 6], ['data-gke', 'GCP', 'us-central1', '1.28', 'running', 4], ['corp-aks', 'Azure', 'westeurope', '1.29', 'running', 3], ['web-doks', 'DigitalOcean', 'fra1', '1.29', 'running', 3], ['edge-lke', 'Linode', 'eu-west', '1.28', 'running', 2]];
const COL = [0, 190, 400, 600, 700, 830];                            // column offsets inside a table
const HEAD = ['name', 'provider', 'region', 'version', 'status', 'nodes'];

function table(b, tin, title, sub, mono) {
  cell(b.x, b.y, b.w, b.h, tin);
  rt(title, b.x + 24, b.y + 48, 700, 26, tin + .15); rt(sub, b.x + 24, b.y + 80, 500, 17, tin + .2, C.g3);
  HEAD.forEach((h, i) => rt(h, b.x + 56 + COL[i], b.y + 130, 700, 16, tin + .25, C.g3));
  ROWS.forEach((r, j) => {
    const t0 = tin + .35 + j * .18, y = b.y + 170 + j * 52;
    bar(b.x + 24, y + 30, b.w - 48, 1, t0, C.g1);
    r.forEach((v, i) => rt(String(v), b.x + 56 + COL[i], y + 20, mono ? 500 : 700, 20, t0, i === 4 ? C.ink : C.ink));
  });
}
function pipeline() {                                                // the whole flow, always on screen, one stage lit at a time
  const y = 960, items = [['Python · FastAPI', 'providers/'], ['PostgreSQL 16', 'kubernetes_clusters'], ['TypeScript · React', 'TanStack Query']];
  const w = 3 * CW + 2 * GU;
  items.forEach(([a, b], i) => {
    const x = cx(i * 4 + (i ? 0 : 0)), on = T >= S[i] + .3 && (T < S[i + 1] || i === 2 && T < 7.5) || T >= 7.5;
    rect(x, y, w, 64, on ? C.ink : C.g1); txt(a, x + 18, y + 28, 700, 20, on ? C.paper : C.g3); txt(b, x + 18, y + 52, 500, 15, on ? C.g2 : C.g3);
    if (i < 2) { txt('→', x + w + 22, y + 40, 700, 30, C.g3); }
  });
}
// the orange square: the same record, linear and off-grid until the very end
function sq() {
  const k = [[0, clX + clW + 30, clY(0) + 38], [1.2, clX + clW + 30, clY(0) + 38], [2.2, PY.x + 40, PY.y + 220], [3.4, DB.x + 24, DB.y + 170 + 14], [5.4, DB.x + 24, DB.y + 170 + 14], [6.6, UI.x + 24, UI.y + 170 + 14]];
  let x = k[0][1], y = k[0][2];
  for (let i = 1; i < k.length; i++) if (T >= k[i - 1][0]) { const p = lin(T, k[i - 1][0] + (i === 1 ? 0 : 0), k[i][0]); x = lerp(k[i - 1][1], k[i][1], p); y = lerp(k[i - 1][2], k[i][2], p); }
  const s = 26, on = T > 7.5, p = snap(T, 7.5, .5);
  return { x: lerp(x, k.at(-1)[1], p), y: lerp(y, k.at(-1)[2], p), s, on };
}

function render(t) {
  T = t; rect(0, 0, W, H, C.page);
  for (let i = 0; i <= 12; i++) { const x = i < 12 ? cx(i) : W - M, p = lin(T, i * .03, i * .03 + .5); if (p > 0) rect(x, M - 40, 1, (H - 2 * M + 80) * p, C.g1); }
  // header: giant numeral = stage number, title, caption
  const n = Math.min(3, S.findLastIndex(s => T >= s - .01) + 1), st = S[Math.max(0, n - 1)];
  const num = n < 4 ? '0' + n : '→';
  rt('Cluster data pipeline', M, M + 4, 500, 22, 0, C.g3);
  g.save(); g.beginPath(); g.rect(M - 10, 120, 500, 260); g.clip();
  g.font = '900 250px Archivo'; g.letterSpacing = '-11px'; g.fillStyle = C.ink; g.fillText(num, M - 6, 330 + (1 - snap(T, st + .2, E8)) * 260); g.letterSpacing = '0px'; g.restore();
  const CAP = [['Each cloud has a Python module.', 'It asks its API for every cluster.'], ['SQLAlchemy writes one row', 'per cluster into PostgreSQL.'], ['React + TypeScript fetches it', 'and shows one table.'], ['Cloud API → Python → Postgres', '→ TypeScript. All clouds, one screen.']];
  CAP.forEach((c, i) => c.forEach((s, j) => rt(s, M, 460 + j * 52, 700, 40, S[i] + .35 + j * .15, C.ink, (S[i + 1] ?? 99) - .1)));
  // 01 collect
  CL.forEach(([k, lab], i) => {
    const t0 = .15 + i * .15, x = clX, y = clY(i); const out = snap(T, S[1], E8);
    cell(x, y, clW, clH, t0); logo(k, x + 16, y + 12, clW - 110, clH - 24, t0 + .1); rt(lab, x + clW - 80, y + 56, 700, 22, t0 + .2, C.g3);
    line(x + clW + 60, y + clH / 2, PY.x, PY.y + 220, t0 + .6, .45, 1.5);
  });
  cell(PY.x, PY.y, PY.w, PY.h, 1.0, C.ink);
  rt('Python', PY.x + 24, PY.y + 60, 900, 40, 1.2, C.paper); rt('FastAPI · providers/', PY.x + 24, PY.y + 92, 500, 18, 1.3, C.g2);
  ['aws.py', 'gcp.py', 'azure.py', 'digitalocean.py', 'linode.py'].forEach((f, i) => rt(f, PY.x + 24, PY.y + 140 + i * 28, 500, 19, 1.4 + i * .08, C.paper));
  // 02 store: python block leaves, table arrives
  const pyOut = snap(T, S[1], E8);
  if (T >= S[1] && T < S[2] + .6) { const o = 0; table(DB, S[1] + .1, 'PostgreSQL 16', 'table  kubernetes_clusters', true); }
  // 03 show: UI replaces the table
  if (T >= S[2]) { rect(UI.x - 4, UI.y - 4, UI.w + 8, UI.h + 8, C.page); table(UI, S[2] + .1, 'Clusters', 'GET /api/kubernetes  ·  TanStack Query', false); rt('FastAPI', cx(5), UI.y + UI.h + 40, 500, 17, S[2] + .2, C.g3); }
  // clouds fade out of the way after collect: the lists leave upward as the next stage starts
  pipeline();
  const q = sq(); if (T > 0.1) { rect(q.x - q.s / 2, q.y - q.s / 2, q.s, q.s, C.sig); }
}
window.DUR = DUR; window.EV = []; window.render = render; window.READY = true;
