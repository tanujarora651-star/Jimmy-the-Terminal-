# Jimmy the Terminal

Mobile-first BTC and Gold trading intelligence terminal. The GitHub Pages build is a static React app: live public market data, multi-agent debate, liquidity maps, backtests, paper trading, compounding math, and a local journal. No API keys are required to use the site.

This is research software, not financial advice. It never promises returns.

## Live demo / GitHub Pages

The frontend is built with Vite using `base: './'` so asset URLs work on project Pages regardless of repository path casing.

1. Push to `main` (or run the **Deploy to GitHub Pages** workflow).
2. In the repo: **Settings → Pages → Source: GitHub Actions**.
3. Open the Pages URL on desktop or mobile.

### Install it on a phone

Open the Pages URL, then on iPhone use Safari **Share → Add to Home Screen**, or on Android use Chrome's **Install app**. It opens full screen with its own icon.

Local:

```bash
npm install
npm run dev
```

Production check:

```bash
npm run typecheck
npm run build
npm run preview
```

## What loads live (no keys)

| Feed | Primary | Fallbacks |
| --- | --- | --- |
| BTC / PAXG spot | `data-api.binance.vision` | `www.binance.com`, `api.binance.com` |
| USD-M futures (klines, depth, funding, OI, trades) | `www.binance.com/fapi` | `fapi.binance.com` |
| Spot websocket | `wss://data-stream.binance.vision` | `stream.binance.com` |
| Futures websocket | `wss://fstream.binance.com` (`/market` for trades and candles, `/public` for the book) | REST polling, then spot |
| XAU/USD overlay | `api.gold-api.com` | Swissquote, CoinGecko |
| News | cryptocurrency.cv, Equation News public API | remaining CORS JSON feeds |
| Calendar | Macro watch derived from live headlines (CPI/FOMC/NFP/gold) | public calendar JSON is not CORS-enabled |

If a host is geo-restricted, the client tries the next host and labels the active source, symbol, and timestamp in the UI.

Gold analysis uses **PAXGUSDT** (24/7 gold-backed market on Binance) plus a public XAU/USD overlay when CORS allows it.

## Multi-agent engine

Five agents score the same live snapshot:

1. Market Structure & SMC — swings, BOS/CHoCH, order blocks, FVGs
2. Liquidity & Order Flow — walls, imbalance, EQH/EQL, sweeps, OI/funding
3. Macro & News — public headlines and calendar impact
4. Quantitative Strategy — ATR, RSI, EMA regime, momentum vs mean reversion
5. Devil's Advocate — fees, slippage, funding drag, liquidation distance, vetoes

The UI shows votes, evidence, and the debate transcript. Consensus can be `NO-TRADE`. Confidence is a weighted blend of measured scores, not a win-rate claim.

Optional: paste an LLM API key in Settings for a natural-language narration. The quantitative engine still runs without it. The key stays in `localStorage`.

## Paper trading, backtests, compounding

- Default mode is **paper**.
- Backtests pull real Binance historical klines and model taker fees, slippage, funding, and liquidation.
- The paper bot stays locked until a backtest passes the validation gate (trade count, profit factor, expectancy, drawdown, no liquidations).
- The compounding explorer starts at $100 and shows the daily return required to approach $10,000 in 30 days, with liquidation math and risk-of-ruin warnings.

## 1% strategy (experimental, failed its tests)

The app opens on one strategy for BTC only. The older coins, strategies and the paper ticket are in the `Terminal` tab at the top.

It follows a published 4-hour Bitcoin candle strategy on paper: decision, entry trigger, stop, 4R target, second entry, expiry and a journal. The published rules failed all six checks, and a version with a 200-day trend filter passed one, so the app marks both `EXPERIMENTAL` and `NOT VALIDATED`. It has no loss multiplier, no high leverage and no way to send an order.

The full back-test, including what failed, is in [research/one-percent/REPORT.md](research/one-percent/REPORT.md).

## PRIME (experimental, failed its tests)

The `PRIME` tab at the top is a second workspace beside the 1% strategy. Switching tabs keeps the chart, the chosen timeframe and the scroll position of both.

It waits for price to reach a zone, react, and close a 15m candle that confirms the move. Four setups are followed: trend retest, breakout retest, sweep and reclaim, and the Black Box. Each has an early and a safer trigger, a stop, two targets, an expiry and a list of reasons for and against. The nearest black box above and below the price is drawn in black with its step (wait for tap, tapped, confirmed, trade open). It is Jimmy's own construction and did not pass its test. It also has a replay, a risk calculator, a checklist, a liquidity map and a paper journal.

