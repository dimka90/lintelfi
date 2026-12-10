import {
  type BuiltTx,
  deserializeDatum,
  type IFetcher,
  networkConfig,
  type NetworkInput,
  TxBuilder,
  type TxWallet,
  type UTxO,
} from "@meshsdk/core";
import {
  cancelParts,
  claimParts,
  type Credential,
  lockParts,
  vestedQuantity,
  type VestedAsset,
  type VestingDatum,
  vestingScriptAddress,
} from "@contracts-library/meshjs";

import {
  chainTime,
  type LintelProvider,
  normalizeInlineUtxo,
  paymentKeyHash,
} from "./settings.js";

// Browser-safe off-chain bindings for LintelFi Continuous Payroll & Retainer
// Streaming, backed directly by `@contracts-library/meshjs` `vesting`.

export type PayrollStreamView = {
  utxo: UTxO;
  datum: VestingDatum;
  totalLovelace: bigint;
  remainingLovelace: bigint;
  vestedLovelace: bigint;
  claimableLovelace: bigint;
  progressPct: number;
};

type PlutusNode = {
  constructor?: number | bigint;
  fields?: PlutusNode[];
  list?: PlutusNode[];
  int?: number | bigint;
  bytes?: string;
};

function decodeCredential(node: PlutusNode | undefined): Credential {
  const idx = Number(node?.constructor ?? -1);
  const hash = node?.fields?.[0]?.bytes ?? "";
  if (idx === 0 && hash) return { kind: "key", hash };
  if (idx === 1 && hash) return { kind: "script", hash };
  throw new Error("Invalid Plutus Credential in VestingDatum");
}

/** Decode a `contracts-library` `VestingDatum` from a UTxO's inline datum CBOR. */
export function decodeVestingDatum(datumCbor: string): VestingDatum {
  const json = deserializeDatum<PlutusNode>(datumCbor);
  const fields = json.fields ?? [];
  if (fields.length !== 6) {
    throw new Error(`Expected 6-field VestingDatum, got ${fields.length}`);
  }
  const [benNode, lockerNode, assetsNode, startNode, endNode, recNode] = fields;
  const rawAssets = assetsNode?.list ?? [];
  const vesting: VestedAsset[] = rawAssets.map((item) => ({
    policyId: item.fields?.[0]?.bytes ?? "",
    assetName: item.fields?.[1]?.bytes ?? "",
    total: BigInt(item.fields?.[2]?.int ?? 0),
  }));
  return {
    beneficiary: decodeCredential(benNode),
    locker: decodeCredential(lockerNode),
    vesting,
    startTime: Number(startNode?.int ?? 0),
    endTime: Number(endNode?.int ?? 0),
    recoveryTime: Number(recNode?.int ?? 0),
  };
}

/** Compute live vested / claimable ADA amounts for a payroll stream at `nowMs`. */
export function computePayrollProgress(
  utxo: UTxO,
  datum: VestingDatum,
  nowMs: number,
): PayrollStreamView {
  const adaEntry = datum.vesting.find(
    (a) => a.policyId === "" && a.assetName === "",
  );
  const totalLovelace = adaEntry?.total ?? 0n;
  const remainingLovelace = BigInt(
    utxo.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0",
  );
  const vested = vestedQuantity(
    totalLovelace,
    datum.startTime,
    datum.endTime,
    nowMs,
  );
  const requiredRemainder = totalLovelace - vested;
  const claimableLovelace =
    remainingLovelace > requiredRemainder
      ? remainingLovelace - requiredRemainder
      : 0n;
  const progressPct =
    totalLovelace > 0n ? Number((vested * 10000n) / totalLovelace) / 100 : 0;

  return {
    utxo,
    datum,
    totalLovelace,
    remainingLovelace,
    vestedLovelace: vested,
    claimableLovelace,
    progressPct,
  };
}

