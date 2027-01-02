"""Compares the boxes, averages and coloured dots read from the four pictures with Binance perpetual candles.
usage: python3 boxes.py <folder with BTC_PERP.f64 and ETH_PERP.f64>"""
import calendar, sys
import numpy as np
H = 3600000; D = 24 * H; T0 = calendar.timegm((2026, 12, 13, 0, 0, 0)) * 1000
# Lower and upper edge by pixel, by the UTC hour the box lives in. None: the edge was hidden.
B = dict(BTC={8: (48455.1, 48569.9), 7: (48383.8, 48477.1)}, ETH={8: (1489.27, 1491.29), 7: (None, 1489.02), 6: (1485.88, 1486.67), 5: (1473.07, 1473.83), 4: (1471.3, 1472.95), 3: (1467.66, 1469.25), 2: (1464.78, 1465.84), 1: (1460.63, 1462.62), 0: (None, 1459.7)})
# The dots in the order D W M H4 H1: + green, 0 grey, - red.
DOTS = [('ETH', T0 + 6 * H + 8 * 60000, '++-++'), ('ETH', T0 + 8 * H + 5 * 60000, '++-++'), ('BTC', T0 + 8 * H + 5 * 60000, '+0-++')]
KEYS = [lambda t: t // D, lambda t: (t - 4 * D) // (7 * D), lambda t: t.astype('datetime64[ms]').astype('datetime64[M]').astype(int), lambda t: t // (4 * H), lambda t: t // H]

def cpr(x): h, l, c = x[:, 2].max(), x[:, 3].min(), x[-1, 4]; a = (h + l) / 2; b = 2 * (h + l + c) / 3 - a; return min(a, b), max(a, b)
def dots(m):
    """Price against the box that the last finished period of each size left behind."""
    out = ''
    for key in KEYS:
        k = key(m[:, 0]); lo, hi = cpr(m[k == k[-1] - 1]); p = m[-1, 4]; out += '+' if p > hi else '-' if p < lo else '0'
    return out
def ema(x, n):
    y = x[0]
    for v in x[1:]: y += (v - y) * 2 / (n + 1)
    return y

if __name__ == '__main__':
    M = {s: np.fromfile(f'{sys.argv[1]}/{s}_PERP.f64').reshape(-1, 7) for s in ('BTC', 'ETH')}
    for s, boxes in B.items():
        for h, read in sorted(boxes.items()):
            m = M[s]; lo, hi = cpr(m[(m[:, 0] >= T0 + (h - 1) * H) & (m[:, 0] < T0 + h * H)]); print(s, f'{h:02}:00 read', *read, 'CPR %.2f %.2f' % (lo, hi), 'off', *(None if r is None else round(r - c, 2) for r, c in zip(read, (lo, hi))))
    m = M['BTC']; c = m[(m[:, 0] >= T0 - 10 * D) & (m[:, 0] < T0 + 8 * H + 5 * 60000)][4::5, 4]; c = np.r_[c, 48587.7]
    print('BTC 08:05 EMA 9 read 48567, is %.1f; EMA 21 read 48510, is %.1f' % (ema(c, 9), ema(c, 21)))
    right = 0
    for s, now, read in DOTS: got = dots(M[s][M[s][:, 0] < now]); right += sum(a == b for a, b in zip(got, read)); print(s, 'dots read', read, 'boxes give', got)
    print(f'{right} of 15 dots')
