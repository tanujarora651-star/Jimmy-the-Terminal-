# Published strategies of well-known traders: rules and pass marks, written before any result

Original code from public descriptions. None of the people named has any link with this app. Settings are the published ones and are **not tuned**. "Ours" marks what the descriptions leave open.

Daily candles, UTC. Decided on a closed day. N is the 20-day average true range (Wilder). Buys and sells unless said otherwise.

| Id | After | Entry | Exit | Stop (1R) |
|---|---|---|---|---|
| turtle20 | Richard Dennis's Turtles, System 1 | Stop order at the 20-day high (low). Skipped if the last 20-day breakout, taken or not, would have won; then the 55-day level is used | 10-day low (high) | 2N |
| turtle55 | Turtles, System 2 | Stop order at the 55-day high (low) | 20-day low (high) | 2N |
| ma200 | Paul Tudor Jones's 200-day rule | Buy at the next open after the close crosses above the 200-day average. Buys only: he describes it as getting out | Next open after a close below it | 6N (ours) |
| tsmom | Moskowitz, Ooi, Pedersen: 12-month momentum | First day of each month, on the side of the last 365 days' return | When the side changes at a month's start. Stopped trades may start again next month | 6N (ours) |
| grail | Linda Raschke's Holy Grail | ADX(14) above 30 and its DI side; first touch of the 20-day EMA; stop order at that day's high (low), valid 3 days (ours) | The swing high (low) of the last 20 days; 20 days at most (ours) | Low (high) of the touch day |
| rsi2 | Larry Connors's RSI(2) | Close above the 200-day average and RSI(2) under 10 (mirrored for sells): next open | Next open after a close beyond the 5-day average | 3N (ours; he uses none) |
| ensemble | Zarattini, Pagani, Barbon: Donchian ensemble | Buys only. Close at the highest close of 5, 10, 20, 30, 60, 90, 150, 250, 360 days, each its own trade: next open | Next open after a close under the trailing middle of the channel, which never falls | Entry to that middle |

The Turtles added up to four units. That is left out, because the app allows 1% at risk in one idea.

Costs: 0.05% fee and 0.02% slippage at each fill, plus the funding really paid. A price gap fills at the worse price. Inside a day the 1-minute candles give the order of events; if one minute holds both, the worse one counts.

Data: Binance perpetuals of BTC, ETH, SOL, BNB, XRP, 2020 (or listing) to 2026. Replication, buys only: Binance spot daily candles from 2017, before the perpetual data begins as well.

## Pass marks (all needed), five markets together

1. At least 100 trades, average above zero, p < 0.05 after Holm's correction for 7 (entry months resampled, all markets together).
2. 95% range of the average above zero.
3. Profit factor at least 1.15.
4. More than half of the years positive.
5. BTC alone positive.
6. Better than 95% of 1,000 draws that keep each trade's market, side and length but start at a random day.
7. Positive with costs 1.5 times higher.
8. Largest fall at 0.5% risk a trade at most 15% (ensemble: 0.5% shared by nine), by closed trades.
9. Spot buys positive.

## Limits known in advance

- Not an untouched holdout: these years were seen here before, and the choice of strategies and of these five coins, which survived, is made in hindsight. A pass is a reason to follow it on paper, not proof.
- Gold, silver and oil perpetuals have about a year of data and cannot pass or fail.
- Whatever the result, no strategy wins every trade. The share won is reported.

## Change before any result: BTC only

The owner wants this for BTC alone. Everything above about other coins is dropped. No result had been computed when this was written.

- **Main series:** Coinbase BTC-USD daily from 2015-07-20 to 2026 (longest clean source reachable), with 0.05% fee and 0.02% slippage a fill, buys and sells. Inside a day only the daily candle is known, so the worse order counts.
- **Check series:** Binance BTC perpetual 2020 to 2026, 1-minute order of events, real funding.
- Marks 1, 2, 3, 4, 6, 7, 8 are judged on the main series, with at least 30 trades in place of 100, because daily rules on one market trade rarely. Marks 5 and 9 become: positive on the perpetual, and positive in the last four years (2023 to 2026) of the main series.
- Also reported: share won, trades a year, longest losing run, open trade today.
