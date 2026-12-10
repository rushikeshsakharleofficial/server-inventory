// ServerInventory — a workflow film in Swiss Motion Graphics.
// Picture is a pure function of time. Narration timings come from audio/words.json (whisper, tags cut).
import { E, seg, lerp, clamp, snap, lin, steps } from './ease.js';

const cv = document.getElementById('c'), g = cv.getContext('2d');
const W = 1920, H = 1080, M = 96, GU = 24, CW = (W - 2 * M - 11 * GU) / 12;
const cx = i => M + i * (CW + GU);
const RX = cx(5), RR = W - M, RW = RR - RX;            // right page
const LW = cx(5) - GU - M;                              // left page width
const C = { page: '#F2F0EA', paper: '#FFFFFF', ink: '#141414', g1: '#E2DFD8', g2: '#C9C5BB', g3: '#8A867D', sig: '#FF5A00' };
const E8 = .25, E16 = .125, BEAT = .5;
const q = x => Math.round(x / E16) * E16;               // visual onsets on the music grid (sixteenths at 120 bpm)

await Promise.all(['300', '400', '500', '600', '700', '800', '900'].map(w => document.fonts.load(`${w} 40px Archivo`)));
const S = await (await fetch('audio/words.json')).json();
const AUDIO_END = S[S.length - 1].t1;
const DUR = Math.ceil((AUDIO_END + 3.2) * 24) / 24;

// ---------- logos (the repo's own files), printed in ink ----------
const LOGO_SRC = { aws: 'aws.svg', gcp: 'gcp.svg', azure: 'azure_a.png', do: 'digitalocean_a.png', linode: 'linode_a.png', ovh: 'ovh.png', nutanix: 'nutanix.svg', cloudflare: 'cloudflare.svg', contabo: 'contabo.svg' };
const LOGO_NAME = { aws: 'AWS', gcp: 'Google Cloud', azure: 'Azure', do: 'DigitalOcean', linode: 'Linode', ovh: 'OVHcloud', nutanix: 'Nutanix', cloudflare: 'Cloudflare', contabo: 'Contabo' };
const LOGO = {};
await Promise.all(Object.entries(LOGO_SRC).map(([k, f]) => new Promise((ok, bad) => {
  const im = new Image(); im.onload = () => {
    const h = 240, w = Math.round(h * (im.naturalWidth || 128) / (im.naturalHeight || 128));
    const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d');
    x.drawImage(im, 0, 0, w, h); x.globalCompositeOperation = 'source-in'; x.fillStyle = C.ink; x.fillRect(0, 0, w, h);
    LOGO[k] = c; ok();
  }; im.onerror = () => bad(new Error('logo ' + f)); im.src = 'logos/' + f;
})));

// ---------- words ----------
const low = s => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const wt = (i, k = 0) => { const ws = S[i].words; return ws[(k + ws.length) % ws.length].t0; };
const wf = (i, s) => { const w = S[i].words.find(w => low(w.w).includes(low(s))); if (!w) throw new Error(`word "${s}" not in seg ${i}: ${S[i].text}`); return w.t0; };
const tq = (i, s) => q(typeof s === 'number' ? wt(i, s) : wf(i, s));

// display text: whisper spelling → the product's spelling
const FIX = [[/Server inventory|server inventory/g, 'ServerInventory'], [/self -hosted multi -cloud/g, 'self-hosted, multi-cloud'], [/front -end/g, 'front end'], [/fast API backend/g, 'FastAPI back end'],
  [/AP scheduler/g, 'APScheduler'], [/on -prem/g, 'on-prem'], [/web socket/g, 'WebSocket'], [/CloudFlare/g, 'Cloudflare'], [/fernet/g, 'Fernet'], [/built -in/g, 'built-in'], [/chron/g, 'cron'],
  [/TOTP2 factor/g, 'TOTP two-factor'], [/Docker compose/g, 'docker compose'], [/infrastructure, you control/g, 'infrastructure you control'], [/One call to sync, stop/g, 'One call to sync stop'],
  [/Group servers, however/g, 'Group servers however'], [/Digital Ocean/g, 'DigitalOcean'], [/^open source/, 'Open source'], [/^the backend/, 'The back end'], [/^there are/, 'There are'], [/^and it simply/, 'And it simply'],
  [/^what servers/, 'What servers'], [/^your servers/, 'Your servers'], [/backend/g, 'back end'], [/Here, it is matched/, 'Here it is matched']];
const disp = i => { let s = S[i].words.map(w => w.w).join(' '); for (const [a, b] of FIX) s = s.replace(a, b); return s; };

// ---------- chapters ----------
const CH = [
  [0, 'The question'], [4, 'The problem'], [11, 'The answer'], [18, 'Architecture'], [27, 'Install'], [37, 'First run'], [44, 'Credentials'],
  [55, 'Sync'], [66, 'Schedule'], [72, 'Discovery'], [83, 'Explore'], [94, 'Access'], [103, 'Automation'], [114, 'ServerInventory'],
].map(([s0, title], n) => ({ n: n + 1, s0, title }));
CH.forEach((c, i) => { c.s1 = i + 1 < CH.length ? CH[i + 1].s0 - 1 : S.length - 1; c.t0 = i ? Math.round((S[c.s0].t0 - .3) / BEAT) * BEAT : 0; });
CH.forEach((c, i) => c.t1 = i + 1 < CH.length ? CH[i + 1].t0 : DUR);
const PAN = .5;

// captions: consecutive segments merge unless the gap gives a real pause; one caption never crosses a chapter
const CAPS = [];
for (const c of CH) {
  let cur = null;
  for (let i = c.s0; i <= c.s1; i++) {
    if (cur && (S[i].t0 - S[i - 1].t1 >= .6 || cur.segs.length >= 3)) cur = null;
    if (!cur) { cur = { ch: c.n, segs: [] }; CAPS.push(cur); }
    cur.segs.push(i);
  }
}
// a caption that would be on screen < 1.9 s joins the next one
for (let j = 0; j < CAPS.length - 1; j++) { const a = CAPS[j], b = CAPS[j + 1]; if (a.ch === b.ch && S[b.segs[0]].t0 - S[a.segs[0]].t0 < 1.9) { a.segs.push(...b.segs); CAPS.splice(j + 1, 1); j--; } }
CAPS.forEach((k, j) => {
  k.t0 = q(S[k.segs[0]].t0) - E16; const end = S[k.segs.at(-1)].t1;
  const nx = CAPS[j + 1]; const lim = nx && nx.ch === k.ch ? q(S[nx.segs[0]].t0) - E16 - .05 : CH[k.ch - 1].t1 - PAN;
  k.t1 = Math.min(lim, end + 3); k.speech = end - S[k.segs[0]].t0;
  // display words with times (distributed over whisper words, so merged/split spellings still follow the voice)
  k.words = [];
  for (const i of k.segs) { const ws = disp(i).split(' '), src = S[i].words; ws.forEach((w, j) => k.words.push({ w, t: q(src[Math.floor(j * src.length / ws.length)].t0) })); }
});
for (const k of CAPS) if (k.t1 - k.t0 < 1.8 || k.t1 - (k.t0 + k.speech) < .45) console.warn('short caption', k.t1 - k.t0, k.words.map(w => w.w).join(' '));

// ---------- events for the mixer ----------
const EV = []; const ev = (t, type, o = {}) => EV.push({ t: +t.toFixed(3), type, ...o });
CH.forEach(c => { ev(c.t0, 'chapter', { n: c.n }); if (c.n > 1) { ev(c.t0 - PAN, 'slide'); ev(c.t0, 'paper'); } for (let k = 0; k < 2; k++) ev(c.t0 + k * E8, 'thunk'); });

