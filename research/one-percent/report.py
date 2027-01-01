"""Writes REPORT.md from results.json.   python3 report.py <output folder of run.ts> <manifest.json>"""
import sys, json
D = sys.argv[1].rstrip('/') + '/'
R = json.load(open(D + 'results.json')); M = json.load(open(sys.argv[2]))
N = {'bitstamp': 'Bitstamp spot', 'binance_spot': 'Binance spot', 'bybit_perp': 'Bybit perpetual', 'binance_perp': 'Binance perpetual'}
V = {'A': 'A original', 'B': 'B "optimised"'}
L = []; w = L.append
def pct(x, d=1): return f'{x:+.{d}f}%'.replace('-', '−')
def r(x, d=3): return f'{x:+.{d}f}R'.replace('-', '−')
def usd(x): return ('−' if x < 0 else '') + f'${abs(x):,.2f}'
def table(head, rows):
    w('| ' + ' | '.join(head) + ' |'); w('|' + '---|' * len(head))
    for x in rows: w('| ' + ' | '.join(str(y) for y in x) + ' |')
    w('')
F, P, C = R['fixedRisk'], R['published'], R['claims']
def claim(src, v, win, m): return C[f'{src}|{v}|{win}|{m}']
w('# 1% Bitcoin candle strategy: independent back-test\n')
w('**Verdict: not validated. Neither published version passes any of the six checks. A third version with a trend filter passes one. All stay experimental and paper only.**\n')
w('![Equity and drawdown](results/equity_and_drawdown.png)\n')
w('## Checks\n')
for v in 'AB':
    w(f'**Version {V[v]}**\n'); table(['Check', 'Result', 'Numbers'], [(c['name'], 'pass' if c['pass'] else '**fail**', c['detail'].replace('_', ' ')) for c in R['verdict'][v]['checks']])
w('The checks and their limits were written after the first results were seen. Bitstamp alone looks better than the rest: there, version B passes the first check and nearly passes the last. No check holds on every source. R is the amount a complete setup can lose.\n')
w('## What is wrong, and what fixing it does\n')
ab = R['regimes']['bitstamp|A']; U = R['trend']; G = R['reach2500']
w(f"1. **The entry signal adds nothing.** A coin flip for the side did as well or better in {R['baselines']['bitstamp|A']['randomDirection']['beatenByRandom']*100:.0f}% of tries on Bitstamp. Sells lose on average ({r(ab['shorts']['expectancyR'])} on Bitstamp, {r(R['regimes']['binance_spot|A']['shorts']['expectancyR'])} on Binance spot).")
w('2. **Costs take most of what is left.** On Bitstamp the setups make 163R before costs and 71R after them. On Binance spot it is 92R and 18R.')
w('3. **The headline comes from betting 5 times bigger after losses**, not from the signal. The setups after five losses were better on Binance spot, about the same on Bybit and worse on Binance perpetual, so the idea behind it is not dependable.')
w('4. **The settings were picked on the same prices that are then shown as the result.** In another video the presenter tries 2,100 settings on all the history and keeps the best. Repeated here with an RSI and EMA idea on Bybit prices: the 20 best settings of 2020 to 2022 made 160% on average in those years and 11% in the next three (trade results added up, no compounding). On shuffled prices with no pattern in them, the best of 2,100 still "made" 152% (middle of 12 tries). `best_of_2100.py` repeats it.\n')
w('**Version C: one change.** Start a setup only on the side of the 200-day average. Everything else is the published script, without the multiplier.\n')
table(['0.5% risk'] + list(N.values()), [
    ['Original'] + [f"{pct(F[f'{n}|A|0.5']['returnPct'])}, {r(F[f'{n}|A|0.5']['expectancyR'])}" for n in N],
    ['With trend'] + [f"{pct(U[n]['s']['returnPct'])}, {r(U[n]['u']['meanR'])}" for n in N],
    ['With trend, 95% range'] + [f"{r(U[n]['u']['low95'])} to {r(U[n]['u']['high95'])}" for n in N],
    ['With trend, 2017 to 2021'] + [r(U[n]['to2021']) if n != 'binance_perp' else 'no data' for n in N],
    ['With trend, from 2022'] + [r(U[n]['from2022']) for n in N],
    ['With trend, setups and wins'] + [f"{U[n]['s']['setups']}, {U[n]['s']['winRate']:.0f}%" for n in N],
    ['With trend, largest drawdown'] + [f"{U[n]['s']['maxDrawdownPct']:.1f}%" for n in N]])
