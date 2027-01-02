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

## PRIME (experimental, failed its tests)

The app opens on `PRIME`. The older coins, strategies and paper ticket are in the `Terminal` tab. `GAMA` is described below.

**Chart.** Black boxes (the Central Pivot Range of the last finished period, a public indicator), 9 and 21 EMA, the previous day's high and low, order blocks, and the prices with the most volume. Five dots show whether price is above (green), inside (grey) or below (red) the box of the last day, week, month, 4 hours and hour. `PRIME SETUP` switches all of it off and on, and each of the 14 indicators has its own switch.

**Setups.** All eight timeframes from 1m to 1D are watched. A buy needs a box that points up, the 9 EMA above the 21 EMA, two green dots above the box size, a tap of the box and a candle that closes green above it. The next plan is always drawn, with what it still needs, in the direction of that chart's dots when they agree, and nothing is active before every step has happened. Entry is the next open, the stop lies behind the box, the target is 2R. Sells are mirrored. A banner at the top says `ACTIVE NOW · CAN ENTER` in the first 3 candles of a trade (4 hours at most), while price is within 0.25R ahead of and 0.5R behind the entry. Everything is on paper, and there is no way to send an order.

**They did not pass their test.** On BTC and ETH from 2020 to 2026 no timeframe passed. Seven lost after costs, and 4H gained too little to rule out luck. See the [report](research/blackbox/REPORT.md).

**Liquidations.** Real forced orders from Binance while the app is open, reported open interest, funding, long/short accounts and order book, and an estimated heatmap. The heatmap is a model. Real leverage is not public, so its strength is relative and has no dollar value.

**Layout.** Each market keeps its timeframe, indicators, panel sizes, zoom and scroll on this device. Named layouts can be saved, exported and imported.

The boxes and dots were matched with public livestream pictures of another terminal. Its rules for entries, stops and targets are not public, so Jimmy's are its own. Jimmy has no link with its maker.

Earlier strategies (the 1% strategy, the first PRIME rules, the Turtle and ensemble strategies, the scalps) were removed from the app. Their reports are still in `research/`. The scripts there that import app code need the version of the app at commit `62ea248`.

Browser test, which needs Playwright: `npm run build && npm run test:ui`.

## GAMA (five tested strategies, paper only)

The `GAMA` tab is separate from PRIME. It follows five public Bitcoin strategies at once. Each has a switch, which this device remembers, and a card with its setup. All that are on are drawn together on every timeframe from 1m to 1D: the one closest to the price, or the one chosen with `Show on chart`, with its stop and target or exit, and the others as one line each.

| Strategy | Decides on | Won | Test result after costs |
|---|---|---|---|
| Keltner breakout, buys | 1D | 61% of 49 | passed, about +50% a year since 2015 and +18% on the perpetual since 2020 |
| RSI(2) dip, buys | 1D | 72% of 93 | did not pass, about +8% a year |
| Halving cycle | dates | 3 of 3 | too few trades, fell 62% on the way |
| Small-target scalp | 5m | 80% of 6,941 | lost in all 7 years |
| DCA bot, doubling | 1H | all closed deals | the account fell 74% at its worst |

The scalp and the DCA bot carry a red warning because of these results. Trades are worked out from public candles, nothing is stored, and there is no way to send an order. Reports: [popular strategies](research/popular/REPORT.md) and [scalps](research/scalps/REPORT.md). `npm test` compares the app with those programs on real candles, which `research/gama/strategies_fixture.py` prepares.

The earlier GAMA rule (a 5-minute breakout at 50x with the whole balance) was removed. 99.9% of its test runs ended under $10, see the [report](research/gama/REPORT.md).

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
