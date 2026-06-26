# x402 Base — Solana Devnet

Minimal x402 setup: an Express server that gates two endpoints behind USDC payments on **Solana devnet**, plus a Node client that pays automatically via `@x402/fetch`.

| Endpoint | Method | Price | Purpose |
|---|---|---|---|
| `/weather` | GET | $0.001 USDC | Tiny read-only demo |
| `/company/execute` | POST | $0.01 USDC | Customer-shaped action endpoint (accepts `{ action, params }`) |

Built with the official [x402](https://github.com/x402-foundation/x402) packages (`@x402/express`, `@x402/svm`, `@x402/fetch`, `@x402/core`).

---

## Prerequisites

- Node.js 20+
- npm
- (Optional, for funding) [Solana CLI](https://docs.solana.com/cli/install-solana-cli-tools)

---

## 1. Install

```bash
npm install
```

## 2. Bring your own keypair

You provide the wallets yourself. The client accepts a base58-encoded Solana secret in either format:
- 32 bytes (seed, e.g. what Phantom/Solflare/Backpack export)
- 64 bytes (full ed25519 secret, e.g. `Keypair.generate().secretKey` from `@solana/web3.js`)

You can use one wallet for both sides (it pays itself) or two:
- `SVM_PAY_TO` = receiver **public key**
- `SVM_PRIVATE_KEY` = payer **secret key** (base58)

## 3. Configure .env

```bash
cp .env.example .env
```

Edit `.env` and replace the placeholder values. See the inline comments in `.env.example` for what each variable does.

> `SVM_PRIVATE_KEY` must be the **secret key** (base58, 32 or 64 bytes), **not** the public address.

## 4. Fund the payer wallet on devnet

The payer needs **devnet SOL** (for transaction fees) and **devnet USDC** (for the payment itself).

```bash
# Devnet SOL
solana airdrop 1 <PAYER_PUBLIC_KEY> --url devnet

# Devnet USDC — request from a faucet, e.g.:
#   https://faucet.circle.com  (select Solana Devnet)
# USDC devnet mint: 4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU
```

## 5. Run

In one terminal — start the server:

```bash
npm run server
```

Expected output:

```
x402 server listening on http://localhost:4021
Paid endpoints:
  GET  /weather          ($0.001 USDC)
  POST /company/execute  ($0.01  USDC)
Network:     solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1
Receiving:   <SVM_PAY_TO>
Facilitator: https://x402.org/facilitator
```

In a second terminal — run the client:

```bash
npm run client
```

The client signs USDC transfers, sends them as `X-Payment` headers, the facilitator verifies and settles them, and the server returns:
1. the mock weather payload (GET `/weather`)
2. an execution result with a generated `executionId` (POST `/company/execute`)

---

## Testing without a wallet (verify the paywall)

You can confirm the server is paywalling without involving any blockchain.

```bash
# Health check — open, always 200
curl -i http://localhost:4021/health

# Paid GET — without payment, returns HTTP 402 with payment requirements
curl -i http://localhost:4021/weather

# Paid POST — same paywall behavior
curl -i -X POST http://localhost:4021/company/execute \
  -H "Content-Type: application/json" \
  -d '{"action":"create-invoice","params":{"customerId":"cust_42","amountUsd":99}}'
```

The 402 response body lists the accepted payment schemes (network, price, payTo).

---

## Available scripts

| Command | What it does |
|---|---|
| `npm run server` | Start the Express x402 server |
| `npm run client` | Run the paying client against `API_URL` |
| `npm run typecheck` | Run `tsc --noEmit` |

---

## Project layout

```
src/
  server.ts            Express + paymentMiddleware (@x402/express + @x402/svm)
  client.ts            fetch wrapped with @x402/fetch, signs with @solana/kit
.env.example           Documented configuration template
```

---

## Troubleshooting

**Client error: `SVM_PRIVATE_KEY is required`**
You haven't set the variable in `.env`, or the `.env` file isn't being loaded. Make sure `.env` exists in the project root.

**Client crashes inside `createKeyPairSignerFromBytes`**
Your `SVM_PRIVATE_KEY` is probably the public key, not the secret. The secret is a base58 string that decodes to 32 or 64 bytes.

**Payment fails with "insufficient funds" or similar**
The payer wallet doesn't have devnet SOL (for gas) or devnet USDC (for the payment). See step 4.

**`/weather` always returns 402 even from the client**
The facilitator at `https://x402.org/facilitator` couldn't verify the payment. Check that `SOLANA_NETWORK` in `.env` matches on server and client (`solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1` for devnet).

---

## References

- [x402 protocol & SDKs](https://github.com/x402-foundation/x402)
- [x402 docs — Quickstart for Sellers](https://docs.x402.org/getting-started/quickstart-for-sellers)
- [Intro to x402 on Solana](https://solana.com/developers/guides/getstarted/intro-to-x402)
