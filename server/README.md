# Gateway and recorder

These Node scaffolds import the same governor rules as the browser terminal.

## Gateway

```bash
BINANCE_API_KEY=... BINANCE_API_SECRET=... ACCOUNT_EQUITY=10000 node --experimental-strip-types server/gateway/index.js
```

The gateway builds a Binance USD-M `STOP_MARKET` protective stop for `/fapi/v1/algoOrder`, signs the query with HMAC SHA-256, and refuses the order when the daily loss lock or governor veto is active.

Kill switch order:

1. Block new orders
2. Cancel entries
3. Reduce-only close
4. Confirm flat
5. Cancel stops and lock

Keys stay on the server. The published static app does not place live orders.

## Recorder

```bash
node server/recorder/index.js
```

Append-only raw events go to `server/recorder/events.jsonl`. Do not commit captured market logs.
