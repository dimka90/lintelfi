// Lightweight, zero-WASM browser CIP-30 wallet connector for Cardano preprod.
// Talks to Lace, Eternl, Nami, Yoroi, Typhon, Vespr via `window.cardano`.

export type Cip30ProviderInfo = {
  id: string;
  name: string;
  icon?: string;
};

export type Cip30Api = {
  getNetworkId(): Promise<number>;
  getChangeAddress(): Promise<string>;
  getUtxos(): Promise<string[] | undefined>;
  getCollateral?: (params?: { amount?: string }) => Promise<string[] | undefined>;
  getBalance(): Promise<string>;
  signTx(txCbor: string, partialSign?: boolean): Promise<string>;
  submitTx(txCbor: string): Promise<string>;
};

export type ConnectedWallet = {
  id: string;
  name: string;
  networkId: number;
  changeAddressHex: string;
  balanceLovelace?: bigint;
  api: Cip30Api;
};

type WindowCardano = Record<
  string,
  {
    name?: string;
    icon?: string;
    apiVersion?: string;
    isEnabled?: () => Promise<boolean>;
    enable?: () => Promise<Cip30Api>;
  }
>;

const PREFERRED_ORDER = ["lace", "eternl", "nami", "yoroi", "vespr", "typhoncip30", "flint"];
const STORAGE_KEY = "lintelfi_cip30_wallet";

function parseCborUint(bytes: Uint8Array, offset: number): bigint | null {
  if (offset >= bytes.length) return null;
  const head = bytes[offset];
  const major = head >> 5;
  const info = head & 0x1f;
  if (major !== 0) return null;
  if (info < 24) return BigInt(info);
  const len = info === 24 ? 1 : info === 25 ? 2 : info === 26 ? 4 : info === 27 ? 8 : 0;
  if (!len || offset + 1 + len > bytes.length) return null;
  let val = 0n;
  for (let i = 0; i < len; i++) {
    val = (val << 8n) | BigInt(bytes[offset + 1 + i]);
  }
  return val;
}

/** Decode lovelace from CIP-30 `getBalance()` CBOR hex (`uint` or `[uint, multiasset]`). */
export function parseCborBalanceLovelace(hex: string): bigint | null {
  try {
    const clean = hex.trim().replace(/^0x/i, "");
    if (!clean || clean.length % 2 !== 0) return null;
    const bytes = new Uint8Array(clean.length / 2);
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    }
    if (bytes.length === 0) return null;
    const first = bytes[0];
    // Major type 4 (array of [coin, multiasset]) -> lovelace starts at byte 1
    if ((first >> 5) === 4) {
      return parseCborUint(bytes, 1);
    }
    return parseCborUint(bytes, 0);
  } catch {
    return null;
  }
}

export function getSavedWalletId(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

export function disconnectCip30Wallet(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function detectCip30Wallets(): Cip30ProviderInfo[] {
  if (typeof window === "undefined") return [];
  const cardano = (window as unknown as { cardano?: WindowCardano }).cardano;
  if (!cardano) return [];
  const found: Cip30ProviderInfo[] = [];
  for (const [id, entry] of Object.entries(cardano)) {
    if (entry && typeof entry.enable === "function" && entry.name) {
      found.push({ id, name: entry.name, icon: entry.icon });
    }
  }
  return found.sort((a, b) => {
    const ai = PREFERRED_ORDER.indexOf(a.id.toLowerCase());
    const bi = PREFERRED_ORDER.indexOf(b.id.toLowerCase());
    return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
  });
}

export async function connectCip30Wallet(id: string): Promise<ConnectedWallet> {
  const cardano = (window as unknown as { cardano?: WindowCardano }).cardano;
  const entry = cardano?.[id];
  if (!entry || typeof entry.enable !== "function") {
    throw new Error(`Cardano wallet "${id}" is not available in this browser.`);
  }
  const api = await entry.enable();
  const networkId = await api.getNetworkId();
  if (networkId !== 0) {
    throw new Error(
      "Connected wallet is on Mainnet. Please switch your wallet network to Cardano Preprod testnet.",
    );
  }
  const changeAddressHex = await api.getChangeAddress();
  let balanceLovelace: bigint | undefined;
  try {
    const balHex = await api.getBalance();
    const parsed = parseCborBalanceLovelace(balHex);
    if (parsed !== null) balanceLovelace = parsed;
  } catch {
    // Non-fatal
  }
  try {
    window.localStorage.setItem(STORAGE_KEY, id);
  } catch {
    // Ignore storage errors
  }
  return {
    id,
    name: entry.name ?? id,
    networkId,
    changeAddressHex,
    balanceLovelace,
    api,
  };
}

/** Silently reconnect a previously connected CIP-30 wallet across pages/reloads. */
export async function reconnectSavedWallet(): Promise<ConnectedWallet | null> {
  const savedId = getSavedWalletId();
  if (!savedId || typeof window === "undefined") return null;
  const cardano = (window as unknown as { cardano?: WindowCardano }).cardano;
  const entry = cardano?.[savedId];
  if (!entry || typeof entry.enable !== "function") return null;
  try {
    if (typeof entry.isEnabled === "function") {
      const enabled = await entry.isEnabled();
      if (!enabled) return null;
    }
    return await connectCip30Wallet(savedId);
  } catch {
    return null;
  }
}

/**
 * Assemble an unsigned Cardano Plutus V3 transaction on the server, sign it
 * locally inside the user's CIP-30 wallet (private keys never leave the browser),
 * and submit to Cardano preprod.
 */
export async function executeCip30Action(
  wallet: ConnectedWallet,
  action: Record<string, unknown>,
): Promise<{ txHash: string; summary: string }> {
  const utxos = (await wallet.api.getUtxos()) ?? [];
  if (utxos.length === 0) {
    throw new Error(
      "Your connected Preprod wallet has no UTxOs. Fund it from the Cardano Preprod faucet first.",
    );
  }
  const collateral = wallet.api.getCollateral
    ? ((await wallet.api.getCollateral()) ?? [])
    : [];

  const buildRes = await fetch("/api/tx/build", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      changeAddress: wallet.changeAddressHex,
      utxos,
      collateral,
      action,
    }),
  });
  const buildData = (await buildRes.json()) as {
    unsignedTxCbor?: string;
    txHash?: string;
    summary?: string;
    error?: string;
  };
  if (!buildRes.ok || !buildData.unsignedTxCbor) {
    throw new Error(buildData.error ?? "Failed to build Cardano transaction");
  }

  // CIP-30 `signTx(tx, true)` returns a CBOR witness set. Send it together with
  // the unsigned tx to `/api/tx/submit` which merges witnesses via MeshJS and
  // submits directly to Cardano preprod.
  const witnessSetCbor = await wallet.api.signTx(buildData.unsignedTxCbor, true);
  const submitRes = await fetch("/api/tx/submit", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      unsignedTxCbor: buildData.unsignedTxCbor,
      witnessSetCbor,
    }),
  });
  const submitData = (await submitRes.json()) as { txHash?: string; error?: string };
  if (!submitRes.ok || !submitData.txHash) {
    throw new Error(submitData.error ?? "Transaction submission failed");
  }
  return { txHash: submitData.txHash, summary: buildData.summary ?? "Submitted" };
}
