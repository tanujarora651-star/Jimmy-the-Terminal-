# Black box setups: what was found

**The picture is explained, the setups are not profitable.** None of 36 versions passed.

## What matches the public pictures
`boxes.py` compares them with Binance perpetual candles of 13 December 2026.
- **Boxes:** 11 of 11 are the Central Pivot Range of the hour before. ETH edges are off by at most 0.07, BTC edges by at most 1.05.
- **Lines:** 9 EMA 48,566.9 against 48,567 read, 21 EMA 48,510.5 against 48,510.
- **Dots D W M H4 H1:** 15 of 15. Green above the box of the last finished period, grey inside it, red below. The sample is small: three pictures taken within two hours of one day.

Not known: how entries, stops and targets are chosen, the box size on other chart timeframes, and how the order blocks, the Core and the Upper Node are built. Jimmy's versions of these are its own. Its Core came within about one dollar of the ETH picture, its Upper Node did not match (1,471.6 against about 1,475).

## First test: 12 versions
Averages are in R, the distance to the stop.

| Version | Trades | Won | Before costs | After costs | 95% range | Passed |
|---|---|---|---|---|---|---|
| 1h on 5m, touch, 2R | 59,706 | 34% | +0.010 | -0.569 | -0.589 to -0.547 | no |
| 1h on 5m, touch, trail | 65,647 | 14% | -0.038 | -0.659 | -0.685 to -0.633 | no |
| 1h on 5m, react, 2R | 37,545 | 34% | +0.013 | -0.405 | -0.427 to -0.384 | no |
| 1h on 5m, react, trail | 50,328 | 17% | -0.016 | -0.473 | -0.498 to -0.449 | no |
| 4h on 15m, touch, 2R | 16,048 | 34% | +0.012 | -0.343 | -0.370 to -0.315 | no |
| 4h on 15m, touch, trail | 18,436 | 17% | -0.006 | -0.393 | -0.430 to -0.355 | no |
| 4h on 15m, react, 2R | 11,179 | 33% | -0.006 | -0.246 | -0.275 to -0.217 | no |
| 4h on 15m, react, trail | 15,366 | 19% | -0.011 | -0.281 | -0.314 to -0.245 | no |
| 1d on 1h, touch, 2R | 3,014 | 35% | +0.036 | -0.120 | -0.178 to -0.057 | no |
| 1d on 1h, touch, trail | 3,623 | 22% | +0.105 | -0.065 | -0.140 to +0.022 | no |
| 1d on 1h, react, 2R | 2,172 | 33% | -0.014 | -0.120 | -0.183 to -0.056 | no |
| 1d on 1h, react, trail | 3,115 | 23% | +0.072 | -0.045 | -0.111 to +0.026 | no |

## Second test: react and 2R, with and without the dots
Written down after the first result, so it is not independent of it.

| Version | Trades | Won | Before costs | After costs | 95% range | Passed |
|---|---|---|---|---|---|---|
| 1m, all | 53,688 | 34% | +0.029 | -0.584 | -0.607 to -0.562 | no |
| 1m, dots agree | 21,164 | 34% | +0.030 | -0.546 | -0.574 to -0.519 | no |
| 3m, all | 46,445 | 34% | +0.018 | -0.463 | -0.484 to -0.443 | no |
| 3m, dots agree | 22,759 | 34% | +0.006 | -0.452 | -0.478 to -0.427 | no |
| 5m, all | 37,474 | 34% | +0.013 | -0.404 | -0.427 to -0.382 | no |
| 5m, dots agree | 20,623 | 34% | +0.023 | -0.376 | -0.403 to -0.351 | no |
| 15m, all | 11,155 | 33% | -0.007 | -0.247 | -0.276 to -0.218 | no |
| 15m, dots agree | 5,234 | 35% | +0.035 | -0.195 | -0.240 to -0.150 | no |
| 30m, all | 7,930 | 35% | +0.019 | -0.164 | -0.197 to -0.130 | no |
| 30m, dots agree | 4,373 | 35% | +0.027 | -0.149 | -0.199 to -0.101 | no |
| 1h, all | 2,170 | 33% | -0.014 | -0.121 | -0.184 to -0.057 | no |
| 1h, dots agree | 950 | 36% | +0.078 | -0.022 | -0.134 to +0.089 | no |
| 4h, all | 1,155 | 36% | +0.051 | -0.009 | -0.095 to +0.084 | no |
| 4h, dots agree | 675 | 39% | +0.139 | +0.081 | -0.044 to +0.205 | no |
| 1d, all | 165 | 32% | -0.068 | -0.088 | -0.309 to +0.145 | no |
| 1d, dots agree | 153 | 33% | -0.034 | -0.054 | -0.285 to +0.189 | no |

Requiring the dots to agree helped on all eight charts, by 0.01R to 0.10R. Only 4H ended above zero, and its range includes zero. On short charts the edge before costs is at most 0.03R, while costs take 0.4R to 0.6R, because the stops are so close.

## Third test: a near touch
The candle only has to come within 0.5 ATR of the box. Written down before its run, after one move that had been seen.

| Chart | Trades | Won | Before costs | After costs | 95% range | After costs with a real touch | Passed |
|---|---|---|---|---|---|---|---|
| 1m | 26,814 | 33% | -0.008 | -0.545 | -0.571 to -0.520 | -0.546 | no |
| 3m | 26,682 | 33% | -0.010 | -0.432 | -0.456 to -0.408 | -0.452 | no |
| 5m | 23,981 | 34% | +0.006 | -0.359 | -0.383 to -0.334 | -0.376 | no |
| 15m | 5,869 | 34% | +0.016 | -0.187 | -0.229 to -0.145 | -0.195 | no |
| 30m | 4,869 | 36% | +0.032 | -0.122 | -0.170 to -0.075 | -0.149 | no |
| 1h | 1,127 | 36% | +0.071 | -0.015 | -0.118 to +0.085 | -0.022 | no |
| 4h | 768 | 40% | +0.144 | +0.094 | -0.021 to +0.205 | +0.081 | no |
| 1d | 159 | 36% | +0.062 | +0.045 | -0.200 to +0.294 | -0.054 | no |

None passed, and the difference to a real touch is small, so the app keeps asking for a touch. Numbers: [results-near.json](results-near.json).

## What the app uses
React, 2R, dots must agree, on all eight charts, as paper setups with these results beside them.

## Checks
- `parity.ts`: the app's engine, fed with 1,000 candles that end in the middle of one, gave the same 1,310 trades as the back-test on BTC and ETH: none different, none missing. The app reads exits from chart candles and the test from 1-minute candles, so 44 results differ.
- A unit test cuts the newest candles away step by step: no past box or trade changes.

## Limits
Funding is left out. The years 2020 to 2026 were used for earlier research here, so they are not fresh data. Real fills can be worse than 0.02% slippage.
