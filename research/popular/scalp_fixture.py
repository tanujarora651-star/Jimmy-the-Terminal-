"""The 1-hour Keltner breakout (buys) for the app's test: 900 real hours and whether test.py holds at each close.
usage: python3 scalp_fixture.py <folder with BTC_PERP.f64>"""
import json, sys
import numpy as np
import test as q
m = np.fromfile(sys.argv[1] + '/BTC_PERP.f64').reshape(-1, 7)
t, o, h, l, c, v = [x[-7000:-6100] for x in q.bars(m, 60)]
p = np.maximum(q.signals(t, o, h, l, c, v, q.DAY // 24)['Keltner breakout'][0], 0)
json.dump(dict(hours=[[int(a), *map(float, b)] for a, *b in zip(t, o, h, l, c)], held=''.join(map(str, p.astype(int)))), open(q.HERE + '/scalp_fixture.json', 'w'))
print('trades', int((np.diff(p) > 0).sum()))