table(['Check for version C', 'Result', 'Numbers'], [(c['name'], 'pass' if c['pass'] else '**fail**', c['detail'].replace('_', ' ')) for c in R['trendVerdict']['checks']])
w('It is better than the original per setup and against coin flips, but it was picked after looking at every year. When the change is chosen only on 2017 to 2021, the choice is "buys only" instead, and that made 6.7% on Bitstamp, −4.0% on Binance spot, 2.2% on Bybit and −1.8% on Binance perpetual from 2022. So version C is an idea to test forward, not a proven one. It trades only once 200 days of prices exist, so its first months are empty.\n')
w(f"**2,500% is out of reach at any fixed risk.** With hindsight, trying 0.5% to 15% a setup, the best total was {pct(G['bitstamp|A']['returnPct'],0)} for the original (drawdown {G['bitstamp|A']['maxDrawdownPct']:.0f}%) and {pct(G['bitstamp|C']['returnPct'],0)} with the trend (drawdown {G['bitstamp|C']['maxDrawdownPct']:.0f}%) on Bitstamp, and {pct(G['binance_spot|A']['returnPct'],0)} and {pct(G['binance_spot|C']['returnPct'],0)} on Binance spot.\n")
w('## Data actually used\n')
table(['Source', 'From', 'To (UTC)', '4h candles', 'Smaller candles used inside them', 'Funding'], [(N[n], d['from'][:10], M[n + '_4h']['last'], f"{d['candles4h']:,}", d['insideCandles'], d['funding']) for n, d in R['data'].items()])
x = M['cross_checks']['binance spot 4h official vs rebuilt from 1m']
w(f"- The files are public GitHub copies of exchange data, because the exchanges' own hosts could not be reached from the test machine. Binance's 4-hour candles were compared with candles rebuilt from Binance's own 1-minute data: {x['compared']:,} compared, {x['different']} different.")
w(f"- Binance spot has {M['binance_spot_4h']['n_gaps']} gaps in 2018 to 2020. They were left as gaps.")
w('- Real 1-minute order inside every candle exists here for Bitstamp (all years) and Binance spot (from 2025). Where only larger candles exist, an unclear order always counts as the loss.')
w('- **Missing:** no perpetual prices before 25 March 2020, no Bybit prices after 5 December 2025, no Binance perpetual prices outside January 2024 to 7 June 2026, and no funding outside that last period. Nothing was filled in.\n')
w('## Rules\n')
w('Taken from the published Pine script ("MIRRORPIP BTC 4H BODY BAND STRATEGY V1", © Mirrorpip, MPL-2.0), not from the spoken version.\n')
w('- Body = |close − open| / open, strictly above 1% and below 3% (B: 3.4%). Green: buy stop at the high. Red: sell stop at the low. The stop is the other end of the candle. The order lives for the next candle only.')
w('- One more entry after another qualifying candle the same way. Its stop is the shared stop.')
w('- The shared stop moves to the low (long) or high (short) of each candle the same way with a body above 1% (B: 1.3%), with no upper limit, and never back.')
w('- Each entry sells half at 4R, measured from its real fill. The rest follows the stop.')
w('- After a win, the next setup is skipped if its risk in % is not below the last win in %. The skip is used up only if the skipped order would have filled.')
w('- Reproduction only: 5x size after five losses in a row, back to 1x after a win.\n')
w('**The video and the script differ.** The video describes entering at the next candle\'s open, and lets a second entry follow a candle above 3%. The script does neither. The script header names the Bybit perpetual, whose prices here start in March 2020, so it cannot hold nine years.\n')
w('## The video\'s numbers against this test\n')
w('Same account as in the video: $1,000, $1,000 per entry, 0.055% fee, no slippage, up to 9 December 2026. The exact price source in the video is not stated.\n')
rows = []
for name, said, win, m in (('All years, 5x multiplier', 'about 2,500%, 19% drawdown', 'all2017', 'x5'), ('All years, no multiplier', 'about 800%', 'all2017', 'flat'), ('Last year, 5x multiplier', 'about 193–200%, 47% drawdown', 'oneYear', 'x5'), ('Last year, no multiplier', 'about 18%', 'oneYear', 'flat'), ('Last 90 days, 5x multiplier', 'about 35%', 'ninetyDays', 'x5')):
    rows.append([name, said] + [f"{pct(claim(s, v, win, m)['returnPct'], 0)}, {claim(s, v, win, m)['maxDrawdownPct']:.0f}% drawdown" for s in ('bitstamp', 'binance_spot') for v in 'AB'])
