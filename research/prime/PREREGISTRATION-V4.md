# PRIME v4: fib retest, written down before it was tested

Committed before any run of these rules. [PREREGISTRATION.md](PREREGISTRATION.md) and its 29 rules stay as they are. Everything not named here (candles, costs, fills, settings, years, pass marks) is the same as there.

## Source

What was read on 1 January 2027, as an ordinary visitor, without an account:

- The Trading Junction's public home page and its article "BTC trading for beginners".
- The sign-in page of its Prime Terminal. Nothing behind the sign-in was seen.
- The automatic Hindi captions of **one** public live stream, https://www.youtube.com/watch?v=hvCxZzRb5q8, mainly 39:02 to 1:17:48, where the presenter reads BTC and gold from a clean chart. Captions contain mistakes, and the picture itself was not seen. Other videos could not be opened.

The home page says "The logic stays on the server". So this is **not** the Prime Terminal's logic. It is Jimmy's own reading of a method explained in public by hand, turned into fixed rules.

| Step | Shown or said in public | Made up here (unverified) |
|---|---|---|
| Large candles first, then smaller ones | yes: daily, 4H, 1H, 30m, 15m | only 4H and 1H are used |
| 4H close through the last swing sets the side | yes (41:33 to 42:42) | the last such close keeps the side until the opposite one |
| Zone is the 0.5 to 0.6 part of a clean swing | yes, many times | "0.6" is taken as 0.618; "clean" is at least 3 average ranges |
| Swings measured from wick to wick, never with a candle still open | yes (57:01, 1:13:26) | three candles on each side confirm a swing |
| Inner and outer swing agreeing | yes (1:10:01) | inner is the 1H swing, outer the 4H one |
| Entry after a wick out and a close back in, or after a close through a level | yes (1:10:53, 59:38) | the same early and safe confirmations as v1 |
| Stop past the top or bottom of the reaction | yes | same buffers as v1 |
| Target at the end of the swing, further if it breaks | yes (44:33, 2:46:39) | second target one risk further |
| Part sold at the first target | yes, "30-40%" | half, as in every other PRIME rule |
| At most 1% at risk | yes, home page | the app keeps its own stricter limit |
| Three-point "magic swing" levels | named, ratios never said | not used |
| Parallel channels instead of trendlines | yes | not used in a rule |
| "Black box" drawn by the terminal; price should not go back above it after a sell | said (2:45:34) | not used: how it is built was not said |
| Adding to a losing trade | seen | **left out on purpose** |

## Rules

- **Side:** the last 4H close through a confirmed 4H swing. Checked when the zone is made and again at the confirmation.
- **Swing:** from the last confirmed high (low) before it to a newly confirmed low (high), on 1H or 4H candles, at least 3 average ranges of those candles long. It starts at the furthest wick between the two, and no candle on the way may have gone past its end.
- **Zone:** 0.5 to 0.618 of the way back. Price must not have closed in it yet.
- **Ends early** if price makes a new extreme past the end of the swing before the tap.
- **E, fib retest:** that zone of a 1H or a 4H swing.
- **F, double fib retest:** where the 1H and the 4H zones of the same side overlap by at least 0.15 ranges.

## The 8 hypotheses

E and F, each early and safe, each with two ways to take profit: 2R and 3R as in v1, or `swing`: the end of the swing, then one risk further. For F the swing is the 1H one.

They are judged on the same nine pass marks. p values are corrected for **37** tries: the 29 before and these 8.

Decided now: whatever the result, the app follows the four `swing` rules on paper, because that is the target shown in public. They are kept apart from v1.

## Limits

The same as before, and one more: the stream is from the end of 2026, so the method was seen after the years it is tested on.
