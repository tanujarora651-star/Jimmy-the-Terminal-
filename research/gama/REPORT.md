# GAMA: a 5-minute breakout at 50x with the whole balance

*This rule is no longer in the app. Its code is at commit `8d8be50`.*

**It loses money. 99.9% of 3,623 test runs ended under $10.** Five runs reached $100,000, and all five are the same 11 wins in a row in August 2026.

## Rules

1. Long when a 5-minute candle closes above the highest high of the 55 candles before it. Short when it closes below their lowest low.
2. Enter at the open of the next candle, with the whole balance at 50x.
3. Stop 1.5%, target 2%. One trade at a time. A candle that reaches both counts as a loss.
4. Costs are 0.12% of the position a trade: 0.05% taker fee each way and 0.02% slippage.

Each run starts with $100 at 00:00 UTC and lasts 30 days. It stops early at $100,000 or under $5. One run starts on every day.

## Results

Bitstamp BTC/USD, 1 January 2017 to 31 December 2026.

| Period | Trades | Won | Average move after costs | Runs | Reached $100,000 | Ended under $10 | Typical end |
|---|---|---|---|---|---|---|---|
| 2017 to 2025 | 9,079 | 41.7% | -0.160% | 3,258 | 0 | 100% | $2.58 |
| 2026 | 609 | 41.9% | -0.154% | 336 | 5 | 98.5% | $2.58 |
| All | 9,688 | 41.7% | -0.160% | 3,623 | 5 | 99.9% | $2.58 |

The average trade lost in every one of the ten years. The five runs that succeeded started on 6, 7, 8, 9 and 10 August 2026.

## Why it cannot last

- A win turns $100 into $194. A loss leaves $19.
- To break even on the average trade it has to win 46.3%. It wins 41.7%.
- With everything in each trade it has to win 71.5% for the balance to grow.

## How far to trust it

- **It was picked afterwards.** 5,184 versions were tried on 2026, and 21 of them reached $100,000 at least once. This one did it from the most start days. That is hindsight, not evidence.
- The numbers are kinder than real trading. Funding is left out, and at 50x an exchange would liquidate close to the 1.5% stop.
- The app reads Binance prices, and this test used Bitstamp. Single trades will differ.

## Checks

- Exits read minute by minute in place of 5-minute candles give the same result: 41.8% won and the same five runs (`byMinute` in [results.json](results.json)).
- The app's engine (`src/core/gama.ts`) is separate code in another language. Every trade from 9 to 24 August 2026 is the same, and the streak ends at the same $146,494. The unit tests repeat this with `fixture.json`.

Numbers: [results.json](results.json). Run `python3 test.py <old file> <new file>` with the two files from [ff137/bitstamp-btcusd-minute-data](https://github.com/ff137/bitstamp-btcusd-minute-data) (MIT).
