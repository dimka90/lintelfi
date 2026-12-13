# LintelFi

**Company money, protected by unbreakable rules on Cardano.**

- **Live Preprod App:** [`https://lintelfi.up.railway.app`](https://lintelfi.up.railway.app)
- **Pitch Deck (PDF):** [`pitch/LintelFi-Pitch.pdf`](pitch/LintelFi-Pitch.pdf)
- **Live 564 ADA Preprod Vault:** [`addr_test1wqlq66...h2gx2a`](https://preprod.cardanoscan.io/address/addr_test1wqlq66ct05rfxdzryny7eamlmydxtvky6cmaujaj4ujm3vgh2gx2a)
- **Builder:** Filibus Yilrit Dimka ([`dimka90`](https://github.com/dimka90)) — solo build for the **Cardano DevX Hackathon**

---

## The Problem

Businesses, DAOs, and Catalyst-funded teams face an impossible choice whenever they delegate everyday payments to finance staff or AI agents:

1. **All-or-nothing hot wallets:** Giving an operations manager or AI assistant a normal wallet puts 100% of company funds at risk. One stolen key, phishing link, or prompt-injected invoice can drain the entire treasury in seconds.
2. **Slow manual multisig bottlenecks:** Requiring multiple founders to co-sign every small supplier payment slows operations to a crawl.
3. **Fake invoices, double-payments & clunky payroll:** Suppliers send static PDFs over email or WhatsApp. Teams accidentally pay the same bill twice, wire money to attacker-swapped wallet addresses, or waste hours paying contractors one by one.

---

## The Solution

**LintelFi** is a non-custodial smart treasury on Cardano (Plutus V3) where your spending rules are enforced directly by the blockchain ledger — never just by a web frontend.

- **Unbreakable Vault Guardrails:** Hold company funds inside a shared vault protected by a **rolling 24-hour spending limit** (`500 ADA / 24h`), a **cryptographic approved-supplier list**, and an **emergency pause switch**. Even if a signing key is stolen or an AI agent is tricked, Cardano rejects any rule-breaking transfer automatically.
- **Try to Break It Live (No Wallet Needed):** Visit [`https://lintelfi.up.railway.app`](https://lintelfi.up.railway.app) and click **Test** in the Live Security Demo to run real adversarial Plutus V3 transactions against our live **564 ADA Preprod vault** and watch Cardano block them in real time.
- **Zero Double-Paid Invoices:** Suppliers or ops teams create verifiable single-use bills backed by one-shot Cardano NFTs. When the company batch-settles one or multiple invoices in a single atomic transaction, Cardano pays each supplier and **burns every invoice NFT forever** — making double-payment and replay scams mathematically impossible.
- **AI Payment Assistant + 5-Layer Scam Guard:** Ask LintelFi AI about your live vault balance, daily cap, open bills, or payroll — or draft payouts in plain English (with live **ADA, NGN, USD, and EUR** conversion). Every payment request passes 5 deterministic security checks before a transaction is ever built.
- **Continuous Payroll Streaming:** Lock team salary schedules on-chain so employees can claim earned ADA anytime while unvested funds stay schedule-protected.
- **On-Chain Protocol Revenue:** Every vault spend and invoice settlement enforces a governance-tunable **`0.25%` protocol fee** (`1 ADA` minimum) directly in Plutus V3 (`lintel_policy`), proving real business unit economics from Transaction #1.

---

## How It Works (Architecture)

LintelFi composes **8 Plutus V3 validators** — 6 audited primitives from `@contracts-library/meshjs` v0.2.0 plus 2 custom Aiken validators (`lintel_policy.ak` and `invoice_escrow.ak`):

| Validator | Source | What It Enforces |
|---|---|---|
| `smart_wallet` | `@contracts-library/meshjs` | Custodies treasury funds, enforces M-of-N owner threshold, and requires every delegated `withdraw-0` policy to approve outbound spends. |
| `lovelace_spending_period_limit` | `@contracts-library/meshjs` | Enforces rolling 24h ADA spending caps on-chain (`SpendingPeriodState`). |
| `full_recipient_allow_list` | `@contracts-library/meshjs` | Restricts all outbound vault payouts strictly to approved recipient addresses. |
| `lintel_policy` | Custom Aiken (`on-chain/validators/lintel_policy.ak`) | Delegated `withdraw-0` staking validator enforcing `!pause_protocol` and the mandatory `0.25%` (`1 ADA` floor) protocol fee to `fee_collector`. |
| `invoice_escrow` | Custom Aiken (`on-chain/validators/invoice_escrow.ak`) | One-shot Invoice NFT minting, supplier cancellation, and atomic multi-invoice batch settlement with `SettledReceipt` anti-double-satisfaction receipts. |
| `vesting` | `@contracts-library/meshjs` | Continuous linear payroll streaming with anytime partial claims and post-recovery clawback. |
| `settings_typed` | `@contracts-library/meshjs` | Global `ProtocolSettings` reference input (`pause_protocol`, `fee_bps`, `fee_collector`, `min_fee_lovelace`) with delayed governance updates (`propose -> apply`). |
| `settings` | `@contracts-library/meshjs` | Per-vault M-of-N `WalletConfig { members, threshold }` reference input. |

Full protocol specification (actors, state transitions, invariants, and security model): [`spec/lintelfi.md`](spec/lintelfi.md)

### Repository Layout

```text
lintelfi/
├── Justfile              # Top-level commands: just build, just test, just frontend
├── Dockerfile            # Multi-stage production build (Aiken v1.1.24 + MeshJS + Next.js)
├── railway.json          # Cloud deployment config (live at lintelfi.up.railway.app)
├── spec/lintelfi.md      # Full protocol specification & security invariants
├── pitch/                # Business & protocol pitch deck (pitch/LintelFi-Pitch.pdf)
├── on-chain/             # Custom Aiken (Plutus V3) validators + 29 unit & attack tests
├── off-chain/            # MeshJS v2 SDK, CLI, 12 unit tests + 6 live Yaci DevKit E2E tests
├── frontend/             # Next.js 15 App Router dApp with CIP-30 signing & AI assistant
├── devnet/               # Ephemeral local Yaci DevKit harness
└── deployments/          # Public Cardano Preprod deployment manifest (preprod.json)
```

---

## Quick Start

### 1. Build Everything (Aiken + MeshJS + Next.js)

```bash
just build
```

### 2. Run Full Test Suite (29 Aiken Checks + 12 Unit Tests + 6 Live Yaci DevKit E2E Stages)

```bash
just test
```

The live Yaci DevKit suite (`off-chain/src/lintelfi.integration.test.ts`) spins up an ephemeral local Cardano devnet and verifies:
1. Deploying global `ProtocolSettings` (`0.25%` fee, `1 ADA` floor, unpaused).
2. Creating a `smart_wallet` Treasury with all 3 delegated `withdraw-0` policies registered, depositing ADA, and executing an **atomic 2-supplier batch payout**.
3. **Live adversarial attacks:** unapproved recipient rejected (`full_recipient_allow_list`), over-cap spend rejected (`lovelace_spending_period_limit`), and fee bypass rejected (`lintel_policy`).
4. Minting 2 one-shot Invoice NFTs, rejecting underpaid fees and missing `SettledReceipt` datums, and **atomically batch-settling & burning both in 1 transaction**.
5. Emergency `pause_protocol = true` governance transition halting vault spends & invoice settlements while preserving supplier cancellation.
6. Locking and claiming a continuous linear payroll stream via `vesting`.

### 3. Run the Frontend Locally Against Cardano Preprod

```bash
cp frontend/.env.example frontend/.env.local
# Optional: add DEMETER_ENDPOINT + DEMETER_API_KEY (or BLOCKFROST_API_KEY) for fast Preprod throughput,
# and optional OPENSERV_API_KEY / GEMINI_API_KEY / GROQ_API_KEY for open-ended AI Q&A.
# Works out of the box on Koios public preprod if left blank.
just frontend
```

Open **`http://localhost:3000`** (or use our live deployment at **`https://lintelfi.up.railway.app`**).

### 4. Docker / Railway Self-Hosting

```bash
docker build -t lintelfi .
docker run -p 3000:3000 \
  -e CARDANO_NETWORK=preprod \
  -e DEMETER_ENDPOINT=https://cardano-preprod.blockfrost-m1.dmtr.host \
  -e DEMETER_API_KEY=your_key \
  lintelfi
```

---

## Live Cardano `preprod` Deployment

Machine-readable deployment manifest: [`deployments/preprod.json`](deployments/preprod.json)

| Contract / Validator | Policy ID / Script Hash | Preprod Address |
|---|---|---|
| **Global ProtocolSettings** (`settings_typed`) | `258cb673f96b6c39b6d9fd4c7d51fd1c2c18e67e8c7322e8b056b173` | [`addr_test1wqjced...u0hkxu`](https://preprod.cardanoscan.io/address/addr_test1wqjcednnl94kcwdkm875cl23l5wzcx8x06x8xghgkpttzucu0hkxu) |
| **Company Treasury Vault** (`smart_wallet`) | `3e0d6b0b7d0693344324c9ecf77fd91a65b2c4d637de4bb2af25b8b1` | [`addr_test1wqlq66...h2gx2a`](https://preprod.cardanoscan.io/address/addr_test1wqlq66ct05rfxdzryny7eamlmydxtvky6cmaujaj4ujm3vgh2gx2a) |
| **Vault M-of-N Signer Config** (`settings`) | `78129636436c7c3f1dfbbb876bedccc3fa123d61fb278b8985d558a1` | [`addr_test1wpup99...kf5nng`](https://preprod.cardanoscan.io/address/addr_test1wpup993kgdk8c0calwacw6ldenpl5y3av8aj0zufsh243ggkf5nng) |
| **Rolling Period Spend Cap** (`lovelace_spending_period_limit`) | `94a6ff93c2971a6e48c972d7e61500823c097f8a3706f102581802ab` | *(withdraw-0 stake script)* |
| **Recipient Allowlist** (`full_recipient_allow_list`) | `8416edc26ba719b8f6041686d3cbf8cbbe4cb3eb865878ac7de5cf8d` | *(withdraw-0 stake script)* |
| **LintelFi Protocol Policy** (`lintel_policy.ak`) | `aa5d3048b862a339fc393c6522682f95a1aaa5ff9a83828261fc24a3` | *(withdraw-0 stake script)* |
| **Invoice NFT Escrow** (`invoice_escrow.ak`) | `5bfbc15e40888a6379dd0163c09fffed2efe17cbf44fad12ecf5fd66` | [`addr_test1wpdlhs...39l0re`](https://preprod.cardanoscan.io/address/addr_test1wpdlhs27gzyg5cmem5qk8sylllkjalshe06yltgjan6l6es39l0re) |
| **Continuous Payroll Vesting** (`vesting`) | — | [`addr_test1wq3duk...0mmkaq`](https://preprod.cardanoscan.io/address/addr_test1wq3dukum8kmu960hemu584wg5mnxwxf3zsege9nkya4ghvg0mmkaq) |

### Verified Live `preprod` Transactions

- **Launch Global ProtocolSettings (`0.25%` fee, `1 ADA` floor, unpaused):** [`e7a39e15...48591ac`](https://preprod.cardanoscan.io/transaction/e7a39e154f1938f44aed3b6f8251e33bc267af25dff7c52bac32ef40f48591ac)
- **Launch Vault M-of-N `WalletConfig`:** [`0e4591d0...1224b0e`](https://preprod.cardanoscan.io/transaction/0e4591d04c3fc9e8848b953ae34eaeecc38a626354432c2215c7e11431224b0e)
- **Mint Treasury Vault + Register All 3 `withdraw-0` Policies:** [`17198e4a...e5147fc`](https://preprod.cardanoscan.io/transaction/17198e4adcbeddb1f8633c578fa46f742776c97b7c81ecf138b00ca3fe5147fc)
- **Initial Vault Deposit (`120 tADA`):** [`15eeeca8...43930a9`](https://preprod.cardanoscan.io/transaction/15eeeca8b62260143d73c29559aa7e3f49b1383b4e45ce0eec26768cf43930a9)
- **Vault Top-Up (`+450 tADA`):** [`14ac21c4...e3a2e74`](https://preprod.cardanoscan.io/transaction/14ac21c42368e4544018f4339a3cd7da100e6de290ed6828015d992e6e3a2e74)
- **Atomic 2-Supplier Batch Payout (`10 + 8 tADA` + `1 tADA` Fee):** [`f586fd6b...8cefb0b`](https://preprod.cardanoscan.io/transaction/f586fd6bfc7b24c267752ae49b155719b513015b66b3cbbc58dbd214c8cefb0b)
- **Mint Supplier Invoice NFT #1 (`15 tADA`, Studio Kola Supply):** [`99c4e3d8...1eb913e`](https://preprod.cardanoscan.io/transaction/99c4e3d84d761a14c2e1312576b41a1d6f89dd8557c1c1662b462a3d01eb913e)
- **Mint Supplier Invoice NFT #2 (`12 tADA`, CloudGrid Logistics):** [`dad6ad94...5a49b5a`](https://preprod.cardanoscan.io/transaction/dad6ad94c2d5c4c4f4199bb1050606024abdc25f2863274e5520105375a49b5a)
- **Atomic 2-Invoice Batch Settlement & NFT Burn (`27 tADA` + `2 tADA` Protocol Fee, signed via Lace on `lintelfi.up.railway.app`):** [`0361a223...191588d6`](https://preprod.cardanoscan.io/transaction/0361a2230324eadbe6237eef78fbd7a8f049dbfabf541def6eb4828c191588d6)
- **Lock 30-Day Linear Payroll Stream (`30 tADA`, Amina Bello):** [`f6664a9a...f89985a`](https://preprod.cardanoscan.io/transaction/f6664a9a806b1aa53b549a6d7c58a99eb00ab901aa2c7c873732c29d6f89985a)

---

## Pitch & Business Model

See [`pitch/LintelFi-Pitch.pdf`](pitch/LintelFi-Pitch.pdf) for the full business model, unit economics, and 90-day Cardano Mainnet roadmap.
