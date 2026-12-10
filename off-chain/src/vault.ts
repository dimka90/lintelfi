import {
  applyParamsToScript,
  type Asset,
  type BuiltTx,
  deserializeDatum,
  guard,
  type IFetcher,
  networkConfig,
  type NetworkInput,
  output,
  type PartEntry,
  type PlutusScript,
  referenceInput,
  resolveScriptHash,
  spend,
  stringToHex,
  toMeshUtxo,
  TxBuilder,
  type TxWallet,
  type UTxO,
  validity,
} from "@meshsdk/core";
import {
  credentialToData,
  fullRecipientAllowListScript,
  invokeWithdrawalScript,
  launchParts,
  lovelaceSpendingPeriodLimitScript,
  SETTINGS_TOKEN_NAME,
  settingsScript,
  settingsScriptAddress,
  smartWalletScript,
  smartWalletScriptAddress,
  spendingPeriodStateToData,
  type SpendingPeriodState,
  type WalletConfig,
  walletConfigToData,
  type WalletDatum,
  walletDatumToData,
  walletDepositParts,
  walletMintParts,
  walletSpendRedeemer,
  walletUpdatePermissionsParts,
} from "@contracts-library/meshjs";

import { getBundledValidators, LANGUAGE_VERSION } from "./blueprint.js";
import {
  calculateGrossVaultFee,
  chainTime,
  decodeLintelSettings,
  findSettingsUtxo,
  type LintelParams,
  type LintelProvider,
  normalizeInlineUtxo,
  paymentKeyHash,
  type SettingsDeployment,
  settingsParams,
  type SettingsRef,
} from "./settings.js";

// LintelFi Treasury Vault — composes `contracts-library` `smart_wallet` with:
//   1. `lovelace_spending_period_limit` (rolling period budget cap)
//   2. `full_recipient_allow_list`      (cryptographic recipient whitelist)
//   3. `lintel_policy`                  (custom Aiken validator enforcing
//                                        global pause + mandatory protocol fee)

/** Persisted descriptor for a deployed LintelFi Company/DAO Treasury Vault. */
export type VaultDeployment = {
  /** Human-readable treasury name (off-chain display metadata). */
  name: string;
  /** One-shot seed UTxO consumed when minting the smart_wallet NFT. */
  walletSeedUtxo: { txHash: string; outputIndex: number };
  /** Hex asset name of the vault NFT (e.g. hex("treasury")). */
  walletTokenName: string;
  /** Payment key hash of the vault admin allowed to update permissions/close. */
  adminKeyHash: string;
  /** Deployment descriptor for the vault's `WalletConfig` (M-of-N) settings UTxO. */
  configSettings: SettingsDeployment;
  /** M-of-N owner configuration stored inside `configSettings`. */
  walletConfig: WalletConfig;
  /** Rolling spending period length in milliseconds (e.g. 86_400_000 = 24h). */
  periodIntervalMs: number;
  /** Maximum cumulative lovelace outflow allowed per period. */
  maxSpendLovelace: string;
  /** Full bech32 addresses permitted by `full_recipient_allow_list`. */
  allowedRecipients: string[];
  /** Global LintelFi `ProtocolSettings` reference enforced by `lintel_policy`. */
  protocolSettings: SettingsRef;
};

/** Derived Plutus scripts, hashes, and addresses for a vault deployment. */
export type DerivedVault = {
  walletScript: PlutusScript;
  walletPolicyId: string;
  walletAddress: string;
  configSettingsRef: SettingsRef;
  periodLimitScript: PlutusScript;
  periodLimitHash: string;
  allowListScript: PlutusScript;
  allowListHash: string;
  lintelPolicyScript: PlutusScript;
  lintelPolicyHash: string;
  spenderScripts: PlutusScript[];
};

/** Live on-chain snapshot of a Treasury Vault UTxO. */
export type VaultState = {
  utxo: UTxO;
  lovelace: bigint;
  periodState: SpendingPeriodState;
  spenderHashes: string[];
};

/** One recipient leg in an atomic single or multi-supplier vault payout. */
export type VaultPayout = {
  address: string;
  lovelace: bigint;
  /** Optional inline datum (e.g. `SettledReceipt` when settling an invoice). */
  inlineDatum?: unknown;
};

