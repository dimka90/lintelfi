import { setDefaultResultOrder } from "node:dns";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

try {
  setDefaultResultOrder("ipv4first");
} catch {
  // Ignore on runtimes that disallow overriding DNS order
}

import { config as loadDotenv } from "dotenv";
import {
  BlockfrostProvider,
  customNetwork,
  KoiosProvider,
  MeshWallet,
  type NetworkInput,
  YaciProvider,
} from "@meshsdk/core";

import {
  chainTime,
  type LintelParams,
  LintelSettingsContract,
  type SettingsDeployment,
} from "./settings.js";
import { type VaultDeployment } from "./vault.js";

// Node-only helpers: environment loading, provider creation (Yaci DevKit,
// Blockfrost, Demeter, or Koios), deployment persistence, and chain polling.

const NETWORK_IDS = { preview: 0, preprod: 0, mainnet: 1 } as const;
export type Network = keyof typeof NETWORK_IDS;

const demeterUrl = (network: Network, apiKey: string) => {
  const trimmed = apiKey.trim();
  if (/^https?:\/\//i.test(trimmed)) {
    const cleaned = trimmed.replace(/\/+$/, "");
    try {
      const parsed = new URL(cleaned);
      return parsed.pathname === "/" || parsed.pathname === ""
        ? `${cleaned}/api/v0`
        : cleaned;
    } catch {
      return cleaned;
    }
  }
  return `https://${trimmed}.cardano-${network}.blockfrost-m1.demeter.run/api/v0`;
};

export type ChainProvider = BlockfrostProvider | YaciProvider | KoiosProvider;

export type ProviderConfig =
  | { kind: "yaci"; url: string; adminUrl?: string }
  | { kind: "blockfrost"; keyOrUrl: string }
  | { kind: "koios"; network: Network; apiKey?: string };

export type LintelEnv = {
  network: Network;
  networkId: 0 | 1;
  provider: ProviderConfig;
  mnemonic: string[];
};

export type EnvResult =
  | { ok: true; env: LintelEnv }
  | { ok: false; missing: string[] };

/** Persisted full-protocol deployment manifest (safe to commit — public chain IDs only). */
export type ProtocolDeploymentManifest = {
  network: Network;
  deployedAt: string;
  operatorAddress?: string;
  protocolSettings: SettingsDeployment;
  protocolSettingsRef: {
    policyId: string;
    tokenName: string;
    address: string;
  };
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
  demoContacts?: Array<{
    id: string;
    name: string;
    category: string;
    address: string;
    verified: boolean;
  }>;
  txHashes?: Record<string, string>;
};

/**
 * Load LintelFi environment variables without overriding values already set in
 * `process.env`. Connection priority (respecting the cardano-init `.env` seam):
 *
 *   1. `INDEXER_URL` set        -> local Yaci DevKit devnet
 *   2. `BLOCKFROST_API_KEY` set -> Blockfrost API (standard project ID or custom URL)
 *   3. `DEMETER_API_KEY` set    -> Demeter Blockfrost-compatible endpoint
 *   4. Otherwise                -> Koios (`KOIOS_API_KEY` optional; public tier works)
 */
export function loadEnv(
  envFiles = ["../.env", ".env.local", ".env"],
): EnvResult {
  for (const path of envFiles) {
    if (existsSync(path)) loadDotenv({ path, override: false });
  }

  const network = ((process.env.CARDANO_NETWORK ?? "").trim() || "preprod") as Network;
  const mnemonicRaw = process.env.MNEMONIC ?? "";
  const indexerUrl = (process.env.INDEXER_URL ?? "").trim();

  const missing: string[] = [];
  if (!(network in NETWORK_IDS)) {
    missing.push("CARDANO_NETWORK (one of preprod|preview|mainnet)");
  }

  let provider: ProviderConfig;
  if (indexerUrl) {
    const adminUrl = (process.env.YACI_ADMIN_URL ?? "").trim();
    provider = { kind: "yaci", url: indexerUrl, adminUrl: adminUrl || undefined };
  } else if ((process.env.DEMETER_API_KEY ?? "").trim()) {
    provider = {
      kind: "blockfrost",
      keyOrUrl: demeterUrl(
        network in NETWORK_IDS ? network : "preprod",
        process.env.DEMETER_API_KEY!.trim(),
      ),
    };
  } else if ((process.env.BLOCKFROST_API_KEY ?? "").trim()) {
    provider = {
      kind: "blockfrost",
      keyOrUrl: process.env.BLOCKFROST_API_KEY!.trim(),
    };
  } else {
    provider = {
      kind: "koios",
      network: network in NETWORK_IDS ? network : "preprod",
      apiKey: (process.env.KOIOS_API_KEY ?? "").trim() || undefined,
    };
  }

  if (!mnemonicRaw.trim()) missing.push("MNEMONIC");
  if (missing.length > 0) return { ok: false, missing };

  return {
    ok: true,
    env: {
      network,
      networkId: NETWORK_IDS[network],
      provider,
      mnemonic: mnemonicRaw.trim().split(/\s+/),
    },
  };
}

