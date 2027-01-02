"""Real candles with the trades the research programs make on them, for src/core/gama.test.ts.
usage: python3 strategies_fixture.py <folder with BTC_PERP.f64>"""
import json, os, sys
import numpy as np
HERE = os.path.dirname(os.path.abspath(__file__)); DATA = sys.argv[1]
sys.path.insert(0, HERE + '/../popular')
import test as q
m = np.fromfile(DATA + '/BTC_PERP.f64').reshape(-1, 7); rows = lambda b: [[int(t), *map(float, x)] for t, *x in zip(*b[:5])]
at = lambda y, mo, d: int((np.datetime64(f'{y}-{mo:02}-{d:02}') - np.datetime64('1970-01-01')).astype(int)) * q.DAY
cut = lambda a, b: m[(m[:, 0] >= a) & (m[:, 0] < b)]
D = q.bars(cut(at(2022, 1, 1), at(2027, 1, 1)), 1440); sg = q.signals(*D, q.DAY); out = dict(days=rows(D))
for k, name in (('keltner', 'Keltner breakout'), ('rsi2', 'RSI(2) with 200 average')):
    p = np.maximum(sg[name][0], 0); b = np.flatnonzero(np.diff(np.r_[0, p, 0]))
    out[k] = [[int(D[0][i]) + q.DAY, int(D[0][j]) + q.DAY, float(D[4][i]), float(D[4][j])] for i, j in zip(b[::2], b[1::2]) if j < len(D[4])]
# The bot counts 1440 candles as one block. Here they are hours.
H = q.bars(cut(at(2026, 1, 1), at(2026, 3, 2)), 60); b = q.bot(np.c_[H[0], H[1], H[2], H[3], H[4], H[5], H[5]]); out['hours'] = rows(H); out['dca'] = dict(deals=b['deals'], end=b['end'])
# The scalp program needs a file of its own, here with 1-minute candles of 20 days.
part = cut(at(2026, 11, 1), at(2026, 11, 21)); tmp = os.path.join(DATA, 'fixture_part'); os.makedirs(tmp, exist_ok=True); part.tofile(tmp + '/BTC_PERP.f64')
sys.argv = ['test.py', tmp]; ns = {}; exec(open(HERE + '/../scalps/test.py').read().split('rng = np.random')[0], ns)
out['m5'] = rows(q.bars(part, 5)); out['scalp'] = [[int(x[0]) + 300000, int(x[1]), float(x[2])] for x in ns['run'](*ns['S']['smalltarget'])]
json.dump(out, open(HERE + '/strategies_fixture.json', 'w'), separators=(',', ':'))
print({k: len(v) for k, v in out.items()}, out['dca'])