/** Parameterize our custom `lintel_policy` withdraw-0 staking validator. */
export function lintelPolicyScript(params: {
  walletPolicyId: string;
  walletTokenName: string;
  settingsPolicy: string;
  settingsTokenName: string;
  compiledCode?: string;
}): PlutusScript {
  const code = params.compiledCode ?? getBundledValidators().lintelPolicy;
  return {
    code: applyParamsToScript(
      code,
      [
        credentialToData({ kind: "script", hash: params.walletPolicyId }),
        params.walletTokenName,
        params.settingsPolicy,
        params.settingsTokenName,
      ],
      "Mesh",
    ),
    version: LANGUAGE_VERSION,
  };
}

/** Derive the untyped `settings` script & ref holding a vault's `WalletConfig`. */
export function vaultConfigSettingsRef(
  configSettings: SettingsDeployment,
  networkId: 0 | 1,
): { script: PlutusScript; ref: SettingsRef } {
  const script = settingsScript(settingsParams(configSettings));
  const policyId = resolveScriptHash(script.code, script.version);
  return {
    script,
    ref: {
      policyId,
      tokenName: SETTINGS_TOKEN_NAME,
      address: settingsScriptAddress(script, networkId),
    },
  };
}

/**
 * Pure derivation of all 4 Plutus V3 scripts (`smart_wallet` + 3 `withdraw-0`
 * policies) from a `VaultDeployment`. Safe for frontend & offline inspection.
 */
export function deriveVault(
  deployment: VaultDeployment,
  networkId: 0 | 1 = 0,
): DerivedVault {
  const { ref: configSettingsRef } = vaultConfigSettingsRef(
    deployment.configSettings,
    networkId,
  );
  const walletScript = smartWalletScript({
    seedUtxo: deployment.walletSeedUtxo,
    settingsPolicy: configSettingsRef.policyId,
    settingsTokenName: configSettingsRef.tokenName,
    walletTokenName: deployment.walletTokenName,
    admin: { kind: "key", hash: deployment.adminKeyHash },
  });
  const walletPolicyId = resolveScriptHash(walletScript.code, walletScript.version);
  const walletAddress = smartWalletScriptAddress(walletScript, networkId);
  const walletCred = { kind: "script", hash: walletPolicyId } as const;

  const periodLimitScript = lovelaceSpendingPeriodLimitScript({
    wallet: walletCred,
    walletTokenName: deployment.walletTokenName,
    interval: deployment.periodIntervalMs,
    maxSpend: Number(deployment.maxSpendLovelace),
  });
  const periodLimitHash = resolveScriptHash(
    periodLimitScript.code,
    periodLimitScript.version,
  );

  const allowListScript = fullRecipientAllowListScript({
    wallet: walletCred,
    walletTokenName: deployment.walletTokenName,
    allowed: deployment.allowedRecipients,
  });
  const allowListHash = resolveScriptHash(
    allowListScript.code,
    allowListScript.version,
  );

  const policyScript = lintelPolicyScript({
    walletPolicyId,
    walletTokenName: deployment.walletTokenName,
    settingsPolicy: deployment.protocolSettings.policyId,
    settingsTokenName: deployment.protocolSettings.tokenName,
  });
  const lintelPolicyHash = resolveScriptHash(
    policyScript.code,
    policyScript.version,
  );

  return {
    walletScript,
    walletPolicyId,
    walletAddress,
    configSettingsRef,
    periodLimitScript,
    periodLimitHash,
    allowListScript,
    allowListHash,
    lintelPolicyScript: policyScript,
    lintelPolicyHash,
    spenderScripts: [periodLimitScript, allowListScript, policyScript],
  };
}

/** Build the `WalletDatum` for a vault given its current `SpendingPeriodState`. */
export function buildVaultDatum(
  derived: DerivedVault,
  periodState: SpendingPeriodState,
): WalletDatum {
  return {
    spenders: [
      {
        scriptHash: derived.periodLimitHash,
        data: spendingPeriodStateToData(periodState),
      },
      { scriptHash: derived.allowListHash, data: 0 },
      { scriptHash: derived.lintelPolicyHash, data: 0 },
    ],
    depositors: [],
  };
}

type PlutusMapEntry = { k?: { bytes?: string }; v?: PlutusNode };
type PlutusNode = {
  constructor?: number | bigint;
  fields?: PlutusNode[];
  int?: number | bigint;
  bytes?: string;
  map?: PlutusMapEntry[];
};

