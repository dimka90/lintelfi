# LintelFi Protocol Specification

LintelFi is a policy-enforced Cardano business & DAO smart treasury protocol.
Companies, DAOs, and AI-assisted finance operators hold treasury funds in a
`contracts-library` `smart_wallet`, enforce rolling period spend caps,
recipient allowlists, and protocol fees directly on-chain through delegated
`withdraw-0` validators, settle verifiable NFT-backed supplier invoices
atomically in batches, and stream continuous payroll via linear vesting.

## 1. Actors

| Actor | Role |
|---|---|
| **Protocol Admin** | Holds the key that launches and updates the global `ProtocolSettings` UTxO (`pause_protocol`, `fee_bps`, `fee_collector`, `min_fee_lovelace`) via time-delayed `propose -> apply` governance. |
| **Vault Admin / Owners (M-of-N)** | Manage a company or DAO treasury (`smart_wallet`), update delegated spender rules (`UpdatePermissions`), and satisfy the base M-of-N signer floor stored in the vault's `WalletConfig` Settings UTxO. |
| **Treasury Operator / AI Copilot** | Proposes single or atomic batch supplier payouts, invoice settlements, and payroll streams. Even if compromised, cannot bypass any on-chain `withdraw-0` policy (recipient allowlist, rolling period spend cap, emergency pause, or protocol fee). |
| **Supplier** | Issues verifiable NFT-backed invoices locked at `invoice_escrow` and receives receipt-tagged ADA payouts upon settlement (or cancels an unpaid invoice). |
| **Employee / Contractor** | Claims linearly vested ADA payroll/retainer streams from the `contracts-library` `vesting` validator. |
| **Fee Collector** | Receives protocol settlement fees enforced on-chain by both `lintel_policy` and `invoice_escrow`. |

## 2. Assets & On-Chain State

1. **Protocol Settings NFT** (`settings_typed`, from `@contracts-library/meshjs`)
   - One-shot NFT held at the `settings_typed` script address.
   - Inline `SettingsDatum` whose `current` field is `ProtocolSettings { params: LintelParams }`:
     ```aiken
     pub type LintelParams {
       pause_protocol: Bool,
       fee_bps: Int,           // 0..=1000 (e.g. 25 = 0.25%)
       fee_collector: Address, // Full Cardano address receiving protocol fees
       min_fee_lovelace: Int,  // Non-negative fee floor when fee_bps > 0 (e.g. 1_000_000)
     }

     pub type ProtocolSettings {
       params: LintelParams,
     }
     ```
   - Wrapped in a single-field record so it encodes as `Constr(0, [_])` as required by `settings_typed`.

2. **Vault Config Settings NFT** (`settings`, from `@contracts-library/meshjs`)
   - Per-vault Settings UTxO holding `WalletConfig { members, threshold }` for the vault's base M-of-N signer floor.

3. **Treasury Vault NFT** (`smart_wallet`, from `@contracts-library/meshjs`)
   - Uniquely identifies the company/DAO treasury UTxO at the parameterized `smart_wallet` address.
   - Inline `WalletDatum { spenders, depositors }` lists all active `withdraw-0` policy scripts and their mutable state.

4. **Invoice NFT** (`invoice_escrow`, custom Aiken multivalidator)
   - Minted under the `invoice_escrow` policy ID with asset name `blake2b_256(serialise_data(seed_ref))` where `seed_ref` is spent in the minting transaction.
   - Locked at the `invoice_escrow` script address with inline `InvoiceDatum`.
   - Burned (`-1`) atomically upon `Settle` or `Cancel`, making double-payment impossible.

5. **Payroll Vesting UTxO** (`vesting`, from `@contracts-library/meshjs`)
   - Holds scheduled ADA with inline `VestingDatum { beneficiary, locker, vesting, start_time, end_time, recovery_time }`.

## 3. Validators

### 3.1 `contracts-library` Validators (Precompiled in `@contracts-library/meshjs` v0.2.0)

| Validator | Role in LintelFi |
|---|---|
| `settings_typed` | Stores authenticated global `ProtocolSettings` (`pause_protocol`, `fee_bps`, `fee_collector`, `min_fee_lovelace`). |
| `settings` | Stores each vault's M-of-N `WalletConfig { members, threshold }`. |
| `smart_wallet` | Custodies treasury funds, enforces M-of-N signatures, and requires every delegated `spenders` script to approve via `withdraw-0`. |
| `lovelace_spending_period_limit` | Stateful `withdraw-0` spender script capping cumulative net lovelace outflow per fixed `[start, end)` time bucket (`SpendingPeriodState { period, acc_spend }`). |
| `full_recipient_allow_list` | Stateless `withdraw-0` spender script requiring every non-wallet output address to appear in the approved recipient set and blocking hidden outflows. |
| `vesting` | Linear payroll and contractor retainer streaming with partial claims (`Claim`) and post-`recovery_time` employer recovery (`Cancel`). |

