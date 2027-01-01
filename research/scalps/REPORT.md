# Scalping BTC at 50x: what the test showed

**None of eight passed. All lost after costs in every one of seven years, so nothing was added to the app.** Rules and pass marks: [PREREGISTRATION.md](PREREGISTRATION.md), committed first. Numbers: [results.json](results.json).

Binance BTC perpetual, 2020 to 2026. Averages are price moves per trade, before leverage.

| Rule | Trades | Won | Before costs | Cheapest orders (0.02% a fill) | After costs | 95% range | Profit factor | Years positive | 50x with 25%: 90% of the account lost after | Result |
|---|---|---|---|---|---|---|---|---|---|---|
| orb | 1,638 | 17% | +0.060% | +0.020% | -0.080% | -0.129% to -0.027% | 0.80 | 0 of 7 | 53 trades, 89 days | fail |
| vwaptrend | 16,370 | 16% | +0.018% | -0.022% | -0.122% | -0.132% to -0.111% | 0.54 | 0 of 7 | 118 trades, 17 days | fail |
| emapull | 17,520 | 41% | +0.006% | -0.034% | -0.134% | -0.143% to -0.125% | 0.63 | 0 of 7 | 125 trades, 21 days | fail |
| bbfade | 35,577 | 39% | -0.005% | -0.045% | -0.145% | -0.150% to -0.140% | 0.46 | 0 of 7 | 81 trades, 5 days | fail |
| rsi2 | 30,220 | 28% | +0.022% | -0.018% | -0.118% | -0.122% to -0.115% | 0.27 | 0 of 7 | 191 trades, 16 days | fail |
| breakout | 15,915 | 32% | -0.017% | -0.057% | -0.157% | -0.166% to -0.148% | 0.63 | 0 of 7 | 94 trades, 13 days | fail |
| vwapfade | 7,474 | 39% | -0.032% | -0.072% | -0.172% | -0.195% to -0.151% | 0.69 | 0 of 7 | 39 trades, 16 days | fail |
| smalltarget | 6,941 | 80% | +0.028% | -0.012% | -0.112% | -0.125% to -0.098% | 0.53 | 0 of 7 | 164 trades, 70 days | fail |

- Before costs the rules make between −0.03% and +0.06% a trade. Costs are 0.14%. At 50x with 25% of capital those costs alone are 1.75% of the whole account on every trade.
- `smalltarget` was built to win often and won 80%. A win adds about 2% to that account and a full loss takes about 17%, so it needs more than eight wins for each loss. It got four.
- `orb` stays slightly positive with the cheapest orders. That assumes every resting order fills, which does not happen, and it was not a pass mark.
- Funding is left out, which flatters the results. These years were seen here before. There is no second program for this test.