/** Decode `SpendingPeriodState` and active spender hashes from a vault UTxO datum. */
export function decodeVaultDatum(
  datumCbor: string,
  periodLimitHash: string,
): { periodState: SpendingPeriodState; spenderHashes: string[] } {
  const json = deserializeDatum<PlutusNode>(datumCbor);
  const spendersMap = json.fields?.[0]?.map ?? [];
  const spenderHashes: string[] = [];
  let periodState: SpendingPeriodState = { period: 0, accSpend: 0 };

  for (const entry of spendersMap) {
    const hash = entry.k?.bytes;
    if (!hash) continue;
    spenderHashes.push(hash);
    if (hash.toLowerCase() === periodLimitHash.toLowerCase()) {
      const fields = entry.v?.fields ?? [];
      periodState = {
        period: Number(fields[0]?.int ?? 0),
        accSpend: Number(fields[1]?.int ?? 0),
      };
    }
  }
  return { periodState, spenderHashes };
}

/**
 * Compute the next `[start, end)` period window and updated `SpendingPeriodState`
 * matching `lovelace_spending_period_limit_logic.ak` exactly.
 */
export function computeNextPeriodState(params: {
  current: SpendingPeriodState;
  nowMs: number;
  intervalMs: number;
  txOutflowLovelace: bigint;
  ttlMs?: number;
}): {
  validFrom: number;
  validUntil: number;
  nextState: SpendingPeriodState;
} {
  const { current, nowMs, intervalMs, txOutflowLovelace } = params;
  // Snap lower bound down to a whole second so slot conversion stays deterministic.
  const validFrom = Math.floor(nowMs / 1000) * 1000;
  const periodEnd = (Math.floor(validFrom / intervalMs) + 1) * intervalMs;
  const requestedTtl = params.ttlMs ?? Math.min(120_000, Math.floor(intervalMs / 2));
  // Ensure inclusive upper bound is strictly < periodEnd (per on-chain check).
  const maxUntil = periodEnd - 2000;
  const validUntil = Math.min(validFrom + requestedTtl, maxUntil);
  if (validUntil <= validFrom) {
    throw new Error(
      "Too close to the end of the current spending period boundary; retry in 2 seconds.",
    );
  }
  const samePeriod = current.period === periodEnd;
  const nextAccSpend = samePeriod
    ? current.accSpend + Number(txOutflowLovelace)
    : Number(txOutflowLovelace);
  return {
    validFrom,
    validUntil,
    nextState: { period: periodEnd, accSpend: nextAccSpend },
  };
}

/** Read a vault's live UTxO, ADA balance, and rolling spend-cap state. */
export async function fetchVaultState(
  fetcher: IFetcher,
  deployment: VaultDeployment,
  networkId: 0 | 1 = 0,
): Promise<VaultState | undefined> {
  const derived = deriveVault(deployment, networkId);
  const unit = derived.walletPolicyId + deployment.walletTokenName;
  const utxos = await fetcher.fetchAddressUTxOs(derived.walletAddress, unit);
  const raw = utxos.find((u) => u.output.plutusData !== undefined);
  if (!raw) return undefined;
  const utxo = normalizeInlineUtxo(raw);
  const lovelace = BigInt(
    utxo.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0",
  );
  const { periodState, spenderHashes } = decodeVaultDatum(
    utxo.output.plutusData!,
    derived.periodLimitHash,
  );
  return { utxo, lovelace, periodState, spenderHashes };
}

/**
 * Step 1 of creating a vault: launch its M-of-N `WalletConfig` Settings UTxO.
 */