### 3.2 Custom Validator 1: `lintel_policy` (`on-chain/validators/lintel_policy.ak`)

A delegated `withdraw-0` staking validator (`publish` + `withdraw`) built on `contracts_library/smart_wallet/withdrawal.ak`.

- **Parameters:**
  - `wallet: Credential` — payment script credential of the guarded `smart_wallet`
  - `wallet_token_name: AssetName` — identifying NFT name of that `smart_wallet`
  - `settings_policy: PolicyId` — policy ID of global `ProtocolSettings` (`settings_typed`)
  - `settings_token_name: AssetName` — token name of global `ProtocolSettings`
- **`publish` handler:**
  - Delegates to `withdrawal.reference_publish(..., Spender, withdrawal.stateless_data_valid)`.
  - On `RegisterCredential`: requires the wallet output datum's `spenders` entry for `own_hash` to equal canonical stateless marker `0`.
  - On `UnregisterCredential`: succeeds only if `own_hash` is being removed from the wallet's `spenders` map (or re-registered in the same tx).
- **`withdraw` handler:**
  - Delegates to `withdrawal.reference_withdraw(..., Spender, rule)` so the wallet input/output stateless datum marker stays `0`.
  - Reads `LintelParams` from the global `ProtocolSettings` reference input.
  - Enforces:
    1. `!params.pause_protocol` (global kill switch).
    2. `0 <= params.fee_bps <= 1000` and `params.min_fee_lovelace >= 0`.
    3. `net_outflow = lovelace_in_wallet - lovelace_out_wallet` (summed via `sum_at_credential` across NFT-bearing wallet inputs/outputs).
    4. `required_fee = calculate_fee(net_outflow, params)`:
       - `0` when `params.fee_bps == 0` or `net_outflow <= 0`,
       - otherwise `max(ceil(net_outflow * params.fee_bps / 10_000), params.min_fee_lovelace)`.
    5. When `required_fee > 0`, the total lovelace sent to `params.fee_collector` across clean outputs (`reference_script == None`) is `>= required_fee`.

### 3.3 Custom Validator 2: `invoice_escrow` (`on-chain/validators/invoice_escrow.ak`)

A single-deployment multivalidator (`mint` + `spend`) parameterized by `(settings_policy: PolicyId, settings_token_name: AssetName)`.

- **Datum (`InvoiceDatum`):**
  ```aiken
  pub type InvoiceDatum {
    supplier: Address,
    supplier_vkh: VerificationKeyHash,
    vault_policy: PolicyId,       // #"" allows any payer; non-empty requires an input from Script(vault_policy)
    amount_lovelace: Int,         // > 0
    currency_code: ByteArray,     // e.g. "NGN", "USD", "EUR", "ADA"
    fiat_amount_minor: Int,       // >= 0
    content_hash: ByteArray,      // 32-byte digest of off-chain invoice payload
    due_posix: Int,               // > 0 (POSIX ms)
  }
  ```
- **Receipt Datum (`SettledReceipt`):**
  ```aiken
  pub type SettledReceipt {
    invoice_ref: OutputReference,
  }
  ```
- **Mint Redeemer (`InvoiceMintRedeemer`):**
  - `MintInvoice { seed_ref }`:
    - `seed_ref` MUST be spent in `tx.inputs`.
    - `expected_name = blake2b_256(serialise_data(seed_ref))`.
    - Minted entries under `policy_id` MUST be exactly `[Pair(expected_name, 1)]`.
    - Exactly one output at `Script(policy_id)` carries `(policy_id, expected_name, 1)` with `reference_script == None` and a valid inline `InvoiceDatum` (`amount_lovelace > 0`, `fiat_amount_minor >= 0`, `due_posix > 0`).
  - `BurnInvoice`:
    - Minted entries under `policy_id` MUST be non-empty and EVERY entry MUST have `quantity == -1` (supports atomic multi-invoice batch settlement/cancellation in one tx).
- **Spend Redeemer (`InvoiceSpendRedeemer`):**
  - `Settle`:
    - Reads global `ProtocolSettings` reference input; asserts `!params.pause_protocol`.
    - Own input holds exactly one token `(own_hash, invoice_name)` with quantity `1` under `own_hash`.
    - `tx.mint` burns `(own_hash, invoice_name)` with quantity `-1`.
    - If `datum.vault_policy != #""`, at least one transaction input has `payment_credential == Script(datum.vault_policy)`.
    - **Anti-double-satisfaction supplier payment:** There exists an output at `datum.supplier` with `reference_script == None`, `lovelace >= datum.amount_lovelace`, and `datum == InlineDatum(SettledReceipt { invoice_ref: own_ref })`.
    - **Anti-double-satisfaction aggregate protocol fee:** Computes `total_required_fee` as the sum of `calculate_fee(inv.amount_lovelace, params)` across ALL `Script(own_hash)` inputs whose spend redeemer is `Settle`. If `total_required_fee > 0`, the total lovelace paid to `params.fee_collector` across clean outputs is `>= total_required_fee`.
  - `Cancel`:
    - Own input's unique Invoice NFT `(own_hash, invoice_name)` is burned (`-1` in `tx.mint`).
    - Authorized if `supplier_vkh` signed `tx.extra_signatories` OR `interval.is_entirely_after(tx.validity_range, datum.due_posix)` (post-expiry cleanup).
    - Remains available while `pause_protocol == True` so suppliers can always reclaim their min-ADA lock.

