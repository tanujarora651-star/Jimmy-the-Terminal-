"""The variants in PREREGISTRATION-2.md. usage: python3 variants.py <data folder> [cache folder]"""
import json, sys, os, time
import numpy as np
from test import HERE, Market, coinbase, measure, order_day, perp, stopped, turtle

def variant(m, a, b, skip, trend, half):
    """Turtle entries and exits with a trend filter and a first target. The skip rule looks at every breakout, as before."""
    T = []; pos = None; shadow = None; won = False; n = len(m.c)
    edge = lambda k, i, s: m.h[i - k:i].max() if s > 0 else m.l[i - k:i].min()
    near = lambda s, x, y: max(x, y) if s > 0 else min(x, y)
    def close(p, i, x, why):
        t = m.trade(p['i'], p['side'], p['entry'], p['stop'], i, x, why)
        if p['half'] is not None:
            q = m.trade(p['i'], p['side'], p['entry'], p['stop'], p['half'], p['entry'] + p['side'] * abs(p['entry'] - p['stop']), why)
            t = {**t, 'r': (t['r'] + q['r']) / 2, 'r15': (t['r15'] + q['r15']) / 2}
        T.append(t)
    for i in range(200 if trend else 60, n):
        known = won; N = m.N[i - 1]
        if shadow:
            s, e, st = shadow; x = stopped(m, i, s, near(s, st, edge(b, i, -s)))
            if x is not None: won = s * (x - e) > 0; shadow = None
        busy = pos is not None
        if pos:
            s = pos['side']; base = pos['entry'] if pos['half'] is not None else pos['stop']
            x = stopped(m, i, s, near(s, base, edge(b, i, -s)))
            if x is not None: close(pos, i, x, 'exit'); pos = None
            elif half and pos['half'] is None and s * (m.h[i] if s > 0 else m.l[i]) >= s * (pos['entry'] + s * abs(pos['entry'] - pos['stop'])): pos['half'] = i
        if not busy:
            k = 55 if skip and known else a
            for s in ((1, -1) if m.c[i - 1] * 2 > edge(a, i, 1) + edge(a, i, -1) else (-1, 1)):
                if trend and s * (m.c[i - 1] - m.s200[i - 1]) <= 0: continue
                z = order_day(m, i, s, edge(k, i, s), lambda e: e - s * 2 * N)
                if z:
                    p = dict(i=i, side=s, entry=z[0], stop=z[1], half=None)
                    if z[2] is not None: close(p, i, z[2], 'stop')
                    else: pos = p
                    break
        if skip and shadow is None:
            for s in (1, -1):
                z = order_day(m, i, s, edge(a, i, s), lambda e: e - s * 2 * N)
                if z:
                    if z[2] is not None: won = False
                    else: shadow = (s, z[0], z[1])
                    break
    if pos: close(pos, n - 1, m.c[-1], 'open')
    return T

if __name__ == '__main__':
    A = Market(*coinbase((sys.argv[2] if len(sys.argv) > 2 else sys.argv[1]) + '/coinbase_daily.npy')); B = Market(*perp(sys.argv[1])); rng = np.random.default_rng(7)
    for m in (A, B):
        for a in ((20, 10, True), (55, 20, False)):
            x, y = variant(m, *a, False, False), turtle(m, *a); assert [round(t['r'], 9) for t in x] == [round(t['r'], 9) for t in y]
    first = json.load(open(HERE + '/results.json'))['results']; res = {}
    for name, a in (('turtle20', (20, 10, True)), ('turtle55', (55, 20, False))):
        for label, half in (('trend', False), ('trend+half', True)):
            x, y = variant(A, *a, True, half), variant(B, *a, True, half)
            # Random days keep side and length, which means nothing for a trade closed in two parts, so there mark 6 is that of the same trade unsplit.
            res[f'{name} {label}'] = dict(main=measure(A, x, 1, rng), last4=measure(A, x, 1, rng, 1672531200000), perp=measure(B, y, 1, rng))
        res[f'{name} trend+half']['main']['beats_random'] = res[f'{name} trend']['main']['beats_random']
    ps = {**{k: v['main']['p'] for k, v in first.items()}, **{k: v['main']['p'] for k, v in res.items()}}; run = 0
    for j, k in enumerate(sorted(ps, key=ps.get)):
        run = max(run, min(1, ps[k] * (len(ps) - j)))
        if k in res: res[k]['holm'] = run
    for k, x in res.items():
        a = x['main']; y = list(a['years'].values())
        x['marks'] = dict(trades=a['trades'] >= 30 and a['avg'] > 0 and x['holm'] < .05, range=a['lo'] > 0, pf=a['pf'] >= 1.15, years=sum(v > 0 for v in y) * 2 > len(y), perp=x['perp']['avg'] > 0, random=a['beats_random'] >= .95, costs=a['avg15'] > 0, fall=a['fall'] <= .15, last4=x['last4']['avg'] > 0)
        x['passed'] = all(x['marks'].values())
    json.dump(res, open(HERE + '/results-2.json', 'w'), indent=1, default=float)
    for k, x in {**first, **res}.items():
        if 'trades' not in x['main'] or x['main']['trades'] < 30: continue
        for s in ('main', 'last4', 'perp'):
            a = x[s]; print(f"{k:20}{s:6} n={a['trades']:4} /yr={a['a_year']:.1f} won={a['won']:.0%} avg={a['avg']:+.2f} [{a['lo']:+.2f},{a['hi']:+.2f}] pf={a['pf']:.2f} tot={a['total']:+.0f}R yrs={sum(v>0 for v in a['years'].values())}/{len(a['years'])} rnd={a['beats_random']:.3f} run={a['losing_run']} dd={a['fall']:.1%} buy={a['buys']:+.2f} sell={a['sells']:+.2f}")
        print('   ', x['passed'], [q for q, v in x['marks'].items() if not v])
