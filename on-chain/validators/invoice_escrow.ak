use aiken/builtin
use aiken/collection/dict
use aiken/collection/list
use aiken/collection/pairs
use aiken/crypto.{VerificationKeyHash, blake2b_256}
use aiken/interval
use cardano/address.{Address, Script}
use cardano/assets.{AssetName, PolicyId, add, from_asset, from_lovelace, merge}
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Spend, Transaction,
  find_input, placeholder,
}
use helpers.{
  default_params, mock_input, mock_output_reference, test_attacker_vkh,
  test_collector_address, test_escrow_address, test_escrow_hash,
  test_settings_policy, test_settings_token_name, test_supplier_address,
  test_supplier_vkh, test_wallet_address, test_wallet_hash, with_settings,
}
use protocol_settings.{LintelParams, calculate_fee, lovelace_paid_to, params_valid}

// LintelFi Invoice Escrow — single-deployment one-shot Invoice NFT minting
// policy and atomic batch-settlement spending validator.
//
// Each invoice mints a unique NFT whose asset name is
// `blake2b_256(serialise_data(seed_ref))` while consuming `seed_ref`, locking
// an inline `InvoiceDatum` at the escrow script address.
//
// Settling burns the invoice NFT (making double payment impossible), enforces
// `!pause_protocol` from the global `ProtocolSettings` reference input, tags
// each supplier payout output with `SettledReceipt { invoice_ref: own_ref }`
// (eliminating double-satisfaction across multi-invoice batches), and verifies
// the aggregate protocol fee across all settled invoices in the transaction.

/// On-chain representation of a verifiable supplier invoice.
pub type InvoiceDatum {
  /// Full Cardano address of the supplier paid on settlement.
  supplier: Address,
  /// Payment key hash authorized to cancel the invoice before expiry.
  supplier_vkh: VerificationKeyHash,
  /// Optional treasury vault policy ID. Empty (#"") allows any payer; non-empty
  /// requires an input from `Script(vault_policy)` in the settlement tx.
  vault_policy: PolicyId,
  /// Exact lovelace owed to the supplier.
  amount_lovelace: Int,
  /// ISO currency reference tag (e.g. "NGN", "USD", "EUR", "ADA").
  currency_code: ByteArray,
  /// Fiat reference amount in minor units (kobo / cents) recorded at issuance.
  fiat_amount_minor: Int,
  /// Digest of the off-chain invoice metadata / line items.
  content_hash: ByteArray,
  /// POSIX ms deadline after which anyone may cancel an unpaid invoice.
  due_posix: Int,
}

/// Inline datum attached to the supplier's payout output on settlement.
/// Binding each payout to `own_ref` prevents two invoices in the same batch
/// transaction from being satisfied by a single shared output.
pub type SettledReceipt {
  invoice_ref: OutputReference,
}

pub type InvoiceMintRedeemer {
  MintInvoice { seed_ref: OutputReference }
  BurnInvoice
}

pub type InvoiceSpendRedeemer {
  Settle
  Cancel
}

/// Derive a globally unique Invoice NFT asset name from a consumed UTxO.
/// Mirrors `nftNameFromRef` in `@contracts-library/meshjs` (`resolveDataHash`).
pub fn invoice_token_name(seed_ref: OutputReference) -> AssetName {
  blake2b_256(builtin.serialise_data(seed_ref))
}

fn invoice_datum_valid(datum: InvoiceDatum) -> Bool {
  and {
    datum.amount_lovelace > 0,
    datum.fiat_amount_minor >= 0,
    datum.due_posix > 0,
  }
}

/// Extract the unique NFT asset name held in `output` under `policy_id`.
fn own_invoice_nft(output: Output, policy_id: PolicyId) -> AssetName {
  expect [Pair(name, 1)] =
    output.value
      |> assets.tokens(policy_id)
      |> dict.to_pairs()
  name
}

