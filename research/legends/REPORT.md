# Published strategies of well-known traders on Bitcoin

Rules and pass marks: [PREREGISTRATION.md](PREREGISTRATION.md), committed before the first result. Numbers: [results.json](results.json). Run `python3 test.py <data folder>`.

**Three of seven passed: both Turtle systems and the Donchian ensemble. All three are trend following. None wins every trade: they lose more often than they win, and a few big winners pay for the rest.**

Coinbase BTC-USD, daily, 20 July 2015 to 31 December 2026, after 0.05% fee and 0.02% slippage a fill. R is the amount at risk.

| Strategy | Trades | Won | Average | 95% range | Profit factor | Longest losing run | Buys / sells | 2023 to 2026 | Binance perpetual, 2020 to 2026, with funding | Result |
|---|---|---|---|---|---|---|---|---|---|---|
| Turtles, 20 days | 126 | 44% | +0.93R | +0.46 to +1.50 | 3.12 | 6 | +1.68 / +0.13 | +0.63R (51) | +0.63R (81) | **pass** |
| Turtles, 55 days | 85 | 41% | +1.84R | +0.42 to +3.94 | 4.39 | 5 | +3.69 / -0.16 | +0.54R (35) | +1.52R (52) | **pass** |
| 200-day average | 35 | 23% | +0.63R | +0.02 to +1.53 | 7.43 | 9 | +0.63 / +0.00 | +0.59R (17) | +0.25R (26) | fail: 1 trades and p, 6 random |
| 12-month momentum | 10 | 50% | +3.29R | -0.28 to +7.22 | 7.52 | 2 | +4.86 / -0.39 | (1 trade) | +3.44R (3) | fail: 1 trades and p, 2 range, 4 years, 6 random, 9 last four |
| Holy Grail | 33 | 42% | +0.02R | -0.45 to +0.58 | 1.03 | 5 | -0.28 / +0.34 | +0.13R (13) | +0.11R (26) | fail: 1 trades and p, 2 range, 3 PF, 4 years, 6 random |
| RSI(2) | 174 | 67% | -0.00R | -0.07 to +0.06 | 1.00 | 5 | +0.03 / -0.04 | +0.01R (70) | +0.02R (105) | fail: 1 trades and p, 2 range, 3 PF, 4 years, 6 random, 7 costs |
| Donchian ensemble | 765 | 40% | +1.72R | +0.93 to +2.62 | 3.24 | 17 | +1.72 / +0.00 | +0.80R (301) | +0.81R (506) | **pass** |

## How far to trust it

- **Hindsight.** These strategies and Bitcoin are both famous because they did well. The prices were seen here before. A pass is a reason to follow them on paper.
- **Most of the profit is from buys in a market that rose about 175 times.** Sells of the 20-day system made little and sells of the 55-day one lost.
- **It is weaker lately.** From 2023 the 95% ranges of the 55-day system and the ensemble include losses.
- **A few trades carry it.** Without its five best trades the 20-day system averages about +0.5R, the 55-day one about +0.3R.
- Falls of the account are counted at closed trades only, so the falls while a trade is open are larger.
- The nine parts of the ensemble often hold at the same time, so they are not nine separate proofs.
- At 0.5% risk a trade, simply holding Bitcoin made far more over these years, with falls of about 80%.

## Checks

- On the same days in random order with the drift removed, the Turtle rules lose 0.2R to 0.3R a trade, as they should. No profit comes from the test itself.
- The app's engine (`src/core/legends.ts`) is separate code in another language. Every trade of the three strategies is the same over all 4,183 days. A part of that is repeated in the unit tests with `fixture.json`.
- After a first look at the numbers, one flaw was corrected: the skip rule could use something learned later the same day. The results hardly moved (126 trades in place of 127, +0.93R in place of +0.92R).

## Second round: fewer trades that win more often

Rules and marks: [PREREGISTRATION-2.md](PREREGISTRATION-2.md), committed first. Numbers: [results-2.json](results-2.json), from `variants.py`.

| Variant | Trades a year | Won | Average | 95% range | 2023 to 2026 | Perpetual, 2020 to 2026 | Result |
|---|---|---|---|---|---|---|---|
| Turtle 20, trend | 8.4 | 46% | +0.95R | +0.44 to +1.54 | +0.78R | +0.70R, 43% won | pass |
| **Turtle 20, trend, half at +1R** | 8.6 | **53%** | +0.47R | +0.15 to +0.83 | +0.44R (−0.06 to +1.04) | +0.38R, 48% won | **pass** |
| Turtle 55, trend | 6.2 | 41% | +1.88R | +0.36 to +4.45 | +0.88R | +2.16R, 50% won | pass |
| Turtle 55, trend, half at +1R | 6.4 | 51% | +0.86R | +0.05 to +2.13 | +0.50R | +1.10R, 57% won | fail: p after correction |

- The app follows the bold one by default, because it is the only one that both passed and won more than half, as the owner asked.
- **That is a choice for comfort, not for profit.** By the rule written beforehand the strongest is the ensemble, which has about 67 part-trades a year. Banking half wins more often but cuts the average trade from +0.95R to +0.47R.
- On the perpetual it won 48%, a little under half. Since 2023 its range includes a loss.
- It is a second look at the same prices, so weaker evidence than the first round.