export async function launchVaultConfigSettings(input: {
  provider: LintelProvider;
  wallet: TxWallet;
  network: NetworkInput;
  members?: string[];
  threshold?: number;
  applyDelay?: number;
}): Promise<{
  built: BuiltTx;
  configSettings: SettingsDeployment;
  walletConfig: WalletConfig;
}> {
  const builder = new TxBuilder({ network: input.network, provider: input.provider });
  const { utxos, changeAddress } = await builder.readPayer(input.wallet);
  const seed = utxos[0];
  if (!seed) throw new Error("No UTxOs found in wallet");

  const ownerHash = paymentKeyHash(changeAddress);
  const walletConfig: WalletConfig = {
    members: input.members && input.members.length > 0 ? input.members : [ownerHash],
    threshold: input.threshold ?? 1,
  };
  const configSettings: SettingsDeployment = {
    seedUtxo: { txHash: seed.txHash, outputIndex: seed.outputIndex },
    authKeyHash: ownerHash,
    applyDelay: input.applyDelay ?? 0,
  };
  const networkId = networkConfig(input.network).networkId === 1 ? 1 : 0;
  const { script } = vaultConfigSettingsRef(configSettings, networkId);
  const parts = launchParts({
    script,
    seedUtxo: toMeshUtxo(seed),
    datum: {
      current: walletConfigToData(walletConfig),
      next: null,
      nextApply: null,
    },
    applyAuth: { kind: "key", hash: ownerHash },
    networkId,
    minUtxoLovelace: 2_500_000n,
  });
  const built = await builder.build(parts, { payer: input.wallet });
  return { built, configSettings, walletConfig };
}

/**
 * Step 2 of creating a vault: mint the `smart_wallet` NFT and publish all 3
 * delegated `withdraw-0` policy scripts (`lovelace_spending_period_limit`,
 * `full_recipient_allow_list`, `lintel_policy`) in one transaction.
 */
export async function mintLintelVault(input: {
  provider: LintelProvider;
  wallet: TxWallet;
  network: NetworkInput;
  name: string;
  configSettings: SettingsDeployment;
  walletConfig: WalletConfig;
  protocolSettings: SettingsRef;
  periodIntervalMs: number;
  maxSpendLovelace: bigint;
  /** Approved supplier / treasury destinations (feeCollector + payer change added automatically). */
  approvedSuppliers: string[];
  feeCollector: string;
  walletTokenLabel?: string;
}): Promise<{ built: BuiltTx; deployment: VaultDeployment; derived: DerivedVault }> {
  const builder = new TxBuilder({ network: input.network, provider: input.provider });
  const { utxos, changeAddress } = await builder.readPayer(input.wallet);
  const seed = utxos[0];
  if (!seed) throw new Error("No UTxOs found in wallet");

  const adminKeyHash = paymentKeyHash(changeAddress);
  const walletTokenName = stringToHex(input.walletTokenLabel ?? "treasury");
  // `full_recipient_allow_list` checks EVERY non-wallet output in a spend tx,
  // including the protocol fee collector and the operator's change address.
  const allowedRecipients = Array.from(
    new Set([
      ...input.approvedSuppliers,
      input.feeCollector,
      changeAddress,
    ]),
  );

  const deployment: VaultDeployment = {
    name: input.name,
    walletSeedUtxo: { txHash: seed.txHash, outputIndex: seed.outputIndex },
    walletTokenName,
    adminKeyHash,
    configSettings: input.configSettings,
    walletConfig: input.walletConfig,
    periodIntervalMs: input.periodIntervalMs,
    maxSpendLovelace: input.maxSpendLovelace.toString(),
    allowedRecipients,
    protocolSettings: input.protocolSettings,
  };
  const networkId = networkConfig(input.network).networkId === 1 ? 1 : 0;
  const derived = deriveVault(deployment, networkId);
  const initialDatum = buildVaultDatum(derived, { period: 0, accSpend: 0 });

  const rawParts = walletMintParts({
    script: derived.walletScript,
    walletTokenName,
    seedUtxo: toMeshUtxo(seed),
    datum: initialDatum,
    admin: { kind: "key", hash: adminKeyHash },
    registerScripts: derived.spenderScripts,
    networkId,
  });
  // Ensure the initial wallet UTxO carries 3 ADA (well above Cardano's min-UTxO
  // requirement for an inline WalletDatum containing 3 delegated spender scripts).
  const walletUnit = derived.walletPolicyId + walletTokenName;
  const parts: PartEntry[] = [
    ...rawParts.slice(0, -1),
    output({
      label: "wallet",
      address: derived.walletAddress,
      value: {
        lovelace: 3_000_000n,
        [walletUnit]: 1n,
      },
      datum: { type: "inline", data: walletDatumToData(initialDatum) },
    }),
  ];
  const built = await builder.build(parts, { payer: input.wallet });
  return { built, deployment, derived };
}