// ---------- drawing helpers ----------
let T = 0;                                    // current time, set per frame
const F = (w, s) => g.font = `${w} ${s}px Archivo`;
function txt(s, x, y, w, sz, col = C.ink, ls = sz >= 90 ? -sz * .02 : 0, al = 'left') {
  F(w, sz); g.letterSpacing = ls + 'px'; g.fillStyle = col; g.textAlign = al; g.fillText(s, x, y); g.letterSpacing = '0px'; g.textAlign = 'left';
}
function mw(s, w, sz, ls = sz >= 90 ? -sz * .02 : 0) { F(w, sz); g.letterSpacing = ls + 'px'; const m = g.measureText(s).width; g.letterSpacing = '0px'; return m; }
// clip-reveal text: rises from below its baseline at tin, leaves upward at tout
function rt(s, x, y, w, sz, tin, col = C.ink, tout = 1e9, al = 'left') {
  const p = snap(T, tin, E8); if (p <= 0) return; const o = snap(T, tout, E8); if (o >= 1) return;
  const ww = mw(s, w, sz) + 12, x0 = al === 'right' ? x - ww + 6 : x - 6;
  g.save(); g.beginPath(); g.rect(x0, y - sz * 1.02, ww, sz * 1.3); g.clip();
  txt(s, x, y + (1 - p) * sz * 1.15 - o * sz * 1.3, w, sz, col, undefined, al); g.restore();
}
const note = (s, x, y, tin, col = C.g3, tout) => rt(s, x, y, 500, 17, tin, col, tout);
function rect(x, y, w, h, col) { g.fillStyle = col; g.fillRect(x, y, w, h); }
// a bar wiped in from the left (or from the top with dir 'y')
function bar(x, y, w, h, tin, col = C.ink, dir = 'x', d = E8) {
  const p = snap(T, tin, d); if (p <= 0) return; g.fillStyle = col;
  if (dir === 'x') g.fillRect(x, y, w * p, h); else g.fillRect(x, y, w, h * p);
}
// a line drawn along its length, linear
function rule(x0, y0, x1, y1, tin, d = .25, col = C.ink, lw = 1) {
  const p = lin(T, tin, tin + d); if (p <= 0) return;
  g.strokeStyle = col; g.lineWidth = lw; g.beginPath(); g.moveTo(x0, y0); g.lineTo(lerp(x0, x1, p), lerp(y0, y1, p)); g.stroke();
}
// knife cut: a thin line crosses (linear, ends at tk), then the element collapses to its midline
function cut(tk, x0, x1, ymid, draw) {
  if (T < tk + .02) { draw(); if (T > tk - .22) { const p = lin(T, tk - .22, tk); g.strokeStyle = C.ink; g.lineWidth = 2; g.beginPath(); g.moveTo(x0 - 20, ymid); g.lineTo(lerp(x0 - 20, x1 + 20, p), ymid); g.stroke(); } return; }
  const c = 1 - snap(T, tk + E16 + E8, E8); if (c <= 0) return;
  g.save(); g.translate(0, ymid); g.scale(1, c); g.translate(0, -ymid); draw(); g.restore();
}
function logo(k, x, y, w, h, tin = -1, al = 'center') {
  const p = snap(T, tin, E8); if (p <= 0) return; const L = LOGO[k];
  const s = Math.min(w / L.width, h / L.height), dw = L.width * s, dh = L.height * s;
  const dx = al === 'left' ? x : x + (w - dw) / 2, dy = y + (h - dh) / 2;
  g.save(); g.beginPath(); g.rect(x - 2, y - 2, w + 4, h * p + 4); g.clip(); g.drawImage(L, dx, dy, dw, dh); g.restore();
}
function cell(x, y, w, h, tin, col = C.paper) { bar(x, y, w, h, tin, col, 'y'); }
function grid(t0, alpha = 1, rows = 0) {         // the page's 12-column field, hairlines
  g.globalAlpha = alpha;
  for (let i = 0; i <= 12; i++) { const x = i < 12 ? cx(i) : W - M; const p = lin(T, t0 + i * .04, t0 + i * .04 + .6); if (p <= 0) continue; rect(x, M - 40, 1, (H - 2 * M + 80) * p, C.g1); if (i < 12 && i) rect(x - GU, M - 40, 1, (H - 2 * M + 80) * p, C.g1); }
  for (let r = 0; r < rows; r++) { const y = M + r * 96; const p = lin(T, t0 + r * .03, t0 + r * .03 + .5); if (p > 0) rect(M, y, (W - 2 * M) * p, 1, C.g1); }
  g.globalAlpha = 1;
}

// ---------- the left page: numeral, title, spoken line ----------
const NUMW = {};
function leftPage(c) {
  const n = String(c.n).padStart(2, '0'), sz = 330;
  // the numeral climbs in four eased steps, optically flush left
  F(900, sz); g.letterSpacing = -sz * .045 + 'px'; const m = g.measureText(n); g.letterSpacing = '0px';
  const lb = m.actualBoundingBoxLeft || 0, p = steps(T, c.t0, c.t0 + 1, 4), base = 400;
  g.save(); g.beginPath(); g.rect(M - 20, base - sz * .78, LW + 40, sz * .8); g.clip();
  F(900, sz); g.letterSpacing = -sz * .045 + 'px'; g.fillStyle = C.ink; g.fillText(n, M + lb - 2, base + (1 - p) * sz * .8); g.letterSpacing = '0px'; g.restore();
  rule(M, 456, M + LW, 456, c.t0 + .25, .5);
  rt(c.title, M, 508, 600, 34, q(c.t0 + .5), C.g3);
  rt(`${n} / 14`, M + LW, 508, 500, 17, q(c.t0 + .5), C.g3, 1e9, 'right');
  // spoken line
  for (const k of CAPS) if (k.ch === c.n && T >= k.t0 - .3 && T < k.t1 + .3) caption(k);
}
function caption(k) {
  let sz = 46, lh = 58, lines;
  for (; ;) {                           // fit inside the left page, max 6 lines
    lines = [[]]; let x = 0; const sp = mw(' ', 600, sz);
    for (const w of k.words) { const ww = mw(w.w, 600, sz); if (x + ww > LW && lines.at(-1).length) { lines.push([]); x = 0; } lines.at(-1).push({ ...w, x, ww }); x += ww + sp; }
    if (lines.length <= 6 || sz <= 32) break; sz -= 3; lh = Math.round(sz * 1.26);
  }
  lines.forEach((L, li) => L.forEach(w => rt(w.w, M + w.x, 590 + li * lh, 600, sz, w.t, C.ink, k.t1)));
}
function footer(c) {
  rect(M, H - M - 18, W - 2 * M, 1, C.g2);
  if (T < q(S[116].t1 + .4) - E8) txt('ServerInventory — a self-hosted multi-cloud inventory', M, H - M + 8, 500, 17, C.g3);
  txt('12 col · 24 px baseline · 120 bpm', RX, H - M + 8, 500, 17, C.g3);
  const bar_ = Math.floor(T / 2) + 1;
  txt(`bar ${String(bar_).padStart(3, '0')}`, RR, H - M + 8, 500, 17, C.g3, 0, 'right');
}

// ---------- the exception: one lost server ----------
let SQ = { x: 0, y: 0, on: false };
function wander(t) { return { x: RX + RW * (.55 + .36 * Math.sin(t * .061 + 1.3)), y: 560 + 300 * Math.sin(t * .047 + .4) }; }
function square(x, y, s = 30, label = 'off grid') {
  rect(x - s / 2, y - s / 2, s, s, C.sig);
  const r = x > RR - 260;                       // keep the readout on the page
  txt(`x ${x.toFixed(1)}  y ${y.toFixed(1)}  ·  ${label}`, r ? x - s / 2 - 12 : x + s / 2 + 12, y + 6, 500, 15, C.g3, 0, r ? 'right' : 'left');
}

// ---------- chapter artifacts (right page) ----------
const ART = {};
const K = {};                                  // key times per chapter, computed once (also drive the foley)
const key = (n, name, t, type) => { (K[n] ||= {})[name] = t; if (type) ev(t, type); return t; };

