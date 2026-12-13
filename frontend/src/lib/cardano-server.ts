import { setDefaultResultOrder } from "node:dns";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

try {
  setDefaultResultOrder("ipv4first");
} catch {
  // Ignore on runtimes that disallow overriding DNS order
}
import {
  BlockfrostProvider,
  KoiosProvider,
  YaciProvider,
  type NetworkInput,
  type TxWallet,
} from "@meshsdk/core";
import {
  chainTime,
  decodeLintelSettings,
  deriveInvoiceEscrow,
  deriveVault,
  fetchOpenInvoices,
  fetchPayrollStreams,
  fetchVaultState,
  findSettingsUtxo,
  type LintelParams,
  type LintelProvider,
  LintelInvoiceContract,
  LintelPayrollContract,
  LintelVaultContract,
  type SettingsRef,
  type SupplierContact,
  type VaultDeployment,
} from "lintelfi-off-chain";

export type PreprodManifest = {
  network: "preprod" | "preview" | "mainnet";
  deployedAt: string;
  operatorAddress?: string;
  protocolSettings: {
    seedUtxo: { txHash: string; outputIndex: number };
    authKeyHash: string;
    applyDelay: number;
  };
  protocolSettingsRef: SettingsRef;
  initialParams: {
    pauseProtocol: boolean;
    feeBps: number;
    feeCollector: string;
    minFeeLovelace: string;
  };
  invoiceEscrow: {
    policyId: string;
    address: string;
  };
  vestingScriptAddress: string;
  vault?: VaultDeployment & {
    walletPolicyId: string;
    walletAddress: string;
    periodLimitHash: string;
    allowListHash: string;
    lintelPolicyHash: string;
    configSettingsAddress: string;
    configSettingsPolicyId: string;
  };
  demoContacts?: SupplierContact[];
  txHashes?: Record<string, string>;
};

export type FxRates = {
  usd: number;
  ngn: number;
  eur: number;
  source: "coingecko" | "fallback";
  updatedAt: string;
};

let cachedFx: { rates: FxRates; expiresAt: number } | null = null;
let cachedSnapshot: {
  data: Awaited<ReturnType<typeof fetchFreshProtocolSnapshot>>;
  expiresAt: number;
} | null = null;

