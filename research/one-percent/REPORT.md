# 1% Bitcoin candle strategy: independent back-test

**Verdict: not validated. Neither published version passes any of the six checks. A third version with a trend filter passes one. All stay experimental and paper only.**

![Equity and drawdown](results/equity_and_drawdown.png)

## Checks

**Version A original**

| Check | Result | Numbers |
|---|---|---|
| Average trade above zero with 95% confidence on every price source | **fail** | bitstamp +0.048R (-0.002R to +0.099R); binance spot +0.014R (-0.031R to +0.061R); bybit perp +0.043R (-0.022R to +0.113R); binance perp +0.015R (-0.071R to +0.114R) |
| Walk-forward years above zero with 95% confidence | **fail** | bitstamp +0.043R (-0.023R to +0.114R); binance spot -0.017R (-0.094R to +0.066R); bybit perp +0.060R (-0.060R to +0.211R) |
| Better than 95% of coin flips for the direction | **fail** | bitstamp: 54% of coin flips did as well or better; binance spot: 26% of coin flips did as well or better; bybit perp: 22% of coin flips did as well or better; binance perp: 35% of coin flips did as well or better |
| Better than holding Bitcoin at the same risk | **fail** | bitstamp 39.8% against 74.4%; binance spot 7.7% against 48.9%; bybit perp 17.7% against 44.1%; binance perp 1.9% against 7.7% |
| Made money in the last 365 days on both current price sources | **fail** | bitstamp 0.4%; binance spot -1.5% |
| Made money in at least 70% of rolling years on every price source | **fail** | bitstamp 73 of 109; binance spot 53 of 101; bybit perp 32 of 57; binance perp 7 of 18 |

**Version B "optimised"**

| Check | Result | Numbers |
|---|---|---|
| Average trade above zero with 95% confidence on every price source | **fail** | bitstamp +0.071R (+0.015R to +0.130R); binance spot +0.016R (-0.033R to +0.067R); bybit perp +0.032R (-0.032R to +0.102R); binance perp -0.005R (-0.109R to +0.124R) |
| Walk-forward years above zero with 95% confidence | **fail** | bitstamp +0.043R (-0.023R to +0.114R); binance spot -0.017R (-0.094R to +0.066R); bybit perp +0.060R (-0.060R to +0.211R) |
| Better than 95% of coin flips for the direction | **fail** | bitstamp: 30% of coin flips did as well or better; binance spot: 26% of coin flips did as well or better; bybit perp: 26% of coin flips did as well or better; binance perp: 29% of coin flips did as well or better |
| Better than holding Bitcoin at the same risk | **fail** | bitstamp 60.0% against 78.8%; binance spot 8.8% against 50.8%; bybit perp 11.1% against 45.7%; binance perp -1.0% against 7.8% |
| Made money in the last 365 days on both current price sources | **fail** | bitstamp -1.2%; binance spot -2.2% |
| Made money in at least 70% of rolling years on every price source | **fail** | bitstamp 75 of 109; binance spot 45 of 101; bybit perp 34 of 57; binance perp 4 of 18 |

The checks and their limits were written after the first results were seen. Bitstamp alone looks better than the rest: there, version B passes the first check and nearly passes the last. No check holds on every source. R is the amount a complete setup can lose.

## What is wrong, and what fixing it does

1. **The entry signal adds nothing.** A coin flip for the side did as well or better in 54% of tries on Bitstamp. Sells lose on average (−0.023R on Bitstamp, −0.040R on Binance spot).
2. **Costs take most of what is left.** On Bitstamp the setups make 163R before costs and 71R after them. On Binance spot it is 92R and 18R.
3. **The headline comes from betting 5 times bigger after losses**, not from the signal. The setups after five losses were better on Binance spot, about the same on Bybit and worse on Binance perpetual, so the idea behind it is not dependable.
4. **The settings were picked on the same prices that are then shown as the result.** In another video the presenter tries 2,100 settings on all the history and keeps the best. Repeated here with an RSI and EMA idea on Bybit prices: the 20 best settings of 2020 to 2022 made 160% on average in those years and 11% in the next three (trade results added up, no compounding). On shuffled prices with no pattern in them, the best of 2,100 still "made" 152% (middle of 12 tries). `best_of_2100.py` repeats it.

**Version C: one change.** Start a setup only on the side of the 200-day average. Everything else is the published script, without the multiplier.

