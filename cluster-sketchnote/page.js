// ---------- ServerInventory cluster pipeline: one poster, drawn in the order the record travels ----------
const QS = new URLSearchParams(location.search);
const LOGOKEYS = { aws: 'aws.svg', gcp: 'gcp.svg', azure: 'azure_a.png', do: 'digitalocean_a.png', linode: 'linode_a.png' };
const LOGO = {};
async function loadLogos() {
  await Promise.all(Object.entries(LOGOKEYS).map(([k, f]) => new Promise((ok, bad) => {
    const im = new Image(); im.onload = () => {
      const h = 220, w = Math.round(h * (im.naturalWidth || 128) / (im.naturalHeight || 128)), c = document.createElement('canvas'); c.width = w; c.height = h;
      const x = c.getContext('2d'); x.drawImage(im, 0, 0, w, h); x.globalCompositeOperation = 'source-in'; x.fillStyle = INK; x.fillRect(0, 0, w, h); LOGO[k] = c; ok();
    }; im.onerror = () => bad(new Error(f)); im.src = 'logos/' + f;
  })));
}
// a logo is laid in by marker-width bands, left to right: nothing fades or wipes
function logoDraw(L, x, y, w, h, p) {
  const s = Math.min(w / L.width, h / L.height), dw = L.width * s, dh = L.height * s, dx = x + (w - dw) / 2, dy = y + (h - dh) / 2, m = ctx.getTransform(), N = 6;
  octx.setTransform(1, 0, 0, 1, 0, 0); octx.clearRect(0, 0, W, H); octx.globalCompositeOperation = 'source-over'; octx.setTransform(m);
  octx.lineCap = 'butt'; octx.strokeStyle = '#000'; octx.lineWidth = dh / N * 1.2;
  octx.beginPath(); for (let k = 0; k < N; k++) { const pk = clamp(p * N * 0.8 - k * 0.8 * 0.55); if (pk <= 0) continue; octx.moveTo(dx - 4, dy + (k + .5) * dh / N); octx.lineTo(dx - 4 + (dw + 8) * pk, dy + (k + .5) * dh / N); }
  octx.stroke(); octx.globalCompositeOperation = 'source-in'; octx.drawImage(L, dx, dy, dw, dh); octx.globalCompositeOperation = 'source-over';
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(OC, 0, 0); ctx.restore();
}
// a sticker: paper slip, pen outline, grey washi tape on one corner, then the real logo
function sticker(key, x, y, w, h, t0) {
  const p = rrect(x, y, w, h, 10);
  dropShadow(p, 6, 7, t0 + 0.28, 0.08, { w: 10 });
  FILL(p, t0); INK_(p, { closed: true, w: 2.6, amp: 0.8 }, t0, 0.22);
  const tape = [[x - 8, y + 6], [x + 34, y - 8], [x + 46, y + 8], [x + 4, y + 22]];
  FILL(tape, t0 + 0.2); MRK([tape], { col: GRY2, w: 8, edge: false, ang: 0.4 }, t0 + 0.22, 0.08); INK_(tape, { closed: true, w: 1.6, amp: 0.3, passes: 1, alpha: 0.7 }, t0 + 0.2, 0.08);
  addEl(t0 + 0.3, 0.5, 'marker', pr => logoDraw(LOGO[key], x + 10, y + 5, w - 20, h - 10, pr), x + w / 2);
  return t0 + 0.8;
}
// the thread: one yellow dot is the same cluster record at every station
function thread(x, y, t0, r = 11) {
  const c = ell(x, y, r, r, 0, TAU, 30);
  FILL(c, t0); MRK([c], { col: YEL, w: 9 }, t0 + 0.05, 0.1); MRK([c, shift(c, -3, -4)], { col: YELS, w: 6 }, t0 + 0.12, 0.05);
  INK_(c, { closed: true, w: 2.4, amp: 0.4 }, t0, 0.1);
  return sparks(x, y, r + 7, r + 17, [-2.4, -1.57, -0.74], t0 + 0.12, 0.1);
}
function bulletTxt(s, x, y, size, t0, o = {}) { bullet(x, y - size * 0.28, t0); return TXT(s, x + 26, y, size, { f: 'PH', cps: 1150, ...o }, t0 + 0.08); }
const PH = (s, x, y, size, t0, o = {}) => TXT(s, x, y, size, { f: 'PH', cps: 1150, ...o }, t0);
const KB = (s, x, y, size, t0, o = {}) => TXT(s, x, y, size, { f: 'KB', cps: 950, ...o }, t0);
function highlight(x1, x2, y, t0, d = 0.25) { return MST(line(x1, y, x2, y), { w: 30, col: YEL, amp: 0.8 }, t0, d); }

