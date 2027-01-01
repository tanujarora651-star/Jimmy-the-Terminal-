# PRIME rules: what the test showed

**None of the 29 rules passed.** The app therefore always answers NO TRADE in the PRIME tab. Its plans are followed on paper only.

![Average result of every rule with its 95% range](results/ranges.png)

- Every one of the eight main rules (v1) lost after costs on the BTC perpetual from 2023 to 2026: between −0.10R and −0.24R a trade. R is the amount at risk.
- Without any costs they were near zero, from −0.06R to +0.12R. Fees and slippage are most of the loss.
- Waiting for a confirmation lost less than entering on touch. The old touch entry lost 0.43R a trade over 5,873 trades. Less bad is not good.
- No rule beat coin flips convincingly and also made money. The best corrected p value is 1.00.
- Four rules have a positive BTC average: v2-A-safe (30 trades), v2-B-safe (53), v2-C-safe (2) and v3-C-safe-ema (102). All of their ranges include losses or there are too few trades. v3-C-safe-ema lost on ETH and on BTC spot.
- Simply holding Bitcoin made 198% in the same years, with a fall of 65% on the way.

![Added-up result of the four safer v1 rules](results/curves.png)

All numbers by rule, market, year, session and side, and why plans ended, are in [results/TABLES.md](results/TABLES.md).

## How it was tested

- Rules, settings and pass marks were written down and committed first: [PREREGISTRATION.md](PREREGISTRATION.md).
- Official Binance archive, 1-minute candles, every file checked against its published checksum. The list is in [results/data_manifest.json](results/data_manifest.json).
- Settings for each year were chosen only on trades closed before that year.
- Decided on closed candles, filled at the open one minute later. If a candle holds both stop and target, the stop counts. Fees, slippage and real funding are included.
- 95% ranges come from resampling whole weeks. p values are corrected for 29 tries.
- All v1 trades were replayed by a second program in another language, `second_check.py`: 52,089 trades, 3 differ, the largest by 0.003R. It shares the signals and the candles, so it checks fills and costs, not the signals.

## One difference from the written plan

The plan says that for v2 "4H/1H structure must agree". The code let the 4H structure decide and used 1H only when 4H was ranging. This was noticed **after** the results were seen. The main results stay as first run. The literal reading was then run as a check, for BTC, ETH, SOL, BNB, XRP and BTC spot:

| Rule | Trades as run | Average R | Trades, literal | Average R, literal |
|---|---|---|---|---|
| v2-A-early | 60 | −0.12 | 31 | −0.01 |
| v2-A-safe | 30 | +0.12 | 17 | +0.18 |
| v2-B-early | 90 | −0.23 | 26 | +0.35 |
| v2-B-safe | 53 | +0.01 | 10 | −0.43 |
| v2-C-early | 133 | −0.31 | 21 | −0.32 |
| v2-C-safe | 2 | +0.52 | 0 | — |
| v2-D-early | 232 | −0.44 | 71 | −0.34 |
| v2-D-safe | 129 | −0.47 | 41 | −0.45 |

Still nothing passes, and none reaches the 100 trades required. The other 21 rules are unaffected.

A second small correction was made after the first run: plans whose zone was broken by the same candle that first reached it now count as touches in the table about held zones. No trade changed.

## Data

| Market | From | Missing minutes | Use |
|---|---|---|---|
| BTC, ETH perpetual | Jan 2020 | 0 | judged |
| BNB perpetual | Mar 2020 | 0 | repeat check |
| SOL perpetual | Oct 2020 | 7,200 | repeat check |
| XRP perpetual | Feb 2020 | 7,200 | repeat check |
| BTC spot, buys only | Jan 2020 | 2,325 | repeat check |
| XAUUSDT perpetual | 11 Dec 2025 | 0 | description only |
| XAGUSDT perpetual | 7 Jan 2026 | 0 | description only |
| CLUSDT perpetual | 1 Apr 2026 | 0 | description only |

Missing minutes were not filled in. All data ends on 31 December 2026.

## What this cannot tell

- **2023 to 2026 is not an untouched holdout.** These prices were studied here before, and the public descriptions come from those years. Only the paper journal, from now on, is a forward test.
- **XAUUSD was not tested.** No authorised free history was reachable. XAUUSDT is a Binance perpetual and PAXG is a token. Neither is spot gold.
- No history of liquidations or positions was available, so no rule uses them. There was no dollar index (DXY) data either.
- These are Jimmy's own rules. A failure here says nothing about anyone else's private method, and a success would not have either.
- "Divergence" is our guess (RSI 14). The source never named the indicator.
- Slippage is assumed at 0.03%. In a fast market it can be much worse.
- The older terminal closes v0 trades after 24 hours. This test used 48 hours for every rule, v0 included.

## Run it again

The prepared candles take about 1.3 GB of disk. Node 22, Python 3, and Playwright for the charts.

```bash
sh research/prime/all.sh /tmp/prime
```