table(['', 'Video', 'Bitstamp A', 'Bitstamp B', 'Binance A', 'Binance B'], rows)
w(f"Win rate counted the way the charting site counts (each half is a trade): video 36.79%, here {claim('bitstamp','A','all2017','flat')['pieceWinRate']:.1f}% (Bitstamp A).\n")
w('**Why they differ**\n')
w('- **The multiplier makes most of the headline.** In the video, turning it off cut about 2,500% to about 800%.')
w(f"- **It is luck of the start and the price source.** Started in each month on Bitstamp, version A with the multiplier lost 90% or more of the account in {R['ruin']['bitstamp|A|x5']['wipedOut']} of {R['ruin']['bitstamp|A|x5']['starts']} cases. On Binance spot it was {R['ruin']['binance_spot|A|x5']['wipedOut']} of {R['ruin']['binance_spot|A|x5']['starts']}, on Bybit {R['ruin']['bybit_perp|A|x5']['wipedOut']} of {R['ruin']['bybit_perp|A|x5']['starts']}.")
w(f"- **The account size is not the published one.** The script starts with $10,000. With that, the same trades make {pct(P['bitstamp|A|x5|presenter|10k']['returnPct'],0)} (A) and {pct(P['bitstamp|B|x5|presenter|10k']['returnPct'],0)} (B) on Bitstamp.")
w('- **Small drawdowns are partly arithmetic.** The size stays at $1,000 while the account grows, so late falls look small in %.')
w('- **The settings were being changed.** In the video the presenter says he had altered the maximum body before recording.\n')
w('![Same rules, two price sources](results/published_two_feeds.png)\n')
w('In 2017 Binance spot only has 2-hour candles inside each 4-hour one, so some of its losses are the cautious reading of an unclear order.\n')
w('## Results: fixed risk, no multiplier, after 0.06% fee and 0.03% spread and slippage per fill\n')
w('Start: $10,000. 0.25% of equity is at risk in a complete setup, both entries together.\n')
for v in 'AB':
    w(f'### Version {V[v]}\n'); s = [F[f'{n}|{v}|0.25'] for n in N]
    table([''] + list(N.values()), [
        ['Ending balance'] + [usd(q['end']) for q in s], ['Net after costs'] + [usd(q['net']) for q in s], ['Per year'] + [pct(q['perYearPct']) for q in s],
        ['Setups (with a second entry)'] + [f"{q['setups']:,} ({q['secondEntries']})" for q in s], ['Won'] + [f"{q['winRate']:.1f}%" for q in s],
        ['Average win / loss'] + [f"{usd(q['avgWin'])} / {usd(q['avgLoss'])}" for q in s], ['Profit factor'] + [f"{q['profitFactor']:.2f}" for q in s],
        ['Expectancy per setup'] + [f"{usd(q['expectancy'])}, {r(q['expectancyR'])}" for q in s], ['95% range of the average'] + [f"{r(q['uncertainty']['low95'])} to {r(q['uncertainty']['high95'])}" for q in s],
        ['95% range of the total return'] + [f"{pct(q['uncertainty']['returnLow95'])} to {pct(q['uncertainty']['returnHigh95'])}" for q in s],
        ['Largest drawdown'] + [f"{q['maxDrawdownPct']:.1f}%" for q in s], ['Longest losing run'] + [q['longestLosingStreak'] for q in s], ['Liquidations'] + [q['liquidations'] for q in s],
        ['Entries that never filled'] + [q['missedEntries'] for q in s], ['Skipped after a win'] + [q['filtered'] for q in s], ['Fees'] + [usd(q['fees']) for q in s], ['Funding'] + [usd(q['funding']) if n == 'binance_perp' else 'none or unknown' for n, q in zip(N, s)]])
    years = sorted({y for q in s for y in q['yearly']})
    table(['Year'] + list(N.values()), [[y] + [pct(q['yearly'][y]) if y in q['yearly'] else '' for q in s] for y in years])
