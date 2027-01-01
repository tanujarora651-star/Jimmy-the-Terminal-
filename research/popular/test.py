"""Popular public strategies on Bitcoin, as written in PREREGISTRATION.md.
usage: python3 test.py <folder with coinbase_daily.npy> <folder with BTC_PERP.f64, BTC_PERP.funding.f64, BTC_SPOT.f64>"""
import json, os, sys, time
import numpy as np
COST, DAY = .0007, 86400000
HERE = os.path.dirname(os.path.abspath(__file__))
HALVINGS = [1341792000000 + 142 * DAY, 1468022400000, 1589155200000, 1713571200000]  # 2012-11-28, 2016-07-09, 2020-05-11, 2024-04-20

def sma(x, n):
    y = np.full(len(x), np.nan); s = np.cumsum(np.r_[0, x]); y[n - 1:] = (s[n:] - s[:-n]) / n; return y
def rec(x, a, n):
    """Exponential average with weight a, started with the mean of the first n known values."""
    y = np.full(len(x), np.nan); k = int(np.argmax(np.isfinite(x))) + n - 1
    if k >= len(x): return y
    v = float(np.mean(x[k - n + 1:k + 1])); y[k] = v
    for i in range(k + 1, len(x)): v += a * (x[i] - v); y[i] = v
    return y
ema = lambda x, n: rec(x, 2 / (n + 1), n)
rma = lambda x, n: rec(x, 1 / n, n)
def roll(x, n, f):
    y = np.full(len(x), np.nan); y[n - 1:] = f(np.lib.stride_tricks.sliding_window_view(x, n), axis=1); return y
def lag(x, k=1): return np.r_[np.full(k, np.nan), np.asarray(x, float)[:-k]]
def wma(x, n):
    y = np.full(len(x), np.nan); y[n - 1:] = np.lib.stride_tricks.sliding_window_view(x, n) @ (np.arange(1, n + 1) / (n * (n + 1) / 2)); return y
def hold(up, dn, out=None):
    """Long from up until dn, short from dn until up. out ends either."""
    p = np.zeros(len(up)); s = 0
    for i in range(len(up)):
        if out is not None and s and out[i]: s = 0
        if up[i]: s = 1
        elif dn[i]: s = -1
        p[i] = s
    return p
def revert(buy, sell, leave_long, leave_short):
    p = np.zeros(len(buy)); s = 0
    for i in range(len(buy)):
        if s > 0 and leave_long[i] or s < 0 and leave_short[i]: s = 0
        if s == 0: s = 1 if buy[i] else -1 if sell[i] else 0
        p[i] = s
    return p