| 0.5% risk | Bitstamp spot | Binance spot | Bybit perpetual | Binance perpetual |
|---|---|---|---|---|
| Original | +39.8%, +0.048R | +7.7%, +0.014R | +17.7%, +0.043R | +1.9%, +0.015R |
| With trend | +37.2%, +0.074R | +11.3%, +0.030R | +12.8%, +0.052R | +3.0%, +0.045R |
| With trend, 95% range | +0.005R to +0.146R | −0.041R to +0.105R | −0.039R to +0.151R | −0.093R to +0.203R |
| With trend, 2017 to 2021 | +0.065R | +0.007R | +0.064R | no data |
| With trend, from 2022 | +0.086R | +0.055R | +0.045R | +0.045R |
| With trend, setups and wins | 891, 30% | 792, 28% | 487, 30% | 136, 26% |
| With trend, largest drawdown | 11.3% | 13.7% | 11.9% | 5.1% |

| Check for version C | Result | Numbers |
|---|---|---|
| Average trade above zero with 95% confidence on every price source | **fail** | bitstamp +0.074R (+0.005R to +0.146R); binance spot +0.030R (-0.041R to +0.105R); bybit perp +0.052R (-0.039R to +0.151R); binance perp +0.045R (-0.093R to +0.203R) |
| Unseen years above zero with 95% confidence | **fail** | there are none yet: this change was picked after looking at every year |
| Better than 95% of coin flips for the direction | **fail** | bitstamp: 1% of coin flips did as well or better; binance spot: 4% of coin flips did as well or better; bybit perp: 6% of coin flips did as well or better; binance perp: 17% of coin flips did as well or better |
| Better than holding Bitcoin at the same risk | **fail** | bitstamp 37.2% against 45.8%; binance spot 11.3% against 27.1%; bybit perp 12.8% against 27.1%; binance perp 3.0% against 1.5% |
| Made money in the last 365 days on both current price sources | pass | bitstamp 1.3%; binance spot 0.3% |
| Made money in at least 70% of rolling years on every price source | **fail** | bitstamp 78 of 102; binance spot 66 of 94; bybit perp 31 of 50; binance perp 8 of 11 |

It is better than the original per setup and against coin flips, but it was picked after looking at every year. When the change is chosen only on 2017 to 2021, the choice is "buys only" instead, and that made 6.7% on Bitstamp, −4.0% on Binance spot, 2.2% on Bybit and −1.8% on Binance perpetual from 2022. So version C is an idea to test forward, not a proven one. It trades only once 200 days of prices exist, so its first months are empty.

**2,500% is out of reach at any fixed risk.** With hindsight, trying 0.5% to 15% a setup, the best total was +388% for the original (drawdown 71%) and +814% with the trend (drawdown 83%) on Bitstamp, and +12% and +39% on Binance spot.

## Data actually used

| Source | From | To (UTC) | 4h candles | Smaller candles used inside them | Funding |
|---|---|---|---|---|---|
| Bitstamp spot | 2017-01-01 | 2026-12-31 20:00 | 21,912 | 1m | not available |
| Binance spot | 2017-08-17 | 2026-12-31 20:00 | 20,527 | 1m from 2025, 30m in 2024, 1h in 2022-2023, 2h before | not available |
| Bybit perpetual | 2020-03-25 | 2025-12-05 16:00 | 12,489 | 15m | not available |
| Binance perpetual | 2024-01-01 | 2026-06-07 20:00 | 5,334 | 15m | real Binance funding |

- The files are public GitHub copies of exchange data, because the exchanges' own hosts could not be reached from the test machine. Binance's 4-hour candles were compared with candles rebuilt from Binance's own 1-minute data: 4,364 compared, 0 different.
- Binance spot has 8 gaps in 2018 to 2020. They were left as gaps.
- Real 1-minute order inside every candle exists here for Bitstamp (all years) and Binance spot (from 2025). Where only larger candles exist, an unclear order always counts as the loss.
- **Missing:** no perpetual prices before 25 March 2020, no Bybit prices after 5 December 2025, no Binance perpetual prices outside January 2024 to 7 June 2026, and no funding outside that last period. Nothing was filled in.

## Rules

Taken from the published Pine script ("MIRRORPIP BTC 4H BODY BAND STRATEGY V1", © Mirrorpip, MPL-2.0), not from the spoken version.

