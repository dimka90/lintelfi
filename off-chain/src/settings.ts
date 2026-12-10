import {
  type BuiltTx,
  type Data,
  deserializeAddress,
  deserializeDatum,
  type IFetcher,
  type ISubmitter,
  mConStr0,
  mConStr1,
  networkConfig,
  type NetworkInput,
  resolveScriptHash,
  serializeAddressObj,
  toMeshUtxo,
  TxBuilder,
  type TxWallet,
  type UTxO,
} from "@meshsdk/core";
import {
  addressToData,
  applyParts,
  launchParts,
  proposalTiming,
  proposeParts,
  SETTINGS_TOKEN_NAME,
  type SettingsDatum,
  type SettingsParams,
  settingsScriptAddress,
  settingsTypedScript,
} from "@contracts-library/meshjs";

// Browser-safe off-chain bindings for LintelFi's global ProtocolSettings UTxO
// (`settings_typed` from `@contracts-library/meshjs`).
//
// On-chain layout (on-chain/lib/protocol_settings.ak):
//   LintelParams     = Constr 0 [pause_protocol: Bool, fee_bps: Int, fee_collector: Address, min_fee_lovelace: Int]
//   ProtocolSettings = Constr 0 [params: LintelParams]

export const MAX_FEE_BPS = 1000;
export const BPS_DENOMINATOR = 10_000n;

/** Default validity window for propose txs on public networks (180 s). */
export const PROPOSE_TTL_MS = 180_000;

/** Provider interface shared across MeshJS providers (Blockfrost, Yaci, Koios). */
export type LintelProvider = IFetcher & ISubmitter;

/** Reference to a deployed Settings UTxO (NFT policy + name + script address). */
export type SettingsRef = {
  policyId: string;
  tokenName: string;
  address: string;
};

/** Global LintelFi protocol parameters stored inside `ProtocolSettings.params`. */
export type LintelParams = {
  pauseProtocol: boolean;
  feeBps: number;
  feeCollector: string;
  minFeeLovelace: bigint;
};

/** Seed & governance key needed to re-derive a Settings instance. */
export type SettingsDeployment = {
  seedUtxo: { txHash: string; outputIndex: number };
  authKeyHash: string;
  applyDelay: number;
};

/** Decoded state of the global ProtocolSettings UTxO. */
export type LintelSettingsState = {
  current: LintelParams;
  pending: { params: LintelParams; applyAfter: number } | null;
};

/**
 * Calculate the on-chain protocol fee (lovelace) for a volume `amount`,
 * matching `protocol_settings.calculate_fee` in Aiken exactly.
 */
export function calculateProtocolFee(amount: bigint, params: LintelParams): bigint {
  if (params.feeBps <= 0 || amount <= 0n) return 0n;
  const proportional =
    (amount * BigInt(params.feeBps) + (BPS_DENOMINATOR - 1n)) / BPS_DENOMINATOR;
  return proportional > params.minFeeLovelace ? proportional : params.minFeeLovelace;
}

/**
 * Calculate the exact fee output required when a vault pays `netPayout` AND
 * funds the protocol fee out of the vault itself (`outflow = netPayout + fee`).
 * Guarantees `fee >= calculateProtocolFee(netPayout + fee, params)`.
 */
export function calculateGrossVaultFee(
  netPayout: bigint,
  params: LintelParams,
): bigint {
  if (params.feeBps <= 0 || netPayout <= 0n) return 0n;
  const bps = BigInt(params.feeBps);
  const denom = BPS_DENOMINATOR - bps;
  const proportional = (netPayout * bps + (denom - 1n)) / denom;
  return proportional > params.minFeeLovelace ? proportional : params.minFeeLovelace;
}

/**
 * Chain "now" in POSIX ms. Works across Blockfrost/Demeter/Yaci (`blocks/latest`)
 * and Koios (`tip`), falling back to local wall clock minus 20 s if neither
 * endpoint is exposed.
 */