/** Parse simple KEY=VALUE lines from an env file without mutating process.env. */
function parseEnvFile(path: string): Record<string, string> {
  if (!existsSync(path)) return {};
  const out: Record<string, string> = {};
  for (const line of readFileSync(path, "utf-8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const k = trimmed.slice(0, eq).trim();
    const v = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
    if (v) out[k] = v;
  }
  return out;
}

export function resolveEnvVar(name: string): string {
  const direct = (process.env[name] ?? "").trim();
  if (direct) return direct;
  const repoRoot = resolve(process.cwd(), "..");
  const candidates = [
    resolve(process.cwd(), ".env.local"),
    resolve(process.cwd(), ".env"),
    resolve(repoRoot, "off-chain", ".env.local"),
    resolve(repoRoot, ".env"),
  ];
  for (const file of candidates) {
    const parsed = parseEnvFile(file);
    if (parsed[name]) return parsed[name];
  }
  return "";
}

export function getCardanoServerContext(): {
  provider: LintelProvider;
  providerLabel: string;
  network: NetworkInput;
  networkName: "preprod" | "preview" | "mainnet";
  networkId: 0 | 1;
} {
  const networkName = (resolveEnvVar("CARDANO_NETWORK") ||
    resolveEnvVar("NEXT_PUBLIC_CARDANO_NETWORK") ||
    "preprod") as "preprod" | "preview" | "mainnet";
  const networkId: 0 | 1 = networkName === "mainnet" ? 1 : 0;

  const indexerUrl = resolveEnvVar("INDEXER_URL");
  const blockfrostKey =
    resolveEnvVar("BLOCKFROST_API_KEY") ||
    resolveEnvVar("NEXT_PUBLIC_BLOCKFROST_API_KEY");
  const demeterEndpoint =
    resolveEnvVar("DEMETER_ENDPOINT") ||
    resolveEnvVar("NEXT_PUBLIC_DEMETER_ENDPOINT");
  const demeterKey =
    resolveEnvVar("DEMETER_API_KEY") ||
    resolveEnvVar("NEXT_PUBLIC_DEMETER_API_KEY");
  const koiosKey =
    resolveEnvVar("KOIOS_API_KEY") || resolveEnvVar("NEXT_PUBLIC_KOIOS_API_KEY");

  if (indexerUrl) {
    const adminUrl = resolveEnvVar("YACI_ADMIN_URL");
    return {
      provider: adminUrl
        ? new YaciProvider(indexerUrl, adminUrl)
        : new YaciProvider(indexerUrl),
      providerLabel: "Yaci DevKit (Local)",
      network: networkName,
      networkName,
      networkId,
    };
  }
  if (demeterKey) {
    const normalizeBlockfrostBase = (raw: string): string => {
      const cleaned = raw.replace(/\/+$/, "");
      try {
        const parsed = new URL(cleaned);
        return parsed.pathname === "/" || parsed.pathname === ""
          ? `${cleaned}/api/v0`
          : cleaned;
      } catch {
        return cleaned;
      }
    };

    let url: string;
    let headerApiKey: string | null = null;
    if (demeterEndpoint) {
      url = normalizeBlockfrostBase(demeterEndpoint);
      headerApiKey = demeterKey;
    } else if (/^https?:\/\//i.test(demeterKey)) {
      url = normalizeBlockfrostBase(demeterKey);
    } else if (/^dmtr_/i.test(demeterKey)) {
      url = `https://${demeterKey}.cardano-${networkName}.blockfrost-m1.demeter.run/api/v0`;
    } else {
      // Official Demeter 2026 Blockfrost port format (e.g. blockfrost... key on .dmtr.host)
      url = `https://cardano-${networkName}.blockfrost-m1.dmtr.host/api/v0`;
      headerApiKey = demeterKey;
    }

    const provider = new BlockfrostProvider(url);
    const internal = provider as unknown as {
      _axiosInstance?: {
        defaults?: { headers?: { common?: Record<string, string> } };
      };
      _network?: string;
    };
    internal._network = networkName;
    if (headerApiKey && internal._axiosInstance?.defaults?.headers?.common) {
      internal._axiosInstance.defaults.headers.common["dmtr-api-key"] =
        headerApiKey;
      internal._axiosInstance.defaults.headers.common["project_id"] =
        headerApiKey;
    }

    return {
      provider,
      providerLabel: `Demeter (${networkName})`,
      network: networkName,
      networkName,
      networkId,
    };
  }
  if (blockfrostKey) {
    return {
      provider: new BlockfrostProvider(blockfrostKey),
      providerLabel: `Blockfrost (${networkName})`,
      network: networkName,
      networkName,
      networkId,
    };
  }
  const koiosNet = networkName === "mainnet" ? "api" : networkName;
  return {
    provider: koiosKey
      ? new KoiosProvider(koiosNet, koiosKey)
      : new KoiosProvider(koiosNet),
    providerLabel: koiosKey
      ? `Koios API (${networkName})`
      : `Koios Public (${networkName})`,
    network: networkName,
    networkName,
    networkId,
  };
}

export function loadPreprodManifest(): PreprodManifest | null {
  const candidates = [
    resolve(process.cwd(), "..", "deployments", "preprod.json"),
    resolve(process.cwd(), "deployments", "preprod.json"),
  ];
  for (const file of candidates) {
    if (existsSync(file)) {
      return JSON.parse(readFileSync(file, "utf-8")) as PreprodManifest;
    }
  }
  return null;
}

export async function getAdaFxRates(): Promise<FxRates> {
  if (cachedFx && Date.now() < cachedFx.expiresAt) {
    return cachedFx.rates;
  }
  try {
    const res = await fetch(
      "https://api.coingecko.com/api/v3/simple/price?ids=cardano&vs_currencies=usd,ngn,eur",
      { signal: AbortSignal.timeout(4000) },
    );
    if (res.ok) {
      const json = (await res.json()) as {
        cardano?: { usd?: number; ngn?: number; eur?: number };
      };
      if (json.cardano?.usd && json.cardano?.ngn && json.cardano?.eur) {
        const rates: FxRates = {
          usd: json.cardano.usd,
          ngn: json.cardano.ngn,
          eur: json.cardano.eur,
          source: "coingecko",
          updatedAt: new Date().toISOString(),
        };
        cachedFx = { rates, expiresAt: Date.now() + 120_000 };
        return rates;
      }
    }
  } catch {
    // Graceful offline fallback
  }
  return {
    usd: 0.68,
    ngn: 1050,
    eur: 0.63,
    source: "fallback",
    updatedAt: new Date().toISOString(),
  };
}

/** Build a read-only CIP-30-compatible TxWallet wrapper for server-side CBOR construction. */
export function makeRemoteCip30Wallet(params: {
  changeAddress: string;
  utxos: unknown[];
  collateral?: unknown[];
}): TxWallet {
  return {
    getChangeAddress: async () => params.changeAddress,
    getUtxos: async () => params.utxos as never,
    getCollateral: async () => (params.collateral ?? []) as never,
    getUsedAddresses: async () => [params.changeAddress],
    getUnusedAddresses: async () => [],
    getRewardAddresses: async () => [],
    getNetworkId: async () => 0,
    getBalance: async () => "",
    signTx: async () => {
      throw new Error("Signing happens in the browser CIP-30 wallet");
    },
    signData: async () => {
      throw new Error("Signing happens in the browser CIP-30 wallet");
    },
    submitTx: async () => {
      throw new Error("Submission happens in the browser CIP-30 wallet");
    },
  } as unknown as TxWallet;
}

export async function getLiveProtocolSnapshot(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && cachedSnapshot && cachedSnapshot.expiresAt > now) {
    return cachedSnapshot.data;
  }
  const data = await fetchFreshProtocolSnapshot();
  cachedSnapshot = { data, expiresAt: now + 15_000 };
  return data;
}