/** Fetch all live linear payroll streams at the `contracts-library` vesting script. */
export async function fetchPayrollStreams(
  fetcher: IFetcher,
  networkId: 0 | 1 = 0,
  nowMs = Date.now(),
  filterKeyHash?: string,
): Promise<PayrollStreamView[]> {
  const address = vestingScriptAddress(networkId);
  const utxos = await fetcher.fetchAddressUTxOs(address);
  const streams: PayrollStreamView[] = [];
  for (const raw of utxos) {
    const utxo = normalizeInlineUtxo(raw);
    if (!utxo.output.plutusData) continue;
    try {
      const datum = decodeVestingDatum(utxo.output.plutusData);
      if (
        filterKeyHash &&
        datum.beneficiary.hash.toLowerCase() !== filterKeyHash.toLowerCase() &&
        datum.locker.hash.toLowerCase() !== filterKeyHash.toLowerCase()
      ) {
        continue;
      }
      streams.push(computePayrollProgress(utxo, datum, nowMs));
    } catch {
      // Skip unrelated UTxOs at the shared vesting script address
    }
  }
  return streams;
}

/** High-level builder for creating, claiming, and recovering payroll streams. */
export class LintelPayrollContract {
  readonly scriptAddress: string;
  readonly networkId: 0 | 1;
  private readonly provider: LintelProvider;
  private readonly wallet: TxWallet;
  private readonly builder: TxBuilder;

  constructor(input: {
    provider: LintelProvider;
    wallet: TxWallet;
    network: NetworkInput;
  }) {
    this.provider = input.provider;
    this.wallet = input.wallet;
    this.networkId = networkConfig(input.network).networkId === 1 ? 1 : 0;
    this.scriptAddress = vestingScriptAddress(this.networkId);
    this.builder = new TxBuilder({ network: input.network, provider: input.provider });
  }

  /** Create a linear ADA payroll / contractor retainer stream. */
  async createStream(params: {
    beneficiaryAddress: string;
    totalLovelace: bigint;
    startTimeMs: number;
    endTimeMs: number;
    recoveryTimeMs?: number;
    lockerAddress?: string;
  }): Promise<{ built: BuiltTx; datum: VestingDatum }> {
    const { changeAddress } = await this.builder.readPayer(this.wallet);
    const beneficiaryHash = paymentKeyHash(params.beneficiaryAddress);
    const lockerHash = paymentKeyHash(params.lockerAddress ?? changeAddress);
    const recoveryTime =
      params.recoveryTimeMs ?? params.endTimeMs + 30 * 24 * 60 * 60 * 1000;

    if (!(params.startTimeMs < params.endTimeMs && params.endTimeMs < recoveryTime)) {
      throw new Error("Schedule must satisfy startTime < endTime < recoveryTime");
    }

    const datum: VestingDatum = {
      beneficiary: { kind: "key", hash: beneficiaryHash },
      locker: { kind: "key", hash: lockerHash },
      vesting: [{ policyId: "", assetName: "", total: params.totalLovelace }],
      startTime: params.startTimeMs,
      endTime: params.endTimeMs,
      recoveryTime,
    };
    const parts = lockParts({ datum, networkId: this.networkId });
    const built = await this.builder.build(parts, { payer: this.wallet });
    return { built, datum };
  }

  /** Claim all currently vested ADA from a payroll stream (signed by beneficiary). */
  async claimStream(
    vestingUtxo: UTxO,
    datum: VestingDatum,
    nowMs?: number,
  ): Promise<BuiltTx> {
    const validFrom = nowMs ?? (await chainTime(this.provider));
    const parts = claimParts({ vestingUtxo, datum, validFrom });
    return this.builder.build(parts, { payer: this.wallet });
  }

  /** Recover unclaimed funds after `recoveryTime` (signed by locker). */
  async cancelStream(
    vestingUtxo: UTxO,
    datum: VestingDatum,
    nowMs?: number,
  ): Promise<BuiltTx> {
    const validFrom = nowMs ?? (await chainTime(this.provider));
    const parts = cancelParts({ vestingUtxo, datum, validFrom });
    return this.builder.build(parts, { payer: this.wallet });
  }
}
