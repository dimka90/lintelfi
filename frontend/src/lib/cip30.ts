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
  api: Cip30Api;
};

type WindowCardano = Record<
  string,
  {
    name?: string;
    icon?: string;
    apiVersion?: string;
    enable?: () => Promise<Cip30Api>;
  }
>;

const PREFERRED_ORDER = ["lace", "eternl", "nami", "yoroi", "vespr", "typhoncip30", "flint"];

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
  return {
    id,
    name: entry.name ?? id,
    networkId,
    changeAddressHex,
    api,
  };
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
