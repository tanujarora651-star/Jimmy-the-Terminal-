# PRIME rules: written down before they were tested

Committed before any evaluation run. Later changes to a rule, a setting or a pass mark must get a new version name; nothing here is edited after results are seen. Until this commit the code had been run only on made-up candles and, to check speed and plumbing, on January to June 2020 (training data) without looking at profit.

These are **Jimmy's own hypotheses**. They are guesses at mechanical rules from public descriptions of the *ideas* (wait for the zone, the reaction and the candle close). They are not a copy of the Prime Terminal, whose logic is private and not known here.

## Where each idea comes from

| Idea | Publicly described | Made up here (unverified) |
|---|---|---|
| Not active until the zone is reached **and** confirmed | yes | the exact confirmation |
| 15m close, engulfing or strong candle | yes | "closes beyond the previous candle" |
| Retest after a breakout | yes | distances and time limits |
| Sweep and reclaim of a level | yes | four candles to reclaim |
| Black Box tap, reaction, breakout | tap and reaction: yes. **How the box is built: no** | overlap of two zones |
| 9/20 average | mentioned | used as a filter |
| Divergence | mentioned, **indicator not named** | RSI 14, purely a guess |
| Order flow | mentioned | taker volume of the confirming candle |
| Liquidation clusters | mentioned | not used in any rule: no usable history of positions |
| DXY, ETH and others as context | mentioned | not used in any rule: no DXY data |

## Definitions (fixed)

- **Decision candles:** 15 minutes. `v1-5m` uses 5 minutes. Larger candles (30m, 1H, 4H, 1D) are built from these and used only when complete.
- **Range:** average true range of 14 decision candles. All distances use it.
- **Swing:** higher (lower) than three candles on each side. Known only when the third one on the right closes.
- **Structure:** last two swings of each kind. Higher high and higher low: up. Lower and lower: down. Otherwise range.
- **Gap (FVG):** first and third candle do not overlap, by at least 0.2 ranges. Known at the close of the third. Gone when filled, closed through or 200 candles old.
- **Order block:** last opposite candle before a candle with a body of at least one range, once a close has broken a confirmed swing. Gone when closed through or 200 candles old.
- **Levels:** previous UTC day and week, last complete Asia (09–18 Tokyo), London (08–16:30) and New York (08–17) weekday sessions in local time, equal 1H highs or lows within 0.1 ranges.

## Setup families

- **A, trend retest:** a new 1H or 4H gap or order block on the side of the 1H structure.
- **B, breakout retest:** a close more than 0.1 ranges beyond the last confirmed 1H swing; the zone is that price ± 0.25 ranges.
- **C, sweep and reclaim:** a level above is traded through and closed back inside within four candles. The sweep is the tap.
- **D, Black Box:** a new 15m, 1H or 4H zone overlapping a standing one of the same side from another timeframe or of the other kind, by at least 0.15 ranges. The nearest overlap is used.

## Trade rules (same for all)

1. Wait for price to reach the zone. A close through it first ends the plan.
2. **early:** a candle in the right direction closes out of the zone and beyond the previous candle. **safe:** it closes beyond the swing made since the tap (for C: the last confirmed swing before it). Within 16 candles.
3. Stop: beyond the zone and the worst price since the tap, plus the buffer. No trade if that is over 3% or 4 ranges away.
4. Targets 2R and 3R (v1, v3). v2: the next opposing level worth at least 1.2 after costs, then the one after; skipped when an opposing level is within 1R. Reward to risk after costs must be at least 1.2 at the first target.
5. Fill at the open one minute after the close, plus slippage. Missed if price ran more than 0.5R.
6. Half is sold at the first target and the stop moves to the entry. Closed after 48 hours.
7. One position per market. A candle with both stop and target counts as the stop. A target counts only if price trades past it. Gaps through a stop fill at the worse price.
8. Costs: perpetual 0.05% fee per side, spot 0.10%, and 0.03% slippage on market and stop fills. Real funding payments. No leverage is assumed in the R results; the account line risks 0.5% a trade and caps the position at 5 times equity.

## The 29 hypotheses

- **v1** (8): A to D, early and safe, nothing else.
- **v2** (8): v1, plus 4H/1H structure must agree, plus targets at the next level.
- **v3** (9): v1 safe plus one filter: 9/20 average (4), RSI divergence (4), taker volume for D (1).
- **v1-5m** (4): v1 safe, decided on 5-minute closes.

Baselines: the existing touch-only Black Box unchanged (**v0**), the new box entered on touch, the breakout bought at once, coin-flip direction at the same moments, and holding.

## Choosing settings

Three settings only: tap tolerance {0, 0.25}, waiting time {48, 96} candles, stop buffer {0.1, 0.3}. For each of 2023, 2024, 2025 and 2026 the best of the eight by average result is taken from trades **closed before that year** (at least 50), then used for that year. The four years together are the evaluation. Markets that began trading after 2022 use the defaults (0, 96, 0.3).

## Pass marks (all needed)

Judged on the BTC perpetual, 2023 to 2026:

1. At least 100 trades and an average above zero, with p < 0.05 after Holm's correction for all 29 hypotheses (weekly block bootstrap).
2. 95% range of the average entirely above zero.
3. Profit factor at least 1.15.
4. At least three of the four years positive.
5. Better than 95% of coin-flip directions.
6. Better than v0 in the same years.
7. Repeats: positive on the ETH perpetual and on BTC spot buys, and the 95% range over BTC, ETH, SOL, BNB and XRP perpetuals together (weeks resampled together, because they move together) is above zero.
8. Still positive with costs 1.5 times higher.
9. Largest fall of the account at most 15%.

If nothing passes, the app's decision is **NO TRADE** and plans are recorded only as a paper experiment.

## Limits known in advance

- 2023 to 2026 is **not an untouched holdout**. These years of Bitcoin prices were studied in this repository before, for other rules, and the public descriptions were recorded in them. A pass would be a reason to test forward, not proof. Only paper results recorded live after the rules were frozen count as a forward test.
- XAUUSDT, XAGUSDT and CLUSDT are Binance perpetuals with a year or less of history. They are **not** spot gold (XAUUSD), silver or crude, and cannot pass or fail anything.