/// Sum the required protocol fee across every `Script(own_hash)` input in `tx`
/// whose spend redeemer is `Settle`. Ensures multi-invoice batch transactions
/// pay the sum of all settled invoices' fees rather than reusing a single fee.
fn aggregate_settle_fee(
  tx: Transaction,
  own_hash: PolicyId,
  params: LintelParams,
) -> Int {
  let settle_data: Data = Settle
  list.foldl(
    tx.inputs,
    0,
    fn(inp, acc) {
      if inp.output.address.payment_credential == Script(own_hash) {
        expect Some(rdmr_data) =
          pairs.get_first(tx.redeemers, Spend(inp.output_reference))
        if rdmr_data == settle_data {
          expect InlineDatum(raw) = inp.output.datum
          expect inv: InvoiceDatum = raw
          acc + calculate_fee(inv.amount_lovelace, params)
        } else {
          acc
        }
      } else {
        acc
      }
    },
  )
}

validator invoice_escrow(
  settings_policy: PolicyId,
  settings_token_name: AssetName,
) {
  mint(rdmr: InvoiceMintRedeemer, policy_id: PolicyId, tx: Transaction) {
    let minted =
      tx.mint
        |> assets.tokens(policy_id)
        |> dict.to_pairs()
    when rdmr is {
      MintInvoice { seed_ref } -> {
        let expected_name = invoice_token_name(seed_ref)
        let seed_spent =
          list.any(tx.inputs, fn(i) { i.output_reference == seed_ref })
        expect [Pair(asset_name, amount)] = minted
        let escrow_outputs =
          list.filter(
            tx.outputs,
            fn(out) {
              out.address.payment_credential == Script(policy_id) && assets.quantity_of(
                out.value,
                policy_id,
                expected_name,
              ) == 1
            },
          )
        expect [escrow_out] = escrow_outputs
        expect InlineDatum(raw_datum) = escrow_out.datum
        expect datum: InvoiceDatum = raw_datum
        and {
          seed_spent,
          asset_name == expected_name,
          amount == 1,
          escrow_out.reference_script == None,
          invoice_datum_valid(datum),
        }
      }
      BurnInvoice ->
        !list.is_empty(minted) && list.all(
          minted,
          fn(pair) { pair.2nd == -1 },
        )
    }
  }

  spend(
    datum_opt: Option<InvoiceDatum>,
    rdmr: InvoiceSpendRedeemer,
    own_ref: OutputReference,
    tx: Transaction,
  ) {
    expect Some(datum) = datum_opt
    expect Some(own_input) = find_input(tx.inputs, own_ref)
    expect Script(own_hash) = own_input.output.address.payment_credential
    let invoice_name = own_invoice_nft(own_input.output, own_hash)
    let nft_burned =
      assets.quantity_of(tx.mint, own_hash, invoice_name) == -1
    when rdmr is {
      Settle -> {
        let params =
          protocol_settings.read(tx, settings_policy, settings_token_name)
        let expected_receipt: Data = SettledReceipt { invoice_ref: own_ref }
        let supplier_paid =
          list.any(
            tx.outputs,
            fn(out) {
              and {
                out.address == datum.supplier,
                out.reference_script == None,
                assets.lovelace_of(out.value) >= datum.amount_lovelace,
                out.datum == InlineDatum(expected_receipt),
              }
            },
          )
        let vault_ok =
          datum.vault_policy == #"" || list.any(
            tx.inputs,
            fn(inp) {
              inp.output.address.payment_credential == Script(
                datum.vault_policy,
              )
            },
          )
        let total_required_fee = aggregate_settle_fee(tx, own_hash, params)
        let fee_satisfied =
          total_required_fee == 0 || lovelace_paid_to(
            tx.outputs,
            params.fee_collector,
          ) >= total_required_fee
        and {
          !params.pause_protocol,
          params_valid(params),
          invoice_datum_valid(datum),
          nft_burned,
          vault_ok,
          supplier_paid,
          fee_satisfied,
        }
      }
      Cancel -> {
        let signed_by_supplier =
          list.has(tx.extra_signatories, datum.supplier_vkh)
        let expired = interval.is_entirely_after(tx.validity_range, datum.due_posix)
        nft_burned && (signed_by_supplier || expired)
      }
    }
  }

  else(_) {
    fail
  }
}

// --------------------------------- TESTS --------------------------------------

fn sample_invoice(amount_lovelace: Int, vault_policy: PolicyId) -> InvoiceDatum {
  InvoiceDatum {
    supplier: test_supplier_address(),
    supplier_vkh: test_supplier_vkh,
    vault_policy,
    amount_lovelace,
    currency_code: "NGN",
    fiat_amount_minor: 15_000_000,
    content_hash: #"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    due_posix: 1_800_000_000_000,
  }
}