const K = {};                                   // key times, read by the camera
function buildPage() {
  SEED = 42; let t;
  // ---------- 0 · the question ----------
  t = 0.25; t = ribbon(1110, 150, 940, 96, 'WHERE IS THAT CLUSTER?', 54, t, { d: 0.5, td: 2.3 });
  t = PH('one record, followed across the page', 1110, 262, 36, t + 0.35, { align: 'center', col: INK2 });
  thread(852, 296, t + 0.3); t = PH('the yellow dot = one cluster', 1110, 306, 34, t + 0.35, { align: 'center', col: INK2 });
  K.q = t;                                      // end of the question

  // ---------- 1 · clouds ----------
  t = K.q + 3.4; K.c0 = t;
  box(120, 280, 580, 460, t, 0.4); t = ribbon(410, 280, 340, 76, '1  CLOUDS', 44, t + 0.3, { d: 0.35 });
  const CL = [['aws', 'EKS'], ['gcp', 'GKE'], ['azure', 'AKS'], ['do', 'DOKS'], ['linode', 'LKE']];
  CL.forEach(([k, lab], i) => {
    const y = 362 + i * 66, a = t + 0.5 + i * 1.3;
    sticker(k, 160, y, 220, 54, a); KB(lab, 420, y + 42, 42, a + 0.8);
    if (i === 0) thread(640, y + 27, a + 1.3);
  });
  t += 0.5 + 5 * 1.3; t = PH('five clouds, five APIs', 160, 716, 34, t, { col: INK2 }); K.c1 = t;

  // ---------- 2 · collect: Python ----------
  t = K.c1 + 2.2; fatArrow(708, 510, 812, t, { h: 26, hh: 34, hl: 34 }); K.a1 = t; t += 1.9; K.p0 = t;
  box(820, 280, 580, 460, t, 0.4); t = ribbon(1110, 280, 340, 76, '2  COLLECT', 44, t + 0.3, { d: 0.35 });
  t = KB('Python + FastAPI', 860, 392, 44, t + 0.3);
  ['aws.py', 'gcp.py', 'azure.py', 'digitalocean.py', 'linode.py'].forEach((f, i) => { const y = 450 + i * 42, a = t + 0.25 + i * 0.75; bulletTxt(f, 870, y, 34, a); if (i === 0) thread(1075, y - 10, a + 0.8); });
  t += 0.25 + 5 * 0.75;
  INK_(bez([1135, 436], [1160, 450], [1160, 590], [1135, 612], 24), { w: 3, amp: 0.8 }, t, 0.35);
  PH('one module', 1178, 508, 32, t + 0.3, { col: INK2 }); t = PH('per cloud', 1178, 548, 32, t + 1.0, { col: INK2 });
  t = PH('secrets are encrypted (Fernet)', 860, 674, 32, t + 0.4);
  t = PH('APScheduler runs it on a timer', 860, 716, 32, t + 0.3); K.p1 = t;

  // ---------- 3 · store: Postgres ----------
  t = K.p1 + 2.2; fatArrow(1408, 510, 1512, t, { h: 26, hh: 34, hl: 34 }); K.a2 = t; t += 1.9; K.d0 = t;
  box(1520, 280, 580, 460, t, 0.4); t = ribbon(1810, 280, 340, 76, '3  STORE', 44, t + 0.3, { d: 0.35 });
  { const top = ell(1600, 392, 44, 14), bot = ell(1600, 452, 44, 14, 0, Math.PI), body = [[1556, 392], [1556, 452]].concat(bot, [[1644, 452], [1644, 392]]);
    FILL(body, t + 0.2); MRK([body], { col: GRY, w: 12 }, t + 0.3, 0.12); MRK([body, shift(body, -6, -6)], { col: GRY2, w: 9 }, t + 0.36, 0.08);
    INK_(line(1556, 392, 1556, 452), { w: 3, amp: 0.5 }, t + 0.2, 0.08); INK_(line(1644, 392, 1644, 452), { w: 3, amp: 0.5 }, t + 0.2, 0.08); INK_(bot, { w: 3, amp: 0.5 }, t + 0.25, 0.1);
    FILL(top, t + 0.3); MRK([top], { col: GRY, w: 8, edge: false }, t + 0.34, 0.05); INK_(top, { closed: true, w: 3, amp: 0.5 }, t + 0.3, 0.12); }
  t = KB('PostgreSQL 16', 1670, 412, 42, t + 0.5);
  t = PH('table: kubernetes_clusters', 1670, 452, 28, t + 0.2, { col: INK2 });
  const COLX = [1575, 1705, 1825, 2010], HEADS = ['name', 'provider', 'region', 'nodes'];
  HEADS.forEach((h, i) => PH(h, COLX[i], 528, 28, t + 0.2 + i * 0.35, { col: INK2 }));
  INK_(line(1565, 542, 2085, 542), { w: 3, amp: 1 }, t + 1.5, 0.35); t += 1.9;
  const ROWS = [['prod-eks', 'AWS', 'eu-west-1', '6'], ['data-gke', 'GCP', 'us-central1', '4'], ['corp-aks', 'Azure', 'westeurope', '3']];
  ROWS.forEach((r, j) => { const y = 584 + j * 42, a = t + j * 1.5; if (j === 0) { highlight(1560, 2075, y - 10, a, 0.3); thread(1546, y - 10, a + 0.1, 9); }
    r.forEach((v, i) => PH(v, COLX[i], y, 30, a + 0.2 + i * 0.2)); });
  t += 3 * 1.5; t = PH('one row = one cluster', 1575, 716, 30, t, { col: INK2 }); K.d1 = t;

  // ---------- 4 · the return arrow: the pen rides it ----------
  t = K.d1 + 2.0; K.r0 = t;
  const RA = [[1810, 748], [1810, 792]].concat(bez([1810, 792], [1810, 812], [1796, 822], [1770, 822], 10), [[450, 822]], bez([450, 822], [420, 822], [410, 836], [410, 862], 10));
  MST(RA, { w: 16, col: YEL, amp: 0.8 }, t, 3.8); inkArrow(RA, { w: 4, amp: 2, head: 20 }, t, 3.8);
  PH('the page asks the API', 1110, 806, 34, t + 0.6, { align: 'center' }); K.r1 = t + 3.9;

  // ---------- 5 · serve: FastAPI ----------
  t = K.r1 + 0.8; K.s0 = t;
  box(120, 900, 580, 460, t, 0.4); t = ribbon(410, 900, 340, 76, '4  SERVE', 44, t + 0.3, { d: 0.35 });
  t = KB('FastAPI', 160, 1012, 44, t + 0.3);
  t = PH('GET /api/kubernetes', 160, 1056, 34, t + 0.3, { col: INK2 });
  t = bulletTxt('reads rows from PostgreSQL', 170, 1118, 32, t + 0.4);
  t = bulletTxt('JWT checked on every call', 170, 1164, 32, t + 0.3);
  t = bulletTxt('answers with a JSON list', 170, 1210, 32, t + 0.3);
  const jy = 1290; ctx.font = '32px PH'; const jx0 = 160 + ctx.measureText('{ name: ').width * 0.98, jx1 = jx0 + ctx.measureText('prod-eks').width * 0.98; highlight(jx0 - 4, jx1 + 4, jy - 8, t + 0.3, 0.25); thread(160 + ctx.measureText('{ name: prod-eks, nodes: 6 }').width * 0.98 + 34, jy - 10, t + 0.35, 9);
  t = PH('{ name: prod-eks, nodes: 6 }', 160, jy, 32, t + 0.3); K.s1 = t;

  // ---------- 6 · show: TypeScript ----------
  t = K.s1 + 2.2; fatArrow(708, 1130, 812, t, { h: 26, hh: 34, hl: 34 }); K.a3 = t; t += 1.9; K.t0 = t;
  box(820, 900, 580, 460, t, 0.4); t = ribbon(1110, 900, 340, 76, '5  SHOW', 44, t + 0.3, { d: 0.35 });
  t = KB('TypeScript + React', 860, 1004, 42, t + 0.3);
  t = PH('TanStack Query fetches it', 860, 1044, 30, t + 0.3, { col: INK2 });
  { const fr = rrect(860, 1076, 500, 256, 18); dropShadow(fr, 8, 9, t + 0.3, 0.1); FILL(fr, t); INK_(fr, { closed: true, w: 3, amp: 1 }, t, 0.4);
    [885, 912, 939].forEach((x, i) => INK_(ell(x, 1100, 6, 6, 0, TAU, 16), { closed: true, w: 2, amp: 0.2, passes: 1 }, t + 0.4 + i * 0.05, 0.05));
    PH('/api/kubernetes', 972, 1110, 26, t + 0.5, { col: INK2 }); t += 1.2; }
  const TX = [895, 1010, 1130, 1300];
  HEADS.forEach((h, i) => PH(h, TX[i], 1152, 28, t + i * 0.3, { col: INK2 })); INK_(line(878, 1164, 1342, 1164), { w: 2.6, amp: 0.8 }, t + 1.3, 0.3); t += 1.7;
  K.row0 = 1192;
  [['prod-eks', 'AWS', 'eu-west-1', '6'], ['data-gke', 'GCP', 'us-central1', '4'], ['corp-aks', 'Azure', 'westeurope', '3']].forEach((r, j) => {
    const y = 1194 + j * 40, a = t + j * 1.3; if (j === 0) { highlight(882, 1340, y - 9, a, 0.3); thread(871, y - 9, a + 0.1, 8); }
    r.forEach((v, i) => PH(v, TX[i], y, 28, a + 0.2 + i * 0.18)); });
  t += 3 * 1.3; K.t1 = t;

  K.m1 = K.t1 + 1.0;

  // ---------- 8 · pull back, sign off ----------
  K.pb = t + 1.2; t = K.pb + 2.6;
  t = PH('ServerInventory  ·  self-hosted  ·  cloud API → Python → Postgres → TypeScript', 1110, 1420, 34, t, { align: 'center', cps: 1500 }); K.sign = t;
  MST(bez([320, 1440], [700, 1450], [1500, 1450], [1900, 1440]), { w: 8, col: YEL, amp: 1.2 }, t + 0.2, 0.7);
  K.dive = t + 3.5;
  // ---------- 9 · the dive: the row is the record ----------
  const a = K.dive + 2.4; K.ans = a;
  PH('→ found it: AWS, eu-west-1', 895, 1318, 28, a + 0.4, { cps: 800 }); K.end = a + 0.4 + 2.2 + 4.0;
}
// ---------- camera ----------
function camKeys() {
  const Z = 1.45;
  return [
    [0, 1110, 215, 1.65], [K.q + 1.5, 1110, 225, 1.6],
    [K.c0 + 0.6, 410, 510, Z, 'whip'], [K.c1 + 1.0, 410, 510, Z],
    [K.a1 + 0.2, 410, 510, Z], [K.a1 + 1.6, 1110, 510, Z], [K.p1 + 1.0, 1110, 510, Z],
    [K.a2 + 0.2, 1110, 510, Z], [K.a2 + 1.6, 1810, 510, Z], [K.d1 + 1.4, 1810, 510, Z],
    [K.r0 + 0.2, 1810, 640, 1.3], [K.r0 + 2.1, 1100, 760, 1.2], [K.r0 + 3.9, 410, 900, 1.3],      // ride the pen along the return arrow
    [K.s1 + 1.2, 410, 1130, Z],
    [K.a3 + 0.2, 410, 1130, Z], [K.a3 + 1.6, 1110, 1130, Z], [K.t1 + 1.2, 1110, 1130, Z],
    [K.pb, 1110, 1130, Z], [K.pb + 2.4, 1110, 765, 0.77], [K.dive, 1110, 765, 0.77],
    [K.dive + 2.4, 1100, 1222, 3.4], [K.end, 1100, 1222, 3.4]];
}
let CAMK = null;
function keyCam(t) {
  const K2 = CAMK; let i = 0; while (i < K2.length - 2 && t >= K2[i + 1][0]) i++;
  const a = K2[i], b = K2[i + 1];
  if (b[0] <= a[0]) return { x: b[1], y: b[2], z: b[3] };
  let u = clamp((t - a[0]) / (b[0] - a[0]));
  u = b[4] === 'whip' ? (u < 0.5 ? 16 * u ** 5 : 1 - Math.pow(-2 * u + 2, 5) / 2) : eio(u);
  const z = Math.exp(lerp(Math.log(a[3]), Math.log(b[3]), u));
  const wa = 1 / a[3], wb = 1 / b[3], k = Math.abs(wa - wb) < 1e-6 ? u : (1 / z - wa) / (wb - wa);
  const kk = Math.abs(Math.log(a[3] / b[3])) > 0.5 ? k : u;
  return { x: lerp(a[1], b[1], kk), y: lerp(a[2], b[2], kk), z };
}
const cam = t => keyCam(Math.min(t, K.end));
const toScreen = (c, x, y) => [(x - c.x) * c.z + W / 2, (y - c.y) * c.z + H / 2];
// ---------- paper ----------
let GRAIN = null; const GX0 = -400, GY0 = -300, GS = 1.6;
function makeGrain() {
  GRAIN = document.createElement('canvas'); GRAIN.width = Math.round(3000 * GS); GRAIN.height = Math.round(2000 * GS);
  const g = GRAIN.getContext('2d'); SEED = 9;
  for (let i = 0; i < 90000; i++) { g.fillStyle = `rgba(90,80,60,${rr(0.015, 0.05)})`; g.fillRect(rr(0, GRAIN.width), rr(0, GRAIN.height), rr(0.8, 2.6), rr(0.8, 2.6)); }
}
function paper(c) {
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = PAPER; ctx.fillRect(0, 0, W, H);
  ctx.setTransform(c.z, 0, 0, c.z, W / 2 - c.x * c.z, H / 2 - c.y * c.z);
  ctx.drawImage(GRAIN, GX0, GY0, GRAIN.width / GS, GRAIN.height / GS);
  const x0 = c.x - W / 2 / c.z, x1 = c.x + W / 2 / c.z, y0 = c.y - H / 2 / c.z, y1 = c.y + H / 2 / c.z;
  ctx.fillStyle = DOT; const st = 26;
  for (let y = Math.floor((y0 - 13) / st) * st + 13; y < y1 + st; y += st) for (let x = Math.floor((x0 - 13) / st) * st + 13; x < x1 + st; x += st) { ctx.beginPath(); ctx.arc(x, y, 1.3, 0, TAU); ctx.fill(); }
}
// reading-time check input: every text written on the page with its screen box
window.TEXTS = t => {
  const c = cam(t), out = [];
  PAGE_TEXTS.forEach(({ T, t0 }, i) => {
    if (t < t0) return;
    const x0 = T.x + T.chars[0].ox, x1 = x0 + T.tot, y0 = T.y - T.size * 0.85, y1 = T.y + T.size * 0.3, [a0, b0] = toScreen(c, x0, y0), [a1, b1] = toScreen(c, x1, y1);
    out.push({ id: 'p' + i, text: T.s, x0: a0, y0: b0, x1: a1, y1: b1 });
  });
  return out;
};
const FROM = +(QS.get('from') || 0);
function renderFilm(t) {
  const f = Math.round(t * FPS); BOIL = Math.floor(f / 2) % 3;
  paper(cam(t));
  for (const e of EL) { if (t < e.t0) continue; SEED = e.seed; e.draw(clamp((t - e.t0) / e.d)); }
}
async function boot() {
  document.documentElement.style.background = document.body.style.background = PAPER;
  GLY = await (await fetch('glyphs.json')).json();
  await Promise.all(['KB', 'PH'].map(f => document.fonts.load(`40px ${f}`, 'Ag')));
  await loadLogos(); makeGrain(); buildPage(); CAMK = camKeys();
  window.DUR = Math.ceil((K.end + 0.5) * FPS) / FPS - FROM;
  window.render = t => renderFilm(t + FROM);
  window.EV = []; window.KEYS = K;
  window.render(0); window.READY = true;
}
boot();
