# Popular Bitcoin strategies: results

Rules and pass marks were committed first (`PREREGISTRATION.md`). Run `test.py`; every figure is in `results.json`. `extra.py` holds what was looked at afterwards and cannot make a rule pass.

## Answer

- **322 versions tried. None works always:** not one had no losing year, and not one went without a liquidation at 50x.
- **33 passed on average**, all on daily candles. MACD over zero and the 12/26 average cross are the same rule, so 32 are different. They move together (average correlation 0.64) and are mostly one idea: own Bitcoin while it trends up, be out otherwise.
- **In 2022, 31 of the 33 lost, one sat out and one gained.** 29 lost in 2025 and 19 in 2026 on the perpetual.
- **Shorter bars:** 34 of 103 made money on 4-hour and 8 of 107 on 1-hour candles after costs. None passed.
- **Buying dips wins often and earns little.** RSI(2), Stochastic and Williams %R won 72% of their daily trades, for 2% to 8% a year. None passed.
- **25% at 50x:** 291 of the 322 fell below a tenth of the account at some point. Some of the others ended far higher, through a few huge trades.

## The rules that passed

| Rule (daily) | Trades | Won | A year since 2015 | Worst fall | A year, perpetual since 2020 | Worst year | Trades liquidated at 50x |
|---|---|---|---|---|---|---|---|
| Vortex 14, buys | 201 | 39% | +78% | 62% | +39% | -48% | 67% |
| Bull market support band, both | 83 | 29% | +60% | 76% | +38% | -43% | 83% |
| Vortex 14, both | 402 | 39% | +60% | 68% | +38% | -38% | 68% |
| Ichimoku cloud, buys | 82 | 29% | +69% | 51% | +38% | -28% | 73% |
| Bull market support band, buys | 37 | 35% | +70% | 61% | +35% | -44% | 81% |
| Momentum 30 bars, buys | 161 | 39% | +68% | 71% | +35% | -54% | 66% |
| EMA 9/21 cross, buys | 80 | 39% | +63% | 75% | +33% | -59% | 81% |
| Ichimoku cross and cloud, buys | 81 | 40% | +63% | 49% | +31% | -31% | 75% |
| EMA 12/26 cross, buys | 57 | 46% | +70% | 59% | +31% | -54% | 79% |
| MACD zero line, buys | 57 | 46% | +70% | 59% | +31% | -54% | 79% |
| ADX and DI, buys | 76 | 46% | +45% | 45% | +30% | -18% | 76% |
| Three soldiers and crows, buys | 201 | 49% | +39% | 52% | +28% | -39% | 70% |
| Alligator, buys | 102 | 48% | +63% | 53% | +28% | -33% | 68% |
| RSI over 50, buys | 192 | 28% | +71% | 58% | +28% | -42% | 73% |
| EMA 20/50 cross, buys | 30 | 50% | +67% | 68% | +25% | -50% | 83% |
| TRIX 15, buys | 42 | 52% | +66% | 67% | +23% | -43% | 79% |
| Chandelier exit 22/3, buys | 150 | 41% | +57% | 68% | +23% | -50% | 75% |
| Momentum 90 bars, buys | 69 | 38% | +59% | 66% | +23% | -43% | 70% |
| Donchian 20, buys | 40 | 57% | +62% | 63% | +23% | -46% | 80% |
| Aroon 25, buys | 86 | 40% | +55% | 66% | +22% | -54% | 80% |
| MACD cross, buys | 144 | 42% | +62% | 52% | +21% | -38% | 77% |
| MACD with 200 average, buys | 102 | 42% | +49% | 47% | +20% | -25% | 76% |
| Keltner breakout, buys | 49 | 61% | +50% | 34% | +18% | -8% | 69% |
| CCI breakout, buys | 67 | 46% | +64% | 69% | +18% | -50% | 79% |
| Hull average 55, buys | 88 | 48% | +64% | 75% | +17% | -63% | 83% |
| Squeeze momentum, buys | 69 | 55% | +23% | 21% | +16% | -8% | 61% |
| UT Bot 10/1, buys | 221 | 42% | +50% | 55% | +16% | -45% | 75% |
| Momentum 10 bars, buys | 303 | 33% | +58% | 60% | +14% | -47% | 67% |
| Triple average 4/9/18, buys | 180 | 42% | +49% | 56% | +12% | -34% | 73% |
| MAX and MIN 10, buys | 731 | 52% | +43% | 50% | +11% | -45% | 56% |
| Bollinger breakout, buys | 84 | 45% | +47% | 61% | +9% | -39% | 76% |
| Heikin Ashi colour, buys | 484 | 36% | +54% | 72% | +8% | -45% | 66% |
| MAX 10, buys | 403 | 36% | +36% | 34% | +8% | -17% | 53% |

Holding Bitcoin made +57% a year since 2015 with a worst fall of 84%. Since 2021, on the perpetual and before funding, +9% a year with a fall of 77%. The early years flatter every rule here.

## Seen afterwards, not a test

- Since 2021 the buys-only Ichimoku cloud did best of the passed rules: +23% a year, worst fall 39%, one losing year (2022, -25%), 25% of trades won. Being the best of 33 is partly luck.
- The Keltner breakout won 61% of 49 trades since 2015, but 41% of 29 on the perpetual. Its nearby settings all made money in both series.

## The trend meter in the app

`src/core/trend.ts` counts how many of the 30 different rules hold Bitcoin at the last daily close (33 less three repeats: MACD over zero, and the versions with sells of Vortex and the support band). A test compares every rule on 900 days with `test.py`. UP is 20 or more, DOWN is 10 or fewer, chosen as thirds and not tuned.

It does not predict the next month: since 2021 Bitcoin was higher 30 days later after 52% of UP days and after 52% of DOWN days. The average change was +3.1% and +0.7%.

## The bots and the carry

- **DCA (martingale) bot**, spot, 2020 to 2026: 1,211 deals, every closed one with a profit, and still a worst fall of 74%. One deal was stuck for 836 days. 2022: -65%, 2026: -42%.
- **Carry** (spot bought, perpetual sold) is the only one with no losing year. On the whole capital, after costs: 2020 +8.5%, 2021 +15.2%, 2022 +1.9%, 2023 +3.8%, 2024 +5.8%, 2025 +2.4%, 2026 +1.6%. Not counted: exchange failure and margin calls on the sold side. It needs both sides unlevered, so it is not a 50x trade.

## Limits

Same years as earlier work here, so this is not an untouched test. The rules are famous because they looked good on such charts. Positions change at the daily close, which is slightly kind. Strategies that are secret, paid, drawn by eye or need chain data are not covered.

## The 1-hour rule shown in the app as a scalp

The owner asked for short trades. `src/core/scalp.ts` shows the 1-hour Keltner breakout, buys only, on paper. **It failed the pass marks.** It was picked afterwards, as the steadiest of the 8 versions among 107 on 1-hour candles that made money, so its result is flattered. 606 trades, 36% won, about 1.7 a week, held 17 hours (median), +0.15% a trade after costs and funding, up to 10 losses in a row. It lost in 2022, 2025 and 2026. `scalp_fixture.py` writes the 900 hours on which the app is compared with `test.py`.