fn escrow_input(
  ref: OutputReference,
  nft_name: AssetName,
  datum: InvoiceDatum,
) -> Input {
  Input {
    output_reference: ref,
    output: Output {
      address: test_escrow_address(),
      value: from_lovelace(2_000_000) |> add(test_escrow_hash, nft_name, 1),
      datum: InlineDatum(datum),
      reference_script: None,
    },
  }
}

fn receipt_output(ref: OutputReference, lovelace: Int) -> Output {
  let receipt: Data = SettledReceipt { invoice_ref: ref }
  Output {
    address: test_supplier_address(),
    value: from_lovelace(lovelace),
    datum: InlineDatum(receipt),
    reference_script: None,
  }
}

fn fee_output(lovelace: Int) -> Output {
  Output {
    address: test_collector_address(),
    value: from_lovelace(lovelace),
    datum: NoDatum,
    reference_script: None,
  }
}

test invoice_token_name_matches_meshjs() {
  // Verified against MeshJS `resolveDataHash(mConStr0(["00".repeat(32), 0]))`
  invoice_token_name(mock_output_reference(0)) == #"a2e5e227858e84f1a8f9b0c1246e6cbc9336d707d43ba43d0e1cb7c51c45f4c9"
}

test invoice_mint_succeeds() {
  let seed = mock_output_reference(0)
  let name = invoice_token_name(seed)
  let datum = sample_invoice(25_000_000, #"")
  let tx =
    Transaction {
      ..placeholder,
      inputs: [mock_input(seed)],
      outputs: [
        Output {
          address: test_escrow_address(),
          value: from_lovelace(2_000_000) |> add(test_escrow_hash, name, 1),
          datum: InlineDatum(datum),
          reference_script: None,
        },
      ],
      mint: from_asset(test_escrow_hash, name, 1),
    }
  invoice_escrow.mint(
    test_settings_policy,
    test_settings_token_name,
    MintInvoice { seed_ref: seed },
    test_escrow_hash,
    tx,
  )
}

test invoice_mint_rejects_unspent_seed() {
  let seed = mock_output_reference(0)
  let name = invoice_token_name(seed)
  let datum = sample_invoice(25_000_000, #"")
  let tx =
    Transaction {
      ..placeholder,
      inputs: [mock_input(mock_output_reference(1))],
      outputs: [
        Output {
          address: test_escrow_address(),
          value: from_lovelace(2_000_000) |> add(test_escrow_hash, name, 1),
          datum: InlineDatum(datum),
          reference_script: None,
        },
      ],
      mint: from_asset(test_escrow_hash, name, 1),
    }
  !invoice_escrow.mint(
    test_settings_policy,
    test_settings_token_name,
    MintInvoice { seed_ref: seed },
    test_escrow_hash,
    tx,
  )
}

test invoice_mint_rejects_overmint() {
  let seed = mock_output_reference(0)
  let name = invoice_token_name(seed)
  let datum = sample_invoice(25_000_000, #"")
  let tx =
    Transaction {
      ..placeholder,
      inputs: [mock_input(seed)],
      outputs: [
        Output {
          address: test_escrow_address(),
          value: from_lovelace(2_000_000) |> add(test_escrow_hash, name, 1),
          datum: InlineDatum(datum),
          reference_script: None,
        },
      ],
      mint: from_asset(test_escrow_hash, name, 2),
    }
  !invoice_escrow.mint(
    test_settings_policy,
    test_settings_token_name,
    MintInvoice { seed_ref: seed },
    test_escrow_hash,
    tx,
  )
}

test invoice_settle_single_succeeds() {
  let ref = mock_output_reference(1)
  let nft = invoice_token_name(mock_output_reference(0))
  let datum = sample_invoice(50_000_000, #"")
  let settle_data: Data = Settle
  let tx =
    Transaction {
      ..placeholder,
      inputs: [escrow_input(ref, nft, datum)],
      outputs: [receipt_output(ref, 50_000_000), fee_output(1_000_000)],
      mint: from_asset(test_escrow_hash, nft, -1),
      redeemers: [Pair(Spend(ref), settle_data)],
    }
      |> with_settings(default_params(False))
  invoice_escrow.mint(
    test_settings_policy,
    test_settings_token_name,
    BurnInvoice,
    test_escrow_hash,
    tx,
  ) && invoice_escrow.spend(
    test_settings_policy,
    test_settings_token_name,
    Some(datum),
    Settle,
    ref,
    tx,
  )
}

test invoice_batch_settle_two_invoices_succeeds() {
  let ref1 = mock_output_reference(1)
  let ref2 = mock_output_reference(2)
  let nft1 = invoice_token_name(mock_output_reference(10))
  let nft2 = invoice_token_name(mock_output_reference(11))
  let d1 = sample_invoice(40_000_000, #"")
  let d2 = sample_invoice(60_000_000, #"")
  let settle_data: Data = Settle
  // Aggregate fee = 1 ADA + 1 ADA = 2 ADA
  let tx =
    Transaction {
      ..placeholder,
      inputs: [escrow_input(ref1, nft1, d1), escrow_input(ref2, nft2, d2)],
      outputs: [
        receipt_output(ref1, 40_000_000),
        receipt_output(ref2, 60_000_000),
        fee_output(2_000_000),
      ],
      mint: from_asset(test_escrow_hash, nft1, -1)
        |> merge(from_asset(test_escrow_hash, nft2, -1)),
      redeemers: [
        Pair(Spend(ref1), settle_data),
        Pair(Spend(ref2), settle_data),
      ],
    }
      |> with_settings(default_params(False))
  and {
    invoice_escrow.mint(
      test_settings_policy,
      test_settings_token_name,
      BurnInvoice,
      test_escrow_hash,
      tx,
    ),
    invoice_escrow.spend(
      test_settings_policy,
      test_settings_token_name,
      Some(d1),
      Settle,
      ref1,
      tx,
    ),
    invoice_escrow.spend(
      test_settings_policy,
      test_settings_token_name,
      Some(d2),
      Settle,
      ref2,
      tx,
    ),
  }
}

test invoice_batch_rejects_double_satisfaction_shared_output() {
  // Attacker tries to pay two 50 ADA invoices to the same supplier using ONE 50 ADA output
  let ref1 = mock_output_reference(1)
  let ref2 = mock_output_reference(2)
  let nft1 = invoice_token_name(mock_output_reference(10))
  let nft2 = invoice_token_name(mock_output_reference(11))
  let d1 = sample_invoice(50_000_000, #"")
  let d2 = sample_invoice(50_000_000, #"")
  let settle_data: Data = Settle
  let tx =
    Transaction {
      ..placeholder,
      inputs: [escrow_input(ref1, nft1, d1), escrow_input(ref2, nft2, d2)],
      outputs: [receipt_output(ref1, 50_000_000), fee_output(2_000_000)],
      mint: from_asset(test_escrow_hash, nft1, -1)
        |> merge(from_asset(test_escrow_hash, nft2, -1)),
      redeemers: [
        Pair(Spend(ref1), settle_data),
        Pair(Spend(ref2), settle_data),
      ],
    }
      |> with_settings(default_params(False))
  // Invoice 2 MUST reject because no output carries SettledReceipt { invoice_ref: ref2 }
  !invoice_escrow.spend(
    test_settings_policy,
    test_settings_token_name,
    Some(d2),
    Settle,
    ref2,
    tx,
  )
}

test invoice_batch_rejects_fee_double_satisfaction() {
  // Attacker settles two invoices (1 ADA fee each) but pays only 1 ADA fee total
  let ref1 = mock_output_reference(1)
  let ref2 = mock_output_reference(2)
  let nft1 = invoice_token_name(mock_output_reference(10))
  let nft2 = invoice_token_name(mock_output_reference(11))
  let d1 = sample_invoice(40_000_000, #"")
  let d2 = sample_invoice(60_000_000, #"")
  let settle_data: Data = Settle
  let tx =
    Transaction {
      ..placeholder,
      inputs: [escrow_input(ref1, nft1, d1), escrow_input(ref2, nft2, d2)],
      outputs: [
        receipt_output(ref1, 40_000_000),
        receipt_output(ref2, 60_000_000),
        fee_output(1_000_000),
      ],
      mint: from_asset(test_escrow_hash, nft1, -1)
        |> merge(from_asset(test_escrow_hash, nft2, -1)),
      redeemers: [
        Pair(Spend(ref1), settle_data),
        Pair(Spend(ref2), settle_data),
      ],
    }
      |> with_settings(default_params(False))
  !invoice_escrow.spend(
    test_settings_policy,
    test_settings_token_name,
    Some(d1),
    Settle,
    ref1,
    tx,
  )
}

test invoice_settle_rejects_paused_protocol() {
  let ref = mock_output_reference(1)
  let nft = invoice_token_name(mock_output_reference(0))
  let datum = sample_invoice(50_000_000, #"")
  let settle_data: Data = Settle
  let tx =
    Transaction {
      ..placeholder,
      inputs: [escrow_input(ref, nft, datum)],
      outputs: [receipt_output(ref, 50_000_000), fee_output(1_000_000)],
      mint: from_asset(test_escrow_hash, nft, -1),
      redeemers: [Pair(Spend(ref), settle_data)],
    }
      |> with_settings(default_params(True))
  !invoice_escrow.spend(
    test_settings_policy,
    test_settings_token_name,
    Some(datum),
    Settle,
    ref,
    tx,
  )
}

test invoice_settle_enforces_vault_scoping() {
  let ref = mock_output_reference(1)
  let nft = invoice_token_name(mock_output_reference(0))
  let datum = sample_invoice(50_000_000, test_wallet_hash)
  let settle_data: Data = Settle
  let tx_without_vault =
    Transaction {
      ..placeholder,
      inputs: [escrow_input(ref, nft, datum)],
      outputs: [receipt_output(ref, 50_000_000), fee_output(1_000_000)],
      mint: from_asset(test_escrow_hash, nft, -1),
      redeemers: [Pair(Spend(ref), settle_data)],
    }
      |> with_settings(default_params(False))
  let vault_input =
    Input {
      output_reference: mock_output_reference(5),
      output: Output {
        address: test_wallet_address(),
        value: from_lovelace(100_000_000),
        datum: NoDatum,
        reference_script: None,
      },
    }
  let tx_with_vault =
    Transaction {
      ..tx_without_vault,
      inputs: [escrow_input(ref, nft, datum), vault_input],
    }
  !invoice_escrow.spend(
    test_settings_policy,
    test_settings_token_name,
    Some(datum),
    Settle,
    ref,
    tx_without_vault,
  ) && invoice_escrow.spend(
    test_settings_policy,
    test_settings_token_name,
    Some(datum),
    Settle,
    ref,
    tx_with_vault,
  )
}

test invoice_cancel_by_supplier_succeeds_even_when_paused() {
  let ref = mock_output_reference(1)
  let nft = invoice_token_name(mock_output_reference(0))
  let datum = sample_invoice(50_000_000, #"")
  let tx =
    Transaction {
      ..placeholder,
      inputs: [escrow_input(ref, nft, datum)],
      mint: from_asset(test_escrow_hash, nft, -1),
      extra_signatories: [test_supplier_vkh],
    }
      |> with_settings(default_params(True))
  invoice_escrow.spend(
    test_settings_policy,
    test_settings_token_name,
    Some(datum),
    Cancel,
    ref,
    tx,
  )
}

test invoice_cancel_after_due_posix_succeeds() {
  let ref = mock_output_reference(1)
  let nft = invoice_token_name(mock_output_reference(0))
  let datum = sample_invoice(50_000_000, #"")
  let tx =
    Transaction {
      ..placeholder,
      inputs: [escrow_input(ref, nft, datum)],
      mint: from_asset(test_escrow_hash, nft, -1),
      validity_range: interval.after(datum.due_posix + 1),
    }
  invoice_escrow.spend(
    test_settings_policy,
    test_settings_token_name,
    Some(datum),
    Cancel,
    ref,
    tx,
  )
}

test invoice_cancel_rejects_unauthorized_before_due() {
  let ref = mock_output_reference(1)
  let nft = invoice_token_name(mock_output_reference(0))
  let datum = sample_invoice(50_000_000, #"")
  let tx =
    Transaction {
      ..placeholder,
      inputs: [escrow_input(ref, nft, datum)],
      mint: from_asset(test_escrow_hash, nft, -1),
      extra_signatories: [test_attacker_vkh],
      validity_range: interval.before(datum.due_posix - 1),
    }
  !invoice_escrow.spend(
    test_settings_policy,
    test_settings_token_name,
    Some(datum),
    Cancel,
    ref,
    tx,
  )
}
