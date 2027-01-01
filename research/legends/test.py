"""Published strategies of well-known traders on BTC, as written in PREREGISTRATION.md.
usage: python3 test.py <folder with BTC_PERP.f64 and BTC_PERP.funding.f64> [folder for the daily cache]"""
import json, os, sys, time, urllib.request
import numpy as np
DAY = 86400000
HERE = os.path.dirname(os.path.abspath(__file__))

def coinbase(path):
    if not os.path.exists(path):
        rows = {}
        t, end = 1437350400, 1798761600
        while t < end:
            e = min(t + 299 * 86400, end - 86400)
            iso = lambda x: time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime(x))
            u = f'https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=86400&start={iso(t)}&end={iso(e)}'
            r = json.load(urllib.request.urlopen(urllib.request.Request(u, headers={'User-Agent': 'research'}), timeout=20))
            for x in r: rows[x[0]] = [x[0] * 1000, x[3], x[2], x[1], x[4]]
            t = e + 86400; time.sleep(.15)
        np.save(path, np.array([rows[k] for k in sorted(rows)], float))
    d = np.load(path)
    return d, None, None

def perp(folder):
    m = np.fromfile(folder + '/BTC_PERP.f64').reshape(-1, 7)
    n = len(m) // 1440
    x = m[:n * 1440].reshape(n, 1440, 7)
    d = np.column_stack([x[:, 0, 0], x[:, 0, 1], x[:, :, 2].max(1), x[:, :, 3].min(1), x[:, -1, 4]])
    return d, x, np.fromfile(folder + '/BTC_PERP.funding.f64').reshape(-1, 2)

def wilder(x, n, start):
    y = np.full(len(x), np.nan); y[start + n - 1] = x[start:start + n].mean()
    for i in range(start + n, len(x)): y[i] = (y[i - 1] * (n - 1) + x[i]) / n
    return y

def sma(c, n):
    y = np.full(len(c), np.nan); s = np.cumsum(np.r_[0, c]); y[n - 1:] = (s[n:] - s[:-n]) / n; return y

class Market:
    def __init__(self, d, mins, fund, cost=.0007):
        self.d, self.mins, self.fund, self.cost = d, mins, fund, cost
        t, o, h, l, c = d.T; self.t, self.o, self.h, self.l, self.c = t, o, h, l, c
        pc = np.r_[c[0], c[:-1]]; tr = np.maximum(h, pc) - np.minimum(l, pc)
        self.N = wilder(tr, 20, 1)
        up = np.r_[0, h[1:] - h[:-1]]; dn = np.r_[0, l[:-1] - l[1:]]
        p = np.where((up > dn) & (up > 0), up, 0); q = np.where((dn > up) & (dn > 0), dn, 0)
        a = wilder(tr, 14, 1); self.pdi = 100 * wilder(p, 14, 1) / a; self.mdi = 100 * wilder(q, 14, 1) / a
        dx = 100 * abs(self.pdi - self.mdi) / (self.pdi + self.mdi); self.adx = wilder(dx, 14, 14)
        e = np.full(len(c), np.nan); e[19] = c[:20].mean()
        for i in range(20, len(c)): e[i] = e[i - 1] + (c[i] - e[i - 1]) * 2 / 21
        self.ema = e; self.s200 = sma(c, 200); self.s5 = sma(c, 5)
        g = np.r_[0, np.diff(c)]; u = wilder(np.maximum(g, 0), 2, 1); w = wilder(np.maximum(-g, 0), 2, 1)
        self.rsi = 100 * u / np.maximum(u + w, 1e-12)
    def bars(self, i):
        return self.mins[i][:, 1:5] if self.mins is not None else self.d[i:i + 1, 1:5]
    def trade(self, i, side, entry, stop, j, out, why):
        risk = abs(entry - stop); f = 0
        # A stop or target order never leaves before the day it was opened; funding counts from the next payment.
        if self.fund is not None:
            k = (self.fund[:, 0] > self.t[i]) & (self.fund[:, 0] <= self.t[j]); f = self.fund[k, 1].sum() * side * entry
        gross = side * (out - entry)
        return dict(i=i, j=j, side=side, entry=entry, stop=stop, out=out, why=why, r=(gross - f - self.cost * (entry + out)) / risk,
                    r15=(gross - f - 1.5 * self.cost * (entry + out)) / risk, risk=risk / entry)

