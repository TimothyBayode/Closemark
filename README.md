# Closemark

Closemark is a Solana devnet app for trading shares in real-world events. PREDICT spot markets let traders buy and sell YES and NO shares. Closemark's deadline futures are separate contracts that settle against the YES price over a scheduled window, not the outcome of the event.

## Run locally

Use Node.js 24 and npm. From the project root:

```sh
npm ci
npm run dev
```

Open the URL Vite prints (normally `http://localhost:5173`). No API key or funded wallet is needed to start the preview. The app uses the public Solana devnet RPC by default; see [`.env.example`](.env.example) for optional settings. A fresh checkout shows draft futures terms and does not issue executable futures quotes.

| Page | What you'll see |
| --- | --- |
| `/markets` | Selected PREDICT devnet markets and their reference prices. |
| `/markets/fed-rate-cut` | The Fed market's chart, YES/NO spot ticket, and deadline futures preview. |
| `/portfolio` | The connected wallet's YES/NO holdings across the market catalog, including zero balances and holdings in closed or resolved markets. |

Connect a Solana devnet wallet from the header to view your portfolio. Reading balances does not require a signature. Spot trades require devnet SOL for fees and mUSDC to buy or outcome shares to sell.

## Checks

```sh
npm run build
npm run test:portfolio
npm run test:market-history
```

The portfolio tests use a local RPC fixture and do not submit transactions. For escrow and backend instructions, see the [deadline escrow README](programs/deadline-escrow/README.md) and [backend integration guide](backend/deadline/integration-guide.md).
