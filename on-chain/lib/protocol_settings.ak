use aiken/collection/list
use aiken/math
use cardano/address.{Address}
use cardano/assets.{AssetName, Lovelace, PolicyId}
use cardano/transaction.{Output, Transaction}
use contracts_library/settings/utils.{get_settings_datum}

// Reads the protocol-wide LintelFi parameters from the contracts-library
// `settings_typed` UTxO passed as a reference input.
//
// `settings_typed` requires `current` to encode as a single-field record
// `Constr(0, [_])`. Wrapping `LintelParams` inside `ProtocolSettings` preserves
// that shape while letting governance update pause status, fee basis points,
// fee collector address, and minimum fee floor atomically via time-delayed
// `propose -> apply`.

/// Maximum fee allowed by the protocol (1000 bps = 10.00%).
pub const max_fee_bps: Int = 1000

/// Denominator for basis-point fee calculations (10_000 bps = 100%).
pub const bps_denominator: Int = 10_000

/// Global LintelFi protocol parameters governed via the `settings_typed` UTxO.
pub type LintelParams {
  /// Emergency pause switch: when True, vault spends and invoice settlements fail.
  pause_protocol: Bool,
  /// Protocol fee in basis points (e.g. 25 = 0.25%). 0 disables protocol fees.
  fee_bps: Int,
  /// Full Cardano address that receives protocol settlement fees.
  fee_collector: Address,
  /// Minimum fee floor (lovelace) applied whenever fee_bps > 0 and amount > 0.
  /// Keeps standalone fee outputs above Cardano's min-UTxO threshold.
  min_fee_lovelace: Int,
}

/// Single-field wrapper required by `contracts-library`'s `settings_typed`.
pub type ProtocolSettings {
  params: LintelParams,
}

/// Read the protocol parameters from the Settings reference input.
/// Fails if the reference input is missing, lacks the exact settings NFT, or
/// carries malformed data. `settings_policy` and `settings_token_name` must
/// always come from validator parameters, never from a datum or redeemer.
pub fn read(
  tx: Transaction,
  settings_policy: PolicyId,
  settings_token_name: AssetName,
) -> LintelParams {
  let datum = get_settings_datum(tx, settings_policy, settings_token_name)
  expect settings: ProtocolSettings = datum.current
  settings.params
}

/// Sanity bounds for protocol fee parameters.
pub fn params_valid(params: LintelParams) -> Bool {
  and {
    params.fee_bps >= 0,
    params.fee_bps <= max_fee_bps,
    params.min_fee_lovelace >= 0,
  }
}

/// Calculate the required protocol fee (lovelace) for a given lovelace volume.
/// Uses ceiling division so tiny volumes do not round down to zero, floored to
/// `params.min_fee_lovelace` whenever `params.fee_bps > 0 && amount > 0`.
pub fn calculate_fee(amount: Lovelace, params: LintelParams) -> Lovelace {
  if params.fee_bps <= 0 || amount <= 0 {
    0
  } else {
    let proportional =
      ( amount * params.fee_bps + bps_denominator - 1 ) / bps_denominator
    math.max(proportional, params.min_fee_lovelace)
  }
}

/// Total lovelace paid to `recipient` across clean outputs (no attached
/// reference script that could bloat the recipient's UTxO).
pub fn lovelace_paid_to(outputs: List<Output>, recipient: Address) -> Lovelace {
  list.foldl(
    outputs,
    0,
    fn(output, acc) {
      if output.address == recipient && output.reference_script == None {
        acc + assets.lovelace_of(output.value)
      } else {
        acc
      }
    },
  )
}

// --------------------------------- TESTS --------------------------------------

fn sample_collector() -> Address {
  address.from_verification_key(
    #"22222222222222222222222222222222222222222222222222222222",
  )
}

test fee_zero_when_bps_zero() {
  let p =
    LintelParams {
      pause_protocol: False,
      fee_bps: 0,
      fee_collector: sample_collector(),
      min_fee_lovelace: 1_000_000,
    }
  calculate_fee(500_000_000, p) == 0
}

test fee_uses_min_floor_for_small_amount() {
  let p =
    LintelParams {
      pause_protocol: False,
      fee_bps: 25,
      fee_collector: sample_collector(),
      min_fee_lovelace: 1_000_000,
    }
  // 0.25% of 10 ADA = 0.025 ADA -> floored to 1 ADA
  calculate_fee(10_000_000, p) == 1_000_000
}

test fee_scales_proportionally_above_floor() {
  let p =
    LintelParams {
      pause_protocol: False,
      fee_bps: 25,
      fee_collector: sample_collector(),
      min_fee_lovelace: 1_000_000,
    }
  // 0.25% of 1,000 ADA = 2.5 ADA = 2_500_000 lovelace
  calculate_fee(1_000_000_000, p) == 2_500_000
}

test fee_rounds_up_ceiling() {
  let p =
    LintelParams {
      pause_protocol: False,
      fee_bps: 25,
      fee_collector: sample_collector(),
      min_fee_lovelace: 0,
    }
  // 1 lovelace * 25 / 10000 -> ceiling = 1
  calculate_fee(1, p) == 1
}

test params_reject_excessive_bps() {
  let p =
    LintelParams {
      pause_protocol: False,
      fee_bps: 1001,
      fee_collector: sample_collector(),
      min_fee_lovelace: 1_000_000,
    }
  !params_valid(p)
}