w('**Other risk sizes**\n')
table(['Version, source', '0.25%', '0.5%', '1%'], [[f'{V[v]}, {N[n]}'] + [f"{pct(F[f'{n}|{v}|{p}']['returnPct'])}, drawdown {F[f'{n}|{v}|{p}']['maxDrawdownPct']:.1f}%" for p in ('0.25', '0.5', '1')] for v in 'AB' for n in N])
w('## Results: as published ($1,000, $1,000 per entry, multiplier on)\n')
s = [P[f'{n}|{v}|x5|{c}'] for n in N for v in 'AB' for c in ('presenter', 'realistic')]; k = [(n, v, c) for n in N for v in 'AB' for c in ('presenter', 'realistic')]
table(['Source, version, costs', 'End', 'Net', 'Setups', 'Won', 'Avg win / loss', 'Profit factor', 'Expectancy', 'Drawdown', 'Losing run', 'Liquidated'], [[f'{N[n]}, {v}, {c}', usd(q['end']), usd(q['net']), q['setups'], f"{q['winRate']:.0f}%", f"{usd(q['avgWin'])} / {usd(q['avgLoss'])}", f"{q['profitFactor']:.2f}", usd(q['expectancy']), f"{q['maxDrawdownPct']:.0f}%", q['longestLosingStreak'], 'yes' if q['liquidations'] else 'no'] for (n, v, c), q in zip(k, s)])
ys = [P[f'{n}|{v}|x5|presenter'] for n in N for v in 'AB']; yy = sorted({y for q in ys for y in q['yearly']})
table(['Year, presenter costs'] + [f'{N[n]} {v}' for n in N for v in 'AB'], [[y] + [pct(q['yearly'][y], 0) if y in q['yearly'] else '' for q in ys] for y in yy])
w('"Presenter" costs are 0.055% per side with no slippage and no funding. Few setups means the account ran out, and later years then show 0%.\n')
w('## Next-open entry against the breakout entry\n')
E = R['entry']
table(['Version, source', 'Breakout', 'Next open'], [[f'{V[v]}, {N[n]}'] + [f"{pct(E[f'{n}|{v}|{e}']['returnPct'])}, {r(E[f'{n}|{v}|{e}']['expectancyR'])}, {E[f'{n}|{v}|{e}']['setups']} setups" for e in ('breakout', 'open')] for v in 'AB' for n in N])
w('0.5% risk, everything else equal. The entry described in the video is worse on every source.\n')
w('## Walk-forward\n')
w('Each year: pick the best of 80 settings on the three years before, then trade only the next year.\n')
for n, q in R['walkForward'].items():
    o = q['outOfSample']; w(f"**{N[n]}**: {o['setups']} setups, {r(o['meanR'])} on average (95% range {r(o['low95'])} to {r(o['high95'])}), {pct(o['returnPct'])} in total at 0.5% risk.\n")
    table(['Year', 'Body', 'Trail', 'Chosen on', 'Result', 'A', 'B'], [[t['year'], f"{t['minBody']}–{t['maxBody']}%", f"{t['trailBody']}%", r(t['trainR']), r(t['testR']), r(t['versionA']), r(t['versionB'])] for t in q['steps']])
