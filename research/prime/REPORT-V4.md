# PRIME v4, fib retest: what the test showed

**None of the 8 rules passed**, so the app keeps answering NO TRADE. It follows the four `swing` rules on paper, as decided before the test. Rules, source and limits: [PREREGISTRATION-V4.md](PREREGISTRATION-V4.md).

BTC perpetual, 2023 to 2026, after fees, slippage and funding. R is the amount at risk.

| Rule | Trades | Won | Average R | 95% range | Without costs | ETH average | Five coins together |
|---|---|---|---|---|---|---|---|
| E early, 2R/3R | 429 | 34% | −0.18 | −0.32 to −0.04 | +0.01 | −0.28 | −0.16 |
| E safe, 2R/3R | 237 | 39% | −0.03 | −0.21 to +0.17 | +0.17 | −0.31 | −0.09 |
| E early, swing target | 263 | 28% | −0.27 | −0.45 to −0.09 | −0.04 | −0.23 | −0.22 |
| E safe, swing target | 90 | 31% | −0.25 | −0.54 to +0.06 | −0.05 | −0.44 | −0.19 |
| F early, 2R/3R | 33 | 24% | −0.32 | −0.76 to +0.16 | −0.17 | −0.39 | −0.25 |
| F safe, 2R/3R | 18 | 28% | −0.22 | −0.82 to +0.53 | −0.07 | −0.50 | −0.30 |
| F early, swing target | 32 | 25% | +0.07 | −0.64 to +0.84 | +0.30 | −0.27 | −0.18 |
| F safe, swing target | 12 | 42% | +0.51 | −0.58 to +1.77 | +0.73 | −0.41 | −0.05 |

- **Price reacted at the zone about as often as a coin lands heads:** 719 of 1,421 single zones held (51%) and 58 of 113 double ones (51%). A zone "held" if price moved one risk away before breaking it.
- The two rules with a positive BTC average had 12 and 32 trades in four years, and both lost on ETH and on the five coins together. That is not evidence.
- All 6,617 trades were replayed by `second_check.py`. None differ. It shares the signals, so it checks fills and costs only.
- The 29 earlier rules were run again on the BTC perpetual and BTC spot with the changed code: all 14,905 trades are the same.

This says nothing about the presenter's own results or the private terminal. A person picks which swing to use and skips trades by feel ("gut feeling", 2:45:07), and fixed rules cannot copy that.

## Run it again

After `all.sh /tmp/prime` has prepared the candles:

```bash
mkdir -p /tmp/prime/raw4 && for m in BTC_PERP BTC_SPOT ETH_PERP SOL_PERP BNB_PERP XRP_PERP XAUUSDT_PERP XAGUSDT_PERP CLUSDT_PERP; do node --experimental-strip-types research/prime/one.ts /tmp/prime/data /tmp/prime/raw4 $m v4; done
node --experimental-strip-types research/prime/summary.ts /tmp/prime/data /tmp/prime/raw4 research/prime/results-v4 src/core/prime/results-v4.json research/prime/results/results.json
```