- Body = |close − open| / open, strictly above 1% and below 3% (B: 3.4%). Green: buy stop at the high. Red: sell stop at the low. The stop is the other end of the candle. The order lives for the next candle only.
- One more entry after another qualifying candle the same way. Its stop is the shared stop.
- The shared stop moves to the low (long) or high (short) of each candle the same way with a body above 1% (B: 1.3%), with no upper limit, and never back.
- Each entry sells half at 4R, measured from its real fill. The rest follows the stop.
- After a win, the next setup is skipped if its risk in % is not below the last win in %. The skip is used up only if the skipped order would have filled.
- Reproduction only: 5x size after five losses in a row, back to 1x after a win.

**The video and the script differ.** The video describes entering at the next candle's open, and lets a second entry follow a candle above 3%. The script does neither. The script header names the Bybit perpetual, whose prices here start in March 2020, so it cannot hold nine years.

## The video's numbers against this test

Same account as in the video: $1,000, $1,000 per entry, 0.055% fee, no slippage, up to 9 December 2026. The exact price source in the video is not stated.

|  | Video | Bitstamp A | Bitstamp B | Binance A | Binance B |
|---|---|---|---|---|---|
| All years, 5x multiplier | about 2,500%, 19% drawdown | +1153%, 41% drawdown | +2110%, 45% drawdown | −100%, 100% drawdown | −100%, 100% drawdown |
| All years, no multiplier | about 800% | +397%, 27% drawdown | +617%, 23% drawdown | −99%, 99% drawdown | +141%, 67% drawdown |
| Last year, 5x multiplier | about 193–200%, 47% drawdown | −54%, 77% drawdown | +111%, 67% drawdown | −49%, 94% drawdown | +64%, 76% drawdown |
| Last year, no multiplier | about 18% | −2%, 37% drawdown | −10%, 48% drawdown | −14%, 41% drawdown | −19%, 49% drawdown |
| Last 90 days, 5x multiplier | about 35% | −20%, 47% drawdown | −29%, 63% drawdown | +17%, 45% drawdown | −61%, 82% drawdown |

Win rate counted the way the charting site counts (each half is a trade): video 36.79%, here 35.5% (Bitstamp A).

**Why they differ**

- **The multiplier makes most of the headline.** In the video, turning it off cut about 2,500% to about 800%.
- **It is luck of the start and the price source.** Started in each month on Bitstamp, version A with the multiplier lost 90% or more of the account in 26 of 109 cases. On Binance spot it was 26 of 101, on Bybit 24 of 57.
- **The account size is not the published one.** The script starts with $10,000. With that, the same trades make +115% (A) and +206% (B) on Bitstamp.
- **Small drawdowns are partly arithmetic.** The size stays at $1,000 while the account grows, so late falls look small in %.
- **The settings were being changed.** In the video the presenter says he had altered the maximum body before recording.

![Same rules, two price sources](results/published_two_feeds.png)

In 2017 Binance spot only has 2-hour candles inside each 4-hour one, so some of its losses are the cautious reading of an unclear order.

## Results: fixed risk, no multiplier, after 0.06% fee and 0.03% spread and slippage per fill

Start: $10,000. 0.25% of equity is at risk in a complete setup, both entries together.

### Version A original

|  | Bitstamp spot | Binance spot | Bybit perpetual | Binance perpetual |
|---|---|---|---|---|
| Ending balance | $11,885.97 | $10,423.02 | $10,879.34 | $10,102.85 |
| Net after costs | $1,885.97 | $423.02 | $879.34 | $102.85 |
| Per year | +1.7% | +0.4% | +1.5% | +0.4% |
| Setups (with a second entry) | 1,488 (631) | 1,362 (587) | 806 (351) | 295 (136) |
| Won | 28.9% | 26.9% | 28.8% | 29.2% |
| Average win / loss | $35.73 / −$12.74 | $32.62 / −$11.61 | $33.27 / −$11.92 | $28.26 / −$11.14 |
| Profit factor | 1.14 | 1.04 | 1.13 | 1.04 |
| Expectancy per setup | $1.27, +0.048R | $0.31, +0.014R | $1.09, +0.043R | $0.35, +0.015R |
| 95% range of the average | −0.002R to +0.099R | −0.031R to +0.061R | −0.022R to +0.113R | −0.071R to +0.114R |
| 95% range of the total return | −1.3% to +43.1% | −10.5% to +21.9% | −4.7% to +24.3% | −5.3% to +8.2% |
| Largest drawdown | 5.8% | 5.8% | 3.5% | 3.5% |
| Longest losing run | 15 | 18 | 19 | 18 |
| Liquidations | 0 | 0 | 0 | 0 |
| Entries that never filled | 817 | 802 | 440 | 167 |
| Skipped after a win | 296 | 232 | 142 | 55 |
| Fees | $1,374.87 | $1,147.88 | $723.14 | $266.54 |
| Funding | none or unknown | none or unknown | none or unknown | $17.25 |

