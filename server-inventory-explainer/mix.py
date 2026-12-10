"""Score + foley + narration → out/mix.wav.  Run events.mjs first (events.json).
Score: a synthesized 120 bpm motorik pulse, one instrument added per rule of the system (TREATMENT.md, cue map).
Foley: dry print-shop materials (metal type, paper, steel ruler, utility knife), driven by the page's events."""
import os, sys, json, numpy as np, soundfile as sf
from scipy.signal import resample_poly
from scipy.ndimage import maximum_filter1d, uniform_filter1d
HERE = os.path.dirname(os.path.abspath(__file__))
LIB = os.environ['LIB']
sys.path.insert(0, os.path.join(LIB, 'core/audio'))
import sfx
from sfx import SR, t_, env_exp, bp, lp, hp, noise, norm, add

rng = np.random.default_rng(14)
E = json.load(open(os.path.join(HERE, 'events.json')))
DUR = E['dur'] + .3; N = int(DUR * SR)
ev = E['ev']
CH = {e['n']: e['t'] for e in ev if e['type'] == 'chapter'}
BEAT = .5

# ---------------- score ----------------
def kick(v=1.0):
    d = .35; tt = t_(d); f = 48 + 70 * np.exp(-tt / .03)
    return norm(np.sin(2 * np.pi * np.cumsum(f) / SR) * env_exp(d, .12) + .25 * np.sin(4 * np.pi * np.cumsum(f) / SR) * env_exp(d, .05)) * v
def hat(v=1.0):
    d = .05; return norm(hp(noise(d), 7000) * env_exp(d, .012)) * v
def bass(f, d=.24, v=1.0):
    tt = t_(d); x = sum(a * np.sin(2 * np.pi * f * k * tt) for k, a in [(1, 1), (2, .45), (3, .22)])
    return norm(lp(x, 900) * np.minimum(1, tt / .006) * env_exp(d, .12)) * v
def pluck(f, d=.5, v=1.0):
    tt = t_(d); x = sum(a * np.sin(2 * np.pi * f * k * tt) * env_exp(d, .25 / k) for k, a in [(1, 1), (2, .5), (3, .3), (4, .12)])
    return norm(x * np.minimum(1, tt / .002)) * v
def bell(f, v=1.0):
    d = .9; tt = t_(d); return norm(np.sin(2 * np.pi * f * tt) * env_exp(d, .3) + .3 * np.sin(2 * np.pi * f * 2.76 * tt) * env_exp(d, .08)) * v
mtof = lambda m: 440 * 2 ** ((m - 69) / 12)

ROOT = {1: 45, 2: 45, 3: 41, 4: 48, 5: 43, 6: 45, 7: 41, 8: 48, 9: 43, 10: 45, 11: 50, 12: 41, 13: 48, 14: 45}   # A F C G … per chapter
ARP = [0, 7, 12, 15, 19, 15, 12, 7]
def chapter_at(t): return max([n for n, t0 in CH.items() if t0 <= t + 1e-6] or [1])

mus = np.zeros((N, 2))
# silences: before the answer (hard stop on the downbeat) and before the question to Claude
mark3 = min(e['t'] for e in ev if e['type'] == 'clackBig' and e['t'] >= CH[3])
SIL = [(CH[3] - 1.0, mark3)]
for e in ev:
    if e['type'] == 'silence': SIL.append((e['t'], e['t'] + e['d']))
glides = sorted(e['t'] for e in ev if e['type'] in ('glideOn', 'glideOff'))
GL = [(glides[i], glides[i + 1]) for i in range(0, len(glides), 2)]
land = [e['t'] for e in ev if e['type'] == 'thump'][-1]
END = land + 2.0
silent = lambda t: any(a - .01 <= t < b for a, b in SIL) or t >= END
drums_out = lambda t: any(a <= t < b + 1.0 for a, b in GL)

