"""GAMA: the 5-minute, 55-candle breakout on Bitcoin at 50x with the whole balance. Every number in REPORT.md comes from here.

    python3 test.py <btcusd_bitstamp_1min_2012-2025.csv.gz> <btcusd_bitstamp_1min_latest.csv>

Both files are in github.com/ff137/bitstamp-btcusd-minute-data. Needs numpy and pandas.
"""
import json, sys
from pathlib import Path
import numpy as np
import pandas as pd

HERE = Path(__file__).parent
CHANNEL, STOP, TARGET, LEVERAGE, COST = 55, 0.015, 0.02, 50, 0.0012
START, GOAL, BUST, DAYS = 100.0, 100_000.0, 5.0, 30
DAY = 86_400


def load(old, new):
    a, b = pd.read_csv(old), pd.read_csv(new)
    b.columns = [c.lower() for c in b.columns]
    d = pd.concat([a[a.timestamp >= 1_480_000_000], b[a.columns]]).drop_duplicates('timestamp', keep='last').sort_values('timestamp')
    assert (np.diff(d.timestamp) == 60).all(), 'minutes are missing'
    return d[d.timestamp < pd.Timestamp('2027-01-01').timestamp()]


def five(d):
    g = d.groupby(d.timestamp // 300 * 300)
    out = g.agg(open=('open', 'first'), high=('high', 'max'), low=('low', 'min'), close=('close', 'last'), n=('open', 'size'))
    return out[out.n == 5].reset_index().rename(columns={'timestamp': 'time'})


def signals(b):
    """+1 or -1 on a candle that closes outside the 55 candles before it."""
    hi, lo = b.high.rolling(CHANNEL).max().shift(), b.low.rolling(CHANNEL).min().shift()
    return np.where(b.close > hi, 1, np.where(b.close < lo, -1, 0))


def trades(sig, t, o, h, l, span):
    """Enter at the open after the signal. In a candle that reaches both prices, the stop counts.

    `sig[i]` is the signal known at the open of bar i. One trade at a time."""
    rows, i, n = [], 0, len(t)
    while i < n:
        s = sig[i]
        if s == 0:
            i += 1
            continue
        entry, stop, goal = o[i], o[i] * (1 - s * STOP), o[i] * (1 + s * TARGET)
        j, out = i, None
        while j < n:
            if (l[j] <= stop) if s > 0 else (h[j] >= stop):
                out = (o[j] if s * (o[j] - stop) < 0 else stop), 'stop'
                break
            if (h[j] >= goal) if s > 0 else (l[j] <= goal):
                out = goal, 'target'
                break
            j += 1
        if out is None:
            break
        rows.append((int(t[i]), int(t[j]) + span, int(s), entry, out[0], s * (out[0] / entry - 1), out[1]))
        i = j + 1
    return pd.DataFrame(rows, columns=['opened', 'closed', 'dir', 'entry', 'out', 'move', 'why'])


def runs(tr, first, last):
    """$100 started at 00:00 UTC every day, for 30 days, everything put into each trade."""
    op, cl, k = tr.opened.values, tr.closed.values, np.maximum(1 + LEVERAGE * (tr.move.values - COST), 0)
    out = []
    for s in range(first, last - DAYS * DAY + 1, DAY):
        b = START
        for i in range(np.searchsorted(op, s), len(op)):
            if cl[i] > s + DAYS * DAY:
                break
            b *= k[i]
            if b >= GOAL or b < BUST:
                break
        out.append((s, b))
    return pd.DataFrame(out, columns=['start', 'end'])


def describe(tr, a, b):
    first, last = (int(pd.Timestamp(x).timestamp()) for x in (a, b))
    x = tr[(tr.opened >= first) & (tr.opened < last)]
    r = runs(tr, first, last)
    return {
        'trades': len(x), 'wonPct': round((x.move > 0).mean() * 100, 1), 'avgMovePct': round((x.move.mean() - COST) * 100, 3),
        'runs': len(r), 'hits': int((r.end >= GOAL).sum()), 'under10Pct': round((r.end < 10).mean() * 100, 1),
        'profitPct': round((r.end > START).mean() * 100, 1), 'median': round(r.end.median(), 2), 'best': round(r.end.max()),
        'hitStarts': [str(pd.Timestamp(s, unit='s').date()) for s in r.start[r.end >= GOAL]],
    }


def main():
    d = load(*sys.argv[1:3])
    b = five(d)
    sig = signals(b)
    known = np.r_[0, sig[:-1]]
    tr = trades(known, b.time.values, b.open.values, b.high.values, b.low.values, 300)
    # The same entries, with exits read minute by minute.
    t1 = d.timestamp.values
    s1 = np.zeros(len(t1), int)
    at = np.searchsorted(t1, b.time.values + 300)
    ok = at < len(t1)
    s1[at[ok]] = sig[ok]
    fine = trades(s1, t1, d.open.values, d.high.values, d.low.values, 60)

    win, loss = 1 + LEVERAGE * (TARGET - COST), 1 - LEVERAGE * (STOP + COST)
    spans = [('2017 to 2025', '2017-01-01', '2026-01-01'), ('2026', '2026-01-01', '2027-01-01'), ('2017 to 2026', '2017-01-01', '2027-01-01')]
    out = {
        'rules': {'channel': CHANNEL, 'stopPct': STOP * 100, 'targetPct': TARGET * 100, 'leverage': LEVERAGE, 'costPct': COST * 100},
        'afterWin': round(START * win, 1), 'afterLoss': round(START * loss, 1),
        'breakEvenPct': round((STOP + COST) / (STOP + TARGET) * 100, 1),
        'growPct': round(-np.log(loss) / (np.log(win) - np.log(loss)) * 100, 1),
        'spans': [{'name': n, **describe(tr, x, y)} for n, x, y in spans],
        'byMinute': [{'name': n, **describe(fine, x, y)} for n, x, y in spans],
        'years': [{'name': str(y), **describe(tr, f'{y}-01-01', f'{y + 1}-01-01')} for y in range(2017, 2027)],
    }
    (HERE / 'results.json').write_text(json.dumps(out, indent=1))
    print(json.dumps(out, indent=1))

    # A part with the one streak in it, for the unit test of the app's engine.
    lo, hi = (int(pd.Timestamp(x).timestamp()) for x in ('2026-08-09', '2026-08-25'))
    part = b[(b.time >= lo) & (b.time < hi)].reset_index(drop=True)
    want = trades(np.r_[0, signals(part)[:-1]], part.time.values, part.open.values, part.high.values, part.low.values, 300)
    fixture = {'candles': part[['time', 'open', 'high', 'low', 'close']].values.tolist(), 'trades': want.drop(columns='move').values.tolist()}
    (HERE / 'fixture.json').write_text(json.dumps(fixture, separators=(',', ':')))
    print(want.to_string())


if __name__ == '__main__':
    main()