def order_day(m, i, side, level, stop_of, target=None):
    """A stop order resting on day i. Returns (entry, stop, out or None, why)."""
    if side * (m.h[i] if side > 0 else m.l[i]) < side * level: return None
    pos = None
    for o, h, l, c in m.bars(i):
        if pos is None:
            if side * (h if side > 0 else l) < side * level: continue
            e = o if side * o > side * level else level; s = stop_of(e); pos = (e, s)
            if side * s >= side * e: return None
        bad = l if side > 0 else h
        if side * bad <= side * pos[1]: return (*pos, pos[1], 'stop')
        if target is not None and side * (h if side > 0 else l) >= side * target and side * o < side * target: return (*pos, target, 'target')
    return (*pos, None, '')

def stopped(m, i, side, level):
    bad = m.l[i] if side > 0 else m.h[i]
    if side * bad > side * level: return None
    return m.o[i] if side * m.o[i] < side * level else level

def turtle(m, a, b, skip, start=60):
    T = []; pos = None; n = len(m.c)
    hh = lambda k, i: m.h[i - k:i].max(); ll = lambda k, i: m.l[i - k:i].min()
    shadow = None; lastwon = False  # the last breakout of this length, taken or not
    def rest(i, side): return ll(b, i) if side > 0 else hh(b, i)
    for i in range(start, n):
        known = lastwon  # what was known before this day began
        if skip:
            if shadow:
                s, e, st = shadow; lev = max(st, rest(i, s)) if s > 0 else min(st, rest(i, s)); x = stopped(m, i, s, lev)
                if x is not None: lastwon = s * (x - e) > 0; shadow = None
        if pos:
            s = pos['side']; r = rest(i, s); lev = max(pos['stop'], r) if s > 0 else min(pos['stop'], r); x = stopped(m, i, s, lev)
            if x is not None:
                T.append(m.trade(pos['i'], s, pos['entry'], pos['stop'], i, x, 'stop' if lev == pos['stop'] else 'channel')); pos = None
            skipday = x is not None
        else: skipday = False
        if not pos and not skipday:
            for s in ((1, -1) if m.c[i - 1] * 2 > hh(a, i) + ll(a, i) else (-1, 1)):
                level = hh(a, i) if s > 0 else ll(a, i)
                if skip and known: level = hh(55, i) if s > 0 else ll(55, i)
                N = m.N[i - 1]; z = order_day(m, i, s, level, lambda e: e - s * 2 * N)
                if z:
                    if z[2] is not None: T.append(m.trade(i, s, z[0], z[1], i, z[2], 'stop'))
                    else: pos = dict(i=i, side=s, entry=z[0], stop=z[1])
                    break
        if skip and shadow is None:
            for s in (1, -1):
                z = order_day(m, i, s, hh(a, i) if s > 0 else ll(a, i), lambda e: e - s * 2 * m.N[i - 1])
                if z:
                    if z[2] is not None: lastwon = False
                    else: shadow = (s, z[0], z[1])
                    break
    if pos: T.append({**m.trade(pos['i'], pos['side'], pos['entry'], pos['stop'], n - 1, m.c[-1], 'open')})
    return T

def opens(m, want, leave, k=None, stop_of=None, trail=None, start=0):
    """Decided on close i-1, filled at open i. want(i-1) gives a side or 0."""
    T = []; pos = None; n = len(m.c)
    for i in range(start + 1, n):
        if pos:
            s = pos['side']
            if leave(i - 1, pos): T.append(m.trade(pos['i'], s, pos['entry'], pos['stop'], i, m.o[i], 'rule')); pos = None
        if not pos:
            s = want(i - 1)
            if s:
                e = m.o[i]; st = stop_of(i - 1, s, e) if stop_of else e - s * k * m.N[i - 1]
                if s * (e - st) > 0: pos = dict(i=i, side=s, entry=e, stop=st, mid=st)
        if pos and not trail:
            x = stopped(m, i, pos['side'], pos['stop'])
            if x is not None: T.append(m.trade(pos['i'], pos['side'], pos['entry'], pos['stop'], i, x, 'stop')); pos = None
    if pos: T.append(m.trade(pos['i'], pos['side'], pos['entry'], pos['stop'], n - 1, m.c[-1], 'open'))
    return T

