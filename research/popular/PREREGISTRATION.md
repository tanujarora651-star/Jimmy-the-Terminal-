# Popular Bitcoin strategies from the public internet: written before any result

The owner asked whether any strategy on the internet works on Bitcoin always. Nobody can test them all. This tests the ones that come up most often, at their **usual default settings, not tuned**, all in the same way. Settings are in `test.py`, in the function `signals`.

- **Lists used to pick them:** published comparisons (Keel, Fluvex, Edgoro, Ecoinomy), TradingView classics, Quantpedia's calendar and MAX/MIN rules, and candle patterns.
- **Each rule** says long, short or out at the close of a bar. The position is taken at that close, pays 0.07% for each side traded, and the perpetual pays or receives the real funding.
- **Each is run** buys only, and buys and sells, where the rule has sells.
- **Data:** daily on Coinbase BTC-USD from July 2015 (main), and on the Binance perpetual from 2020 for 4-hour and 1-hour bars. Daily rules are checked on the perpetual as well. Calendar rules by the hour run on the 1-hour bars only, rules in weeks or halvings on the daily ones only. Volume rules need volume, so they run on the perpetual only.

## Pass marks (all needed)

1. At least 30 finished trades.
2. Average net return above zero, p < 0.05 after correction for every rule tried on that data (largest-t stationary block bootstrap, 20-day blocks), halved again because there are two data sets.
3. Better than simply holding the same average amount of Bitcoin, p < 0.05 uncorrected (same bootstrap).
4. Positive before 2023 and from 2023.
5. More than half of the years positive.
6. Daily rules: positive on the perpetual too.

## Also reported for each

Share of trades won, worst fall, whether **every** year was positive, and what 25% of the account at 50x would have done: isolated margin, 0.4% maintenance, so liquidated when a bar held moves 1.6% against the entry.

**"Works always"** means: no losing year and no liquidated trade at 50x.

## Separately

- **DCA (martingale) bot**, the usual "90% win rate" bot: buy, double the size at each further 2% fall, five times at most, sell everything 1.5% above the average price, no stop. Capital is the sum of all six orders.
- **Carry:** buy spot, sell the same amount of the perpetual, collect funding. Yearly result after one entry and exit each year.

## Limits known in advance

These years were seen before in this project. The rules are famous because they looked good on past charts. Fills at the close are slightly kind. Strategies that are secret, paid, made by eye or need chain data are not covered. Liquidity sweeps, order blocks, fib retests and the black box were tested earlier under `research/prime`, scalping rules under `research/scalps`, the Turtles and others under `research/legends`.