| Year | Bitstamp spot | Binance spot | Bybit perpetual | Binance perpetual |
|---|---|---|---|---|
| 2017 | +10.8% | +0.2% |  |  |
| 2018 | +2.1% | +3.1% |  |  |
| 2019 | +1.6% | +1.9% |  |  |
| 2020 | +2.3% | +2.9% | +5.6% |  |
| 2021 | −1.5% | −1.8% | +1.4% |  |
| 2022 | −0.5% | −1.3% | −1.5% |  |
| 2023 | +3.1% | +1.5% | +2.9% |  |
| 2024 | −0.1% | −1.4% | −0.3% | −0.6% |
| 2025 | −0.0% | +0.2% | +0.6% | +0.6% |
| 2026 | +0.0% | −0.9% |  | +1.1% |

### Version B "optimised"

|  | Bitstamp spot | Binance spot | Bybit perpetual | Binance perpetual |
|---|---|---|---|---|
| Ending balance | $12,723.77 | $10,482.03 | $10,573.68 | $9,960.41 |
| Net after costs | $2,723.77 | $482.03 | $573.68 | −$39.59 |
| Per year | +2.4% | +0.5% | +1.0% | −0.2% |
| Setups (with a second entry) | 1,387 (631) | 1,257 (575) | 732 (350) | 252 (134) |
| Won | 28.0% | 26.6% | 27.7% | 28.2% |
| Average win / loss | $43.74 / −$14.32 | $36.83 / −$12.81 | $36.29 / −$12.84 | $31.29 / −$12.49 |
| Profit factor | 1.19 | 1.04 | 1.08 | 0.98 |
| Expectancy per setup | $1.96, +0.071R | $0.38, +0.016R | $0.78, +0.032R | −$0.16, −0.005R |
| 95% range of the average | +0.015R to +0.130R | −0.033R to +0.067R | −0.032R to +0.102R | −0.109R to +0.124R |
| 95% range of the total return | +5.0% to +55.2% | −10.2% to +22.5% | −5.9% to +19.4% | −7.0% to +7.4% |
| Largest drawdown | 4.8% | 6.6% | 3.7% | 3.8% |
| Longest losing run | 18 | 19 | 20 | 19 |
| Liquidations | 0 | 0 | 0 | 0 |
| Entries that never filled | 755 | 746 | 406 | 137 |
| Skipped after a win | 223 | 196 | 106 | 46 |
| Fees | $1,315.83 | $1,039.20 | $624.81 | $226.27 |
| Funding | none or unknown | none or unknown | none or unknown | $24.93 |

| Year | Bitstamp spot | Binance spot | Bybit perpetual | Binance perpetual |
|---|---|---|---|---|
| 2017 | +12.0% | +1.2% |  |  |
| 2018 | +5.6% | +5.1% |  |  |
| 2019 | +5.4% | +2.0% |  |  |
| 2020 | +1.5% | +1.8% | +4.1% |  |
| 2021 | −1.4% | −3.1% | −0.0% |  |
| 2022 | +0.6% | +0.2% | −0.2% |  |
| 2023 | +1.5% | −0.2% | +0.9% |  |
| 2024 | +1.0% | −0.4% | +0.3% | +0.1% |
| 2025 | −0.3% | −0.4% | +0.6% | −0.3% |
| 2026 | −0.8% | −1.3% |  | −0.2% |

**Other risk sizes**

| Version, source | 0.25% | 0.5% | 1% |
|---|---|---|---|
| A original, Bitstamp spot | +18.9%, drawdown 5.8% | +39.8%, drawdown 11.4% | +87.2%, drawdown 21.5% |
| A original, Binance spot | +4.2%, drawdown 5.8% | +7.7%, drawdown 11.6% | +11.8%, drawdown 23.0% |
| A original, Bybit perpetual | +8.8%, drawdown 3.5% | +17.7%, drawdown 7.0% | +35.2%, drawdown 13.9% |
| A original, Binance perpetual | +1.0%, drawdown 3.5% | +1.9%, drawdown 7.0% | +3.0%, drawdown 13.6% |
| B "optimised", Bitstamp spot | +27.2%, drawdown 4.8% | +60.0%, drawdown 9.4% | +144.5%, drawdown 18.0% |
| B "optimised", Binance spot | +4.8%, drawdown 6.6% | +8.8%, drawdown 13.2% | +14.1%, drawdown 25.9% |
| B "optimised", Bybit perpetual | +5.7%, drawdown 3.7% | +11.1%, drawdown 7.3% | +20.7%, drawdown 14.3% |
| B "optimised", Binance perpetual | −0.4%, drawdown 3.8% | −1.0%, drawdown 7.6% | −2.6%, drawdown 14.9% |

