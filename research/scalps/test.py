"""Scalping rules on BTC, as written in PREREGISTRATION.md. usage: python3 test.py <folder with BTC_PERP.f64>"""
import json, os, sys, time
import numpy as np, pandas as pd
M = np.fromfile(sys.argv[1] + '/BTC_PERP.f64').reshape(-1, 7)
t, o, h, l, c, v = M[:, 0], M[:, 1], M[:, 2], M[:, 3], M[:, 4], M[:, 5]
n = len(M) // 5; M = M[:n * 5]; R = lambda x: x[:n * 5].reshape(n, 5)
T, O, H, L, C, V = R(t)[:, 0], R(o)[:, 0], R(h).max(1), R(l).min(1), R(c)[:, 4], R(v).sum(1)
ema = lambda x, k: pd.Series(x).ewm(span=k, adjust=False).mean().values
wil = lambda x, k: pd.Series(x).ewm(alpha=1 / k, adjust=False).mean().values
sma = lambda x, k: pd.Series(x).rolling(k).mean().values
pc = np.r_[C[0], C[:-1]]; atr = wil(np.maximum(H, pc) - np.minimum(L, pc), 14)
def rsi(k): g = np.r_[0, np.diff(C)]; u, d = wil(np.maximum(g, 0), k), wil(np.maximum(-g, 0), k); return 100 * u / np.maximum(u + d, 1e-12)
ny = pd.to_datetime(T, unit='ms', utc=True).tz_convert('America/New_York'); nm = np.asarray(ny.hour * 60 + ny.minute); wd = np.asarray(ny.dayofweek) < 5
def vwap(start):
    g = np.cumsum(start); tp = (H + L + C) / 3; d = pd.DataFrame(dict(g=g, v=V, pv=tp * V, p2=tp * tp * V)).groupby('g').cumsum(); w = d.pv / d.v
    return w.values, np.sqrt(np.maximum(d.p2 / d.v - w * w, 0)).values
MAX = 144
e9, e20, e200, e600 = ema(C, 9), ema(C, 20), ema(C, 200), ema(C, 600); mid = sma(C, 20); sd = pd.Series(C).rolling(20).std(ddof=0).values; s5 = sma(C, 5); r2, r14 = rsi(2), rsi(14)
day = (T % 86400000) == 0; wv, ws = vwap(day); late = (T % 86400000) >= 4 * 3600000
sess = (nm >= 570) & (nm < 960); sv, _ = vwap(nm == 570)
hh = pd.Series(H).rolling(48).max().shift(1).values; ll = pd.Series(L).rolling(48).min().shift(1).values
flat = nm == 955  # the candle that ends at 16:00
ok = np.arange(n) > 700
def cand(buy, sell): return np.where(buy & ok, 1, np.where(sell & ok, -1, 0))
p = np.roll(C, 1); lo, up = mid - 2 * sd, mid + 2 * sd
none = np.zeros(n, bool)
# id: signal, stop price(i, side, entry), target price, exit for buys, exit for sells (on a 5-minute close)
S = {
 'orb': (cand(wd & (nm == 570) & (C > O), wd & (nm == 570) & (C < O)), lambda i, s, e: L[i] if s > 0 else H[i], lambda i, s, e, r: e + s * 10 * r, flat, flat),
 'vwaptrend': (cand(wd & sess & ~flat & (C > sv), wd & sess & ~flat & (C < sv)), lambda i, s, e: e * (1 - s * .01), None, flat | (C < sv), flat | (C > sv)),
 'emapull': (cand((e9 > e20) & (C > e200) & (L <= e20) & (C > e9), (e9 < e20) & (C < e200) & (H >= e20) & (C < e9)), lambda i, s, e: L[i] - atr[i] if s > 0 else H[i] + atr[i], lambda i, s, e, r: e + s * 1.5 * r, none, none),
 'bbfade': (cand((p < np.roll(lo, 1)) & (C >= lo), (p > np.roll(up, 1)) & (C <= up)), lambda i, s, e: e - s * 1.5 * atr[i], lambda i, s, e, r: mid[i], none, none),
 'rsi2': (cand((C > e200) & (r2 < 10), (C < e200) & (r2 > 90)), lambda i, s, e: e * (1 - s * .01), None, C > s5, C < s5),
 'breakout': (cand(C > hh, C < ll), lambda i, s, e: e * (1 - s * .005), lambda i, s, e, r: e + s * 2 * r, none, none),
 'vwapfade': (cand(late & (C < wv - 2 * ws), late & (C > wv + 2 * ws)), lambda i, s, e: e * (1 - s * .008), lambda i, s, e, r: wv[i], none, none),
 'smalltarget': (cand((C > e600) & (r14 < 35), (C < e600) & (r14 > 65)), lambda i, s, e: e * (1 - s * .012), lambda i, s, e, r: e * (1 + s * .003), none, none),
}
def run(sig, stop, target, xb, xs):
    out = []; free = 0
    for i in np.nonzero(sig)[0]:
        if i < free or i + 1 >= n: continue
        s = sig[i]; a = (i + 1) * 5; e = o[a]; st = stop(i, s, e); risk = s * (e - st) / e
        if not .001 <= risk: continue
        if risk > .012: st = e * (1 - s * .012); risk = .012
        tg = target(i, s, e, risk * e) if target else None
        if tg is not None and s * (tg - e) <= 0: continue
        end = min(i + MAX, n - 1); x = (xb if s > 0 else xs)[i + 1:end + 1]; w = int(np.argmax(x)) if x.any() else len(x) - 1
        b = (i + 1 + w) * 5 + 5; hi, lw = h[a:b], l[a:b]
        bad = (lw <= st) if s > 0 else (hi >= st); ks = int(np.argmax(bad)) if bad.any() else 10**9
        kt = 10**9
        if tg is not None: g = (hi >= tg) if s > 0 else (lw <= tg); kt = int(np.argmax(g)) if g.any() else 10**9
        if ks <= kt and ks < 10**9: px = o[a + ks] if s * o[a + ks] < s * st else st; k = ks
        elif kt < 10**9: px = tg; k = kt
        else: px = c[b - 1]; k = b - a - 1
        out.append((T[i], s, s * (px / e - 1), risk, k + 1)); free = (a + k) // 5
    return np.array(out)
