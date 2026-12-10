use aiken/collection/list
use cardano/address.{Credential, Script}
use cardano/assets.{AssetName, Lovelace, PolicyId, add, from_lovelace}
use cardano/certificate.{Certificate, RegisterCredential, UnregisterCredential}
use cardano/transaction.{InlineDatum, Input, NoDatum, Output, Transaction, placeholder}
use contracts_library/smart_wallet/checks.{sum_at_credential}
use contracts_library/smart_wallet/types.{WalletDatum}
use contracts_library/smart_wallet/withdrawal.{Spender}
use helpers.{
  default_params, mock_output_reference, test_collector_address,
  test_policy_script_hash, test_settings_policy, test_settings_token_name,
  test_supplier_address, test_wallet_address, test_wallet_cred, test_wallet_hash,
  test_wallet_token_name, with_settings,
}
use protocol_settings.{LintelParams, calculate_fee, lovelace_paid_to, params_valid}

// LintelFi Protocol Policy — delegated `withdraw-0` staking validator for
// `contracts-library` `smart_wallet` treasuries.
//
// Plugs directly into a company/DAO vault's `spenders` map alongside
// `lovelace_spending_period_limit` and `full_recipient_allow_list`.
// Every vault spend MUST invoke this script via withdraw-0, enforcing:
//   1. Global emergency pause flag from the `settings_typed` reference input.
//   2. Mandatory protocol fee paid to `params.fee_collector` proportional to
//      the vault's net lovelace outflow (`wallet_in - wallet_out`).
//   3. Clean stake-credential registration and unregistration lifecycle via
//      `contracts_library/smart_wallet/withdrawal`.

fn net_outflow(
  tx: Transaction,
  wallet: Credential,
  wallet_token_name: AssetName,
) -> Lovelace {
  let wallet_in =
    sum_at_credential(
      list.map(tx.inputs, fn(input) { input.output }),
      wallet,
      wallet_token_name,
    )
  let wallet_out = sum_at_credential(tx.outputs, wallet, wallet_token_name)
  assets.lovelace_of(wallet_in) - assets.lovelace_of(wallet_out)
}

validator lintel_policy(
  wallet: Credential,
  wallet_token_name: AssetName,
  settings_policy: PolicyId,
  settings_token_name: AssetName,
) {
  publish(_redeemer: Data, certificate: Certificate, tx: Transaction) {
    withdrawal.reference_publish(
      certificate,
      tx,
      wallet,
      wallet_token_name,
      Spender,
      withdrawal.stateless_data_valid,
    )
  }

  withdraw(_redeemer: Data, account: Credential, tx: Transaction) {
    expect Script(own_hash) = account
    withdrawal.reference_withdraw(
      tx,
      wallet,
      wallet_token_name,
      own_hash,
      Spender,
      fn(self) {
        let params =
          protocol_settings.read(self, settings_policy, settings_token_name)
        let outflow = net_outflow(self, wallet, wallet_token_name)
        let required_fee = calculate_fee(outflow, params)
        let fee_satisfied =
          required_fee == 0 || lovelace_paid_to(
            self.outputs,
            params.fee_collector,
          ) >= required_fee
        and {
          !params.pause_protocol,
          params_valid(params),
          outflow >= 0,
          fee_satisfied,
        }
      },
    )
  }

  else(_) {
    fail
  }
}

// --------------------------------- TESTS --------------------------------------

fn wallet_output(lovelace: Int, spenders: Pairs<ByteArray, Data>) -> Output {
  Output {
    address: test_wallet_address(),
    value: from_lovelace(lovelace)
      |> add(test_wallet_hash, test_wallet_token_name, 1),
    datum: InlineDatum(WalletDatum { spenders, depositors: [] }),
    reference_script: None,
  }
}

fn spend_tx(
  in_lovelace: Int,
  out_lovelace: Int,
  payout_lovelace: Int,
  fee_lovelace: Int,
  params: LintelParams,
) -> Transaction {
  let zero_data: Data = 0
  let spenders = [Pair(test_policy_script_hash, zero_data)]
  let wallet_in =
    Input {
      output_reference: mock_output_reference(0),
      output: wallet_output(in_lovelace, spenders),
    }
  let base_outputs =
    [
      wallet_output(out_lovelace, spenders),
      Output {
        address: test_supplier_address(),
        value: from_lovelace(payout_lovelace),
        datum: NoDatum,
        reference_script: None,
      },
    ]
  let outputs =
    if fee_lovelace > 0 {
      list.concat(
        base_outputs,
        [
          Output {
            address: test_collector_address(),
            value: from_lovelace(fee_lovelace),
            datum: NoDatum,
            reference_script: None,
          },
        ],
      )
    } else {
      base_outputs
    }
  Transaction { ..placeholder, inputs: [wallet_in], outputs }
    |> with_settings(params)
}