## Results: as published ($1,000, $1,000 per entry, multiplier on)

| Source, version, costs | End | Net | Setups | Won | Avg win / loss | Profit factor | Expectancy | Drawdown | Losing run | Liquidated |
|---|---|---|---|---|---|---|---|---|---|---|
| Bitstamp spot, A, presenter | $12,473.91 | $11,473.91 | 1480 | 30% | $113.72 / −$37.37 | 1.30 | $7.75 | 41% | 15 | no |
| Bitstamp spot, A, realistic | $10,220.88 | $9,220.88 | 1486 | 29% | $117.83 / −$39.40 | 1.22 | $6.21 | 46% | 15 | no |
| Bitstamp spot, B, presenter | $21,648.36 | $20,648.36 | 1386 | 29% | $160.79 / −$43.67 | 1.48 | $14.90 | 45% | 18 | no |
| Bitstamp spot, B, realistic | $19,825.41 | $18,825.41 | 1383 | 28% | $164.45 / −$45.42 | 1.42 | $13.61 | 48% | 18 | no |
| Binance spot, A, presenter | $0.00 | −$1,000.00 | 75 | 25% | $136.84 / −$64.29 | 0.72 | −$13.33 | 100% | 9 | yes |
| Binance spot, A, realistic | $0.00 | −$1,000.00 | 74 | 26% | $135.58 / −$65.02 | 0.72 | −$13.51 | 100% | 9 | yes |
| Binance spot, B, presenter | $0.00 | −$1,000.00 | 41 | 29% | $100.73 / −$76.17 | 0.55 | −$24.39 | 100% | 11 | yes |
| Binance spot, B, realistic | $42.09 | −$957.91 | 40 | 30% | $99.19 / −$76.72 | 0.55 | −$23.95 | 97% | 10 | no |
| Bybit perpetual, A, presenter | $6,096.90 | $5,096.90 | 803 | 30% | $100.66 / −$34.58 | 1.26 | $6.35 | 36% | 19 | no |
| Bybit perpetual, A, realistic | $3,633.19 | $2,633.19 | 806 | 29% | $104.72 / −$37.49 | 1.12 | $3.27 | 65% | 19 | no |
| Bybit perpetual, B, presenter | $6,247.17 | $5,247.17 | 733 | 29% | $132.99 / −$43.36 | 1.23 | $7.16 | 72% | 20 | no |
| Bybit perpetual, B, realistic | $4,407.55 | $3,407.55 | 732 | 28% | $137.98 / −$46.16 | 1.14 | $4.66 | 76% | 20 | no |
| Binance perpetual, A, presenter | $0.00 | −$1,000.00 | 110 | 24% | $110.33 / −$46.05 | 0.74 | −$9.09 | 100% | 18 | yes |
| Binance perpetual, A, realistic | $33.06 | −$966.94 | 100 | 25% | $106.37 / −$48.35 | 0.73 | −$9.67 | 98% | 17 | no |
| Binance perpetual, B, presenter | $38.39 | −$961.61 | 88 | 27% | $113.33 / −$57.52 | 0.74 | −$10.93 | 98% | 18 | no |
| Binance perpetual, B, realistic | $0.00 | −$1,000.00 | 88 | 25% | $122.83 / −$56.09 | 0.73 | −$11.36 | 100% | 18 | yes |

| Year, presenter costs | Bitstamp spot A | Bitstamp spot B | Binance spot A | Binance spot B | Bybit perpetual A | Bybit perpetual B | Binance perpetual A | Binance perpetual B |
|---|---|---|---|---|---|---|---|---|
| 2017 | +355% | +279% | −100% | −100% |  |  |  |  |
| 2018 | +34% | +81% | +0% | +0% |  |  |  |  |
| 2019 | +0% | +46% | +0% | +0% |  |  |  |  |
| 2020 | +14% | +6% | +0% | +0% | +138% | +97% |  |  |
| 2021 | +2% | +26% | +0% | +0% | +42% | +27% |  |  |
| 2022 | +27% | +24% | +0% | +0% | +58% | +128% |  |  |
| 2023 | +13% | +14% | +0% | +0% | +6% | +8% |  |  |
| 2024 | +11% | +4% | +0% | +0% | −22% | −25% | −100% | −96% |
| 2025 | +15% | +7% | +0% | +0% | +38% | +35% | +0% | +0% |
| 2026 | −4% | +3% | +0% | +0% |  |  | +0% | +0% |

