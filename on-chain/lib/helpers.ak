use cardano/address.{Address, Credential, Script}
use cardano/assets.{add, from_lovelace, zero}
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Transaction,
}
use contracts_library/settings/types.{SettingsDatum}
use protocol_settings.{LintelParams, ProtocolSettings}

pub const test_settings_policy =
  #"11111111111111111111111111111111111111111111111111111111"

pub const test_settings_token_name = "settings"

pub const test_wallet_hash =
  #"33333333333333333333333333333333333333333333333333333333"

pub const test_wallet_token_name = "treasury"

pub const test_policy_script_hash =
  #"44444444444444444444444444444444444444444444444444444444"

pub const test_escrow_hash =
  #"55555555555555555555555555555555555555555555555555555555"

pub const test_supplier_vkh =
  #"66666666666666666666666666666666666666666666666666666666"

pub const test_attacker_vkh =
  #"77777777777777777777777777777777777777777777777777777777"

pub const test_collector_vkh =
  #"22222222222222222222222222222222222222222222222222222222"

pub fn test_wallet_cred() -> Credential {
  Script(test_wallet_hash)
}

pub fn test_wallet_address() -> Address {
  address.from_script(test_wallet_hash)
}

pub fn test_escrow_address() -> Address {
  address.from_script(test_escrow_hash)
}

pub fn test_collector_address() -> Address {
  address.from_verification_key(test_collector_vkh)
}

pub fn test_supplier_address() -> Address {
  address.from_verification_key(test_supplier_vkh)
}

pub fn test_attacker_address() -> Address {
  address.from_verification_key(test_attacker_vkh)
}

pub fn default_params(pause_protocol: Bool) -> LintelParams {
  LintelParams {
    pause_protocol,
    fee_bps: 25,
    fee_collector: test_collector_address(),
    min_fee_lovelace: 1_000_000,
  }
}

pub fn mock_output_reference(index: Int) -> OutputReference {
  OutputReference {
    transaction_id: #"0000000000000000000000000000000000000000000000000000000000000000",
    output_index: index,
  }
}

pub fn mock_input(output_reference: OutputReference) -> Input {
  Input {
    output_reference,
    output: Output {
      address: address.from_verification_key(
        #"00000000000000000000000000000000000000000000000000000000",
      ),
      value: zero,
      datum: NoDatum,
      reference_script: None,
    },
  }
}

pub fn mock_settings_input(params: LintelParams) -> Input {
  let current: Data = ProtocolSettings { params }
  Input {
    output_reference: mock_output_reference(99),
    output: Output {
      address: address.from_script(test_settings_policy),
      value: from_lovelace(2_000_000)
        |> add(test_settings_policy, test_settings_token_name, 1),
      datum: InlineDatum(SettingsDatum { current, next: None, next_apply: None }),
      reference_script: None,
    },
  }
}

pub fn with_settings(tx: Transaction, params: LintelParams) -> Transaction {
  Transaction { ..tx, reference_inputs: [mock_settings_input(params)] }
}