def strategies(m):
    c, n = m.c, len(m.c); out = {}
    out['turtle20'] = turtle(m, 20, 10, True); out['turtle55'] = turtle(m, 55, 20, False)
    out['ma200'] = opens(m, lambda i: int(i > 200 and c[i] > m.s200[i] and c[i - 1] <= m.s200[i - 1]), lambda i, p: c[i] < m.s200[i], 6)
    month = [time.gmtime(x / 1000).tm_mon for x in m.t]; side = lambda i: int(np.sign(c[i] - c[i - 365]))
    first = lambda i: i >= 365 and i + 1 < n and month[i + 1] != month[i]
    out['tsmom'] = opens(m, lambda i: side(i) if first(i) else 0, lambda i, p: first(i) and side(i) != p['side'], 6)
    T = []; i = 40; touched = 0
    while i < n - 1:
        s = 1 if m.pdi[i] > m.mdi[i] else -1
        if m.adx[i] <= 30: touched = 0; i += 1; continue
        hit = (m.l[i] if s > 0 else -m.h[i]) <= s * m.ema[i]; away = s * (m.l[i] if s > 0 else m.h[i]) > s * m.ema[i]
        if away: touched = s
        if not (hit and touched == s): i += 1; continue
        touched = 0; lev, st = (m.h[i], m.l[i]) if s > 0 else (m.l[i], m.h[i])
        tg = m.h[i - 19:i + 1].max() if s > 0 else m.l[i - 19:i + 1].min(); nxt = i + 1
        for j in range(i + 1, min(i + 4, n)):
            if s * tg <= s * lev: break
            z = order_day(m, j, s, lev, lambda e: st, tg)
            if not z: continue
            if s * z[0] >= s * tg: break
            if z[2] is not None: T.append(m.trade(j, s, z[0], st, j, z[2], z[3])); nxt = j; break
            for q in range(j + 1, n):
                x = stopped(m, q, s, st)
                if x is not None: T.append(m.trade(j, s, z[0], st, q, x, 'stop')); break
                if s * (m.h[q] if s > 0 else m.l[q]) >= s * tg: T.append(m.trade(j, s, z[0], st, q, tg, 'target')); break
                if q - j >= 20 or q == n - 1: T.append(m.trade(j, s, z[0], st, q, c[q], 'open' if q == n - 1 else 'time')); break
            nxt = q; break
        i = nxt
    out['grail'] = T
    def rs(i):
        if i < 200: return 0
        return 1 if c[i] > m.s200[i] and m.rsi[i] < 10 else -1 if c[i] < m.s200[i] and m.rsi[i] > 90 else 0
    out['rsi2'] = opens(m, rs, lambda i, p: p['side'] * c[i] > p['side'] * m.s5[i], 3)
    E = []
    for k in (5, 10, 20, 30, 60, 90, 150, 250, 360):
        hi = lambda i: c[i - k + 1:i + 1].max(); mid = lambda i, k=k: (c[i - k + 1:i + 1].max() + c[i - k + 1:i + 1].min()) / 2
        def leave(i, p):
            # At the day it was decided the middle is the stop; from then on it can only rise.
            if c[i] < p['mid']: return True
            p['mid'] = max(p['mid'], mid(i)); return False
        x = opens(m, lambda i: int(i >= k - 1 and c[i] >= hi(i)), leave, stop_of=lambda i, s, e: mid(i), trail=True, start=k)
        for z in x: z['k'] = k
        E += x
    out['ensemble'] = sorted(E, key=lambda z: z['i'])
    return out