"Presenter" costs are 0.055% per side with no slippage and no funding. Few setups means the account ran out, and later years then show 0%.

## Next-open entry against the breakout entry

| Version, source | Breakout | Next open |
|---|---|---|
| A original, Bitstamp spot | +39.8%, +0.048R, 1488 setups | +10.6%, +0.013R, 2032 setups |
| A original, Binance spot | +7.7%, +0.014R, 1362 setups | −8.6%, −0.006R, 1876 setups |
| A original, Bybit perpetual | +17.7%, +0.043R, 806 setups | +3.6%, +0.010R, 1081 setups |
| A original, Binance perpetual | +1.9%, +0.015R, 295 setups | −5.8%, −0.026R, 408 setups |
| B "optimised", Bitstamp spot | +60.0%, +0.071R, 1387 setups | +9.7%, +0.014R, 1851 setups |
| B "optimised", Binance spot | +8.8%, +0.016R, 1257 setups | −5.0%, −0.002R, 1690 setups |
| B "optimised", Bybit perpetual | +11.1%, +0.032R, 732 setups | −2.0%, −0.000R, 963 setups |
| B "optimised", Binance perpetual | −1.0%, −0.005R, 252 setups | −7.8%, −0.044R, 341 setups |

0.5% risk, everything else equal. The entry described in the video is worse on every source.

## Walk-forward

Each year: pick the best of 80 settings on the three years before, then trade only the next year.

**Bitstamp spot**: 729 setups, +0.043R on average (95% range −0.023R to +0.114R), +15.8% in total at 0.5% risk.

| Year | Body | Trail | Chosen on | Result | A | B |
|---|---|---|---|---|---|---|
| 2020 | 1–3.4% | 1.3% | +0.184R | +0.069R | +0.058R | +0.069R |
| 2021 | 1–4% | 1.3% | +0.120R | −0.035R | −0.024R | −0.043R |
| 2022 | 1.25–4% | 1% | +0.071R | +0.046R | −0.011R | +0.017R |
| 2023 | 1.5–4% | 1% | +0.068R | +0.004R | +0.135R | +0.065R |
| 2024 | 1.5–2.5% | 1.6% | +0.070R | +0.244R | +0.008R | +0.062R |
| 2025 | 1.5–2.5% | 1.6% | +0.200R | +0.025R | −0.007R | −0.044R |
| 2026 | 1.5–2.5% | 1.6% | +0.188R | +0.098R | +0.009R | −0.021R |

**Binance spot**: 600 setups, −0.017R on average (95% range −0.094R to +0.066R), −5.7% in total at 0.5% risk.

| Year | Body | Trail | Chosen on | Result | A | B |
|---|---|---|---|---|---|---|
| 2021 | 0.75–2.5% | 1.3% | +0.142R | −0.044R | −0.031R | −0.056R |
| 2022 | 1.25–4% | 1.6% | +0.068R | −0.044R | −0.031R | +0.008R |
| 2023 | 1.5–2.5% | 1.3% | +0.066R | +0.038R | +0.059R | −0.022R |
| 2024 | 1.5–2.5% | 1.3% | +0.039R | +0.020R | −0.034R | +0.014R |
| 2025 | 1.25–2.5% | 1.6% | +0.170R | −0.035R | +0.000R | −0.052R |
| 2026 | 1.25–2.5% | 1.6% | +0.180R | +0.062R | −0.025R | −0.043R |

**Bybit perpetual**: 193 setups, +0.060R on average (95% range −0.060R to +0.211R), +5.7% in total at 0.5% risk.

| Year | Body | Trail | Chosen on | Result | A | B |
|---|---|---|---|---|---|---|
| 2023 | 1.25–3% | 1% | +0.084R | +0.088R | +0.124R | +0.033R |
| 2024 | 1.5–2.5% | 1% | +0.048R | +0.006R | −0.001R | +0.036R |
| 2025 | 1.5–2.5% | 1.6% | +0.113R | +0.119R | +0.024R | +0.005R |

The presenter chose his settings on all of these years, and they have been examined here too, so none of this is unseen. Only candles after the video (9 December 2026) are new:

