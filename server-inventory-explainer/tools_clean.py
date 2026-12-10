"""Cut the expression tags Gemini read aloud out of narration.wav -> narration_clean.wav + words.json (re-timed)."""
import json, re, numpy as np, soundfile as sf, os
H = os.path.dirname(os.path.abspath(__file__)); A = os.path.join(H, 'audio')
y, sr = sf.read(os.path.join(A, 'narration.wav'))
T = json.load(open(os.path.join(A, 'transcript.json')))
TAG = re.compile(r'^(slowly|warmly|softly|excited|whispering)[.,?]?$|^(with|a|smile,)$', re.I)
words = [w for s in T for w in s['words']]
cuts = []                                    # (a, b) in old time
i = 0
while i < len(words):
    w = words[i]['w'].strip()
    if TAG.match(w) and re.match(r'(slowly|warmly|softly|excited|whispering)', w, re.I):
        j = i
        if w.lower().startswith('warmly') and words[i+1]['w'].strip() == 'with': j = i + 3   # "Warmly with a smile,"
        a = words[i]['t0'] - .04
        nxt = words[j+1]['t0'] if j + 1 < len(words) else len(y) / sr
        b = nxt - .12                        # keep a short breath before the next word
        if w.endswith(('.', '?')): b = min(nxt - .35, words[j]['t1'] + .5)   # whole-line tag: keep the sentence pause
        cuts.append((a, max(a, b)))
        for k in range(i, j + 1): words[k]['cut'] = True
        i = j + 1
    else: i += 1
def shift(t): return t - sum(min(b, max(t, a)) - a for a, b in cuts)
keep = np.ones(len(y), bool)
for a, b in cuts: keep[int(a*sr):int(b*sr)] = False
out = y[keep]
# 10 ms fades at each splice to avoid clicks
for a, b in cuts:
    p = int(shift(a) * sr); n = int(.01 * sr)
    if n < p < len(out) - n: out[p-n:p] *= np.linspace(1, 0, n); out[p:p+n] *= np.linspace(0, 1, n)
sf.write(os.path.join(A, 'narration_clean.wav'), out, sr)
segs = []
for s in T:
    ws = [{'w': w['w'].strip(), 't0': round(shift(w['t0']), 3), 't1': round(shift(w['t1']), 3)} for w in s['words'] if not w.get('cut')]
    if ws: segs.append({'t0': ws[0]['t0'], 't1': ws[-1]['t1'], 'words': ws, 'text': ' '.join(w['w'] for w in ws)})
json.dump(segs, open(os.path.join(A, 'words.json'), 'w'), indent=0)
print('cuts', [(round(a, 2), round(b, 2)) for a, b in cuts]); print('dur', len(out) / sr, 'segs', len(segs))
assert len(cuts) == 8, len(cuts)