// 1 — the question: an empty record card
{
  const rows = [['SERVER', 0], ['CLOUD', 1], ['ACCOUNT', 2], ['IP ADDRESS', 3]];
  rows.forEach(([, i]) => key(1, 'r' + i, tq(i, 0), 'clack'));
  key(1, 'card', q(.25), 'rule');
  ART[1] = () => {
    const x = RX, y = 220, w = cx(10) - GU - RX;
    rule(x, y, x + w, y, K[1].card, .6, C.ink, 2);
    note('record — unknown', x, y - 16, K[1].card);
    rows.forEach(([lab, i]) => {
      const yy = y + 60 + i * 96, t0 = K[1]['r' + i];
      rule(x, yy + 28, x + w, yy + 28, t0 - E8, .3, C.g2);
      rt(lab, x, yy, 600, 19, t0, C.g3);
      rt('—', x + 260, yy + 6, 300, 54, t0 + E16, C.g2);
    });
  };
}
// 2 — the problem: eight places
{
  const L8 = ['aws', 'gcp', 'azure', 'do', 'linode', 'ovh', 'nutanix', 'cloudflare'];
  const t4 = S[4], t5 = S[5];
  L8.forEach((k, i) => key(2, 'l' + i, q(t4.t0 + i * (t4.t1 - t4.t0 + .4) / 8), 'clack'));
  L8.forEach((k, i) => key(2, 'g' + i, q(t5.t0 + i * (S[6].t1 - t5.t0) / 8), 'tick'));
  key(2, 'drift', tq(7, 'drift'), 'slide'); key(2, 'stale', tq(7, 'stale'), 'slide');
  key(2, 'hand', tq(8, 'hand'), 'swish'); key(2, 'cred', tq(9, 'credentials'), 'clack'); key(2, 'topo', tq(9, 'topology'), 'clack');
  key(2, 'worry', tq(10, 'worry'), 'thump');
  ART[2] = () => {
    const cw = (RW - 3 * GU) / 4, ch = 170;
    L8.forEach((k, i) => {
      const x = RX + (i % 4) * (cw + GU), y = 120 + Math.floor(i / 4) * (ch + GU);
      cell(x, y, cw, ch, K[2]['l' + i]); logo(k, x + 30, y + 26, cw - 60, 70, K[2]['l' + i] + E16);
      rt(LOGO_NAME[k], x + 16, y + ch - 46, 600, 17, K[2]['l' + i] + E8, C.g3);
      bar(x + 16, y + ch - 30, cw - 32, 12, K[2]['g' + i], C.g1); note('login', x + 16, y + ch - 50 + 72, K[2]['g' + i]);
    });
    // the spreadsheet that drifts and goes stale
    const y0 = 600, rh = 40;
    for (let r = 0; r < 6; r++) {
      const sh = snap(T, K[2].drift + r * E16, E8) * ((r % 3) - 1) * (CW + GU) * .5;
      const stale = snap(T, K[2].stale + r * E16, E8);
      const col = stale > .5 ? C.g2 : C.ink;
      const y = y0 + r * rh;
      rule(RX, y + rh - 8, RR, y + rh - 8, K[2].drift - 1.2 + r * .06, .3, C.g1);
      [['web-0' + (r + 1), 0], [['aws', 'gcp', 'azure', 'do', 'ovh', 'linode'][r], 2], ['10.0.' + (r * 3 + 1) + '.' + (11 + r * 7), 4], ['owner?', 6]].forEach(([s, c]) => rt(s, RX + c * (CW + GU) + sh * (c ? 1 : 0), y + 22, 500, 20, K[2].drift - 1.2 + r * .06, col));
    }
    // credentials + topology handed over (they leave the page)
    const out = snap(T, K[2].worry - .5, .6);
    g.save(); g.translate(out * 900, 0);
    [['credentials', K[2].cred, 0], ['topology', K[2].topo, 1]].forEach(([s, t0, i]) => {
      const x = RX + 4 * (CW + GU) + i * 2 * (CW + GU), y = 880;
      cell(x, y, 2 * CW + GU, 60, t0, C.ink); rt(s, x + 14, y + 38, 600, 22, t0 + E16, C.paper);
    });
    g.restore();
    rt('→ third party', RX, 920, 600, 22, K[2].hand, C.ink);
  };
}
// 3 — the answer
{
  key(3, 'mark', tq(11, 0), 'clackBig');
  const types = [['Servers', 13, 'Servers'], ['Databases', 13, 'databases'], ['Kubernetes clusters', 13, 'Kubernetes'], ['Block storage', 14, 'block'], ['Object storage', 14, 'object'], ['DNS records', 15, 'DNS']];
  types.forEach(([, s, w], i) => key(3, 'b' + i, tq(s, w), 'snap'));
  key(3, 'one', tq(15, 'dashboard'), 'thump');
  [['open', 16, 'open'], ['mit', 16, 'MIT'], ['ctl', 17, 'control']].forEach(([n, s, w]) => key(3, n, tq(s, w), 'clack'));
  const len = [.95, .55, .35, .62, .28, .47];
  ART[3] = () => {
    rt('ServerInventory', RX - 4, 250, 800, 118, K[3].mark);
    note('self-hosted · multi-cloud · inventory and operations console', RX, 300, K[3].mark + E8);
    types.forEach(([lab, ,], i) => {
      const y = 380 + i * 62, t0 = K[3]['b' + i];
      rt(lab, RX, y + 30, 600, 26, t0); bar(cx(8), y + 6, (RR - cx(8)) * len[i], 30, t0 + E16);
    });
    rule(RX, 776, RR, 776, K[3].one, .5, C.ink, 2); rt('one dashboard', RX, 818, 700, 30, K[3].one);
    [['open source', 'open', 0], ['MIT licence', 'mit', 1], ['your infrastructure', 'ctl', 2]].forEach(([s, k, i]) => {
      const x = RX + i * 2 * (CW + GU) * 1.17, y = 860;
      cell(x, y, 2.2 * (CW + GU), 64, K[3][k], C.ink); rt(s, x + 16, y + 41, 600, 22, K[3][k] + E16, C.paper);
    });
  };
}
// 4 — architecture: a plan view
{
  const B = {
    react: [0, 0, 'React front end', 'TanStack · Tailwind'], api: [2, 0, 'FastAPI back end', 'REST · JWT · WebSocket'], db: [2, 2, 'PostgreSQL 16', 'servers · credentials · IAM'],
    sched: [0, 2, 'APScheduler', 'cron jobs'], cloud: [4, 0, 'Provider APIs', 'AWS · GCP · Azure · …'], ssh: [4, 2, 'On-prem hosts', 'over SSH'],
  };
  const tB = { react: tq(19, 'React'), api: tq(19, 'API'), db: tq(22, 'PostgreSQL'), sched: tq(23, 'scheduler'), cloud: tq(24, 'cloud'), ssh: tq(25, 'SSH') };
  for (const k in tB) key(4, k, tB[k], 'snap');
  key(4, 'rest', tq(19, 'REST'), 'rule'); key(4, 'jwt', tq(20, 'JWT'), 'tick'); key(4, 'ws', tq(21, 'WebSocket'), 'rule');
  key(4, 'zero', tq(26, 'agents'), 'clackBig');
  const bw = 2 * CW + GU - 30, bh = 150, X = i => RX + i * (CW + GU) * 1.17, Y = r => 150 + r * 130;
  ART[4] = () => {
    for (const [k, [c, r, a, b]] of Object.entries(B)) {
      const x = X(c), y = Y(r), t0 = K[4][k];
      g.strokeStyle = C.ink; g.lineWidth = 2; const p = snap(T, t0, E8); if (p <= 0) continue;
      rect(x, y, bw, bh * p, C.paper); g.strokeRect(x, y, bw, bh * p);
      rt(a, x + 16, y + 44, 700, 24, t0 + E16); note(b, x + 16, y + bh - 20, t0 + E8);
    }
    const mid = (k, side) => { const [c, r] = B[k]; const x = X(c), y = Y(r); return side === 'r' ? [x + bw, y + bh / 2] : side === 'l' ? [x, y + bh / 2] : side === 'b' ? [x + bw / 2, y + bh] : [x + bw / 2, y]; };
    const ln = (a, b, t0, lab, dy = -12) => { rule(...a, ...b, t0, .4, C.ink, 2); if (lab) rt(lab, (a[0] + b[0]) / 2 - 40, (a[1] + b[1]) / 2 + dy, 600, 16, t0 + .2, C.g3); };
    ln(mid('react', 'r'), mid('api', 'l'), K[4].rest, 'REST + JWT', -14);
    if (T > K[4].ws) { g.setLineDash([6, 6]); ln([mid('api', 'l')[0], mid('api', 'l')[1] + 40], [mid('react', 'r')[0], mid('react', 'r')[1] + 40], K[4].ws, 'WebSocket', 30); g.setLineDash([]); }
    ln(mid('api', 'b'), mid('db', 't'), K[4].db);
    ln(mid('sched', 't'), [mid('sched', 't')[0], mid('api', 'b')[1] + 60], K[4].sched); ln([mid('sched', 't')[0], mid('api', 'b')[1] + 60], [mid('api', 'b')[0] - 60, mid('api', 'b')[1] + 60], K[4].sched + .4);
    ln(mid('api', 'r'), mid('cloud', 'l'), K[4].cloud); ln([mid('api', 'r')[0], mid('api', 'r')[1] + 40], [mid('ssh', 'l')[0], mid('ssh', 'l')[1]], K[4].ssh);
    // no agents: one giant zero
    const z = K[4].zero;
    rt('0', RX - 10, 930, 900, 300, z); rt('agents installed', RX + 230, 900, 700, 40, z + E8); note('cloud via provider APIs · on-prem via SSH', RX + 230, 930, z + E8 + E16);
  };
}
// 5 — install: a spec sheet
{
  const L = [['$ git clone …/server-inventory.git', 28, 'Clone'], ['$ cp backend/.env.example .env', 28, 'copy']];
  const SEC = [['POSTGRES_PASSWORD', 30, 'database'], ['SECRET_KEY', 30, 'JWT'], ['CREDENTIAL_ENCRYPTION_KEY', 31, 'credential'], ['API_KEY_PEPPER', 32, 'pepper']];
  L.forEach(([, s, w], i) => key(5, 'l' + i, tq(s, w), 'clack')); SEC.forEach(([, s, w], i) => key(5, 's' + i, tq(s, w), 'clack'));
  key(5, 'four', tq(29, 'four'), 'thunk'); key(5, 'up', tq(33, 'docker'), 'clackBig');
  ['Postgres', 'back', 'front'].forEach((w, i) => key(5, 'v' + i, tq(34, w), 'snap'));
  key(5, 'weak', tq(36, 'weak'), 'clack'); key(5, 'cut', tq(36, 'purpose'), 'knife');
  const mono = (s, x, y, t0, col = C.ink) => rt(s, x, y, 500, 24, t0, col);
  ART[5] = () => {
    L.forEach(([s], i) => mono(s, RX, 170 + i * 44, K[5]['l' + i]));
    rt('4', RX, 470, 900, 220, K[5].four); rt('secrets in .env', RX + 190, 300, 700, 30, K[5].four + E8);
    SEC.forEach(([s], i) => {
      const y = 280 + i * 48, x = RX + 190, t0 = K[5]['s' + i];
      if (i === 1) {
        cut(K[5].cut, x + 540, RR, y + 64, () => { rt('= changeme', x + 540, y + 70, 500, 20, K[5].weak, C.g3); });
        if (T > K[5].cut + .4) note('weak → refused in production', x + 540, y + 70, K[5].cut + .4, C.ink);
      }
      mono(s, x, y + 70, t0); bar(x + 400, y + 52, 110, 22, t0 + E16, C.ink);
    });
    mono('$ docker compose up -d --build', RX, 610, K[5].up);
    ['postgres', 'backend', 'frontend'].forEach((s, i) => {
      const y = 650 + i * 72, t0 = K[5]['v' + i];
      cell(RX, y, RW, 56, t0, C.paper); rt(s, RX + 20, y + 37, 700, 24, t0 + E16);
      bar(RX + 300, y + 20, (RW - 460) * (1 - i * .12), 16, t0 + E8, C.ink); rt('healthy', RR - 20, y + 37, 600, 20, t0 + BEAT, C.ink, 1e9, 'right');
    });
  };
}
// 6 — first run
{
  key(6, 'card', tq(37, 'setup'), 'paper');
  ['username', 'password'].forEach((w, i) => key(6, 'f' + i, tq(38, w), 'clack'));
  key(6, 'admin', tq(39, 'administrator'), 'thump'); key(6, 'nodef', tq(40, 'default'), 'tick');
  key(6, 'lock', tq(42, 'locks'), 'knife'); key(6, 'code', tq(43, '409'), 'clackBig');
  ART[6] = () => {
    const x = RX, y = 140, w = 4 * (CW + GU) - GU, h = 560;
    cut(K[6].lock, x, x + w, y + h / 2, () => {
      cell(x, y, w, h, K[6].card, C.paper);
      rt('/setup', x + 30, y + 70, 800, 44, K[6].card + E16);
      note('Create the first operator account for this instance', x + 30, y + 104, K[6].card + E8);
      [['Username', 'f0', 'admin'], ['Full name', 'f0', 'Ada Ops'], ['Password', 'f1', '••••••••••••'], ['Confirm password', 'f1', '••••••••••••']].forEach(([lab, k, val], i) => {
        const yy = y + 150 + i * 78, t0 = K[6][k] + (i % 2 ? E8 : 0);
        rt(lab, x + 30, yy, 600, 18, t0, C.g3); rule(x + 30, yy + 52, x + w - 30, yy + 52, t0, .3, C.ink);
        rt(val, x + 30, yy + 42, 500, 26, t0 + E16);
      });
      cell(x + 30, y + h - 90, w - 60, 60, K[6].admin, C.ink); rt('administrator created', x + 50, y + h - 50, 700, 24, K[6].admin + E16, C.paper);
    });
    note('no default credentials', x + w + GU, y + 30, K[6].nodef, C.ink);
    if (T > K[6].lock) { rt('/setup  →  locked, permanently', x, y + h / 2 + 10, 700, 28, K[6].lock + .4); }
    const c = K[6].code;
    rt('409', x - 8, 900, 900, 230, c); rt('Conflict', cx(10), 820, 700, 36, c + E8); note('POST /api/setup/bootstrap · admin exists', cx(10), 852, c + E8 + E16);
  };
}
// 7 — credentials
{
  const L8 = [['aws', 'AWS'], ['gcp', 'Google'], ['azure', 'Azure'], ['do', 'DigitalOcean'], ['linode', 'Linode'], ['ovh', 'OVH'], ['contabo', 'Contabo'], ['nutanix', 'Nutanix']];
  L8.forEach(([k, w], i) => key(7, k, tq(i < 3 ? 45 : 46, w === 'DigitalOcean' ? 'Digital' : w), 'clack'));
  const FIELDS = [['access keys', 48, 'Access'], ['service account file', 48, 'service'], ['subscription ID', 49, 'subscription'], ['API token', 49, 'token']];
  FIELDS.forEach(([, s, w], i) => key(7, 'f' + i, tq(s, w), 'tick'));
  key(7, 'dns', tq(50, 'Cloudflare'), 'snap'); key(7, 'sep', tq(51, 'never'), 'rule');
  key(7, 'enc', tq(52, 'encrypted'), 'clack'); key(7, 'fernet', tq(52, 'Fernet'), 'tick'); key(7, 'dump', tq(54, 'dump'), 'paper'); key(7, 'nothing', tq(54, 'nothing'), 'thump');
  ART[7] = () => {
    const cw = (RW - 3 * GU) / 4, ch = 150;
    note('compute credentials', RX, 120, K[7].aws);
    L8.forEach(([k], i) => {
      const x = RX + (i % 4) * (cw + GU), y = 140 + Math.floor(i / 4) * (ch + GU), t0 = K[7][k];
      cell(x, y, cw, ch, t0, C.paper); logo(k, x + 24, y + 20, cw - 48, 64, t0 + E16);
      const enc = T > K[7].enc + i * E16;
      rt(enc ? '•••••••• encrypted' : 'credential ✓', x + 16, y + ch - 22, 600, 16, enc ? K[7].enc + i * E16 : t0 + E8, C.ink);
    });
    // fields
    FIELDS.forEach(([s], i) => { const y = 520; rt(s, RX + i * (cw + GU), y, 600, 20, K[7]['f' + i]); rule(RX + i * (cw + GU), y + 12, RX + i * (cw + GU) + cw, y + 12, K[7]['f' + i], .25, C.g2); });
    // DNS, kept apart
    rule(RX, 580, RR, 580, K[7].sep, .5, C.ink, 3); note('DNS providers — separate', RX, 620, K[7].dns);
    cell(RX, 640, cw, ch, K[7].dns, C.paper); logo('cloudflare', RX + 24, 660, cw - 48, 64, K[7].dns + E16);
    rt('DNS token', RX + 16, 640 + ch - 22, 600, 16, K[7].dns + E8);
    // encryption
    const ex = RX + cw + GU;
    cell(ex, 640, 3 * cw + 2 * GU, 70, K[7].enc, C.ink); rt('Fernet · CREDENTIAL_ENCRYPTION_KEY', ex + 20, 685, 700, 22, K[7].fernet, C.paper);
    note('key lives outside the database', ex, 740, K[7].fernet + E8, C.ink);
    // a dump reveals nothing
    for (let r = 0; r < 4; r++) bar(ex, 770 + r * 26, (3 * cw + 2 * GU) * [.9, .7, .82, .5][r], 14, K[7].dump + r * E16, C.g1);
    rt('pg_dump → nothing readable', ex, 900, 700, 26, K[7].nothing);
  };
}
// 8 — sync
{
  const R = [['Servers', 56, 'servers'], ['Managed databases', 57, 'databases'], ['Kubernetes clusters', 57, 'Kubernetes'], ['Block storage', 58, 'block'], ['Object stores', 58, 'object'], ['DNS records', 58, 'DNS']];
  key(8, 'press', tq(55, 'sync'), 'clackBig');
  R.forEach(([, s, w], i) => key(8, 'r' + i, tq(s, w), 'snap'));
  key(8, 'live', tq(59, 'live'), 'tick');
  const NB = 12, b0 = q(S[59].t0), b1 = q(S[61].t1);
  for (let b = 0; b < NB; b++) ev(b0 + (b1 - b0) * b / NB, 'tick');
  key(8, 'stop', tq(63, 'stop'), 'knife'); key(8, 'fail', tq(64, 'Failures'), 'clack'); key(8, 'partial', tq(64, 'partial'), 'clack'); key(8, 'retry', tq(65, 'retry'), 'thump');
  const full = [.92, .38, .22, .7, .16, .55];
  ART[8] = () => {
    const bx = cx(8), bw = RR - bx;
    cell(RX, 140, 2 * CW + GU, 64, K[8].press, C.ink); rt('Sync now', RX + 20, 182, 700, 26, K[8].press + E16, C.paper);
    note('POST /api/sync  ·  progress over WebSocket', RX + 2 * (CW + GU), 182, K[8].press + E8);
    const prog = clamp(steps(T, b0, b1, NB)) * (T < K[8].stop ? 1 : 1);
    R.forEach(([lab], i) => {
      const y = 250 + i * 66, t0 = K[8]['r' + i];
      rt(lab, RX, y + 30, 600, 24, t0); rule(bx, y + 40, RR, y + 40, t0, .3, C.g2);
      const p = T < b0 ? .08 * snap(T, t0, E8) : Math.max(.08, prog);
      if (T > t0) rect(bx, y + 10, bw * full[i] * p, 28, C.ink);
    });
    // playhead (linear) — stopped by one call
    if (T > b0 && T < K[8].stop + .5) cut(K[8].stop, bx - 10, RR, 450, () => { const x = bx + bw * clamp(lin(T, b0, K[8].stop)); rect(x, 240, 2, 400, C.ink); });
    // the log, one line per batch
    const LOG = ['[aws · prod] batch 1/12 · 214 servers', '[gcp · data] batch 2/12 · 38 servers', '[azure · corp] batch 3/12 · 61 VMs', '[nutanix · dc1] batch 4/12 · 120 VMs', '[do · web] batch 5/12 · 22 droplets', '[cloudflare · dns] 1,904 records'];
    LOG.forEach((s, i) => rt(s, RX, 690 + i * 30, 500, 19, q(b0 + (b1 - b0) * i / 6), i === 5 ? C.ink : C.g3, 1e9));
    rt('POST /api/sync/stop', cx(9), 700, 700, 22, K[8].stop);
    [['failures surfaced', 'fail'], ['partial results kept', 'partial'], ['deadlock → batch retried ✓', 'retry']].forEach(([s, k], i) => rt(s, cx(9), 760 + i * 40, 600, 22, K[8][k]));
  };
}
// 9 — schedule: the grid means time
{
  key(9, 'fresh', tq(66, 'fresh'), 'thunk'); key(9, 'grid', tq(67, 'scheduler'), 'rule'); key(9, 'cal', tq(68, 'calendar'), 'clack'); key(9, 'cron', tq(69, 'chron'), 'clackBig');
  ['now', 'disable', 'delete'].forEach((w, i) => key(9, 'a' + i, tq(70, w), 'snap')); key(9, 'dns', tq(71, 'DNS'), 'clack');
  for (let d = 0; d < 7; d++) for (let h = 0; h < 24; h += 6) ev(K[9].cron + E8 + (d * 4 + h / 6) * E16, 'tick', { g: .5 });
  ART[9] = () => {
    const gx = RX, gy = 150, cw = (RW - 6 * 8) / 7, rh = 15.5;
    ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].forEach((d, i) => {
      const x = gx + i * (cw + 8); rt(d, x, gy - 14, 600, 17, K[9].grid + i * E16, C.g3);
      for (let h = 0; h < 24; h++) {
        const t0 = K[9].grid + (i + h * .25) * .03; if (T < t0) continue;
        const on = h % 6 === 0 && T > K[9].cron + E8 + (i * 4 + h / 6) * E16;
        rect(x, gy + h * rh, cw * snap(T, t0 + .2, E8), rh - 3, on ? C.ink : C.g1);
      }
    });
    note('one row = one hour', gx, gy + 24 * rh + 26, K[9].cal);
    rt('0 */6 * * *', RX, 620 + 120, 800, 120, K[9].cron); note('cron expression — or the calendar and time picker', RX, 790, K[9].cron + E8);
    [['Run now', C.ink, C.paper], ['Disable', C.paper, C.ink], ['Delete', C.paper, C.ink]].forEach(([s, bg, fg], i) => {
      const x = RX + i * 2 * (CW + GU), y = 830, t0 = K[9]['a' + i];
      cell(x, y, 2 * CW + GU, 56, t0, bg); rt(s, x + 18, y + 37, 700, 22, t0 + E16, fg);
    });
    rt('+ DNS records, same schedule', RX, 940, 700, 24, K[9].dns);
  };
}
// 10 — discovery: the grid means addresses
{
  key(10, 'q', tq(72, 'machines'), 'thunk'); key(10, 'cidr', tq(73, 'CIDR'), 'clackBig'); key(10, 'ssh', tq(73, 'SSH'), 'clack');
  key(10, 'scan', tq(74, 'scans'), 'rule'); const sEnd = q(S[75].t1);
  key(10, 'three', tq(76, 'three'), 'snap'); key(10, 'times', tq(77, 'three'), 'snap');
  [['machine-id', 78, 'machine'], ['DMI product UUID', 79, 'UUID'], ['SSH host key fingerprint', 79, 'fingerprint'], ['hostname + MAC', 80, 'MAC']].forEach(([, s, w], i) => key(10, 'id' + i, tq(s, w), 'clack'));
  key(10, 'one', tq(81, 'record'), 'thump'); key(10, 'pin', tq(82, 'pinned'), 'clack'); key(10, 'rej', tq(82, 'rejected'), 'knife');
  const live = []; for (let i = 0; i < 256; i++) { const h = Math.sin(i * 12.9898) * 43758.5453; if (h - Math.floor(h) < .2) live.push(i); }
  const nics = [37, 118, 201];
  live.forEach(i => { if (!nics.includes(i)) ev(K[10].scan + (sEnd - K[10].scan) * (Math.floor(i / 16) + .5) / 16, 'bell', { g: .25, p: i % 5 }); });
  ART[10] = () => {
    const n = 16, sz = 34, gp = 6, gx = RX, gy = 160;
    rt('10.0.4.0/24', gx, 128, 800, 30, K[10].cidr); note('256 addresses · SSH credential: ops-key', gx + 240, 128, K[10].ssh);
    const scanRow = (T - K[10].scan) / (sEnd - K[10].scan) * n;
    const merge = snap(T, K[10].one, .5);
    for (let i = 0; i < 256; i++) {
      const r = Math.floor(i / n), c = i % n, x = gx + c * (sz + gp), y = gy + r * (sz + gp);
      const t0 = K[10].cidr + (r + c) * .012; if (T < t0) continue;
      let col = C.g1;
      if (live.includes(i) && scanRow > r + .5) col = C.ink;
      if (nics.includes(i) && T > K[10].three) col = C.ink;
      if (nics.includes(i) && merge > 0) continue;
      rect(x, y, sz * snap(T, t0 + .2, E8), sz, col);
    }
    if (T > K[10].scan && T < sEnd + .3) rect(gx - 8, gy + clamp(scanRow / n) * n * (sz + gp), n * (sz + gp) + 8, 2, C.ink);
    // the three NICs of one server → one record
    nics.forEach((i, j) => {
      const r = Math.floor(i / n), c = i % n, x = gx + c * (sz + gp), y = gy + r * (sz + gp);
      if (T > K[10].times && merge <= 0) { g.strokeStyle = C.ink; g.lineWidth = 2; g.strokeRect(x - 5, y - 5, sz + 10, sz + 10); note('nic' + j, x + sz + 8, y + 22, K[10].times + j * E16, C.ink); }
      if (merge > 0) { const tx = cx(10) + j * (sz + 2), ty = 700; rect(lerp(x, tx, merge), lerp(y, ty, merge), sz + (merge > .99 ? 2 : 0), sz, C.ink); }
    });
    const ix = cx(10) - 30;
    rt('identity chain', ix, 180, 700, 24, K[10].id0);
    ['machine-id', 'DMI product UUID', 'SSH host key', 'hostname + MAC'].forEach((s, i) => { rt(`${i + 1}  ${s}`, ix, 230 + i * 44, 600, 20, K[10]['id' + i]); rule(ix, 242 + i * 44, RR, 242 + i * 44, K[10]['id' + i], .3, C.g2); });
    rt('one server', cx(10), 790, 800, 34, K[10].one); note('one record', cx(10), 820, K[10].one + E8, C.ink);
    rt('host key pinned ✓', cx(10) - 30, 900, 700, 20, K[10].pin);
    cut(K[10].rej, cx(10) - 30, RR, 932, () => rt('changed key', cx(10) - 30, 940, 700, 20, K[10].pin + E8, C.g3));
    if (T > K[10].rej + .4) rt('rejected', cx(10) - 30, 940, 700, 20, K[10].rej + .4);
  };
}
// 11 — explore: found
{
  key(11, 'pay', tq(83, 'payoff'), 'thunk'); key(11, 'filter', tq(84, 'filter'), 'clack'); key(11, 'ip', tq(85, 'IP'), 'tick'); key(11, 'pub', tq(85, 'public'), 'tick');
  key(11, 'open', tq(86, 'Open'), 'paper'); const tFound = key(11, 'found', q(wf(86, 'server') + 1.6), 'thump');
  const NODES = [['VPC', 86, 'VPC'], ['Security group', 87, 'security'], ['NIC', 87, 'network'], ['Firewall', 88, 'firewalls'], ['Load balancer', 88, 'load'], ['Disk', 88, 'disks']];
  NODES.forEach(([, s, w], i) => key(11, 'n' + i, tq(s, w), 'snap'));
  key(11, 'click', tq(89, 'Click'), 'tick'); key(11, 'nut', tq(90, 'Nutanix'), 'clack'); key(11, 'grp', tq(92, 'Group'), 'snap'); key(11, 'roll', tq(93, 'roll'), 'thump');
  ev(K[11].open, 'glideOn'); ev(tFound, 'glideOff');
  const ROWS = [['web-prod-01', 'aws', '10.0.4.11', 'eu-west-1'], ['db-core-02', 'gcp', '10.8.0.4', 'us-central1'], ['api-edge-03', 'azure', '172.16.2.9', 'westeurope'], ['build-04', 'do', '64.225.3.18', 'fra1'], ['vm-dc1-05', 'nutanix', '192.168.10.40', 'dc1']];
  ART[11] = () => {
    // the server list, filtered
    cell(RX, 120, RW, 44, K[11].filter, C.paper); rt('⌕  provider: any   scope: public | private', RX + 16, 150, 500, 18, K[11].filter + E16, C.g3);
    const tableOut = snap(T, K[11].open, .5);
    g.save(); g.globalAlpha = 1; g.translate(0, -tableOut * 0);
    ROWS.forEach(([n, p, ip, rg], i) => {
      const y = 190 + i * 44, t0 = K[11].pay + .5 + i * E16;
      if (tableOut >= 1 && i > 0) return;
      const sc = i ? 1 - tableOut : 1;
      if (sc <= 0) return;
      g.save(); g.translate(0, y + 20); g.scale(1, sc); g.translate(0, -(y + 20));
      rt(n, RX, y + 28, 600, 20, t0); logo(p, cx(7), y + 8, 60, 26, t0 + E16, 'left'); rt(ip, cx(8) + 20, y + 28, 500, 20, i ? t0 : K[11].ip); rt(rg, cx(10), y + 28, 500, 18, t0, C.g3);
      rule(RX, y + 40, RR, y + 40, t0, .3, C.g1); g.restore();
    });
    g.restore();
    // resource map around the found server
    const mx = RX + RW * .42, my = 560, rad = 230;
    NODES.forEach(([lab], i) => {
      const a = -Math.PI / 2 + i * Math.PI * 2 / NODES.length, x = mx + Math.cos(a) * rad * 1.25, y = my + Math.sin(a) * rad, t0 = K[11]['n' + i];
      rule(mx, my, x, y, t0, .3, C.ink, 1.5);
      const w = mw(lab, 700, 20) + 32; cell(x - w / 2, y - 22, w, 44, t0 + .25, C.paper);
      if (T > t0 + .25) { g.strokeStyle = C.ink; g.lineWidth = 1.5; g.strokeRect(x - w / 2, y - 22, w, 44); }
      rt(lab, x - w / 2 + 16, y + 8, 700, 20, t0 + .3);
    });
    if (T > K[11].click) { const a = -Math.PI / 2 + Math.PI * 2 * 3 / 6, x = mx + Math.cos(a) * rad * 1.25, y = my + Math.sin(a) * rad; note('click → /server-detail', x - 70, y + 50, K[11].click, C.ink); }
    note('Nutanix: NICs with subnet + state', RX, 880, K[11].nut, C.ink);
    // the record card from the opening, now filled
    const cxp = cx(10) - 20, cy0 = 660;
    [['SERVER', 'web-prod-01'], ['CLOUD', 'AWS'], ['ACCOUNT', 'prod'], ['IP ADDRESS', '10.0.4.11']].forEach(([a, b], i) => { rt(a, cxp, cy0 + i * 52, 600, 15, tFound + i * E16, C.g3); rt(b, cxp, cy0 + 26 + i * 52, 700, 22, tFound + E16 + i * E16); });
    rt('found', cxp, cy0 - 30, 800, 30, tFound);
    // groups and stats roll it up
    [['groups', 'grp'], ['dashboard', 'roll'], ['stats', 'roll']].forEach(([s, k], i) => { const x = RX + i * 2 * (CW + GU); cell(x, 930, 2 * CW + GU, 44, K[11][k] + i * E16, C.ink); rt(s, x + 14, 960, 700, 20, K[11][k] + i * E16 + E16, C.paper); });
  };
  K[11].mx = RX + RW * .42; K[11].my = 560;
}
// 12 — access
{
  const U = ['admin', 'ops', 'dev', 'audit'], FE = ['servers', 'sync', 'discovery', 'credentials', 'settings', 'users'];   // backend/app/permissions.py
  key(12, 'not', tq(94, 'everything'), 'thunk'); key(12, 'm', tq(95, 'Permissions'), 'rule'); key(12, 'act', tq(96, 'action'), 'snap'); key(12, 'sa', tq(97, 'super'), 'clackBig');
  key(12, 'jwt', tq(98, 'JWT'), 'clack'); key(12, 'totp', tq(98, 'TOTP'), 'clack'); key(12, 'ldap', tq(98, 'LDAP'), 'clack');
  key(12, 'log', tq(100, 'event'), 'paper'); key(12, 'logo', tq(101, 'logo'), 'snap'); key(12, 'brand', tq(102, 'brand'), 'thump');
  const PERM = [[1, 1, 1, 1, 1, 1], [1, 1, 1, 0, 0, 0], [1, 0, 0, 0, 0, 1], [1, 0, 1, 0, 0, 0]];
  PERM.forEach((r, i) => r.forEach((v, j) => { if (v && i) ev(K[12].m + E8 + (i + j) * E16, 'tick', { g: .5 }); }));
  ART[12] = () => {
    const cw = 104, rh = 50, x0 = RX + 120, y0 = 190;
    FE.forEach((f, j) => rt(f, x0 + j * (cw + 8), y0 - 18, 600, 15, K[12].m + j * E16, C.g3));
    U.forEach((u, i) => {
      rt(u, RX, y0 + i * (rh + 8) + 32, 600, 22, K[12].m + i * E16);
      PERM[i].forEach((v, j) => {
        const t0 = i === 0 ? K[12].sa + j * E16 : K[12].m + E8 + (i + j) * E16;
        const x = x0 + j * (cw + 8), y = y0 + i * (rh + 8);
        rect(x, y, cw, rh, C.g1); if (v) bar(x, y, cw, rh, t0, C.ink);
      });
    });
    rt('super admin — computed live', RX, y0 + 4 * (rh + 8) + 30, 700, 22, K[12].sa);
    [['JWT', 'jwt', 'sign-in, 14-day remember-me'], ['482 913', 'totp', 'TOTP two-factor'], ['LDAP', 'ldap', 'directory sign-in']].forEach(([a, k, b], i) => {
      const x = RX + i * 2 * (CW + GU) * 1.17, y = 520;
      cell(x, y, 2.2 * (CW + GU), 120, K[12][k], C.paper); rt(a, x + 18, y + 62, 800, 40, K[12][k] + E16); note(b, x + 18, y + 100, K[12][k] + E8);
    });
    // the event log scrolls (a column read top to bottom)
    const LOG = ['settings · ssh_port → 22', 'credential · aws-prod created', 'sync · started by admin', 'discovery · 10.0.4.0/24 run', 'iam · ops += discovery:write', 'branding · logo uploaded', 'sync · finished · 455 servers', 'api-key · created by admin'];
    const sc = Math.max(0, T - K[12].log) * 30;
    g.save(); g.beginPath(); g.rect(RX, 680, 4 * (CW + GU), 290); g.clip();
    if (T > K[12].log) LOG.forEach((s, i) => { const y = 700 + i * 34 - sc % 34 * 0 - Math.min(sc, 120); rt(s, RX, y + 20, 500, 19, K[12].log + i * E16, i % 2 ? C.g3 : C.ink); });
    g.restore(); note('event log', RX, 674, K[12].log, C.ink);
    // your own logo on the login page
    const lx = cx(9) + 30, ly = 690, lw = RR - lx;
    cell(lx, ly, lw, 270, K[12].logo, C.paper); bar(lx + 30, ly + 30, 70, 70, K[12].logo + E8, C.ink);
    rt('your brand', lx + 120, ly + 76, 800, 28, K[12].brand); bar(lx + 30, ly + 140, lw - 60, 26, K[12].brand + E16, C.g1); bar(lx + 30, ly + 180, lw - 60, 26, K[12].brand + E8, C.g1);
    note('login', lx + 30, ly + 240, K[12].brand + E8);
  };
}
// 13 — automation
{
  key(13, 'key', tq(104, 'API'), 'clackBig'); key(13, 'carry', tq(105, 'permissions'), 'snap'); key(13, 're', tq(106, 'rechecks'), 'tick');
  key(13, 'rm', tq(107, 'removing'), 'knife'); key(13, 'narrow', tq(108, 'narrows'), 'thump');
  const EP = [['servers', 109, 'servers'], ['ip-inventory', 109, 'IPs'], ['databases', 109, 'databases'], ['kubernetes', 110, 'Kubernetes'], ['block-storage', 110, 'storage'], ['discovery/jobs', 110, 'discovery'], ['sync', 110, 'sync'], ['resource-map/server/{id}', 110, 'resource']];   // routers/public_api.py
  EP.forEach(([, s, w], i) => key(13, 'e' + i, tq(s, w), 'tick'));
  key(13, 'mcp', tq(111, 'MCP'), 'clackBig'); key(13, 'claude', tq(111, 'Claude'), 'snap');
  const Q = 'What servers do I have on AWS?', q0 = q(S[112].t0), q1 = q(S[112].t1);
  for (let i = 0; i < Q.length; i++) if (Q[i] !== ' ') ev(q0 + (q1 - q0) * i / Q.length, 'key', { g: .6 });
  ev(q(S[111].t1) + .1, 'silence', { d: q0 - q(S[111].t1) });
  key(13, 'ans', tq(113, 'answers'), 'thump');
  ART[13] = () => {
    cell(RX, 130, 4 * (CW + GU), 80, K[13].key, C.ink); rt('si_live_7f3a••••••••••••', RX + 20, 182, 600, 28, K[13].key + E16, C.paper);
    note('Access → API keys · shown once', RX, 240, K[13].key + E8);
    // key scopes ∩ owner's live permissions
    const bx = cx(9) + 10, bw = RR - bx;
    rt('owner', bx, 150, 600, 18, K[13].carry, C.g3); rt('key', bx, 220, 600, 18, K[13].carry, C.g3);
    const own = T < K[13].rm + .2 ? 1 : .6;
    bar(bx, 160, bw * own, 28, K[13].carry, C.ink); bar(bx, 230, bw * own, 28, K[13].carry + E8, C.ink);
    if (T > K[13].rm - .3 && T < K[13].rm + .7) cut(K[13].rm, bx + bw * .6, RR, 210, () => { rect(bx + bw * .6, 160, bw * .4, 28, C.ink); rect(bx + bw * .6, 230, bw * .4, 28, C.ink); });
    note('every request re-checks: key ∩ owner', bx, 290, K[13].re, C.ink);
    // endpoints
    rt('/public/v1', RX, 340, 800, 30, K[13].e0);
    EP.forEach(([s], i) => rt('/' + s, RX + (i % 4) * (CW + GU) * 1.75, 390 + Math.floor(i / 4) * 40, 500, 18, K[13]['e' + i]));
    // MCP: ask Claude
    const cy0 = 500, ch = 460;
    cell(RX, cy0, RW, ch, K[13].mcp, C.paper);
    rt('MCP server  ·  mcp-server/server.py', RX + 24, cy0 + 44, 700, 22, K[13].mcp + E16);
    rt('Claude', RX + 24, cy0 + 90, 600, 18, K[13].claude, C.g3);
    const n = Math.floor(clamp(lin(T, q0, q1)) * Q.length);
    if (T > q0) { txt(Q.slice(0, n), RX + 24, cy0 + 150, 700, 40, C.ink); if (n < Q.length && Math.floor(T * 4) % 2 === 0) rect(RX + 26 + mw(Q.slice(0, n), 700, 40), cy0 + 118, 3, 40, C.ink); }
    const A = [['web-prod-01', '10.0.4.11', 'eu-west-1'], ['api-edge-07', '10.0.6.20', 'eu-west-1'], ['batch-11', '10.2.0.9', 'us-east-1']];
    logo('aws', RX + 24, cy0 + 196, 70, 40, K[13].ans, 'left');
    A.forEach(([a, b, c], i) => { const y = cy0 + 280 + i * 50; rt(a, RX + 24, y, 700, 24, K[13].ans + E8 + i * E16); rt(b, cx(8), y, 500, 22, K[13].ans + E8 + i * E16); rt(c, cx(10), y, 500, 20, K[13].ans + E8 + i * E16, C.g3); });
  };
}
// 14 — close: everything is cut away; the square takes its place
{
  key(14, 'one', tq(114, 'dashboard'), 'clack'); key(14, 'cloud', tq(114, 'cloud'), 'clack'); key(14, 'host', tq(114, 'host'), 'clack');
  key(14, 'your', tq(115, 'servers'), 'snap'); key(14, 'data', tq(115, 'data'), 'snap');
  const land = key(14, 'land', q(S[116].t1 - .2), 'thump');
  for (let i = 0; i < 3; i++) ev(K[14].host + .5 + i * BEAT, 'knife');
  ev(CH[13].t0 + .3, 'glideOn'); ev(land - E8, 'glideOff');
  ART[14] = () => {
    const cells = 7 * 5, cw = (RW - 6 * GU) / 7, rh = 120;
    // a grid of cells, all filled: one dashboard, every cloud, every host
    for (let i = 0; i < cells; i++) {
      const c = i % 7, r = Math.floor(i / 7), x = RX + c * (cw + GU), y = 140 + r * (rh + GU);
      if (i === 17) { rect(x, y, cw, rh, C.g1); continue; }       // one place left empty — for the lost server
      const t0 = [K[14].one, K[14].cloud, K[14].host][Math.min(2, Math.floor(i / 12))] + (i % 12) * .04;
      rect(x, y, cw, rh, C.g1); bar(x, y, cw, rh, t0, C.paper);
      const pk = ['aws', 'gcp', 'azure', 'do', 'linode', 'ovh', 'nutanix', 'contabo', 'cloudflare'][i % 9];
      if (T > t0) logo(pk, x + 14, y + 20, cw - 28, rh - 60, t0 + E16);
    }
    rt('your servers', RX, 900, 700, 30, K[14].your); rt('your data', RX + 3 * (CW + GU), 900, 700, 30, K[14].data);
  };
  K[14].slot = { x: RX + 3 * ((RW - 6 * GU) / 7 + GU) + ((RW - 6 * GU) / 7) / 2, y: 140 + 2 * (120 + GU) + 60 };
}

