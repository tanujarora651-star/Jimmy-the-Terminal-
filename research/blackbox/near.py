"""The third part of PREREGISTRATION.md. usage: python3 near.py <folder with BTC_PERP.f64 and ETH_PERP.f64>"""
import json, sys, time
from concurrent.futures import ProcessPoolExecutor
import numpy as np
from test import HERE, MIN, bars, run, smooth
from dots import CHARTS, D, KEY, WEEK, dot
NEAR = .5

def setups(m, big, step, near_by):
    """As react in test.py, with a touch that may miss the edge by near_by ATR. The last value: the edge was really touched."""
    t, o, h, l, c = bars(m, step); T, O, H, L, C = bars(m, big); k = big // step
    e9, e21 = smooth(c, .2, 9), smooth(c, 2 / 22, 21); pc = np.r_[c[0], c[:-1]]; atr = smooth(np.maximum(h, pc) - np.minimum(l, pc), 1 / 14, 14)
    mid, piv = (H + L) / 2, (H + L + C) / 3; far = 2 * piv - mid; top, bot = np.maximum(mid, far), np.minimum(mid, far); out = []
    for b in range(max(1, 60 // k + 1), len(T)):
        s = 1 if C[b - 1] > mid[b - 1] else -1; near, other = (top[b - 1], bot[b - 1]) if s > 0 else (bot[b - 1], top[b - 1])
        for i in range(b * k, min(b * k + k, len(t) - 1)):
            gap = s * ((l[i] if s > 0 else h[i]) - near)
            if gap <= near_by * atr[i] and s * (c[i] - near) > 0 and s * (c[i] - o[i]) > 0 and s * (e9[i] - e21[i]) > 0:
                e = o[i + 1]; x = min(other, l[i]) if s > 0 else max(other, h[i]); st = x - s * .5 * atr[i]; st = e - s * max(s * (e - st), .0015 * e); out.append(((i + 1) * step, s, e, st, i + 1, gap <= 0)); break
    return out, (c, e21)

def one(a):
    path, sym, tf = a; big, step, names = CHARTS[tf]; m = np.fromfile(f'{path}/{sym}_PERP.f64').reshape(-1, 7); m = m[int((-(m[0, 0] - 4 * D) % (7 * D)) / MIN):]
    up = [dot(m, n) for n in names.split()]; got = {}
    for name, by in (('touch', 0.), ('near', NEAR)):
        rows, ce = setups(m, big, step, by); rows = [r for r in rows if all(u[r[0] - 1] == r[1] for u in up)]; got[name] = run(m, [r[:5] for r in rows], *ce, step, big, '2R')
        if name == 'near': got['only near'] = run(m, [r[:5] for r in rows if not r[5]], *ce, step, big, '2R')
    return sym, tf, got

if __name__ == '__main__':
    rng = np.random.default_rng(9); G = {}
    with ProcessPoolExecutor(3) as pool:
        for sym, tf, got in pool.map(one, [(sys.argv[1], s, tf) for tf in CHARTS for s in ('BTC', 'ETH')]):
            for k, v in got.items(): G.setdefault((tf, k), {})[sym] = v
    res = {}
    for (tf, kind), T in G.items():
        x = np.concatenate(list(T.values())); u, ix = np.unique((x[:, 0] // (WEEK * MIN)).astype(int), return_inverse=True); S, N = np.bincount(ix, x[:, 1]), np.bincount(ix)
        B = np.array([(lambda k: S[k].sum() / N[k].sum())(rng.integers(0, len(u), len(u))) for _ in range(4000)]); avg = x[:, 1].mean(); yr = np.array([time.gmtime(a / 1000).tm_year for a in x[:, 0]])
        res[f'{tf} | {kind}'] = dict(trades=len(x), won=float((x[:, 1] > 0).mean()), avg=float(avg), before_costs=float(x[:, 2].mean()), low=float(np.quantile(B, .025)), high=float(np.quantile(B, .975)), p=float((1 + (B - avg >= avg).sum()) / 4001), stop=float(np.median(x[:, 3])), markets={s: float(v[:, 1].mean()) for s, v in T.items()}, years={int(y): float(x[yr == y, 1].mean()) for y in np.unique(yr)}, recent=float(x[yr >= 2023, 1].mean()))
    top = 0; main = [k for k in res if k.endswith('| near')]
    for j, k in enumerate(sorted(main, key=lambda k: res[k]['p'])):
        v = res[k]; top = max(top, min(1, (len(main) - j) * v['p'])); v['holm'] = top; v['passed'] = bool(min(v['markets'].values()) > 0 and top < .05 and v['trades'] >= 200 and sum(y > 0 for y in v['years'].values()) >= 4 and v['recent'] > 0)
    json.dump(res, open(HERE + '/results-near.json', 'w'), indent=1)
    for k, v in res.items(): print(f"{k:16} n={v['trades']:6} won={v['won']:.1%} avg={v['avg']:+.3f} gross={v['before_costs']:+.3f} [{v['low']:+.3f},{v['high']:+.3f}] BTC/ETH {v['markets']['BTC']:+.3f}/{v['markets']['ETH']:+.3f} recent={v['recent']:+.3f} {'' if 'passed' not in v else 'PASS' if v['passed'] else 'fail'}")