None of its 29 tested rules passed, so its answer is always **NO TRADE** and its plans are paper only. There is no way to send an order. Gold is the Binance `XAUUSDT` perpetual. It is not spot XAUUSD, and PAXG is listed separately.

**Indicators.** Each of the 19 has its own switch, and none of them affects another or the plans. One that cannot be drawn says why, for example open interest on a spot market. RSI, volume and CVD come from the exchange's candles. Names with "est." are estimates from candles.

**Layout.** Each market keeps its timeframe, indicators, panel sizes, zoom and scroll on this device. Zoom is counted in candles from the newest one, so no price or time is stored, and a replay always reopens as live. You can also save named layouts, and export or import them. A layout never changes the trigger, the risk or the journal. The stretch of the price scale is not kept. The 1% strategy and the older terminal keep their own controls.

The rules are Jimmy's own, not a copy of anyone's indicator. See the [report](research/prime/REPORT.md), the [audit](research/prime/AUDIT.md) and the [rules written down before testing](research/prime/PREREGISTRATION.md).

Browser test, which needs Playwright: `npm run build && npm run test:ui`.

## GAMA (paper only, loses money in its test)

The `GAMA` tab follows one rule on 5-minute Bitcoin candles: long when a candle closes above the highest high of the 55 before it, short when it closes below their lowest low. The entry is the next candle's open, the stop is 1.5% and the target 2%. Every paper trade uses the whole balance at 50x.

The paper account starts with $100, runs for 30 days and then starts again. It stops early under $5 or at $100,000. It is worked out from public candles, so every device shows the same account and nothing is stored. There is no way to send an order.

**This rule is here to be watched, not traded.** It was picked afterwards, out of 5,184 versions, because of one streak of 11 wins in August 2026. Of 3,623 test runs from 2017 to 2026, 99.9% ended under $10, and the 5 that reached $100,000 are all that one streak. See the [report](research/gama/REPORT.md).

## Optional Binance Futures backend

GitHub Pages cannot hold exchange secrets. Run the Node proxy locally or on your own host:

```bash
cd server
npm install
# Testnet is the default. Use live only if you accept real capital risk.
set BINANCE_MODE=testnet
set BINANCE_API_KEY=your_key
set BINANCE_API_SECRET=your_secret
set BACKEND_TOKEN=choose_a_long_random_token
set MAX_DRAWDOWN_PCT=20
npm start
```

On macOS/Linux use `export` instead of `set`.

The proxy listens on `127.0.0.1` only, requires `Authorization: Bearer <BACKEND_TOKEN>` for account and order routes, and rate-limits requests. Then open the terminal → **Settings** → backend URL `http://127.0.0.1:8787` → backend token → **Test backend**.

Endpoints:

- `GET /health`
- `GET /account` — also arms the max-drawdown kill-switch
- `GET /positions`
- `POST /order`
- `POST /bracket` — market entry plus SL/TP. If the stop is rejected, the new entry is closed again
- `POST /leverage`
- `POST /kill`

Use Binance Futures **testnet** keys first (`BINANCE_MODE=testnet` → `https://testnet.binancefuture.com`). Live mode talks to `https://fapi.binance.com`. Never commit `.env` files.

## Journal

Signals and paper trades persist in IndexedDB. Export/import JSON from the Journal tab. Agent weights adapt slightly after enough closed paper outcomes.

## Disclaimer

Markets can gap through stops. Leverage can liquidate an account. Past or simulated results are not future results.

## Black Box

The Black Box is the overlap of two demand zones (buy) or two supply zones (sell). Zones are price gaps and order blocks left by a strong candle, on the chart's timeframe and the next one up. When a zone crosses several others, the overlap nearest price is used. The plan is **not active** until price comes back and taps the box. Entry is the near edge, the stop is just past the far edge and the target is 2R. Boxes are built from closed candles in order, so they do not change after they appear.

These are Jimmy's own rules, inferred from how such boxes are commonly drawn, and not a copy of anyone's indicator.

## Final answer

One answer per market, identical on every chart. The 4H and 1H trends must agree, the brains must lean that way, a clean 15m entry must exist, and the whole rule must have been profitable on past prices. If any check fails the answer is NO TRADE. It is decided on closed 15m candles. No trade is certain.

## Money Guard

Every rule is tested on up to 4,000 past candles of the chosen market and timeframe, one trade at a time, after fees and slippage. It opens only when at least 30 older and 15 newest trades both made money. New trades pause after a 1% loss in a day or three losses in a row. It can be switched off for paper practice. It limits losses and does not remove them.
