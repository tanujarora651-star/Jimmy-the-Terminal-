# Black box setups: rules and pass marks, written before any result

## What was measured first
Four public livestream pictures (ETH and BTC, 5-minute chart, 13 December 2026, UTC) show a box for every hour. Eleven boxes were measured by pixel and compared with Binance perpetual candles. All eleven are the **Central Pivot Range** of the hour before: one edge is (H+L)/2, the other 2×(H+L+C)/3 − (H+L)/2, the dashed line (H+L+C)/3. CPR is a public textbook indicator. The two lines are the 9 and 21 EMA, and PDH and PDL are the day before's high and low. `boxes.py` repeats the comparison.

Not known: how entries, stops and targets are chosen, and how the box is built on other chart timeframes. Those are Jimmy's own choices below.

## Setup (buys; sells mirrored)
- Trend: 9 EMA above 21 EMA on the last closed chart candle, and the box points up (the hour closed above its middle).
- **touch:** the first candle of the box's life that reaches its top from above. Filled at the top, or at the open if lower.
- **react:** the first candle that reaches into the box and closes green above it. Filled at the next open.
- Stop: under the lower of the box and that candle's low (touch: the box only), 0.5 ATR(14) lower, at least 0.15% away.
- Exit: **2R**, or **trail**: a chart candle that closes beyond the 21 EMA. At most 12 box lives.
- Pairs: 1-hour box on 5m, 4-hour box on 15m, daily box on 1H.

3 pairs × 2 entries × 2 exits = 12 versions, on BTC and ETH perpetuals, 2020 to 2026. One trade at a time per market. Exits are read on 1-minute candles, and the stop counts first. Costs 0.05% fee and 0.02% slippage a fill. Funding left out.

## Pass marks, all needed
Average above zero on both markets; p < 0.05 after Holm for 12 (weeks resampled, both markets together); at least 200 trades; positive in 4 of 7 years and in 2023 to 2026 together. These years were used here before, so a pass would still need paper trading.

## Second part, written after the first result and before its own
The first 12 versions all failed. After that the five coloured dots in the pictures (D W M H4 H1) were compared with candles: green when price is above the box of the last finished day, week, month, 4 hours or hour, grey inside it, red below it. That fits all 15 dots, one of them grey. Candle colour, EMA 9/21 and RSI do not fit.

So one more question is tested: does **react / 2R** work when the dots agree? For a buy, the two dots above the box size must be green at the close of the signal candle (1-hour box: H4 and D; 4-hour box: D and W; daily box: W and M; weekly box: M only). Every chart timeframe of the app is run with and without this filter: 1-hour box on 1m, 3m and 5m, 4-hour box on 15m and 30m, daily box on 1H and 4H, weekly box on 1D. 16 versions, same costs, same pass marks, Holm for 16. `dots.py` runs it.

## Third part, written before its run: a near touch
A chart of 2 January 2027 showed price turning just under a box that points down. The rule asks for a touch, so there was no trade. New version, on all eight charts with the dots agreeing: the same as "react, 2R", but the candle only has to come within 0.5 ATR(14) of the near edge. Nothing else changes, and no other distance is tried. Pass marks as before, Holm over the eight. The idea comes from one move that was already seen to win, so that move proves nothing.