fn run_withdraw(tx: Transaction) -> Bool {
  lintel_policy.withdraw(
    test_wallet_cred(),
    test_wallet_token_name,
    test_settings_policy,
    test_settings_token_name,
    0,
    Script(test_policy_script_hash),
    tx,
  )
}

test policy_publish_register_succeeds() {
  let zero_data: Data = 0
  let tx =
    Transaction {
      ..placeholder,
      outputs: [wallet_output(5_000_000, [Pair(test_policy_script_hash, zero_data)])],
    }
  let cert =
    RegisterCredential {
      credential: Script(test_policy_script_hash),
      deposit: Never,
    }
  lintel_policy.publish(
    test_wallet_cred(),
    test_wallet_token_name,
    test_settings_policy,
    test_settings_token_name,
    0,
    cert,
    tx,
  )
}

test policy_publish_register_rejects_bad_data() {
  let bad_data: Data = 42
  let tx =
    Transaction {
      ..placeholder,
      outputs: [wallet_output(5_000_000, [Pair(test_policy_script_hash, bad_data)])],
    }
  let cert =
    RegisterCredential {
      credential: Script(test_policy_script_hash),
      deposit: Never,
    }
  !lintel_policy.publish(
    test_wallet_cred(),
    test_wallet_token_name,
    test_settings_policy,
    test_settings_token_name,
    0,
    cert,
    tx,
  )
}

test policy_publish_unregister_succeeds_when_removed() {
  let zero_data: Data = 0
  let tx =
    Transaction {
      ..placeholder,
      inputs: [
        Input {
          output_reference: mock_output_reference(0),
          output: wallet_output(
            5_000_000,
            [Pair(test_policy_script_hash, zero_data)],
          ),
        },
      ],
      outputs: [wallet_output(5_000_000, [])],
    }
  let cert =
    UnregisterCredential {
      credential: Script(test_policy_script_hash),
      refund: Never,
    }
  lintel_policy.publish(
    test_wallet_cred(),
    test_wallet_token_name,
    test_settings_policy,
    test_settings_token_name,
    0,
    cert,
    tx,
  )
}

test policy_publish_unregister_fails_while_still_listed() {
  let zero_data: Data = 0
  let listed = [Pair(test_policy_script_hash, zero_data)]
  let tx =
    Transaction {
      ..placeholder,
      inputs: [
        Input {
          output_reference: mock_output_reference(0),
          output: wallet_output(5_000_000, listed),
        },
      ],
      outputs: [wallet_output(5_000_000, listed)],
    }
  let cert =
    UnregisterCredential {
      credential: Script(test_policy_script_hash),
      refund: Never,
    }
  !lintel_policy.publish(
    test_wallet_cred(),
    test_wallet_token_name,
    test_settings_policy,
    test_settings_token_name,
    0,
    cert,
    tx,
  )
}

test policy_withdraw_succeeds_with_min_fee() {
  // 50 ADA outflow -> 0.25% = 0.125 ADA -> min floor 1 ADA paid to fee collector
  let tx =
    spend_tx(100_000_000, 50_000_000, 49_000_000, 1_000_000, default_params(False))
  run_withdraw(tx)
}

test policy_withdraw_succeeds_with_proportional_fee() {
  // 1,000 ADA outflow -> 0.25% = 2.5 ADA = 2_500_000 lovelace
  let tx =
    spend_tx(
      2_000_000_000,
      1_000_000_000,
      997_500_000,
      2_500_000,
      default_params(False),
    )
  run_withdraw(tx)
}

test policy_withdraw_succeeds_when_fee_bps_zero() {
  let zero_fee =
    LintelParams { ..default_params(False), fee_bps: 0, min_fee_lovelace: 0 }
  let tx = spend_tx(100_000_000, 50_000_000, 50_000_000, 0, zero_fee)
  run_withdraw(tx)
}

test policy_withdraw_rejects_paused_protocol() {
  let tx =
    spend_tx(100_000_000, 50_000_000, 49_000_000, 1_000_000, default_params(True))
  !run_withdraw(tx)
}

test policy_withdraw_rejects_missing_fee() {
  let tx = spend_tx(100_000_000, 50_000_000, 50_000_000, 0, default_params(False))
  !run_withdraw(tx)
}

test policy_withdraw_rejects_underpaid_proportional_fee() {
  // 1,000 ADA outflow requires 2.5 ADA, only 2.0 ADA paid -> rejected
  let tx =
    spend_tx(
      2_000_000_000,
      1_000_000_000,
      998_000_000,
      2_000_000,
      default_params(False),
    )
  !run_withdraw(tx)
}

test policy_withdraw_fails_without_settings_reference() fail {
  let tx =
    spend_tx(100_000_000, 50_000_000, 49_000_000, 1_000_000, default_params(False))
  let tx_no_ref = Transaction { ..tx, reference_inputs: [] }
  run_withdraw(tx_no_ref)
}