nb = int(END / BEAT * 4)
for i in range(nb):                 # sixteenths
    t = i * BEAT / 4; c = chapter_at(t); r = ROOT[c]
    if silent(t): continue
    if t >= land and i % 16: continue                      # the close resolves to a single kick per bar
    beat16 = i % 16
    if not drums_out(t):
        if (c == 1 and beat16 == 0) or (c >= 2 and beat16 in (0, 8)) or (c >= 8 and beat16 == 14):
            add(mus, kick(), t, .55)
        if c >= 5 and i % 2 == 0 and t < land: add(mus, hat(), t, .10 if i % 4 else .05, pan=.25)
    if c >= 3 and i % 2 == 0 and t < land:
        add(mus, bass(mtof(r - 12 + (7 if (i // 2) % 4 == 3 else 0))), t, .30)
    if c >= 7 and t < land:
        add(mus, pluck(mtof(r + 12 + ARP[i % 8])), t, .05, pan=-.3)
    if c >= 8 and i % 3 == 0 and t < land:                 # a second voice in threes against fours: the process phasing
        add(mus, pluck(mtof(r + 24 + ARP[(i // 3) % 8])), t, .03, pan=.35)
# the lost server sings: a sine glide while it moves
for a, b in GL:
    d = b - a + .4; tt = t_(d); f = mtof(69) * 2 ** (np.clip(tt / (b - a), 0, 1) * 7 / 12)
    x = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.minimum(1, tt / .05) * np.minimum(1, (d - tt) / .3)
    add(mus, x, a, .12)
# bells on live hosts (discovery)
PENT = [0, 3, 5, 7, 10]
for e in ev:
    if e['type'] == 'bell': add(mus, bell(mtof(81 + PENT[e.get('p', 0)])), e['t'], .05 * e.get('g', 1) * 4, pan=float(rng.uniform(-.4, .4)))

# ---------------- foley (print-shop materials) ----------------
def type_clack(big=False):
    d = .12 if big else .07; tt = t_(d); p = .92 + rng.random() * .16
    x = hp(noise(d), 2500) * env_exp(d, .0012) * .9
    x += sum(a * np.sin(2 * np.pi * f * p * tt + rng.random() * 6) * env_exp(d, tau) for f, a, tau in [(3300, .45, .010), (5100, .25, .006), (1250, .35, .016)])
    x += np.sin(2 * np.pi * (140 if big else 420) * p * tt) * env_exp(d, .03 if big else .012) * (.9 if big else .35)
    return norm(x)
def rule_line(): d = .05; return norm(bp(noise(d), 3000, 9000) * np.sin(np.pi * t_(d) / d) ** 2)
def knife(d=.3):
    n = noise(d); tt = t_(d); out = np.zeros_like(n); hop = 240
    for i in range(0, len(n), hop):
        f = 1500 + 4500 * (i / len(n)) ** 1.5; s = bp(n[max(0, i - 1200):i + hop], f * .8, min(f * 1.25, 20000))[-hop:]; out[i:i + len(s)] = s
    out *= np.minimum(1, tt / (d * .7)) ** 1.5 * np.exp(-np.maximum(0, tt - d * .8) / .02)
    sn = t_(.08); out[-len(sn):] += (np.sin(2 * np.pi * 4200 * sn) * env_exp(.08, .012) + hp(noise(.08), 4000) * env_exp(.08, .003)) * .8
    return norm(out)
def paper():
    d = .25; tt = t_(d)
    return norm(lp(noise(d), 900) * env_exp(d, .03) + np.sin(2 * np.pi * 110 * tt) * env_exp(d, .04) * .6 + hp(noise(d), 3000) * env_exp(d, .006) * .4)
def thunk(): d = .12; tt = t_(d); return norm(np.sin(2 * np.pi * 95 * tt) * env_exp(d, .025) + bp(noise(d), 300, 1500) * env_exp(d, .006) * .6)
def slide(d=.4): tt = t_(d); return norm(bp(noise(d), 700, 5000) * np.sin(np.pi * tt / d) ** 1.5)
def snap_():
    d = .05; tt = t_(d)
    return norm(hp(noise(d), 1500) * env_exp(d, .002) + np.sin(2 * np.pi * 1900 * tt) * env_exp(d, .007) * .6 + np.sin(2 * np.pi * 620 * tt) * env_exp(d, .01) * .4)
def thump(): d = .45; tt = t_(d); return norm(np.sin(2 * np.pi * 58 * tt * (1 - .25 * tt)) * env_exp(d, .09) + lp(noise(d), 250) * env_exp(d, .02) * .4)
def tick(): d = .03; tt = t_(d); return norm(np.sin(2 * np.pi * 3600 * tt) * env_exp(d, .004) + hp(noise(d), 5000) * env_exp(d, .001) * .5)
def key_(): d = .04; tt = t_(d); return norm(bp(noise(d), 1200, 6000) * env_exp(d, .004) + np.sin(2 * np.pi * 900 * tt) * env_exp(d, .006) * .3)

FOLEY = {'clack': (type_clack, .16), 'clackBig': (lambda: type_clack(True), .30), 'rule': (rule_line, .08), 'knife': (knife, .22), 'paper': (paper, .22),
         'thunk': (thunk, .18), 'slide': (slide, .07), 'snap': (snap_, .12), 'thump': (thump, .40), 'tick': (tick, .08), 'key': (key_, .12), 'swish': (lambda: sfx.whoosh(.5), .10)}
fol = np.zeros((N, 2))
for e in ev:
    if e['type'] not in FOLEY: continue
    fn, gain = FOLEY[e['type']]; x = fn().astype(np.float64)
    at = e['t'] - (len(x) / SR - .02 if e['type'] == 'knife' else 0)   # the snick lands on the beat
    add(fol, x, max(0, at), gain * e.get('g', 1), pan=float(rng.uniform(-.25, .25)))
# room tone: a quiet paper room (near-silence, never digital zero except at the very end)
room = lp(noise(DUR), 400) * .0025
fol[:, 0] += room[:N]; fol[:, 1] += np.roll(room, 997)[:N]

# ---------------- narration ----------------
y, sr = sf.read(os.path.join(HERE, 'audio/narration_clean.wav'))
if y.ndim > 1: y = y.mean(1)
y = resample_poly(y, SR, sr); y = hp(y, 80); y = sfx.compress(y / (np.abs(y).max() + 1e-9), thr=.3, ratio=3, att=.003, rel=.1); y = sfx.compress(norm(y), thr=.18, ratio=4, att=.002, rel=.06); y = norm(y, .9)
vo = np.zeros((N, 2)); add(vo, y[:N], 0, .72)
vad = (np.abs(y) > .02).astype(float); vad = np.pad(vad, (0, max(0, N - len(vad))))[:N]
vad = maximum_filter1d(vad, size=int(.3 * SR)); vad = uniform_filter1d(vad, size=int(.25 * SR))
duck = 1 - .68 * vad                   # music ≈ −10 dB under the voice
mus *= duck[:, None]; fol *= (1 - .35 * vad)[:, None]

fol = np.stack([sfx.limit(fol[:, c] * 1.3, .12) for c in range(2)], 1)   # transients stay below the voice peaks
mix = mus * .2 + vo + fol
tail = int(min(N, (END + 1.5) * SR)); mix[tail:] *= 0          # digital zero after the last kick rings out
for c in range(2): mix[:, c] = sfx.limit(mix[:, c], .95)
print('crest', 20 * np.log10(np.abs(mix).max() / (np.sqrt(np.mean(mix[:int(END * SR)] ** 2)) + 1e-9)))
assert np.isfinite(mix).all()
os.makedirs(os.path.join(HERE, 'out'), exist_ok=True)
sf.write(os.path.join(HERE, 'out/mix.wav'), mix.astype(np.float32), SR, subtype='FLOAT')
db = lambda x: 20 * np.log10(np.sqrt(np.mean(x ** 2)) + 1e-9)
print(f'peak {20 * np.log10(np.abs(mix).max()):.1f} dBFS  voice {db(vo):.1f}  music {db(mus):.1f}  foley {db(fol):.1f}  dur {DUR:.1f}s')
for n in sorted(CH):
    a = int(CH[n] * SR); b = int(CH.get(n + 1, DUR) * SR)
    print(f'ch{n:02d} voice {db(vo[a:b]):6.1f}  music {db(mus[a:b] * .2):6.1f}  foley {db(fol[a:b]):6.1f}')
