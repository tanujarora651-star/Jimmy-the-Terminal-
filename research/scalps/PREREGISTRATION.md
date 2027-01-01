# Scalping BTC at 50x: rules and pass marks, written before any result

Asked by the owner: short trades that could live with 50x. Original code, usual textbook settings, nothing tuned. Binance BTC perpetual, 1-minute candles, 2020 to 2026. Signals on closed 5-minute candles, filled at the next minute's open. One trade at a time. If one minute holds stop and target, the stop counts. Every stop is at most 1.2%, inside the 1.6% that liquidates 50x.

| Id | Entry (mirrored for sells) | Stop | Exit |
|---|---|---|---|
| orb | New York 9:30, side of the first 5-minute candle, weekdays (after Zarattini and Aziz) | Other end of that candle | 10R or 16:00 |
| vwaptrend | New York 9:30 to 16:00, above that session's VWAP (after Zarattini and Aziz) | 1% | Close on the other side, or 16:00 |
| emapull | EMA 9 above 20, close above EMA 200, low touches EMA 20, close above EMA 9 | 1 ATR(14) under that low | 1.5R |
| bbfade | Close back inside the lower Bollinger band (20, 2) | 1.5 ATR | Middle band at entry |
| rsi2 | Close above EMA 200, RSI(2) under 10 | 1% | Close above the 5-candle average |
| breakout | Close above the high of 48 candles | 0.5% | 1% |
| vwapfade | Close 2 standard deviations under the UTC day's VWAP, after 04:00 | 0.8% | VWAP at entry |
| smalltarget | RSI(14) under 35 while the close is above EMA 600; made to win often | 1.2% | 0.3% |

At most 12 hours in a trade. Stops closer than 0.1% are not taken. Costs: 0.05% fee and 0.02% slippage a fill. Also shown with no costs, and with 0.02% a fill in all (a resting order that always fills, which is too kind). Funding is left out, which is kind as well.

Pass marks, all needed: 200 trades; average above zero with p < 0.05 after Holm for 8 (weeks resampled) and its 95% range above zero; profit factor 1.15; four of seven years and 2023 to 2026 together positive; positive at costs 1.5 times higher. Also shown: the account at 50x with 25% of capital in each trade.

These years were seen here before. If nothing passes, nothing is added to the app as a strategy.