export async function chainTime(fetcher: IFetcher): Promise<number> {
  try {
    const block = await fetcher.get("blocks/latest");
    if (block && Number.isFinite(Number(block.time))) {
      return Number(block.time) * 1000;
    }
  } catch {
    // Fall through to Koios tip check
  }
  try {
    const tip = await fetcher.get("tip");
    const first = Array.isArray(tip) ? tip[0] : tip;
    if (first && Number.isFinite(Number(first.block_time))) {
      return Number(first.block_time) * 1000;
    }
  } catch {
    // Fall through to safe clock fallback
  }
  return Date.now() - 20_000;
}

/**
 * Strip spurious indexer-computed `dataHash` from UTxOs that already carry an
 * inline `plutusData` datum (Yaci Store can emit a `data_hash` whose CBOR
 * map ordering differs from MeshJS's strict local re-hash check).
 */
export function normalizeInlineUtxo(utxo: UTxO): UTxO {
  if (!utxo.output.plutusData || !utxo.output.dataHash) return utxo;
  return {
    ...utxo,
    output: { ...utxo.output, dataHash: undefined },
  };
}

/** Locate the Settings UTxO holding its identifying NFT, or undefined. */
export async function findSettingsUtxo(
  fetcher: IFetcher,
  settings: SettingsRef,
): Promise<UTxO | undefined> {
  const utxos = await fetcher.fetchAddressUTxOs(
    settings.address,
    settings.policyId + settings.tokenName,
  );
  const found = utxos.find((u) => u.output.plutusData !== undefined);
  return found ? normalizeInlineUtxo(found) : undefined;
}

/** Build `contracts-library` SettingsParams for a deployment. */
export function settingsParams(deployment: SettingsDeployment): SettingsParams {
  const auth = { kind: "key", hash: deployment.authKeyHash } as const;
  return {
    seedUtxo: deployment.seedUtxo,
    proposeAuth: auth,
    applyAuth: auth,
    applyDelay: deployment.applyDelay,
    settingsTokenName: SETTINGS_TOKEN_NAME,
  };
}

/** Parameterized `settings_typed` script for global `ProtocolSettings`. */
export function settingsScriptFor(deployment: SettingsDeployment) {
  return settingsTypedScript(settingsParams(deployment));
}

/** Derive the global `SettingsRef` (policy ID, token name, address). */
export function settingsRefFor(
  deployment: SettingsDeployment,
  networkId: number,
): SettingsRef {
  const script = settingsScriptFor(deployment);
  return {
    policyId: resolveScriptHash(script.code, script.version),
    tokenName: SETTINGS_TOKEN_NAME,
    address: settingsScriptAddress(script, networkId),
  };
}

/**
 * Encode `ProtocolSettings { params: LintelParams }` to Plutus Data:
 * `Constr 0 [Constr 0 [pauseBool, feeBps, feeCollectorAddr, minFeeLovelace]]`.
 */
export function protocolSettingsData(params: LintelParams): Data {
  if (!Number.isInteger(params.feeBps) || params.feeBps < 0 || params.feeBps > MAX_FEE_BPS) {
    throw new Error(`feeBps must be an integer between 0 and ${MAX_FEE_BPS}`);
  }
  if (params.minFeeLovelace < 0n) {
    throw new Error("minFeeLovelace must be non-negative");
  }
  const inner = mConStr0([
    params.pauseProtocol ? mConStr1([]) : mConStr0([]),
    params.feeBps,
    addressToData(params.feeCollector),
    params.minFeeLovelace,
  ]);
  return mConStr0([inner]);
}

type PlutusJson = {
  constructor?: number | bigint;
  fields?: PlutusJson[];
  int?: number | bigint;
  bytes?: string;
};

function constrIndex(value: PlutusJson | undefined): number | null {
  const index = value?.constructor;
  return typeof index === "number" || typeof index === "bigint" ? Number(index) : null;
}