w('The presenter chose his settings on all of these years, and they have been examined here too, so none of this is unseen. Only candles after the video (9 December 2026) are new:\n')
table(['Since the video, 0.5% risk', 'Return', 'Setups', 'Won'], [[f'{N[n]}, {v}', pct(R['recent'][f'{n}|{v}|after video']['returnPct']), R['recent'][f'{n}|{v}|after video']['setups'], f"{R['recent'][f'{n}|{v}|after video']['winRate']:.0f}%"] for n in ('bitstamp', 'binance_spot') for v in 'AB'])
w('That is far too few to prove anything either way.\n')
w('## Rolling one-year tests, one starting every month (0.5% risk)\n')
table(['Source, version', 'Tests', 'Made money', 'Worst', 'Middle', 'Best'], [[f"{N[k.split('|')[0]]}, {k.split('|')[1]}", q['windows'], q['profitable'], pct(q['worst']), pct(q['median']), pct(q['best'])] for k, q in R['rolling'].items()])
w('## Recent windows to 31 December 2026 (0.5% risk)\n')
table(['Source, version', '30 days', '90 days', '365 days'], [[f'{N[n]}, {v}'] + [f"{pct(R['recent'][f'{n}|{v}|{d}d']['returnPct'])} ({R['recent'][f'{n}|{v}|{d}d']['setups']})" for d in (30, 90, 365)] for n in ('bitstamp', 'binance_spot') for v in 'AB'])
w('## Market type\n'); w('Judged at the signal from the 90 days before: up more than 15% is bull, down more than 15% is bear.\n')
table(['Source, version', 'Bull', 'Bear', 'Sideways', 'Longs', 'Shorts'], [[f"{N[k.split('|')[0]]}, {k.split('|')[1]}"] + [f"{r(q[g]['expectancyR'])} ({q[g]['setups']})" for g in ('bull', 'bear', 'sideways', 'longs', 'shorts')] for k, q in R['regimes'].items()])
w('## Against simple alternatives (same risk)\n')
table(['Source, version', 'Strategy', 'Hold Bitcoin at the same risk', 'Every candle breakout', 'Coin flips that did as well or better', 'Hold Bitcoin, full size'], [[f"{N[k.split('|')[0]]}, {k.split('|')[1]}", f"{pct(q['strategyReturnPct'])}, {r(q['strategyR'])}", pct(q['buyAndHoldAtSameRisk']['returnPct']), f"{pct(q['everyCandleBreakout']['returnPct'])}, {r(q['everyCandleBreakout']['expectancyR'])}", f"{q['randomDirection']['beatenByRandom']*100:.0f}% of {q['randomDirection']['runs']}", f"{pct(q['buyAndHold']['returnPct'],0)}, drawdown {q['buyAndHold']['maxDrawdownPct']:.0f}%"] for k, q in R['baselines'].items()])
w('A coin flip keeps the same candles, stops, targets and trailing, but picks the side at random. "Same risk" means a small Bitcoin holding with the same daily ups and downs as the strategy.\n')
w('## Costs\n'); Z = R['sensitivity']
table(['Version, source', 'No slippage', '0.03%', '0.06%', '0.10%', '0.15%'], [[f'{V[v]}, {N[n]}'] + [pct(Z[f'{n}|{v}|slip {x}']['returnPct']) for x in ('0', '0.03', '0.06', '0.1', '0.15')] for n in ('bitstamp', 'bybit_perp') for v in 'AB'])
w(f"Real funding on Binance perpetual changed A from {pct(Z['binance_perp|A|no funding']['returnPct'])} to {pct(Z['binance_perp|A|real funding']['returnPct'])}. An **assumed** 0.01% every 8 hours would change Bybit A from {pct(F['bybit_perp|A|0.5']['returnPct'])} to {pct(Z['bybit_perp|A|ASSUMED funding 0.01% per 8h']['returnPct'])}.")
w(f"Using only 4-hour candles and the worst order gives {pct(Z['bitstamp|A|4h candles only, worst case']['returnPct'])} on Bitstamp A, against {pct(F['bitstamp|A|0.5']['returnPct'])} with real 1-minute order. The app's paper journal uses the 4-hour worst case.\n")
w('## 50x: hypothetical stress test, not a recommendation\n')
T = R['stress']
table(['Source, version', 'Leverage', 'Setups liquidated', 'One-year tests that lost 90%', 'Middle time to lose 90%'], [[f"{N[k.split('|')[0]]}, {k.split('|')[1]}", k.split('|')[2], f"{q['setupsLiquidated']} of {q['setups']}", f"{q['lost90PctWithinAYear']} of {q['oneYearStarts']}", f"{q['medianDaysToLose90Pct']:.0f} days" if q['medianDaysToLose90Pct'] else '–'] for k, q in T.items()])
w('Each entry uses 10% of the account as isolated margin, with 0.5% maintenance margin. At 50x the exchange closes the trade after a move of about 1.5%, which is often before the stop.\n')
w('## How the numbers were checked\n')
w('- A second program, written separately from the Pine text in Python, produced the same trades to the cent: 1,480 and 1,385 on Bitstamp and 803 and 733 on Bybit (A and B, with and without the multiplier). The only difference was one trade still open at the end of the data.')
w('- The ending balance equals the start plus every trade. Later candles never change earlier trades. Both are automated tests.\n')
w('## Repeat it\n')
w('```\npython3 research/one-percent/prepare.py <folder with the clones> <data folder>\nnode --experimental-strip-types research/one-percent/run.ts <data folder> <results folder>\npython3 research/one-percent/second_check.py <data folder>\npython3 research/one-percent/charts.py <results folder>\npython3 research/one-percent/report.py <results folder> <data folder>/manifest.json\n```\n')
w('Sources and their exact commits: ' + ', '.join(f'[{k}](https://github.com/{k}) `{c[:10]}`' for k, c in M['commits'].items()) + '.\n')
w('Trade lists and daily equity are in `results/`. Nothing here sends an order. Past results are not a promise.')
open(D + 'REPORT.md', 'w').write('\n'.join(L) + '\n')