| Since the video, 0.5% risk | Return | Setups | Won |
|---|---|---|---|
| Bitstamp spot, A | −1.3% | 14 | 29% |
| Bitstamp spot, B | −1.9% | 12 | 17% |
| Binance spot, A | −1.4% | 14 | 29% |
| Binance spot, B | −1.9% | 12 | 17% |

That is far too few to prove anything either way.

## Rolling one-year tests, one starting every month (0.5% risk)

| Source, version | Tests | Made money | Worst | Middle | Best |
|---|---|---|---|---|---|
| Bitstamp spot, A | 109 | 73 | −6.3% | +1.2% | +22.6% |
| Bitstamp spot, B | 109 | 75 | −5.4% | +2.6% | +25.2% |
| Binance spot, A | 101 | 53 | −7.9% | +0.3% | +13.6% |
| Binance spot, B | 101 | 45 | −8.6% | −0.3% | +12.0% |
| Bybit perpetual, A | 57 | 32 | −2.9% | +0.9% | +13.7% |
| Bybit perpetual, B | 57 | 34 | −4.5% | +0.5% | +9.0% |
| Binance perpetual, A | 18 | 7 | −3.1% | −1.1% | +2.7% |
| Binance perpetual, B | 18 | 4 | −3.7% | −1.5% | +1.6% |

## Recent windows to 31 December 2026 (0.5% risk)

| Source, version | 30 days | 90 days | 365 days |
|---|---|---|---|
| Bitstamp spot, A | −1.8% (18) | −0.6% (34) | +0.4% (108) |
| Bitstamp spot, B | −2.7% (18) | −2.6% (35) | −1.2% (97) |
| Binance spot, A | −2.2% (18) | −1.3% (35) | −1.5% (111) |
| Binance spot, B | −3.1% (18) | −3.2% (36) | −2.2% (97) |

## Market type

Judged at the signal from the 90 days before: up more than 15% is bull, down more than 15% is bear.

| Source, version | Bull | Bear | Sideways | Longs | Shorts |
|---|---|---|---|---|---|
| Bitstamp spot, A | +0.038R (700) | +0.020R (423) | +0.066R (326) | +0.109R (796) | −0.023R (692) |
| Bitstamp spot, B | +0.085R (653) | +0.049R (392) | +0.025R (303) | +0.141R (749) | −0.011R (638) |
| Binance spot, A | −0.007R (559) | −0.014R (417) | +0.096R (328) | +0.062R (714) | −0.040R (648) |
| Binance spot, B | +0.018R (523) | +0.000R (380) | +0.036R (302) | +0.073R (675) | −0.049R (582) |
| Bybit perpetual, A | +0.037R (363) | −0.018R (209) | +0.063R (204) | +0.094R (428) | −0.014R (378) |
| Bybit perpetual, B | +0.050R (329) | −0.015R (194) | +0.025R (178) | +0.106R (395) | −0.054R (337) |
| Binance perpetual, A | −0.018R (76) | −0.073R (81) | +0.106R (103) | +0.015R (150) | +0.015R (145) |
| Binance perpetual, B | −0.018R (64) | −0.128R (72) | +0.051R (88) | −0.010R (131) | +0.000R (121) |

## Against simple alternatives (same risk)

| Source, version | Strategy | Hold Bitcoin at the same risk | Every candle breakout | Coin flips that did as well or better | Hold Bitcoin, full size |
|---|---|---|---|---|---|
| Bitstamp spot, A | +39.8%, +0.048R | +74.4% | +87.4%, +0.057R | 54% of 400 | +5004%, drawdown 84% |
| Bitstamp spot, B | +60.0%, +0.071R | +78.8% | +64.3%, +0.054R | 30% of 400 | +5004%, drawdown 84% |
| Binance spot, A | +7.7%, +0.014R | +48.9% | +8.7%, +0.012R | 26% of 400 | +1059%, drawdown 84% |
| Binance spot, B | +8.8%, +0.016R | +50.8% | +1.4%, +0.007R | 26% of 400 | +1059%, drawdown 84% |
| Bybit perpetual, A | +17.7%, +0.043R | +44.1% | +4.5%, +0.012R | 22% of 400 | +1278%, drawdown 77% |
| Bybit perpetual, B | +11.1%, +0.032R | +45.7% | −3.2%, −0.000R | 26% of 400 | +1278%, drawdown 77% |
| Binance perpetual, A | +1.9%, +0.015R | +7.7% | +6.3%, +0.028R | 35% of 400 | +49%, drawdown 53% |
| Binance perpetual, B | −1.0%, −0.005R | +7.8% | +3.5%, +0.022R | 29% of 400 | +49%, drawdown 53% |

