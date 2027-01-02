"""Black box (central pivot range) setups as written in PREREGISTRATION.md.
usage: python3 test.py <folder with BTC_PERP.f64 and ETH_PERP.f64>"""
import json, os, sys, time
import numpy as np
COST = .0007; MIN = 60000; HERE = os.path.dirname(os.path.abspath(__file__))
PAIRS = {'1h on 5m': (60, 5), '4h on 15m': (240, 15), '1d on 1h': (1440, 60)}

def bars(m, k): n = len(m) // k; x = m[:n * k].reshape(n, k, 7); return x[:, 0, 0], x[:, 0, 1], x[:, :, 2].max(1), x[:, :, 3].min(1), x[:, -1, 4]
def smooth(x, a, n):
    y = np.full(len(x), np.nan); v = y[n - 1] = x[:n].mean()
    for i in range(n, len(x)): v += a * (x[i] - v); y[i] = v
    return y

def setups(m, big, step):
    """Every candle that could open a trade: (index of the 1-minute row it fills at, side, entry, stop, kind, chart index)."""
    t, o, h, l, c = bars(m, step); T, O, H, L, C = bars(m, big); k = big // step
    e9, e21 = smooth(c, .2, 9), smooth(c, 2 / 22, 21); pc = np.r_[c[0], c[:-1]]; atr = smooth(np.maximum(h, pc) - np.minimum(l, pc), 1 / 14, 14)
    mid, piv = (H + L) / 2, (H + L + C) / 3; far = 2 * piv - mid; top, bot = np.maximum(mid, far), np.minimum(mid, far); out = {'touch': [], 'react': []}
    for b in range(max(1, 60 // k + 1), len(T)):
        s = 1 if C[b - 1] > mid[b - 1] else -1; near, other = (top[b - 1], bot[b - 1]) if s > 0 else (bot[b - 1], top[b - 1]); a = b * k; done = {'touch': False, 'react': False}
        for i in range(a, min(a + k, len(t) - 1)):
            hit = (l[i] <= near) if s > 0 else (h[i] >= near)
            if not hit: continue
            if not done['touch']:
                done['touch'] = True; p = i - 1
                if s * (e9[p] - e21[p]) > 0 and s * (c[p] - near) > 0:
                    e = min(near, o[i]) if s > 0 else max(near, o[i]); st = other - s * .5 * atr[p]; st = e - s * max(s * (e - st), .0015 * e)
                    q = m[i * step:(i + 1) * step]; w = int(np.argmax(q[:, 3] <= near if s > 0 else q[:, 2] >= near)); out['touch'].append((i * step + w, s, e, st, i))
            if s * (c[i] - near) > 0 and s * (c[i] - o[i]) > 0 and s * (e9[i] - e21[i]) > 0:
                e = o[i + 1]; x = min(other, l[i]) if s > 0 else max(other, h[i]); st = x - s * .5 * atr[i]; st = e - s * max(s * (e - st), .0015 * e); out['react'].append(((i + 1) * step, s, e, st, i + 1)); break
    return out, (c, e21)

def run(m, rows, c, e21, step, big, how):
    R = []; free = 0
    for j, s, e, st, i in rows:
        if j < free: continue
        r = abs(e - st); end = min(j + 12 * big, len(m) - 1); hi, lo = m[j:end, 2], m[j:end, 3]; stop = np.flatnonzero(lo <= st if s > 0 else hi >= st); a = stop[0] if len(stop) else len(hi); px = st; b = len(hi)
        # The minute of a touch may have made its far end before the fill, so a target there does not count.
        if how == '2R': g = np.flatnonzero((hi[1:] >= e + 2 * r) if s > 0 else (lo[1:] <= e - 2 * r)); b = g[0] + 1 if len(g) else b; gain = e + s * 2 * r
        else:
            q = c[i:end // step]; w = np.flatnonzero(s * (q - e21[i:end // step]) < 0); gain = None
            if len(w): b = (i + w[0] + 1) * step - j; gain = q[w[0]]
        if a <= b and a < len(hi): out = st if s * (m[j + a, 1] - st) > 0 or a == 0 else m[j + a, 1]; z = a
        elif b < len(hi): out, z = gain, b
        else: out, z = m[end - 1, 4], len(hi) - 1
        R.append((m[j, 0], (s * (out - e) - COST * (e + out)) / r, s * (out - e) / r, r / e, s)); free = j + z + 1
    return np.array(R)

if __name__ == '__main__':
    rng = np.random.default_rng(7); M = {s: np.fromfile(f'{sys.argv[1]}/{s}_PERP.f64').reshape(-1, 7) for s in ('BTC', 'ETH')}; res = {}
    for name, (big, step) in PAIRS.items():
        got = {s: setups(m, big, step) for s, m in M.items()}
        for kind in ('touch', 'react'):
            for how in ('2R', 'trail'):
                T = {s: run(M[s], got[s][0][kind], *got[s][1], step, big, how) for s in M}; x = np.concatenate(list(T.values())); wk = (x[:, 0] // (7 * 1440 * MIN)).astype(int); u, ix = np.unique(wk, return_inverse=True)
                S, N = np.bincount(ix, x[:, 1]), np.bincount(ix); D = np.array([(lambda k: S[k].sum() / N[k].sum())(rng.integers(0, len(u), len(u))) for _ in range(4000)]); avg = x[:, 1].mean(); yr = np.array([time.gmtime(a / 1000).tm_year for a in x[:, 0]])
                res[f'{name} | {kind} | {how}'] = dict(trades=len(x), won=float((x[:, 1] > 0).mean()), avg=float(avg), before_costs=float(x[:, 2].mean()), low=float(np.quantile(D, .025)), high=float(np.quantile(D, .975)), p=float((1 + (D - avg >= avg).sum()) / 4001), stop=float(np.median(x[:, 3])),
                    markets={s: dict(trades=len(v), won=float((v[:, 1] > 0).mean()), avg=float(v[:, 1].mean())) for s, v in T.items()}, sides={w: float(x[x[:, 4] == k, 1].mean()) for w, k in (('buys', 1), ('sells', -1))}, years={int(y): float(x[yr == y, 1].mean()) for y in np.unique(yr)}, recent=float(x[yr >= 2023, 1].mean()))
    run_ = 0
    for j, k in enumerate(sorted(res, key=lambda k: res[k]['p'])):
        v = res[k]; run_ = max(run_, min(1, (len(res) - j) * v['p'])); v['holm'] = run_; v['passed'] = bool(all(z['avg'] > 0 for z in v['markets'].values()) and run_ < .05 and v['trades'] >= 200 and sum(y > 0 for y in v['years'].values()) >= 4 and v['recent'] > 0)
    json.dump(res, open(HERE + '/results.json', 'w'), indent=1)
    for k, v in res.items(): print(f"{k:28} n={v['trades']:6} won={v['won']:.0%} avg={v['avg']:+.3f} gross={v['before_costs']:+.3f} [{v['low']:+.3f},{v['high']:+.3f}] holm={v['holm']:.3f} stop={v['stop']:.2%} BTC={v['markets']['BTC']['avg']:+.3f} ETH={v['markets']['ETH']['avg']:+.3f} recent={v['recent']:+.3f} yrs={[round(y, 2) for y in v['years'].values()]} {'PASS' if v['passed'] else 'fail'}")