def measure(m, T, weight, rng, since=None):
    T = [x for x in T if x['why'] != 'open' and (since is None or m.t[x['i']] >= since)]
    r = np.array([x['r'] for x in T]); n = len(r)
    if n < 2: return dict(trades=n)
    mon = np.array([int(time.strftime('%Y%m', time.gmtime(m.t[x['i']] / 1000))) for x in T]); u, ix = np.unique(mon, return_inverse=True)
    S = np.bincount(ix, r); C = np.bincount(ix); pick = rng.integers(0, len(u), (10000, len(u))); b = S[pick].sum(1) / C[pick].sum(1)
    yr = {}
    for x in T: y = time.gmtime(m.t[x['j']] / 1000).tm_year; yr[y] = yr.get(y, 0) + x['r'] * weight
    eq = np.cumprod(1 + .005 * weight * r[np.argsort([x['j'] for x in T], kind='stable')]); dd = 1 - (eq / np.maximum.accumulate(np.r_[1, eq])[1:]).min()
    lo, n0 = min(x['i'] for x in T), len(m.c); tot = np.zeros(1000)
    for x in T:
        L = max(x['j'] - x['i'], 1); s0 = rng.integers(lo, n0 - L, 1000); tot += (x['side'] * (m.c[s0 + L] / m.o[s0] - 1) - 2 * m.cost) / x['risk']
    run = best = 0
    for v in r: run = run + 1 if v <= 0 else 0; best = max(best, run)
    return dict(trades=n, a_year=n / ((m.t[-1] - m.t[lo]) / DAY / 365.25), won=float((r > 0).mean()), avg=float(r.mean()), lo=float(np.quantile(b, .025)), hi=float(np.quantile(b, .975)),
        p=float((b <= 0).mean()), pf=float(r[r > 0].sum() / max(-r[r < 0].sum(), 1e-9)), total=float(r.sum() * weight), years={k: round(v, 2) for k, v in sorted(yr.items())},
        beats_random=float((r.mean() > tot / n).mean()), avg15=float(np.mean([x['r15'] for x in T])), fall=float(dd), growth=float(eq[-1] - 1), losing_run=best,
        buys=float(np.mean([x['r'] for x in T if x['side'] > 0] or [0])), sells=float(np.mean([x['r'] for x in T if x['side'] < 0] or [0])))

if __name__ == '__main__':
    src = sys.argv[1]; cache = sys.argv[2] if len(sys.argv) > 2 else src
    A = Market(*coinbase(cache + '/coinbase_daily.npy')); B = Market(*perp(src)); rng = np.random.default_rng(7)
    gaps = [int(x) for x in np.diff(A.t) if x != DAY]
    sa, sb = strategies(A), strategies(B); res = {}
    for k in sa:
        w = 1 / 9 if k == 'ensemble' else 1
        res[k] = dict(main=measure(A, sa[k], w, rng), last4=measure(A, sa[k], w, rng, 1672531200000), perp=measure(B, sb[k], w, rng),
                      open=[dict(side=x['side'], since=time.strftime('%Y-%m-%d', time.gmtime(B.t[x['i']] / 1000)), entry=x['entry'], stop=x['stop'], r=x['r'], k=x.get('k')) for x in sb[k] if x['why'] == 'open'])
    ps = sorted(res, key=lambda k: res[k]['main']['p']); run = 0
    for n, k in enumerate(ps): run = max(run, min(1, res[k]['main']['p'] * (len(ps) - n))); res[k]['holm'] = run
    for k, x in res.items():
        a = x['main']; y = list(a['years'].values())
        x['marks'] = {'1 trades and p': a['trades'] >= 30 and a['avg'] > 0 and x['holm'] < .05, '2 range': a['lo'] > 0, '3 PF': a['pf'] >= 1.15, '4 years': sum(v > 0 for v in y) * 2 > len(y),
            '5 perp': x['perp'].get('avg', -1) > 0, '6 random': a['beats_random'] >= .95, '7 costs': a['avg15'] > 0, '8 fall': a['fall'] <= .15, '9 last four': x['last4'].get('avg', -1) > 0}
        x['passed'] = all(x['marks'].values())
    json.dump(dict(rows=len(A.c), gaps=gaps, first=A.t[0], last=A.t[-1], results=res), open(HERE + '/results.json', 'w'), indent=1, default=float)
    print('coinbase days', len(A.c), 'gaps', gaps, time.gmtime(A.t[0] / 1000)[:3], time.gmtime(A.t[-1] / 1000)[:3], 'perp days', len(B.c))
    for k, x in res.items():
        for s in ('main', 'last4', 'perp'):
            a = x[s]
            if a['trades'] < 2: print(k, s, a); continue
            print(f"{k:9}{s:6} n={a['trades']:4} won={a['won']:.0%} avg={a['avg']:+.2f} [{a['lo']:+.2f},{a['hi']:+.2f}] pf={a['pf']:.2f} tot={a['total']:+.1f} yrs={sum(v>0 for v in a['years'].values())}/{len(a['years'])} rnd={a['beats_random']:.3f} dd={a['fall']:.0%} grow={a['growth']:.0%} run={a['losing_run']} buy={a['buys']:+.2f} sell={a['sells']:+.2f} /yr={a['a_year']:.1f}")
        print('   holm', round(x['holm'], 4), 'PASSED' if x['passed'] else 'fails ' + ', '.join(k for k, v in x['marks'].items() if not v), '| open', x['open'])