A coin flip keeps the same candles, stops, targets and trailing, but picks the side at random. "Same risk" means a small Bitcoin holding with the same daily ups and downs as the strategy.

## Costs

| Version, source | No slippage | 0.03% | 0.06% | 0.10% | 0.15% |
|---|---|---|---|---|---|
| A original, Bitstamp spot | +64.2% | +39.8% | +24.6% | +10.6% | −3.8% |
| B "optimised", Bitstamp spot | +84.5% | +60.0% | +41.7% | +23.7% | +6.5% |
| A original, Bybit perpetual | +26.5% | +17.7% | +8.9% | +1.0% | −8.8% |
| B "optimised", Bybit perpetual | +16.9% | +11.1% | +4.8% | −1.8% | −9.2% |

Real funding on Binance perpetual changed A from +2.2% to +1.9%. An **assumed** 0.01% every 8 hours would change Bybit A from +17.7% to +16.5%.
Using only 4-hour candles and the worst order gives +37.7% on Bitstamp A, against +39.8% with real 1-minute order. The app's paper journal uses the 4-hour worst case.

## 50x: hypothetical stress test, not a recommendation

| Source, version | Leverage | Setups liquidated | One-year tests that lost 90% | Middle time to lose 90% |
|---|---|---|---|---|
| Bitstamp spot, A | 5x | 0 of 1488 | 0 of 109 | – |
| Bitstamp spot, A | 10x | 1 of 1488 | 0 of 109 | – |
| Bitstamp spot, A | 20x | 41 of 1495 | 8 of 109 | 252 days |
| Bitstamp spot, A | 50x | 1323 of 1870 | 103 of 109 | 124 days |
| Bitstamp spot, B | 5x | 0 of 1387 | 0 of 109 | – |
| Bitstamp spot, B | 10x | 1 of 1387 | 0 of 109 | – |
| Bitstamp spot, B | 20x | 66 of 1396 | 7 of 109 | 252 days |
| Bitstamp spot, B | 50x | 1385 of 1815 | 98 of 109 | 103 days |
| Bybit perpetual, A | 5x | 0 of 806 | 0 of 57 | – |
| Bybit perpetual, A | 10x | 0 of 806 | 0 of 57 | – |
| Bybit perpetual, A | 20x | 11 of 807 | 0 of 57 | – |
| Bybit perpetual, A | 50x | 733 of 1038 | 57 of 57 | 110 days |
| Bybit perpetual, B | 5x | 0 of 732 | 0 of 57 | – |
| Bybit perpetual, B | 10x | 0 of 732 | 0 of 57 | – |
| Bybit perpetual, B | 20x | 28 of 735 | 4 of 57 | 274 days |
| Bybit perpetual, B | 50x | 749 of 979 | 57 of 57 | 112 days |

Each entry uses 10% of the account as isolated margin, with 0.5% maintenance margin. At 50x the exchange closes the trade after a move of about 1.5%, which is often before the stop.

## How the numbers were checked

- A second program, written separately from the Pine text in Python, produced the same trades to the cent: 1,480 and 1,385 on Bitstamp and 803 and 733 on Bybit (A and B, with and without the multiplier). The only difference was one trade still open at the end of the data.
- The ending balance equals the start plus every trade. Later candles never change earlier trades. Both are automated tests.

## Repeat it

```
python3 research/one-percent/prepare.py <folder with the clones> <data folder>
node --experimental-strip-types research/one-percent/run.ts <data folder> <results folder>
python3 research/one-percent/second_check.py <data folder>
python3 research/one-percent/charts.py <results folder>
python3 research/one-percent/report.py <results folder> <data folder>/manifest.json
```

Sources and their exact commits: [finom/static-klines](https://github.com/finom/static-klines) `d23dd7d5c3`, [bluckyprime/btc-market-dashboard](https://github.com/bluckyprime/btc-market-dashboard) `6b05d59722`, [ff137/bitstamp-btcusd-minute-data](https://github.com/ff137/bitstamp-btcusd-minute-data) `7c2aafff05`, [mestoness/btc-eth-candles-history](https://github.com/mestoness/btc-eth-candles-history) `9ca04178df`, [lijianwei03/btc-public-klines](https://github.com/lijianwei03/btc-public-klines) `435d1a1141`.

Trade lists and daily equity are in `results/`. Nothing here sends an order. Past results are not a promise.
