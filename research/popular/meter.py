"""The trend meter: how many of the 30 different rules that passed hold Bitcoin. Writes fixture.json for the app's test, and looks at what a reading was followed by (seen afterwards, not a test).
usage: python3 meter.py <folder with coinbase_daily.npy>"""
import json, sys, time
import numpy as np
import test as q
R = json.load(open(q.HERE + '/results.json')); SAME = {'MACD zero line | buys', 'Vortex 14 | both', 'Bull market support band | both'}
NAMES = [x['name'].split(' | ')[0] for x in R['rules'] if x['passed'] and x['name'] not in SAME]
def meter(d): s = q.signals(*np.asarray(d, float).T[:5], None, q.DAY); return np.array([np.maximum(s[k][0], 0) for k in NAMES]).astype(int)
if __name__ == '__main__':
    assert len(NAMES) == 30; days = json.load(open(q.HERE + '/../legends/fixture.json'))['days']
    json.dump({k: ''.join(map(str, p)) for k, p in zip(NAMES, meter(days))}, open(q.HERE + '/fixture.json', 'w'), indent=1)
    d = np.load(sys.argv[1] + '/coinbase_daily.npy'); n = meter(d).sum(0); c = d[:, 4]; yr = np.array([time.gmtime(x / 1000).tm_year for x in d[:, 0]]); print('now', n[-5:])
    short = meter(d[-999:]).sum(0); print('from 999 days only, last 400 readings differ by at most', abs(short[-400:] - n[-400:]).max())
    for since in (2016, 2021):
        for a, b, w in ((0, 10, 'down'), (11, 19, 'mixed'), (20, 30, 'up')):
            k = np.flatnonzero((n >= a) & (n <= b) & (yr >= since)); k = k[(k >= 200) & (k < len(c) - 30)]; r = c[k + 30] / c[k] - 1; r1 = c[k + 1] / c[k] - 1
            print(since, w, 'days', len(k), 'next 30 days: average', f'{r.mean():+.1%}', 'median', f'{np.median(r):+.1%}', 'rose', f'{(r > 0).mean():.0%}', '| next day average', f'{r1.mean():+.2%}', 'rose', f'{(r1 > 0).mean():.0%}')