## 4. Transactions

1. **Launch Protocol Settings (`settings_typed`):** Spends a one-shot seed UTxO, mints Settings NFT, locks initial `LintelParams`.
2. **Propose / Apply Protocol Settings (`settings_typed`):** Admin proposes paused/fee update; after `applyDelay` ms past proposal upper bound, applies it.
3. **Create Vault (`smart_wallet`):** Launches `WalletConfig` Settings UTxO, mints Treasury Vault NFT, and registers `lovelace_spending_period_limit`, `full_recipient_allow_list`, and `lintel_policy` stake credentials in the mint tx.
4. **Deposit to Vault (`smart_wallet`):** Adds ADA/assets to the vault UTxO while preserving `WalletDatum`.
5. **Single / Atomic Batch Payout (`smart_wallet` + `withdraw-0` policies):** Spends vault UTxO, invokes all three `withdraw-0` scripts (`lovelace_spending_period_limit`, `full_recipient_allow_list`, `lintel_policy`), advances `SpendingPeriodState`, pays 1..N approved recipients + `fee_collector`, and returns remaining funds + NFT to the vault.
6. **Create Invoice (`invoice_escrow` mint):** Consumes a wallet seed UTxO, mints one-shot Invoice NFT, locks inline `InvoiceDatum` at `invoice_escrow`.
7. **Atomic Batch Settle Invoices (`invoice_escrow` spend + burn, optionally from `smart_wallet`):** Burns 1..N Invoice NFTs in one tx, pays each supplier a distinct `SettledReceipt`-tagged output, and pays the aggregate protocol fee to `fee_collector`.
8. **Cancel Invoice (`invoice_escrow` spend + burn):** Burns Invoice NFT upon supplier signature or expiry.
9. **Create / Claim / Cancel Payroll Stream (`vesting`):** Locks ADA on a linear schedule, allows partial/full claims by the employee, and allows employer recovery after `recovery_time`.

## 5. Security Invariants

- **I1 (No unapproved recipients):** A treasury spend with any non-wallet output outside `full_recipient_allow_list` fails on-chain even when signed by the operator/owner keys.
- **I2 (No over-cap spend):** Cumulative net outflow within a `[start, end)` period cannot exceed `max_spend`; period rollovers reset `acc_spend`, and historical periods are rejected.
- **I3 (Emergency kill-switch):** While `pause_protocol == True`, both `lintel_policy` vault spends and `invoice_escrow` settlements fail on-chain.
- **I4 (Mandatory protocol fee):** Neither vault spends nor single/batch invoice settlements can omit or underpay `fee_collector` when `fee_bps > 0`.
- **I5 (Unique non-replayable invoices):** Every Invoice NFT derives its name from a spent UTxO (`blake2b_256(serialise_data(seed_ref))`) and is burned upon settlement or cancellation, preventing mint collisions and double payment.
- **I6 (Double-satisfaction immunity):** Batch-settling two invoices to the same supplier requires two distinct `SettledReceipt { invoice_ref }` outputs and pays the sum of both invoices' protocol fees.
- **I7 (Pause-safe supplier exit):** Invoice cancellation remains accessible during a protocol pause when signed by the supplier or after `due_posix`.

## 6. Design & Auditor Notes

- **Single Economic Fee Across Composed Settlement (`lintel_policy` + `invoice_escrow`):** When a single transaction spends from a guarded `smart_wallet` (`lintel_policy`) and simultaneously settles one or more `invoice_escrow` UTxOs, both validators verify `lovelace_paid_to(outputs, params.fee_collector) >= their_required_fee`. Sharing the clean `fee_collector` output ensures the payer is charged one unified protocol fee (`max(vault_fee, aggregate_invoice_fee)`) rather than double-taxing the same underlying payment twice, while multi-invoice batches still cannot underpay `aggregate_settle_fee`.
- **Delegated Cancellation Key (`InvoiceDatum.supplier_vkh`):** `supplier_vkh` is explicitly stored alongside `supplier: Address` so a supplier whose payout address is a cold multisig or script address can designate an operational key authorized to cancel an unpaid invoice before `due_posix` (reclaiming the min-ADA lock).
- **Separated Fee Collector:** Deployments use a dedicated `fee_collector` address distinct from operator/payer EOAs so transaction change outputs never satisfy protocol fee checks.