/** Construct a MeshJS provider from the resolved environment config. */
export function createProvider(config: ProviderConfig): ChainProvider {
  if (config.kind === "yaci") {
    return config.adminUrl
      ? new YaciProvider(config.url, config.adminUrl)
      : new YaciProvider(config.url);
  }
  if (config.kind === "blockfrost") {
    return new BlockfrostProvider(config.keyOrUrl);
  }
  const koiosNetwork = config.network === "mainnet" ? "api" : config.network;
  return config.apiKey
    ? new KoiosProvider(koiosNetwork, config.apiKey)
    : new KoiosProvider(koiosNetwork);
}

/** Resolve the MeshJS network descriptor (named public network or devnet slot clock). */
export async function resolveNetwork(
  env: LintelEnv,
  provider: ChainProvider,
): Promise<NetworkInput> {
  if (env.provider.kind !== "yaci") return env.network;

  let slotLengthMs = 1000;
  let epochLength = 432000;
  let magic: number | undefined;
  try {
    const genesis = await provider.get("genesis");
    if (Number(genesis?.slot_length) > 0) slotLengthMs = Number(genesis.slot_length) * 1000;
    if (Number(genesis?.epoch_length) > 0) epochLength = Number(genesis.epoch_length);
    if (Number.isSafeInteger(genesis?.network_magic)) magic = genesis.network_magic;
  } catch {
    // Yaci Store uses 1 s slots by default.
  }
  const block = await provider.get("blocks/latest");
  const slot = Number(block?.slot);
  const time = Number(block?.time);
  if (!Number.isFinite(slot) || !Number.isFinite(time)) {
    throw new Error("The devnet returned no latest block to derive its slot timing");
  }
  return customNetwork({
    name: "devnet",
    magic,
    systemStart: time * 1000 - slot * slotLengthMs,
    slotLengthMs,
    epochLength,
  });
}

export const DEPLOYMENT_FILE = "settings.json";

export function loadDeployment(path = DEPLOYMENT_FILE): SettingsDeployment | null {
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, "utf-8")) as SettingsDeployment;
}

export function saveDeployment(
  deployment: SettingsDeployment,
  path = DEPLOYMENT_FILE,
): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(deployment, null, 2)}\n`);
}

export function saveManifest(
  manifest: ProtocolDeploymentManifest,
  path: string,
): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`);
}

export function loadManifest(path: string): ProtocolDeploymentManifest | null {
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, "utf-8")) as ProtocolDeploymentManifest;
}

export async function createWalletFromEnv(env: LintelEnv): Promise<{
  wallet: MeshWallet;
  provider: ChainProvider;
}> {
  const provider = createProvider(env.provider);
  const wallet = new MeshWallet({
    networkId: env.networkId,
    fetcher: provider,
    submitter: provider,
    key: { type: "mnemonic", words: env.mnemonic },
  });
  await wallet.init();
  return { wallet, provider };
}

export async function createSettingsFromEnv(options: {
  env: LintelEnv;
  deployment: SettingsDeployment;
  proposeTtlMs?: number;
}): Promise<{
  settings: LintelSettingsContract;
  wallet: MeshWallet;
  provider: ChainProvider;
  network: NetworkInput;
}> {
  const { wallet, provider } = await createWalletFromEnv(options.env);
  const network = await resolveNetwork(options.env, provider);
  const settings = new LintelSettingsContract({
    provider,
    wallet,
    network,
    deployment: options.deployment,
    proposeTtlMs: options.proposeTtlMs,
  });
  return { settings, wallet, provider, network };
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Wait until a submitted transaction is indexed and visible on chain. */
export async function waitForTx(
  provider: ChainProvider,
  txHash: string,
  address?: string,
  timeoutMs = 180_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const utxos = await provider.fetchUTxOs(txHash);
      if (
        utxos.length > 0 &&
        (address === undefined ||
          (await provider.fetchAddressUTxOs(address)).some(
            (u) => u.input.txHash === txHash,
          ))
      ) {
        return;
      }
    } catch {
      // Not indexed yet
    }
    await wait(provider instanceof YaciProvider ? 2000 : 5000);
  }
  throw new Error(`tx ${txHash} was not confirmed in time`);
}

/** Wait until chain block time advances past `time` (POSIX ms). */
export async function waitUntil(
  provider: ChainProvider,
  time: number,
  timeoutMs = 600_000,
): Promise<void> {
  const ms = time - Date.now();
  if (ms > 0) await wait(ms);
  const deadline = Date.now() + timeoutMs;
  while ((await chainTime(provider)) < time) {
    if (Date.now() > deadline) throw new Error("the chain did not advance in time");
    await wait(2000);
  }
}

/** Top up a wallet on local Yaci DevKit (no-op on public networks). */
export async function topupOnDevnet(
  provider: ChainProvider,
  address: string,
  ada: string,
): Promise<boolean> {
  if (provider instanceof YaciProvider) {
    await provider.addressTopup(address, ada);
    return true;
  }
  return false;
}

export function serializeParams(params: LintelParams) {
  return {
    pauseProtocol: params.pauseProtocol,
    feeBps: params.feeBps,
    feeCollector: params.feeCollector,
    minFeeLovelace: params.minFeeLovelace.toString(),
  };
}
