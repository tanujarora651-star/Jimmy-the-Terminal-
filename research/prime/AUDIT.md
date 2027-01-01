# What was there, and what is different

Written for review. "Observed" means described on public pages and in public videos. The method behind the Prime Terminal is private and is not known here. Nothing in this repository is a copy of it.

## The old Black Box (v0) compared with the observed sequence

| Step | v0, `src/core/blackbox.ts` | Observed in public material | PRIME here |
|---|---|---|---|
| Zone | overlap of two gaps or order blocks, chart timeframe and the next one up | black box, build method **not explained** | overlap of two zones, 15m, 1H, 4H. Our own guess |
| Touch | **becomes active and enters at the near edge** | not active yet, wait | `TAPPED`, nothing is entered |
| Reaction | not looked at | wait for price to react | measured from candles closed after the tap |
| Confirmation | none | 15m close, retest, sweep or strong candle | early or safer trigger, on a closed candle |
| Entry | near edge | after confirmation | one minute after the confirming close |
| Targets | one, 2R | two | 2R and 3R, half each |

The Dec-30 reference box was used to understand the sequence. It is an example, not evidence, and no rule was fitted to it.

## Findings in the existing code

None of these files' calculations were changed, so the 1% strategy and the older terminal behave as before.

| Question | Finding |
|---|---|
| Are the boxes causal? | Yes. Boxes are built in order and existing tests show that they do not repaint |
| Larger candles complete? | **Not always.** `higherZones` checks only the last part. A 4H candle with an inner hour missing counts as complete |
| Order block needs a structure break? | No. Any strong candle is enough |
| Same-candle stop and target? | Careful: stop first, and a target in the tap candle does not count |
| Look-ahead? | In `levels.ts`, `confirmedSwings` does not say **when** a swing was known. `fairValueGaps` and `orderBlocks` mark zones expired or retested from **all later candles**. Fine for a live picture, wrong for a back-test |
| Volume profile | All volume of a candle is put at its close |
| Liquidation ladder | **Invented.** One assumed entry price and made-up weights. It is not liquidation data |
| Venues mixed? | **Yes, for gold.** `fetch.ts` replaces the XAUUSDT perpetual with PAXG spot when it cannot be loaded. The label changes, the chart does not warn |

## How PRIME avoids each one

- Every level stores the moment it became known. Tests replay the data cut at many points and with a changed future, and demand identical output.
- A larger candle exists only when all its parts arrived. Otherwise it is dropped and counted.
- A market is one instrument from one source. Gold, silver and oil show an error when they cannot be loaded. PAXG is its own market. A coin may use its own spot market, as a whole and labelled.
- Real forced closes, the visible order book, chart levels and the leverage model are four separate kinds, each tagged. Only numbers reported by the venue have a dollar size.
- The volume profile is spread over each candle's range and still labelled as an estimate.
