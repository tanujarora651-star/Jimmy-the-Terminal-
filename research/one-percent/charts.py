"""Draws the charts of the report.   python3 charts.py <output folder of run.ts>"""
import sys, json, csv, datetime as dt
import matplotlib; matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib.ticker import FuncFormatter, MultipleLocator
from matplotlib.dates import YearLocator
D = sys.argv[1].rstrip('/') + '/'
BLUE, ORANGE, INK, SOFT, GRID = '#257de0', '#f47230', '#191919', '#666666', '#e7e7e7'
plt.rcParams.update({'font.size': 11, 'font.family': 'DejaVu Sans', 'axes.edgecolor': GRID, 'axes.labelcolor': SOFT, 'xtick.color': SOFT, 'ytick.color': SOFT, 'text.color': INK})
NAMES = {'bitstamp': 'Bitstamp spot', 'binance_spot': 'Binance spot', 'bybit_perp': 'Bybit perpetual', 'binance_perp': 'Binance perpetual'}
def curve(f):
    r = list(csv.DictReader(open(D + f)))
    return [dt.date.fromisoformat(x['day_utc']) for x in r], [float(x['equity_usd']) for x in r], [-float(x['drawdown_pct']) for x in r]
def clean(a):
    a.grid(axis='y', color=GRID, lw=.8); a.set_axisbelow(True)
    for s in ('top', 'right', 'left'): a.spines[s].set_visible(False)
    a.tick_params(length=0)

fig, ax = plt.subplots(4, 2, figsize=(11, 12.5), sharex='col', gridspec_kw={'height_ratios': [2, 1, 2, 1], 'hspace': .32, 'wspace': .16})
for k, n in enumerate(NAMES):
    top, low = ax[(k // 2) * 2][k % 2], ax[(k // 2) * 2 + 1][k % 2]
    for v, c, name in (('A', BLUE, 'Original'), ('B', ORANGE, '"Optimised"')):
        x, e, d = curve(f'equity_{v}_{n}_risk0.25.csv')
        top.plot(x, [q / 100 for q in e], color=c, lw=1.8, label=name); low.plot(x, d, color=c, lw=1.2)
    top.axhline(100, color=SOFT, lw=.8, ls=(0, (3, 3))); top.set_title(NAMES[n], loc='left', fontsize=12, fontweight='bold')
    top.set_ylim(92, 132); low.set_ylim(-8, .3); clean(top); clean(low)
    top.yaxis.set_major_formatter(FuncFormatter(lambda y, _: f'${y:.0f}')); low.yaxis.set_major_formatter(FuncFormatter(lambda y, _: f'{y:.0f}%'.replace('-', '−')))
    low.set_title('Fall from the highest point', loc='left', fontsize=10, color=SOFT)
    low.yaxis.set_major_locator(MultipleLocator(2)); low.xaxis.set_major_locator(YearLocator(2)); top.set_xlim(dt.date(2016, 12, 1), dt.date(2027, 2, 1))
    if k == 0: top.legend(frameon=False, loc='lower right', fontsize=11, ncol=2)
fig.suptitle('What $100 became: 0.25% risk per setup, no multiplier, after fees and slippage', x=.06, y=.955, ha='left', fontsize=14, fontweight='bold')
fig.text(.06, .925, 'Each price source is a separate test. All start at $100. Real funding is included only for Binance perpetual.', color=SOFT, fontsize=10.5)
fig.savefig(D + 'equity_and_drawdown.png', dpi=130, bbox_inches='tight', facecolor='white'); plt.close()

R = json.load(open(D + 'results.json'))
fig, a = plt.subplots(figsize=(10, 5.6))
for n, c in (('bitstamp', BLUE), ('binance_spot', ORANGE)):
    x, e, d = curve(f'equity_A_{n}_as_published_same_start.csv'); a.plot(x, e, color=c, lw=1.8, label=f'{NAMES[n]} prices')
    if e[-1] < 1: a.annotate('account wiped out', (x[next(i for i, q in enumerate(e) if q < 1)], 0), (30, 46), textcoords='offset points', color=INK, arrowprops=dict(arrowstyle='-', color=SOFT))
clean(a); a.legend(frameon=False, loc='upper left'); a.set_ylim(-300, None); a.yaxis.set_major_formatter(FuncFormatter(lambda y, _: f'${y:,.0f}'))
a.set_title('The same published rules, two price sources\n', loc='left', fontsize=14, fontweight='bold')
a.text(0, 1.03, r'\$1,000 account, \$1,000 per entry, both from 17 August 2017, 5x size after five losses, 0.055% fee, no slippage', transform=a.transAxes, color=SOFT, fontsize=10.5)
fig.savefig(D + 'published_two_feeds.png', dpi=130, bbox_inches='tight', facecolor='white'); plt.close()
