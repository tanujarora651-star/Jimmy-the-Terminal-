"""Writes the filtered signals of dots.py from the last 400 days, and a small fixture for the unit test.
usage: python3 signals.py <folder with the .f64 files> <output folder>"""
import json, sys
import numpy as np
from dots import CHARTS, D, KEY, MIN, dot
from test import run, setups
out = {}; M = {}
for s in ('BTC', 'ETH'):
    m = np.fromfile(f'{sys.argv[1]}/{s}_PERP.f64').reshape(-1, 7); m = m[len(m) - 1 - (len(m) - 1) % 10080 - 65 * 10080:]; k = int((-(m[0, 0] - 4 * D) % (7 * D)) / MIN); m = m[k:]; M[s] = m; up = {n: dot(m, n) for n in KEY}; out[s] = {}
    for tf, (big, step, names) in CHARTS.items():
        rows, ce = setups(m, big, step); rows = [r for r in rows['react'] if all(up[n][r[0] - 1] == r[1] for n in names.split())]
        # Each signal on its own, so that its result does not depend on the trade before.
        out[s][tf] = [[int(m[r[0], 0]), r[1], float(r[2]), float(r[3]), float(run(m, [r], *ce, step, big, '2R')[0, 1])] for r in rows]
json.dump(out, open(sys.argv[2] + '/signals.json', 'w'))
def bars(m, k): n = len(m) // k; x = m[:n * k].reshape(n, k, 7); return [[int(a), float(b), float(c), float(d), float(e), round(float(f), 1)] for a, b, c, d, e, f in zip(x[:, 0, 0], x[:, 0, 1], x[:, :, 2].max(1), x[:, :, 3].min(1), x[:, -1, 4], x[:, :, 5].sum(1))]
T0 = 1797120000000; m = M['ETH']; m = m[m[:, 0] < T0 + 8 * 60 * MIN + 5 * MIN]
days = m[m[:, 0] >= T0 - 75 * D]; hours = m[m[:, 0] >= T0 - 3 * D]
json.dump({'at': T0 + 8 * 3600000 + 300000, '5m': bars(hours, 5)[-700:], '1h': bars(hours, 60), '4h': bars(hours, 240), '1d': bars(days, 1440), 'signals': [r for r in out['ETH']['5m'] if T0 - 2 * D <= r[0] < T0 + 8 * 3600000 + 300000]}, open(sys.argv[2] + '/fixture.json', 'w'), separators=(',', ':'))
