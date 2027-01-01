"""
Replays the published trades with separate code (Python standard library only) against the same 1-minute candles.
    python3 -I research/prime/second_check.py <data folder> <results folder> <MARKET>
Checks: no fill before the decision, entry price, exit price, order of stop and target, and the result after costs.
"""
import sys, gzip, csv, array, bisect, calendar, time
data, results, market = sys.argv[1:4]
v = array.array('d'); v.frombytes(open(f'{data}/{market}.f64', 'rb').read())
T = v[0::7]; O = v[1::7]; H = v[2::7]; L = v[3::7]; C = v[4::7]
pay = {}
try:
    f = array.array('d'); f.frombytes(open(f'{data}/{market}.funding.f64', 'rb').read()); pay = dict(zip(f[0::2], f[1::2]))
except FileNotFoundError: pass
spot = market.endswith('_SPOT'); FEE = 0.001 if spot else 0.0005; SLIP = 0.0003; HOLD = 48 * 3600 * 1000
ms = lambda s: calendar.timegm(time.strptime(s, '%Y-%m-%dT%H:%M')) * 1000
checked = bad = 0; worst = 0
for row in csv.DictReader(gzip.open(f'{results}/trades_{market}.csv.gz', 'rt')):
    if not row['rule'].startswith(('v1', 'v4')) or row['rule'] == 'v1-box-touch': continue
    side = 1 if row['side'] == 'LONG' else -1
    i = bisect.bisect_left(T, ms(row['decided_utc']) + 60000)
    stop, tp1, tp2 = (float(row[k]) for k in ('first_stop', 'tp1', 'tp2'))
    entry = O[i] * (1 + side * SLIP); risk = abs(entry - stop); start = T[i]
    cash = -entry * FEE; left = 1.0; half = False; level = stop
    while left > 0:
        t = T[i]; hi, lo = H[i], L[i]
        if t > start and t in pay: cash -= side * pay[t] * O[i] * left
        fav, adv = (hi, lo) if side > 0 else (-hi * 0 - lo, -hi)   # mirrored so both sides read the same
        lev = level * side
        if (lo if side > 0 else -hi) <= lev:
            px = (min(level, O[i]) if side > 0 else max(level, O[i])) * (1 - side * SLIP)
            cash += left * ((px - entry) * side - px * FEE); left = 0; break
        top = hi if side > 0 else -lo
        if not half and top > tp1 * side:
            cash += 0.5 * ((tp1 - entry) * side - tp1 * FEE); left = 0.5; half = True
            level = max(level, entry) if side > 0 else min(level, entry)
        if half and top > tp2 * side:
            cash += left * ((tp2 - entry) * side - tp2 * FEE); left = 0; break
        if t - start >= HOLD:
            px = C[i] * (1 - side * SLIP); cash += left * ((px - entry) * side - px * FEE); left = 0; break
        i += 1
    checked += 1; d = abs(cash / risk - float(row['net_r'])); worst = max(worst, d)
    if d > 0.002 or ms(row['filled_utc']) != start or ms(row['closed_utc']) != T[i] or start < ms(row['decided_utc']): bad += 1
print(f'{market}: {checked} trades replayed, {bad} different, largest difference {worst:.5f}R')