/** High-level class to deposit into, spend from, batch-pay, and govern a LintelFi Vault. */
export class LintelVaultContract {
  readonly deployment: VaultDeployment;
  readonly derived: DerivedVault;
  readonly networkId: 0 | 1;
  private readonly provider: LintelProvider;
  private readonly wallet: TxWallet;
  private readonly builder: TxBuilder;

  constructor(input: {
    provider: LintelProvider;
    wallet: TxWallet;
    network: NetworkInput;
    deployment: VaultDeployment;
  }) {
    this.provider = input.provider;
    this.wallet = input.wallet;
    this.deployment = input.deployment;
    this.networkId = networkConfig(input.network).networkId === 1 ? 1 : 0;
    this.derived = deriveVault(input.deployment, this.networkId);
    this.builder = new TxBuilder({ network: input.network, provider: input.provider });
  }

  async fetchState(): Promise<VaultState> {
    const state = await fetchVaultState(
      this.provider,
      this.deployment,
      this.networkId,
    );
    if (!state) {
      throw new Error(`Treasury vault UTxO not found at ${this.derived.walletAddress}`);
    }
    return state;
  }

  /** Deposit ADA (and optional tokens) into the Treasury Vault. */
  async deposit(lovelace: bigint, extraAssets: Asset[] = []): Promise<BuiltTx> {
    if (lovelace <= 0n) throw new Error("Deposit lovelace must be positive");
    const state = await this.fetchState();
    const datum = buildVaultDatum(this.derived, state.periodState);
    const deposit: Asset[] = [
      { unit: "lovelace", quantity: lovelace.toString() },
      ...extraAssets,
    ];
    const parts = walletDepositParts({
      script: this.derived.walletScript,
      walletUtxo: state.utxo,
      datum,
      deposit,
    });
    return this.builder.build(parts, { payer: this.wallet });
  }

  /**
   * Execute an atomic single or multi-supplier batch payout from the Treasury
   * Vault. Enforces M-of-N signers, `lovelace_spending_period_limit`,
   * `full_recipient_allow_list`, and `lintel_policy` (pause + protocol fee)
   * simultaneously in a single Cardano transaction.
   */
  async batchSpend(options: {
    payouts: VaultPayout[];
    signers?: string[];
    nowMs?: number;
    ttlMs?: number;
    /** Optional override for adversarial testing (e.g. skipFee: true). */
    skipProtocolFee?: boolean;
  }): Promise<{
    built: BuiltTx;
    totalPayoutLovelace: bigint;
    protocolFeeLovelace: bigint;
    grossOutflowLovelace: bigint;
    nextPeriodState: SpendingPeriodState;
    protocolParams: LintelParams;
  }> {
    if (options.payouts.length === 0) {
      throw new Error("At least one payout is required");
    }
    const [vaultState, configUtxo, protocolSettingsUtxo] = await Promise.all([
      this.fetchState(),
      findSettingsUtxo(this.provider, this.derived.configSettingsRef),
      findSettingsUtxo(this.provider, this.deployment.protocolSettings),
    ]);
    if (!configUtxo) {
      throw new Error(
        `Vault WalletConfig settings UTxO not found at ${this.derived.configSettingsRef.address}`,
      );
    }
    if (!protocolSettingsUtxo) {
      throw new Error(
        `Global ProtocolSettings UTxO not found at ${this.deployment.protocolSettings.address}`,
      );
    }

    const { state: settingsState } = decodeLintelSettings(
      protocolSettingsUtxo.output.plutusData!,
      this.networkId,
    );
    const protocolParams = settingsState.current;

    const totalPayoutLovelace = options.payouts.reduce(
      (sum, p) => sum + p.lovelace,
      0n,
    );
    const protocolFeeLovelace = options.skipProtocolFee
      ? 0n
      : calculateGrossVaultFee(totalPayoutLovelace, protocolParams);
    const grossOutflowLovelace = totalPayoutLovelace + protocolFeeLovelace;

    const minVaultRemain = 2_000_000n;
    if (vaultState.lovelace - grossOutflowLovelace < minVaultRemain) {
      throw new Error(
        `Insufficient vault balance (${vaultState.lovelace} lovelace) for outflow ${grossOutflowLovelace} + 2 ADA vault reserve`,
      );
    }

    const nowMs = options.nowMs ?? (await chainTime(this.provider));
    const { validFrom, validUntil, nextState } = computeNextPeriodState({
      current: vaultState.periodState,
      nowMs,
      intervalMs: this.deployment.periodIntervalMs,
      txOutflowLovelace: grossOutflowLovelace,
      ttlMs: options.ttlMs,
    });

    const nextDatum = buildVaultDatum(this.derived, nextState);
    const changeLovelace = vaultState.lovelace - grossOutflowLovelace;
    const changeAssets: Asset[] = vaultState.utxo.output.amount.map((a) =>
      a.unit === "lovelace"
        ? { unit: "lovelace", quantity: changeLovelace.toString() }
        : { ...a },
    );

    const signers =
      options.signers && options.signers.length > 0
        ? options.signers
        : this.deployment.walletConfig.members.slice(
            0,
            this.deployment.walletConfig.threshold,
          );

    const payoutOutputs: PartEntry[] = options.payouts.map((p) =>
      output({
        address: p.address,
        value: { lovelace: p.lovelace },
        ...(p.inlineDatum !== undefined
          ? { datum: { type: "inline", data: p.inlineDatum as never } }
          : {}),
      }),
    );

    const feeOutput: PartEntry =
      protocolFeeLovelace > 0n
        ? output({
            address: protocolParams.feeCollector,
            value: { lovelace: protocolFeeLovelace },
          })
        : false;

    const parts: PartEntry[] = [
      signers.map((keyHash) => guard.pubKey({ keyHash })),
      this.derived.spenderScripts.map(invokeWithdrawalScript),
      validity({ from: validFrom, until: validUntil }),
      spend.plutus({
        utxo: vaultState.utxo,
        script: this.derived.walletScript,
        redeemer: { data: walletSpendRedeemer() },
      }),
      referenceInput({ utxo: configUtxo }),
      referenceInput({ utxo: protocolSettingsUtxo }),
      payoutOutputs,
      feeOutput,
      output({
        label: "wallet",
        address: vaultState.utxo.output.address,
        value: changeAssets,
        datum: { type: "inline", data: walletDatumToData(nextDatum) },
      }),
    ];

    const built = await this.builder.build(parts, { payer: this.wallet });
    return {
      built,
      totalPayoutLovelace,
      protocolFeeLovelace,
      grossOutflowLovelace,
      nextPeriodState: nextState,
      protocolParams,
    };
  }

