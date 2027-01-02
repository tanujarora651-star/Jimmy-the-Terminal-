"""The second part of PREREGISTRATION.md. usage: python3 dots.py <folder with BTC_PERP.f64 and ETH_PERP.f64>"""
import json, sys, time
import numpy as np
from test import HERE, MIN, run, setups
H = 60 * MIN; D = 24 * H; WEEK = 7 * 1440
CHARTS = {'1m': (60, 1, 'H4 D'), '3m': (60, 3, 'H4 D'), '5m': (60, 5, 'H4 D'), '15m': (240, 15, 'D W'), '30m': (240, 30, 'D W'), '1h': (1440, 60, 'W M'), '4h': (1440, 240, 'W M'), '1d': (WEEK, 1440, 'M')}
KEY = {'H4': lambda t: t // (4 * H), 'D': lambda t: t // D, 'W': lambda t: (t - 4 * D) // (7 * D), 'M': lambda t: t.astype('datetime64[ms]').astype('datetime64[M]').astype(int)}

def dot(m, name):
    """For every minute: +1 above the box of the last finished period, -1 below, 0 inside or unknown."""
    k = KEY[name](m[:, 0]); a = np.flatnonzero(np.r_[True, k[1:] != k[:-1]]); h, l, c = np.maximum.reduceat(m[:, 2], a), np.minimum.reduceat(m[:, 3], a), m[np.r_[a[1:] - 1, len(m) - 1], 4]
    x = (h + l) / 2; y = 2 * (h + l + c) / 3 - x; n = np.repeat(np.arange(len(a)), np.diff(np.r_[a, len(m)])); ok = n > 1; n = np.maximum(n - 1, 0); return ok * ((m[:, 4] > np.maximum(x, y)[n]) * 1 - (m[:, 4] < np.minimum(x, y)[n]) * 1)

if __name__ == '__main__':
    rng = np.random.default_rng(8); res = {}; M = {s: np.fromfile(f'{sys.argv[1]}/{s}_PERP.f64').reshape(-1, 7) for s in ('BTC', 'ETH')}
    M = {s: m[int((-(m[0, 0] - 4 * D) % (7 * D)) / MIN):] for s, m in M.items()}  # starts on a Monday, so that weeks line up
    for s, m in M.items(): assert (np.diff(m[:, 0]) == MIN).all(), s
    up = {s: {n: dot(m, n) for n in KEY} for s, m in M.items()}
    for tf, (big, step, names) in CHARTS.items():
        got = {s: setups(m, big, step) for s, m in M.items()}
        for filt in (False, True):
            T = {}
            for s, m in M.items():
                # The signal candle has closed one minute before the fill.
                rows = [r for r in got[s][0]['react'] if not filt or all(up[s][n][r[0] - 1] == r[1] for n in names.split())]
                T[s] = run(m, rows, *got[s][1], step, big, '2R')
            x = np.concatenate(list(T.values())); u, ix = np.unique((x[:, 0] // (WEEK * MIN)).astype(int), return_inverse=True); S, N = np.bincount(ix, x[:, 1]), np.bincount(ix)
            B = np.array([(lambda k: S[k].sum() / N[k].sum())(rng.integers(0, len(u), len(u))) for _ in range(4000)]); avg = x[:, 1].mean(); yr = np.array([time.gmtime(a / 1000).tm_year for a in x[:, 0]])
            res[f'{tf} | {"dots agree" if filt else "all"}'] = dict(trades=len(x), won=float((x[:, 1] > 0).mean()), avg=float(avg), before_costs=float(x[:, 2].mean()), low=float(np.quantile(B, .025)), high=float(np.quantile(B, .975)), p=float((1 + (B - avg >= avg).sum()) / 4001), stop=float(np.median(x[:, 3])), markets={s: float(v[:, 1].mean()) for s, v in T.items()}, years={int(y): float(x[yr == y, 1].mean()) for y in np.unique(yr)}, recent=float(x[yr >= 2023, 1].mean()))
    top = 0
    for j, k in enumerate(sorted(res, key=lambda k: res[k]['p'])):
        v = res[k]; top = max(top, min(1, (len(res) - j) * v['p'])); v['holm'] = top; v['passed'] = bool(min(v['markets'].values()) > 0 and top < .05 and v['trades'] >= 200 and sum(y > 0 for y in v['years'].values()) >= 4 and v['recent'] > 0)
    json.dump(res, open(HERE + '/results-dots.json', 'w'), indent=1)
    for k, v in res.items(): print(f"{k:18} n={v['trades']:6} won={v['won']:.0%} avg={v['avg']:+.3f} gross={v['before_costs']:+.3f} [{v['low']:+.3f},{v['high']:+.3f}] holm={v['holm']:.3f} stop={v['stop']:.2%} {v['markets']['BTC']:+.3f}/{v['markets']['ETH']:+.3f} recent={v['recent']:+.3f} yrs={[round(y, 2) for y in v['years'].values()]} {'PASS' if v['passed'] else 'fail'}")