async function fetchFreshProtocolSnapshot() {
  const ctx = getCardanoServerContext();
  const manifest = loadPreprodManifest();
  const fx = await getAdaFxRates();

  if (!manifest) {
    return {
      deployed: false,
      network: ctx.networkName,
      providerLabel: ctx.providerLabel,
      fx,
      protocolParams: null,
      vault: null,
      invoices: [],
      payrollStreams: [],
      contacts: [],
      contracts: null,
      txHashes: {},
      liveReadError: "No deployments/preprod.json manifest found yet.",
    };
  }

  let liveReadError: string | null = null;
  let protocolParams: LintelParams = {
    pauseProtocol: manifest.initialParams.pauseProtocol,
    feeBps: manifest.initialParams.feeBps,
    feeCollector: manifest.initialParams.feeCollector,
    minFeeLovelace: BigInt(manifest.initialParams.minFeeLovelace),
  };
  let settingsUtxoRef: string | null = null;

  let vaultLive: {
    utxoRef: string | null;
    lovelace: string;
    accSpend: number;
    periodEndMs: number;
    maxSpendLovelace: string;
    periodIntervalMs: number;
    spenderHashes: string[];
    allowedRecipients: string[];
    name: string;
    walletAddress: string;
    walletPolicyId: string;
    membersCount: number;
    threshold: number;
  } | null = null;

  let invoices: Array<{
    utxoRef: string;
    txHash: string;
    outputIndex: number;
    nftName: string;
    supplier: string;
    supplierVkh: string;
    vaultPolicy: string;
    amountLovelace: string;
    currencyCode: string;
    fiatAmountMinor: string;
    contentHash: string;
    duePosix: number;
  }> = [];

  let payrollStreams: Array<{
    utxoRef: string;
    txHash: string;
    outputIndex: number;
    beneficiaryHash: string;
    lockerHash: string;
    totalLovelace: string;
    remainingLovelace: string;
    vestedLovelace: string;
    claimableLovelace: string;
    progressPct: number;
    startTime: number;
    endTime: number;
    recoveryTime: number;
  }> = [];

  try {
    const nowMs = await chainTime(ctx.provider);

    // 1. Live ProtocolSettings UTxO
    const settingsUtxo = await findSettingsUtxo(
      ctx.provider,
      manifest.protocolSettingsRef,
    );
    if (settingsUtxo?.output.plutusData) {
      settingsUtxoRef = `${settingsUtxo.input.txHash}#${settingsUtxo.input.outputIndex}`;
      const decoded = decodeLintelSettings(
        settingsUtxo.output.plutusData,
        ctx.networkId,
      );
      protocolParams = decoded.state.current;
    }

    // 2. Live Treasury Vault UTxO
    if (manifest.vault) {
      const state = await fetchVaultState(
        ctx.provider,
        manifest.vault,
        ctx.networkId,
      );
      const derived = deriveVault(manifest.vault, ctx.networkId);
      vaultLive = {
        utxoRef: state
          ? `${state.utxo.input.txHash}#${state.utxo.input.outputIndex}`
          : null,
        lovelace: state ? state.lovelace.toString() : "0",
        accSpend: state ? state.periodState.accSpend : 0,
        periodEndMs: state ? state.periodState.period : 0,
        maxSpendLovelace: manifest.vault.maxSpendLovelace,
        periodIntervalMs: manifest.vault.periodIntervalMs,
        spenderHashes: state
          ? state.spenderHashes
          : [
              derived.periodLimitHash,
              derived.allowListHash,
              derived.lintelPolicyHash,
            ],
        allowedRecipients: manifest.vault.allowedRecipients,
        name: manifest.vault.name,
        walletAddress: derived.walletAddress,
        walletPolicyId: derived.walletPolicyId,
        membersCount: manifest.vault.walletConfig.members.length,
        threshold: manifest.vault.walletConfig.threshold,
      };
    }

    // 3. Live open Invoice NFTs
    const open = await fetchOpenInvoices(
      ctx.provider,
      manifest.protocolSettingsRef,
      ctx.networkId,
    );
    invoices = open.map((inv) => ({
      utxoRef: `${inv.utxo.input.txHash}#${inv.utxo.input.outputIndex}`,
      txHash: inv.utxo.input.txHash,
      outputIndex: inv.utxo.input.outputIndex,
      nftName: inv.nftName,
      supplier: inv.supplier,
      supplierVkh: inv.supplierVkh,
      vaultPolicy: inv.vaultPolicy,
      amountLovelace: inv.amountLovelace.toString(),
      currencyCode: inv.currencyCode,
      fiatAmountMinor: inv.fiatAmountMinor.toString(),
      contentHash: inv.contentHash,
      duePosix: inv.duePosix,
    }));

    // 4. Live Payroll Vesting Streams (filtered to our vault admin or demo employees)
    const streams = await fetchPayrollStreams(
      ctx.provider,
      ctx.networkId,
      nowMs,
      manifest.protocolSettings.authKeyHash,
    );
    payrollStreams = streams.map((s) => ({
      utxoRef: `${s.utxo.input.txHash}#${s.utxo.input.outputIndex}`,
      txHash: s.utxo.input.txHash,
      outputIndex: s.utxo.input.outputIndex,
      beneficiaryHash: s.datum.beneficiary.hash,
      lockerHash: s.datum.locker.hash,
      totalLovelace: s.totalLovelace.toString(),
      remainingLovelace: s.remainingLovelace.toString(),
      vestedLovelace: s.vestedLovelace.toString(),
      claimableLovelace: s.claimableLovelace.toString(),
      progressPct: s.progressPct,
      startTime: s.datum.startTime,
      endTime: s.datum.endTime,
      recoveryTime: s.datum.recoveryTime,
    }));
  } catch (err) {
    liveReadError = err instanceof Error ? err.message : String(err);
  }

  const escrow = deriveInvoiceEscrow(
    manifest.protocolSettingsRef,
    ctx.networkId,
  );
  const derivedVault = manifest.vault
    ? deriveVault(manifest.vault, ctx.networkId)
    : null;

  return {
    deployed: true,
    deployedAt: manifest.deployedAt,
    network: ctx.networkName,
    providerLabel: ctx.providerLabel,
    fx,
    protocolParams: {
      pauseProtocol: protocolParams.pauseProtocol,
      feeBps: protocolParams.feeBps,
      feeCollector: protocolParams.feeCollector,
      minFeeLovelace: protocolParams.minFeeLovelace.toString(),
      settingsUtxoRef,
    },
    vault: vaultLive,
    invoices,
    payrollStreams,
    contacts: manifest.demoContacts ?? [],
    contracts: {
      protocolSettings: manifest.protocolSettingsRef,
      invoiceEscrow: { policyId: escrow.policyId, address: escrow.address },
      vestingScriptAddress: manifest.vestingScriptAddress,
      vault: derivedVault
        ? {
            walletAddress: derivedVault.walletAddress,
            walletPolicyId: derivedVault.walletPolicyId,
            configSettingsAddress: derivedVault.configSettingsRef.address,
            configSettingsPolicyId: derivedVault.configSettingsRef.policyId,
            periodLimitHash: derivedVault.periodLimitHash,
            allowListHash: derivedVault.allowListHash,
            lintelPolicyHash: derivedVault.lintelPolicyHash,
          }
        : null,
    },
    txHashes: manifest.txHashes ?? {},
    liveReadError,
  };
}

export { LintelVaultContract, LintelInvoiceContract, LintelPayrollContract };