function decodeOption(value: PlutusJson | undefined): PlutusJson | null {
  return constrIndex(value) === 0 ? (value?.fields?.[0] ?? null) : null;
}

function decodeLintelParams(
  wrapper: PlutusJson | undefined,
  networkId: 0 | 1,
): LintelParams {
  if (constrIndex(wrapper) !== 0 || !wrapper?.fields?.[0]) {
    throw new Error("Settings value is not a ProtocolSettings wrapper");
  }
  const inner = wrapper.fields[0];
  if (constrIndex(inner) !== 0 || (inner.fields?.length ?? 0) !== 4) {
    throw new Error("ProtocolSettings.params is not a 4-field LintelParams record");
  }
  const [pauseNode, feeBpsNode, collectorNode, minFeeNode] = inner.fields!;
  const pauseFlag = constrIndex(pauseNode);
  if (pauseFlag !== 0 && pauseFlag !== 1) {
    throw new Error("LintelParams.pause_protocol is not a Bool");
  }
  if (feeBpsNode?.int === undefined || minFeeNode?.int === undefined) {
    throw new Error("LintelParams fee fields must be integers");
  }
  const feeCollector = serializeAddressObj(collectorNode as never, networkId);
  return {
    pauseProtocol: pauseFlag === 1,
    feeBps: Number(feeBpsNode.int),
    feeCollector,
    minFeeLovelace: BigInt(minFeeNode.int),
  };
}

/** Decode a LintelFi `settings_typed` UTxO's inline datum CBOR. */
export function decodeLintelSettings(
  datumCbor: string,
  networkId: 0 | 1 = 0,
): { state: LintelSettingsState; datum: SettingsDatum } {
  const json = deserializeDatum<PlutusJson>(datumCbor);
  const [currentNode, nextNode, nextApplyNode] = json.fields ?? [];
  const current = decodeLintelParams(currentNode, networkId);
  const nextValue = decodeOption(nextNode);
  const nextApplyValue = decodeOption(nextApplyNode);
  const pending =
    nextValue && nextApplyValue?.int !== undefined
      ? {
          params: decodeLintelParams(nextValue, networkId),
          applyAfter: Number(nextApplyValue.int),
        }
      : null;
  return {
    state: { current, pending },
    datum: {
      current: protocolSettingsData(current),
      next: pending ? protocolSettingsData(pending.params) : null,
      nextApply: pending ? pending.applyAfter : null,
    },
  };
}

/** Extract the 28-byte payment key hash from a bech32 address. */
export function paymentKeyHash(address: string): string {
  const { pubKeyHash } = deserializeAddress(address);
  if (!pubKeyHash) throw new Error(`Address ${address} has no payment key hash`);
  return pubKeyHash;
}

export type SettingsInput = {
  provider: LintelProvider;
  wallet: TxWallet;
  network: NetworkInput;
};

/**
 * Build the unsigned transaction that launches LintelFi's global
 * `ProtocolSettings` UTxO (`settings_typed`).
 */
export async function launchLintelSettings(
  input: SettingsInput & {
    params?: Partial<LintelParams>;
    applyDelay?: number;
  },
): Promise<{ built: BuiltTx; deployment: SettingsDeployment; initialParams: LintelParams }> {
  const builder = new TxBuilder({ network: input.network, provider: input.provider });
  const { utxos, changeAddress } = await builder.readPayer(input.wallet);
  const seed = utxos[0];
  if (seed === undefined) throw new Error("No UTxOs found in wallet");

  const authKeyHash = paymentKeyHash(changeAddress);
  const initialParams: LintelParams = {
    pauseProtocol: input.params?.pauseProtocol ?? false,
    feeBps: input.params?.feeBps ?? 25,
    feeCollector: input.params?.feeCollector ?? changeAddress,
    minFeeLovelace: input.params?.minFeeLovelace ?? 1_000_000n,
  };
  const deployment: SettingsDeployment = {
    seedUtxo: { txHash: seed.txHash, outputIndex: seed.outputIndex },
    authKeyHash,
    applyDelay: input.applyDelay ?? 0,
  };

  const parts = launchParts({
    script: settingsScriptFor(deployment),
    seedUtxo: toMeshUtxo(seed),
    datum: {
      current: protocolSettingsData(initialParams),
      next: null,
      nextApply: null,
    },
    applyAuth: { kind: "key", hash: authKeyHash },
    networkId: networkConfig(input.network).networkId === 1 ? 1 : 0,
    minUtxoLovelace: 2_500_000n,
  });
  const built = await builder.build(parts, { payer: input.wallet });
  return { built, deployment, initialParams };
}

