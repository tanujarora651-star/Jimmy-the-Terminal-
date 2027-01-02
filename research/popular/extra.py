"""Looked at after the results, so none of this can make a rule pass. usage: as test.py"""
import json, sys, time
import numpy as np
import test as q
d = np.load(sys.argv[1] + '/coinbase_daily.npy'); m = np.fromfile(sys.argv[2] + '/BTC_PERP.f64').reshape(-1, 7); F = np.fromfile(sys.argv[2] + '/BTC_PERP.funding.f64').reshape(-1, 2)
t, o, h, l, c = d.T; P = q.bars(m, 1440); fd = q.funding(P[0], q.DAY, F); R = json.load(open(q.HERE + '/results.json')); ok = [x for x in R['rules'] if x['passed']]
sa, sb = q.signals(t, o, h, l, c, None, q.DAY), q.signals(*P, q.DAY); yr = lambda t: np.array([time.gmtime(x / 1000).tm_year for x in t])
def stat(net): e = np.cumprod(1 + net); return e[-1] ** (365.25 / len(net)) - 1, 1 - (e / np.maximum.accumulate(np.r_[1, e])[1:]).min()
pos = lambda s, k: np.maximum(s[k.split(' | ')[0]][0], 0) if k.endswith('buys') else s[k.split(' | ')[0]][0]
Y, out = yr(P[0]), []; hold = np.r_[0, P[4][1:] / P[4][:-1] - 1]
print('perpetual, by year; hold', {int(y): f'{np.prod(1 + hold[Y == y]) - 1:+.0%}' for y in np.unique(Y)}, 'since 2021', [f'{x:.0%}' for x in stat(hold[Y >= 2021])])
N = []
for x in ok:
    k = x['name']; net, T = q.account(P[0], P[2], P[3], P[4], pos(sb, k), fd); N.append(net); a, f = stat(net[Y >= 2021]); z = np.cumsum(np.log1p(net)); w = z[365:] - z[:-365]
    lv = q.leverage(T); out.append((a, k, f, (w > 0).mean(), (T[:, 1] > 0).mean(), lv, {int(y): float(np.prod(1 + net[Y == y]) - 1) for y in np.unique(Y)}))
for a, k, f, w, won, lv, ys in sorted(out, key=lambda x: -x[0]): print(f"{k:36} since 2021 {a:+.0%}/yr fall {f:.0%} | 12-month windows up {w:.0%} | won {won:.0%} | 50x liq {lv['liquidated']:.0%} end x{lv['end']:.3g} fall {lv['fall']:.0%} |", ' '.join(f'{y}:{v:+.0%}' for y, v in ys.items()))
C = np.corrcoef(np.array([n for n, x in zip(N, ok)])); print('average correlation between the passed rules', round(float(C[np.triu_indices(len(C), 1)].mean()), 2), 'with holding', round(float(np.mean([np.corrcoef(n, hold)[0, 1] for n in N])), 2))
print('losing years: rules that lost', {int(y): f"{sum(x[6][int(y)] <= 0 for x in out)}/{len(out)}" for y in np.unique(Y)})
def keltner(c, h, l, n, k):
    pc = np.r_[c[0], c[:-1]]; A = q.rma(np.maximum(h, pc) - np.minimum(l, pc), n); e = q.ema(c, n); s = np.sign(np.nan_to_num(c - e))
    with np.errstate(all='ignore'): return np.maximum(q.hold(c > e + k * A, c < e - k * A, np.r_[False, np.diff(s) != 0]), 0)
assert np.array_equal(keltner(c, h, l, 20, 2), pos(sa, 'Keltner breakout | buys'))
print('Keltner nearby settings: yearly/fall on Coinbase, and on the perpetual since 2021')
for n in (10, 15, 20, 25, 30, 40):
    row = []
    for k in (1, 1.5, 2, 2.5, 3):
        a = stat(q.account(t, h, l, c, keltner(c, h, l, n, k), np.zeros(len(c)))[0]); b = stat(q.account(P[0], P[2], P[3], P[4], keltner(P[4], P[2], P[3], n, k), fd)[0][Y >= 2021]); row.append(f'x{k}: {a[0]:+.0%}/{a[1]:.0%} {b[0]:+.0%}/{b[1]:.0%}')
    print(n, ' | '.join(row))
p = keltner(c, h, l, 20, 2); net, T = q.account(t, h, l, c, p, np.zeros(len(c))); r = T[:, 1]; streak = best = 0
for v in r: streak = streak + 1 if v <= 0 else 0; best = max(best, streak)
print('Keltner trades', len(r), 'won', (r > 0).mean().round(2), 'average win', r[r > 0].mean().round(3), 'average loss', r[r <= 0].mean().round(3), 'biggest', np.sort(r)[::-1][:5].round(2), 'longest losing run', best, 'without best 3', round(float(np.prod(1 + np.sort(r)[:-3])), 1), 'of', round(float(np.prod(1 + r)), 1), 'years', {int(y): round(float(np.prod(1 + net[yr(t) == y]) - 1), 2) for y in np.unique(yr(t))})
q.COST = .0014; print('costs doubled', [round(float(x), 2) for x in stat(q.account(t, h, l, c, p, np.zeros(len(c)))[0])]); q.COST = .0007
pp = keltner(P[4], P[2], P[3], 20, 2); print('now in the market', bool(pp[-1]), 'close', P[4][-1], 'needs a close above', round(float((q.ema(P[4], 20) + 2 * q.rma(np.maximum(P[2], np.r_[P[4][0], P[4][:-1]]) - np.minimum(P[3], np.r_[P[4][0], P[4][:-1]]), 20))[-1])))
for lev in (1, 2, 3, 5, 10, 20, 50):
    _, T = q.account(P[0], P[2], P[3], P[4], pp, fd); cap = top = 1; fall = liq = 0
    for _, r, w in T: g = -.25 if w >= 1 / lev - .004 else max(-.25, .25 * lev * r); liq += w >= 1 / lev - .004; cap *= 1 + g; top = max(top, cap); fall = max(fall, 1 - cap / top)
    print(f'Keltner perpetual, 25% at {lev}x: liquidated {liq}/{len(T)} end x{cap:.2f} fall (closed trades) {fall:.0%}')
nowp = {x['name']: int(pos(sb, x['name'])[-1]) for x in ok}; print('position at the last daily close', time.strftime('%F', time.gmtime(P[0][-1] / 1000)), 'long', [k for k, v in nowp.items() if v > 0], 'short', [k for k, v in nowp.items() if v < 0], 'out', sum(v == 0 for v in nowp.values()))