def signals(t, o, h, l, c, v, step):
    """name -> (position at each close: 1, 0, -1; has a sell side). Default settings as usually published."""
    R = {}; n = len(c); S = np.sign
    with np.errstate(all='ignore'):
        pc = lag(c); tr = np.maximum(h, np.where(np.isfinite(pc), pc, h)) - np.minimum(l, np.where(np.isfinite(pc), pc, l))
        A10, A14, A20, A22 = rma(tr, 10), rma(tr, 14), rma(tr, 20), rma(tr, 22)
        cross = lambda a, b: np.nan_to_num(S(a - b))
        add = lambda k, p, sells=True: R.__setitem__(k, (np.nan_to_num(np.asarray(p, float)), sells))
        s20, s50, s200 = sma(c, 20), sma(c, 50), sma(c, 200); sd = roll(c, 20, np.std)
        # averages
        add('Golden cross 50/200', cross(s50, s200)); add('Price over 200 average', cross(c, s200)); add('EMA 9/21 cross', cross(ema(c, 9), ema(c, 21)))
        add('EMA 20/50 cross', cross(ema(c, 20), ema(c, 50))); add('EMA 12/26 cross', cross(ema(c, 12), ema(c, 26)))
        a, b, d = sma(c, 4), sma(c, 9), sma(c, 18); add('Triple average 4/9/18', np.where((a > b) & (b > d), 1, np.where((a < b) & (b < d), -1, 0)))
        hull = wma(np.nan_to_num(2 * wma(c, 27) - wma(c, 55), nan=c[0]), 7); hull[:62] = np.nan; add('Hull average 55', cross(hull, lag(hull, 2)))
        md = (h + l) / 2; jaw, teeth, lips = lag(rma(md, 13), 8), lag(rma(md, 8), 5), lag(rma(md, 5), 3); add('Alligator', np.where((lips > teeth) & (teeth > jaw), 1, np.where((lips < teeth) & (teeth < jaw), -1, 0)))
        e1 = ema(c, 15); e3 = ema(ema(e1, 15), 15); add('TRIX 15', cross(e3, lag(e3)))
        # oscillators used as trend
        m = ema(c, 12) - ema(c, 26); sg = ema(m, 9); add('MACD cross', cross(m, sg)); add('MACD zero line', cross(m, 0 * m))
        add('MACD with 200 average', np.where((m > sg) & (c > s200), 1, np.where((m < sg) & (c < s200), -1, 0)))
        up, dn = np.r_[0, np.diff(h)], np.r_[0, -np.diff(l)]; pdi = rma(np.where((up > dn) & (up > 0), up, 0), 14) / A14; mdi = rma(np.where((dn > up) & (dn > 0), dn, 0), 14) / A14
        adx = rma(100 * abs(pdi - mdi) / (pdi + mdi), 14); add('ADX and DI', np.where(adx > 25, cross(pdi, mdi), 0))
        ah = roll(h, 26, np.argmax); al = roll(l, 26, np.argmin); add('Aroon 25', cross(ah, al))
        vp = sma(abs(h - np.nan_to_num(lag(l), nan=l[0])), 14); vm = sma(abs(l - np.nan_to_num(lag(h), nan=h[0])), 14); add('Vortex 14', cross(vp, vm))
        tp = (h + l + c) / 3; w = np.lib.stride_tricks.sliding_window_view(tp, 20); dev = np.r_[np.full(19, np.nan), abs(w - w.mean(1, keepdims=True)).mean(1)]; cci = (tp - sma(tp, 20)) / (.015 * dev)
        add('CCI breakout', hold(cci > 100, cci < -100, abs(cci) < 0))
        for k in (10, 30, 90): add(f'Momentum {k} bars', cross(c, lag(c, k)))
        # bands and trails
        def trail(mult, atr, mid_up, mid_dn):
            p = np.zeros(n); s = 0; U = D = np.nan
            for i in range(n):
                if not np.isfinite(atr[i]) or not np.isfinite(mid_up[i]): continue
                u, d0 = mid_dn[i] + mult * atr[i], mid_up[i] - mult * atr[i]
                U2 = u if not np.isfinite(U) or u < U or c[i - 1] > U else U; D2 = d0 if not np.isfinite(D) or d0 > D or c[i - 1] < D else D
                if s >= 0 and np.isfinite(D) and c[i] < D2: s = -1
                elif s <= 0 and np.isfinite(U) and c[i] > U2: s = 1
                U, D = U2, D2; p[i] = s
            return p
        add('Supertrend 10/3', trail(3, A10, md, md)); add('UT Bot 10/1', trail(1, A10, c, c)); add('Chandelier exit 22/3', trail(3, A22, roll(h, 22, np.max), roll(l, 22, np.min)))
        p = np.zeros(n); s, ep, af, sar = 1, h[0], .02, l[0]
        for i in range(1, n):
            sar += af * (ep - sar); sar = min(sar, l[i - 1], l[max(i - 2, 0)]) if s > 0 else max(sar, h[i - 1], h[max(i - 2, 0)])
            if s > 0 and l[i] < sar: s, sar, ep, af = -1, ep, l[i], .02
            elif s < 0 and h[i] > sar: s, sar, ep, af = 1, ep, h[i], .02
            elif s > 0 and h[i] > ep: ep, af = h[i], min(af + .02, .2)
            elif s < 0 and l[i] < ep: ep, af = l[i], min(af + .02, .2)
            p[i] = s
        add('Parabolic SAR', p)
        hs, ls = sma(h, 10), sma(l, 10); add('SSL channel 10', hold(c > hs, c < ls))
        add('Donchian 20', hold(c > lag(roll(h, 20, np.max)), c < lag(roll(l, 20, np.min)))); add('Bollinger breakout', hold(c > s20 + 2 * sd, c < s20 - 2 * sd, np.r_[False, np.diff(S(np.nan_to_num(c - s20))) != 0]))
        e20 = ema(c, 20); add('Keltner breakout', hold(c > e20 + 2 * A20, c < e20 - 2 * A20, np.r_[False, np.diff(S(np.nan_to_num(c - e20))) != 0]))
        kij = (roll(h, 26, np.max) + roll(l, 26, np.min)) / 2; ten = (roll(h, 9, np.max) + roll(l, 9, np.min)) / 2; sa, sb = lag((ten + kij) / 2, 26), lag((roll(h, 52, np.max) + roll(l, 52, np.min)) / 2, 26)
        hi, lo = np.maximum(sa, sb), np.minimum(sa, sb); add('Ichimoku cloud', np.where(c > hi, 1, np.where(c < lo, -1, 0))); add('Ichimoku cross and cloud', np.where((c > hi) & (ten > kij), 1, np.where((c < lo) & (ten < kij), -1, 0)))
        x = c - ((roll(h, 20, np.max) + roll(l, 20, np.min)) / 2 + s20) / 2; X = np.nan_to_num(x); k20 = np.arange(20) - 9.5; lin = np.full(n, np.nan)
        W = np.lib.stride_tricks.sliding_window_view(X, 20); lin[19:] = W.mean(1) + 9.5 * (W @ k20) / (k20 @ k20); lin[:40] = np.nan
        sq = 2 * sd < 1.5 * sma(tr, 20); fire = ~sq & np.r_[False, sq[:-1]]; add('Squeeze momentum', hold(fire & (lin > 0), fire & (lin < 0), np.nan_to_num(S(lin - lag(lin))) != S(np.nan_to_num(lin))))
        ha = (o + h + l + c) / 4; ho = np.empty(n); ho[0] = (o[0] + c[0]) / 2
        for i in range(1, n): ho[i] = (ho[i - 1] + ha[i - 1]) / 2
        add('Heikin Ashi colour', S(ha - ho))
        # buy low, sell high
        def rsi(k): g = np.r_[0, np.diff(c)]; u, q = rma(np.maximum(g, 0), k), rma(np.maximum(-g, 0), k); return 100 * u / (u + q)
        r14, r2, s5 = rsi(14), rsi(2), sma(c, 5)
        add('RSI 30/70 reversal', hold(r14 < 30, r14 > 70)); add('RSI 30/70, out at 50', revert(r14 < 30, r14 > 70, r14 > 50, r14 < 50)); add('RSI over 50', cross(r14, 50))
        add('RSI(2) with 200 average', revert((r2 < 10) & (c > s200), (r2 > 90) & (c < s200), c > s5, c < s5))
        add('Bollinger reversal', revert(c < s20 - 2 * sd, c > s20 + 2 * sd, c > s20, c < s20)); add('Z-score 2', revert((c - s50) / roll(c, 50, np.std) < -2, (c - s50) / roll(c, 50, np.std) > 2, c > s50, c < s50))
        st = 100 * (c - roll(l, 14, np.min)) / (roll(h, 14, np.max) - roll(l, 14, np.min)); k3 = sma(np.nan_to_num(st, nan=50), 3); d3 = sma(np.nan_to_num(k3, nan=50), 3)
        xu, xd = (k3 > d3) & (lag(k3) <= lag(d3)), (k3 < d3) & (lag(k3) >= lag(d3)); add('Stochastic 20/80', hold(xu & (d3 < 20), xd & (d3 > 80)))
        add('Williams %R', hold(st < 20, st > 80)); rr = np.nan_to_num(r14, nan=50); q = sma(np.nan_to_num((rr - roll(rr, 14, np.min)) / (roll(rr, 14, np.max) - roll(rr, 14, np.min)), nan=.5), 3); add('Stochastic RSI', hold(q < .2, q > .8))
        add('CCI reversal', revert(cci < -100, cci > 100, cci > 0, cci < 0)); dnb = c < lag(c); add('Three down, buy', revert(dnb & (lag(dnb) == 1) & (lag(dnb, 2) == 1), ~dnb & (lag(dnb) == 0) & (lag(dnb, 2) == 0), c > s5, c < s5))
        ibs = (c - l) / np.maximum(h - l, 1e-9); add('Close near the low (IBS)', revert(ibs < .2, ibs > .8, ibs > .8, ibs < .2))
        mx, mn = roll(c, 10, np.max), roll(c, 10, np.min); add('MAX 10', c >= mx, False); add('MIN 10', c <= mn, False); add('MAX and MIN 10', (c >= mx) | (c <= mn), False)
        # candles, held five bars
        body, green = abs(c - o), c > o; po = lag(o); pg = lag(green)
        five = lambda b, s0: np.sign(sum(np.nan_to_num(lag(b.astype(float) - s0.astype(float), j)) if j else b.astype(float) - s0.astype(float) for j in range(5)))
        add('Engulfing candle', five(green & (pg == 0) & (c > po) & (o <= pc), ~green & (pg == 1) & (c < po) & (o >= pc)))
        low, top = np.minimum(o, c) - l, h - np.maximum(o, c); add('Hammer and shooting star', five((low > 2 * body) & (top < body) & (c < s20), (top > 2 * body) & (low < body) & (c > s20)))
        add('Three soldiers and crows', five(green & (pg == 1) & (lag(green, 2) == 1) & (c > pc) & (pc > lag(c, 2)), ~green & (pg == 0) & (lag(green, 2) == 0) & (c < pc) & (pc < lag(c, 2))))
        inside = (lag(h) < lag(h, 2)) & (lag(l) > lag(l, 2)); add('Inside bar breakout', five(inside & (c > lag(h, 2)), inside & (c < lag(l, 2))))
        if v is not None:
            ob = np.cumsum(np.nan_to_num(S(c - pc)) * v); add('OBV over its 21 average', cross(ob, ema(ob, 21))); up = tp > lag(tp); f = tp * v
            a, b = sma(np.where(up, f, 0), 14), sma(np.where(up, 0, f), 14); mf = 100 * a / (a + b); add('Money flow 20/80', hold(mf < 20, mf > 80)); add('Volume-weighted 20 average', cross(c, sma(c * v, 20) / sma(v, 20)))
        end = t + step
        if step == DAY:
            w20, w21 = sma(c, 140), ema(c, 147); add('Bull market support band', np.where((c > w20) & (c > w21), 1, np.where((c < w20) & (c < w21), -1, 0))); may = c / s200; add('Mayer multiple', hold(may < 1, may > 2.4, None) > 0, False)
            nxt = [time.gmtime(x / 1000) for x in end]; mon = np.array([x.tm_mon for x in nxt]); dom = np.array([x.tm_mday for x in nxt]); wd = np.array([x.tm_wday for x in nxt])
            add('October to April only', (mon >= 10) | (mon <= 4), False); add('Not in September', mon != 9, False); add('Turn of the month', (dom >= 28) | (dom <= 3), False); add('Weekends only', wd >= 5, False); add('Mondays only', wd == 0, False)
            add('Halving cycle, 500 days each side', np.any([(end >= x - 500 * DAY) & (end < x + 500 * DAY) for x in HALVINGS + [1713571200000 + 1458 * DAY]], axis=0), False)
        if step == DAY // 24:
            hr = (end // step) % 24; add('21 to 23 UTC', (hr == 21) | (hr == 22), False); add('22 to 24 UTC', hr >= 22, False); add('US session', (hr >= 14) & (hr < 21), False); add('Asia session', hr < 8, False)
    return R

def account(t, h, l, c, pos, fund):
    """Net return of each bar, and the trades."""
    n = len(c); ret = np.r_[0, c[1:] / c[:-1] - 1]; held = np.r_[0, pos[:-1]]
    turn = np.r_[0, abs(np.diff(np.r_[0, pos]))[:-1]]  # paid in the bar after the decision
    net = held * ret - turn * COST - held * fund
    # Every stretch with one sign is a trade.
    b = np.flatnonzero(np.diff(np.r_[0, pos, 0])); T = []
    for i, j in zip(b[:-1], b[1:]):
        s = pos[i]
        if s == 0 or j >= n: continue
        r = s * (c[j] / c[i] - 1) - 2 * COST - s * fund[i + 1:j + 1].sum(); worst = max(0., (c[i] - l[i + 1:j + 1].min()) / c[i] if s > 0 else (h[i + 1:j + 1].max() - c[i]) / c[i]); T.append((i, r, worst))
    return net, np.array(T).reshape(-1, 3)

def daily(t, net):
    d = t // DAY; u, ix = np.unique(d, return_inverse=True); return u, np.exp(np.bincount(ix, np.log1p(np.maximum(net, -.999)))) - 1

def boot(X, rng, B=2000, block=20):
    """Studentised means of stationary block resamples, centred."""
    n, k = X.shape; mu, sd = X.mean(0), X.std(0) + 1e-12; Z = (X - mu) / sd; out = np.empty((B, k)); C = np.vstack([np.zeros(k), np.cumsum(np.vstack([Z, Z]), 0)])
    for b in range(B):
        L = rng.geometric(1 / block, 3 * n // block + 20); L = np.minimum(L, n); e = np.searchsorted(np.cumsum(L), n); L = L[:e + 1]; L[-1] -= L.sum() - n; s = rng.integers(0, n, len(L)); out[b] = (C[s + L] - C[s]).sum(0) / np.sqrt(n)
    return mu / sd * np.sqrt(n), out

def leverage(T):
    cap = 1.; low = 1.; liq = 0; gone = None; top = 1.; fall = 0.
    for k, (i, r, worst) in enumerate(T):
        if worst >= 1 / 50 - .004: g = -.25; liq += 1
        else: g = max(-.25, 12.5 * r)
        cap *= 1 + g; top = max(top, cap); fall = max(fall, 1 - cap / top)
        if gone is None and cap < .1: gone = k + 1
    return dict(liquidated=liq / max(len(T), 1), end=cap, fall=fall, tenth_after=gone)

def judge(data, fund, step, rng, label):
    t, o, h, l, c, v = data; sig = signals(t, o, h, l, c, v, step); rows = {}; D = []; X = []; names = []
    for k, (p, sells) in sig.items():
        for side in ([('buys', np.maximum(p, 0)), ('both', p)] if sells else [('buys', p)]):
            net, T = account(t, h, l, c, side[1], fund); u, d = daily(t, net); _, hd = daily(t, np.r_[0, c[1:] / c[:-1] - 1] - fund); held = np.r_[0, side[1][:-1]]
            e = np.cumprod(1 + d); yr = np.array([time.gmtime(int(x) * 86400).tm_year for x in u]); ys = {int(y): float(np.prod(1 + d[yr == y]) - 1) for y in np.unique(yr)}
            rows[f'{k} | {side[0]}'] = dict(bars=label, trades=len(T), won=float((T[:, 1] > 0).mean()) if len(T) else 0., a_year=float(e[-1] ** (365.25 / len(d)) - 1), fall=float(1 - (e / np.maximum.accumulate(np.r_[1, e])[1:]).min()),
                sharpe=float(d.mean() / (d.std() + 1e-12) * np.sqrt(365.25)), in_market=float(abs(held).mean()), years=ys, before=float(d[yr < 2023].mean()), after=float(d[yr >= 2023].mean()), x50=leverage(T))
            names.append(k + ' | ' + side[0]); D.append(d); X.append(d - held.mean() * hd)
    D, X = np.array(D).T, np.array(X).T; tt, b = boot(D, rng); order = np.argsort(-tt); adj = np.empty(len(tt)); run = 0
    for j, k in enumerate(order): run = max(run, float((b[:, order[j:]].max(1) >= tt[k]).mean())); adj[k] = run
    tx, bx = boot(X, rng)
    for j, k in enumerate(names): rows[k].update(p=min(1, 2 * float(adj[j])), raw=float((b[:, j] >= tt[j]).mean()), timing=float((bx[:, j] >= tx[j]).mean()))
    return rows, sig

def bars(m, k):
    n = len(m) // k; x = m[:n * k].reshape(n, k, 7); return x[:, 0, 0], x[:, 0, 1], x[:, :, 2].max(1), x[:, :, 3].min(1), x[:, -1, 4], x[:, :, 5].sum(1)
def funding(t, step, F):
    f = np.zeros(len(t)); k = np.searchsorted(t, F[:, 0], 'right') - 1
    # A payment belongs to the bar that holds its moment. One exactly at a bar's start is paid by who held into it.
    at = F[:, 0] - t[np.maximum(k, 0)] < 60000; k = np.where(at, k - 1, k); ok = (k >= 0) & (k < len(t)); np.add.at(f, k[ok], F[ok, 1]); return f

def bot(m):
    """Martingale DCA bot on 1-minute candles. Inside a minute the fall comes first, then the target only if it was set before."""
    UNITS = [1, 2, 4, 8, 16, 32]; total = 63; cash = 1.; deals = stuck = 0; qty = cost = 0.; k = 0; nxt = tgt = first = 0.; eq = []; days = []; start = 0; longest = 0
    for a in range(0, len(m) - 1439, 1440):
        for i in range(a, a + 1440):
            o, h, l = m[i, 1], m[i, 2], m[i, 3]
            if k == 0: first = o; base = cash; cost = base / total; qty = cost * (1 - COST) / o; cash -= cost; k = 1; nxt = first * .98; tgt = cost / qty * 1.015; start = i; continue
            old = tgt; filled = False
            while k < 6 and l <= nxt: u = base * UNITS[k] / total; cash -= u; cost += u; qty += u * (1 - COST) / nxt; k += 1; nxt = first * (1 - .02 * k); tgt = cost / qty * 1.015; filled = True
            if not filled and h >= old: cash += qty * old * (1 - COST); deals += 1; longest = max(longest, i - start); k = 0
        eq.append(cash + (qty * m[a + 1439, 4] if k else 0)); days.append(m[a, 0])
    eq = np.array(eq); yr = np.array([time.gmtime(x / 1000).tm_year for x in days]); g = np.r_[eq[0], eq[1:] / eq[:-1]]
    return dict(deals=deals, closed_with_profit=1.0, end=float(eq[-1]), fall=float(1 - (eq / np.maximum.accumulate(eq)).min()), longest_deal_days=longest / 1440, years={int(y): float(np.prod(g[yr == y]) - 1) for y in np.unique(yr)})

if __name__ == '__main__':
    rng = np.random.default_rng(11); d = np.load(sys.argv[1] + '/coinbase_daily.npy'); m = np.fromfile(sys.argv[2] + '/BTC_PERP.f64').reshape(-1, 7); F = np.fromfile(sys.argv[2] + '/BTC_PERP.funding.f64').reshape(-1, 2)
    assert (np.diff(m[:, 0]) == 60000).all() and m[0, 0] % DAY == 0
    A = (*d.T, None); res = {}; res['1d'], sig = judge(A, np.zeros(len(d)), DAY, rng, '1d')
    P = {k: bars(m, s // 60000) for k, s in (('1d', DAY), ('4h', DAY // 6), ('1h', DAY // 24))}; per = {}
    for k, s in (('1d', DAY), ('4h', DAY // 6), ('1h', DAY // 24)): per[k], sg = judge(P[k], funding(P[k][0], s, F), s, rng, k)
    # Nothing may look ahead: cut the data and the past must stay the same.
    for data, s in ((A, DAY), (P['4h'], DAY // 6), (P['1h'], DAY // 24)):
        full = signals(*data, s)
        for cut in (len(data[0]) // 2, len(data[0]) - 333):
            part = signals(*[x if x is None else x[:cut] for x in data], s)
            for k in full: assert np.array_equal(full[k][0][:cut], part[k][0]), (k, s, cut)
    # The 4-hour and 1-hour rules, and the daily rules that need volume, were tried on one data set: correct for all of them together.
    extra = {k: x for k, x in per['1d'].items() if k not in res['1d']}; nh = {'1d perp': len(extra), '4h': len(per['4h']), '1h': len(per['1h'])}
    for x in [*extra.values(), *per['4h'].values(), *per['1h'].values()]: x['p'] = min(1, x['p'] * 3)
    every = [('1d', k, x, per['1d'].get(k)) for k, x in res['1d'].items()] + [('1d perp', k, x, None) for k, x in extra.items()] + [(f, k, x, None) for f in ('4h', '1h') for k, x in per[f].items()]
    out = []
    for f, k, x, q in every:
        y = list(x['years'].values()); marks = dict(trades=x['trades'] >= 30, corrected=x['p'] < .05, timing=x['timing'] < .05, halves=x['before'] > 0 and x['after'] > 0, years=sum(v > 0 for v in y) * 2 > len(y))
        if f == '1d': marks['perp'] = q is not None and q['a_year'] > 0
        out.append(dict(name=k, bars=f, **{a: b for a, b in x.items() if a != 'bars'}, perp=q and dict(a_year=q['a_year'], fall=q['fall'], x50=q['x50'], years=q['years']), marks=marks, passed=all(marks.values()), always=min(y) > 0 and x['x50']['liquidated'] == 0))
    w = np.fromfile(sys.argv[2] + '/BTC_SPOT.f64').reshape(-1, 7); yrs = np.array([time.gmtime(x / 1000).tm_year for x in F[:, 0]])
    carry = {int(y): dict(funding=float(F[yrs == y, 1].sum()), on_capital=float((F[yrs == y, 1].sum() - 4 * COST) / 2)) for y in np.unique(yrs)}
    b = bot(w); hy = d[:, 0].copy(); yr = np.array([time.gmtime(x / 1000).tm_year for x in hy]); g = np.r_[1, d[1:, 4] / d[:-1, 4]]; e = np.cumprod(g)
    holdit = dict(a_year=float(e[-1] ** (365.25 / len(e)) - 1), fall=float(1 - (e / np.maximum.accumulate(e)).min()), years={int(y): float(np.prod(g[yr == y]) - 1) for y in np.unique(yr)})
    json.dump(dict(tried=len(out), on_perp=nh, hold=holdit, bot=b, carry=carry, rules=out), open(HERE + '/results.json', 'w'), indent=1, default=float)
    print('tried', len(out), nh, 'passed', [(x['bars'], x['name']) for x in out if x['passed']], 'always', [(x['bars'], x['name']) for x in out if x['always']]); print('hold', holdit); print('bot', b); print('carry', carry)
    print('made money', {f: f"{sum(x['a_year'] > 0 for x in out if x['bars'] == f)}/{sum(x['bars'] == f for x in out)}" for f in ('1d', '1d perp', '4h', '1h')}, 'no losing year', [(x['bars'], x['name']) for x in out if min(x['years'].values()) > 0], '50x: no liquidation', sum(x['x50']['liquidated'] == 0 and x['trades'] > 0 for x in out), 'under a tenth', sum(x['x50']['tenth_after'] is not None for x in out))
    for x in sorted(out, key=lambda x: (x['p'], x['raw']))[:45]: print(f"{x['bars']:7} {x['name']:38} n={x['trades']:5} won={x['won']:.0%} yr={x['a_year']:+.0%} fall={x['fall']:.0%} sh={x['sharpe']:.2f} p={x['p']:.3f} raw={x['raw']:.3f} timing={x['timing']:.3f} worst yr={min(x['years'].values()):+.0%} perp={x['perp'] and round(x['perp']['a_year'], 2)} 50x liq={x['x50']['liquidated']:.0%} end={x['x50']['end']:.2g} fall={x['x50']['fall']:.0%}", 'PASS' if x['passed'] else 'fails ' + ','.join(a for a, b in x['marks'].items() if not b))