/** High-level wrapper for reading and updating global `ProtocolSettings`. */
export class LintelSettingsContract {
  readonly ref: SettingsRef;
  readonly networkId: 0 | 1;
  private readonly input: SettingsInput;
  private readonly deployment: SettingsDeployment;
  private readonly builder: TxBuilder;
  private readonly proposeTtlMs: number;

  constructor(
    input: SettingsInput & {
      deployment: SettingsDeployment;
      proposeTtlMs?: number;
    },
  ) {
    this.input = input;
    this.deployment = input.deployment;
    this.networkId = networkConfig(input.network).networkId === 1 ? 1 : 0;
    this.ref = settingsRefFor(input.deployment, this.networkId);
    this.builder = new TxBuilder({ network: input.network, provider: input.provider });
    this.proposeTtlMs = input.proposeTtlMs ?? PROPOSE_TTL_MS;
  }

  async fetch(): Promise<{ utxo: UTxO; state: LintelSettingsState; datum: SettingsDatum }> {
    const utxo = await findSettingsUtxo(this.input.provider, this.ref);
    if (utxo === undefined) {
      throw new Error(
        `LintelFi ProtocolSettings UTxO not found at ${this.ref.address}. Launch it first.`,
      );
    }
    return { utxo, ...decodeLintelSettings(utxo.output.plutusData!, this.networkId) };
  }

  async read(): Promise<LintelSettingsState> {
    return (await this.fetch()).state;
  }

  async proposeParams(
    nextParams: LintelParams,
    options?: { now?: number; ttlMs?: number },
  ): Promise<{ built: BuiltTx; applyAfter: number }> {
    const validFrom = options?.now ?? (await chainTime(this.input.provider));
    const ttlMs = options?.ttlMs ?? this.proposeTtlMs;
    const { utxo, datum } = await this.fetch();
    const timing = {
      validFrom,
      applyDelay: this.deployment.applyDelay,
      ttlMs,
    };
    const parts = proposeParts({
      ...timing,
      script: settingsScriptFor(this.deployment),
      settingsUtxo: utxo,
      datum,
      newValue: protocolSettingsData(nextParams),
      proposeAuth: { kind: "key", hash: this.deployment.authKeyHash },
    });
    const built = await this.builder.build(parts, { payer: this.input.wallet });
    return { built, applyAfter: proposalTiming(timing).nextApply };
  }

  async proposePaused(
    paused: boolean,
    options?: { now?: number; ttlMs?: number },
  ): Promise<{ built: BuiltTx; applyAfter: number }> {
    const { state } = await this.fetch();
    return this.proposeParams(
      { ...state.current, pauseProtocol: paused },
      options,
    );
  }

  async apply(now?: number): Promise<BuiltTx> {
    const validFrom = now ?? (await chainTime(this.input.provider));
    const { utxo, datum } = await this.fetch();
    const parts = applyParts({
      script: settingsScriptFor(this.deployment),
      settingsUtxo: utxo,
      datum,
      validFrom,
      applyAuth: { kind: "key", hash: this.deployment.authKeyHash },
    });
    return this.builder.build(parts, { payer: this.input.wallet });
  }
}