// ---------- the frame ----------
function chapterLayer(c) {
  leftPage(c);
  if (ART[c.n]) ART[c.n]();
}
function squarePos() {
  const c11 = CH[10], c14 = CH[13];
  if (T < K[11].open) return { ...wander(T), label: 'off grid' };
  const from = wander(K[11].open), p = lin(T, K[11].open, K[11].found);       // linear, unsnapped: the exception
  if (T < c14.t0 - PAN) return { x: lerp(from.x, K[11].mx, p), y: lerp(from.y, K[11].my, p), label: p < 1 ? 'off grid' : 'found', layer: 11 };
  // the close: it drifts back in, pauses, then — once — snaps to the grid
  const s = K[14].slot, ent = { x: RR - 40, y: 980 }, mid = { x: s.x + 220, y: s.y + 190 };
  const a = lin(T, c14.t0 + .3, c14.t0 + 3.5), b = snap(T, K[14].land, .5);
  const x = b > 0 ? lerp(mid.x, s.x, b) : lerp(ent.x, mid.x, a), y = b > 0 ? lerp(mid.y, s.y, b) : lerp(ent.y, mid.y, a);
  return { x, y, label: b >= 1 ? 'on grid' : 'off grid', size: b >= 1 ? lerp(30, 0, 0) : 30, landed: b };
}
function renderFilm(t) {
  T = t;
  rect(0, 0, W, H, C.page);
  grid(0, 1);
  // which chapters are on screen: hard pan by one page at every chapter start
  const i = CH.findIndex(c => t < c.t1), cur = CH[i < 0 ? CH.length - 1 : i], nxt = CH[cur.n];
  const sq = squarePos();
  const drawSq = (c) => { if (sq.layer ? sq.layer === c.n : true) { if (sq.landed >= 1) drawLanded(sq); else square(sq.x, sq.y); } };
  if (nxt && t > nxt.t0 - PAN) {
    const p = snap(t, nxt.t0, PAN);
    g.save(); g.translate(-W * p, 0); chapterLayer(cur); if (sq.layer === cur.n) drawSq(cur); g.restore();
    g.save(); g.translate(W * (1 - p), 0); chapterLayer(nxt); g.restore();
    if (!sq.layer) drawSq(cur);
  } else {
    chapterLayer(cur); if (!sq.layer || sq.layer === cur.n) drawSq(cur);
  }
  footer(cur);
  // the end card, flush left in the corner
  const ec = q(S[116].t1 + .4);
  if (t > ec - E8) { rect(M, H - M - 70, LW, 70, C.page); rt('ServerInventory', M, H - M - 20, 800, 46, ec); note('self-hosted · open source · MIT', M + 400, H - M - 26, ec + E8); }
}
function drawLanded(sq) {
  const s = K[14].slot, cw = (RW - 6 * GU) / 7;
  rect(s.x - cw / 2, s.y - 60, cw, 120, C.sig);
  txt('web-prod-01', s.x - cw / 2 + 10, s.y + 32, 600, 15, C.ink); txt('on grid', s.x - cw / 2 + 10, s.y + 52, 500, 15, C.ink);
}

window.DUR = DUR;
window.EV = EV.sort((a, b) => a.t - b.t);
window.SUBS = CAPS.map(k => ({ t0: +k.t0.toFixed(2), t1: +k.t1.toFixed(2), text: k.words.map(w => w.w).join(' ') }));
window.SEGSUBS = S.map((x, i) => ({ t0: +Math.max(0, x.t0 - .05).toFixed(2), t1: +Math.max(x.t1 + .6, x.t0 + 1.8).toFixed(2), text: disp(i) }));
window.CHAPTERS = CH.map(c => ({ n: c.n, title: c.title, t0: c.t0, t1: c.t1 }));
window.render = renderFilm;
window.READY = true;