  /**
   * Update the vault's recipient allowlist or period cap via `UpdatePermissions`
   * (admin-authorized). Cleanly unregisters replaced withdrawal scripts and
   * registers the new ones in a single atomic transaction.
   */
  async updatePolicies(updates: {
    allowedRecipients?: string[];
    maxSpendLovelace?: bigint;
    periodIntervalMs?: number;
  }): Promise<{ built: BuiltTx; updatedDeployment: VaultDeployment }> {
    const state = await this.fetchState();
    const updatedDeployment: VaultDeployment = {
      ...this.deployment,
      allowedRecipients: updates.allowedRecipients ?? this.deployment.allowedRecipients,
      maxSpendLovelace:
        updates.maxSpendLovelace?.toString() ?? this.deployment.maxSpendLovelace,
      periodIntervalMs: updates.periodIntervalMs ?? this.deployment.periodIntervalMs,
    };
    const nextDerived = deriveVault(updatedDeployment, this.networkId);

    const deregisterScripts: PlutusScript[] = [];
    const registerScripts: PlutusScript[] = [];

    let nextPeriodState = state.periodState;
    if (nextDerived.periodLimitHash !== this.derived.periodLimitHash) {
      deregisterScripts.push(this.derived.periodLimitScript);
      registerScripts.push(nextDerived.periodLimitScript);
      nextPeriodState = { period: 0, accSpend: 0 };
    }
    if (nextDerived.allowListHash !== this.derived.allowListHash) {
      deregisterScripts.push(this.derived.allowListScript);
      registerScripts.push(nextDerived.allowListScript);
    }

    const newDatum = buildVaultDatum(nextDerived, nextPeriodState);
    const parts = walletUpdatePermissionsParts({
      script: this.derived.walletScript,
      walletUtxo: state.utxo,
      newDatum,
      admin: { kind: "key", hash: this.deployment.adminKeyHash },
      deregisterScripts,
      registerScripts,
    });
    const built = await this.builder.build(parts, { payer: this.wallet });
    return { built, updatedDeployment };
  }
}