rng = np.random.default_rng(5); res = {}
COST = .0014
for k, a in S.items():
    x = run(*a); g = x[:, 2]; q = g - COST; wk = (x[:, 0] // (7 * 86400000)).astype(int); u, ix = np.unique(wk, return_inverse=True)
    s, m = np.bincount(ix, q), np.bincount(ix); pk = rng.integers(0, len(u), (4000, len(u))); b = s[pk].sum(1) / m[pk].sum(1)
    yr = pd.to_datetime(x[:, 0], unit='ms').year; ys = {int(y): float(q[yr == y].mean() * 100) for y in sorted(set(yr))}
    acc = np.cumprod(1 + np.maximum(-.25, 12.5 * q)); gone = np.nonzero(acc < .1)[0]; free = np.cumprod(1 + np.maximum(-.25, 12.5 * g))
    res[k] = dict(trades=len(q), perDay=len(q) / ((T[-1] - T[0]) / 86400000), won=float((q > 0).mean()), wonBeforeCosts=float((g > 0).mean()), before=float(g.mean() * 100), net=float(q.mean() * 100), low=float(np.quantile(b, .025) * 100), high=float(np.quantile(b, .975) * 100), p=float((b <= 0).mean()),
        kind=float((g - .0004).mean() * 100), pf=float(q[q > 0].sum() / -q[q < 0].sum()), years=ys, recent=float(q[yr >= 2023].mean() * 100), costs15=float((g - 1.5 * COST).mean() * 100), minutes=float(np.median(x[:, 4])), avgStop=float(x[:, 3].mean() * 100),
        days_to_lose_90=float((x[gone[0], 0] - x[0, 0]) / 86400000) if len(gone) else None, trades_to_lose_90=int(gone[0] + 1) if len(gone) else None)
run_ = 0
for j, k in enumerate(sorted(res, key=lambda k: res[k]['p'])): run_ = max(run_, min(1, res[k]['p'] * (8 - j))); res[k]['holm'] = run_
for k, r in res.items():
    r['passed'] = bool(r['trades'] >= 200 and r['net'] > 0 and r['holm'] < .05 and r['low'] > 0 and r['pf'] >= 1.15 and sum(y > 0 for y in r['years'].values()) >= 4 and r['recent'] > 0 and r['costs15'] > 0)
    print(f"{k:12} n={r['trades']:6} /day={r['perDay']:.1f} won={r['won']:.0%} (free {r['wonBeforeCosts']:.0%}) before={r['before']:+.3f}% maker={r['kind']:+.3f}% net={r['net']:+.3f}% [{r['low']:+.3f},{r['high']:+.3f}] pf={r['pf']:.2f} yrs+={sum(y>0 for y in r['years'].values())} recent={r['recent']:+.3f} stop={r['avgStop']:.2f}% min={r['minutes']:.0f} -90% after {r['trades_to_lose_90']} trades, {r['days_to_lose_90']} days PASS={r['passed']}")
json.dump(res, open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'results.json'), 'w'), indent=1)
