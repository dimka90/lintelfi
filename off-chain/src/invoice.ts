import {
  applyParamsToScript,
  type BuiltTx,
  type Data,
  deserializeDatum,
  guard,
  type IFetcher,
  mConStr0,
  mConStr1,
  mint,
  networkConfig,
  type NetworkInput,
  output,
  type PartEntry,
  type PlutusScript,
  referenceInput,
  resolveScriptHash,
  serializeAddressObj,
  serializePlutusScript,
  spend,
  stringToHex,
  TxBuilder,
  type TxWallet,
  type UTxO,
  validity,
} from "@meshsdk/core";
import { addressToData, nftNameFromRef, nftNameOf } from "@contracts-library/meshjs";

import { getBundledValidators, LANGUAGE_VERSION } from "./blueprint.js";
import {
  calculateProtocolFee,
  chainTime,
  decodeLintelSettings,
  findSettingsUtxo,
  type LintelParams,
  type LintelProvider,
  normalizeInlineUtxo,
  paymentKeyHash,
  type SettingsRef,
} from "./settings.js";

// Browser-safe off-chain bindings for LintelFi's `invoice_escrow` multivalidator
// (on-chain/validators/invoice_escrow.ak).
//
// Single deployment per ProtocolSettings instance: one escrow script address
// and one Invoice NFT policy ID for all invoices across the protocol.

export type InvoiceDatumInput = {
  /** Full bech32 address of the supplier paid on settlement. */
  supplier: string;
  /** Payment key hash allowed to cancel before expiry (defaults to supplier's payment key). */
  supplierVkh?: string;
  /** Optional treasury vault policy ID scoping settlement ("" = any payer). */
  vaultPolicy?: string;
  /** Exact lovelace owed to the supplier. */
  amountLovelace: bigint;
  /** ISO currency tag, e.g. "NGN", "USD", "EUR", "ADA". */
  currencyCode: string;
  /** Fiat reference amount in minor units (e.g. kobo / cents). */
  fiatAmountMinor: bigint;
  /** 32-byte hex digest of off-chain invoice document / line items. */
  contentHash: string;
  /** POSIX ms deadline after which anyone can cancel an unpaid invoice. */
  duePosix: number;
};

export type DecodedInvoice = {
  utxo: UTxO;
  nftName: string;
  supplier: string;
  supplierVkh: string;
  vaultPolicy: string;
  amountLovelace: bigint;
  currencyCode: string;
  fiatAmountMinor: bigint;
  contentHash: string;
  duePosix: number;
};

export type DerivedInvoiceEscrow = {
  script: PlutusScript;
  policyId: string;
  address: string;
};

/** Derive the unique 32-byte Invoice NFT asset name from a consumed seed UTxO. */
export function invoiceTokenName(seedRef: {
  txHash: string;
  outputIndex: number;
}): string {
  return nftNameFromRef(seedRef);
}

/** Parameterize `invoice_escrow` for a given `ProtocolSettings` reference. */
export function deriveInvoiceEscrow(
  settings: SettingsRef,
  networkId: 0 | 1 = 0,
  compiledCode?: string,
): DerivedInvoiceEscrow {
  const code = compiledCode ?? getBundledValidators().invoiceEscrow;
  const parameterized = applyParamsToScript(
    code,
    [settings.policyId, settings.tokenName],
    "Mesh",
  );
  const script: PlutusScript = { code: parameterized, version: LANGUAGE_VERSION };
  const policyId = resolveScriptHash(script.code, script.version);
  const address = serializePlutusScript(script, undefined, networkId).address;
  return { script, policyId, address };
}

/** Encode `InvoiceDatum` to Plutus Data matching `on-chain/validators/invoice_escrow.ak`. */
export function encodeInvoiceDatum(input: InvoiceDatumInput): Data {
  if (input.amountLovelace <= 0n) {
    throw new Error("Invoice amountLovelace must be positive");
  }
  if (input.fiatAmountMinor < 0n) {
    throw new Error("Invoice fiatAmountMinor must be non-negative");
  }
  if (input.duePosix <= 0) {
    throw new Error("Invoice duePosix must be a positive POSIX ms timestamp");
  }
  const supplierVkh = input.supplierVkh ?? paymentKeyHash(input.supplier);
  return mConStr0([
    addressToData(input.supplier),
    supplierVkh,
    input.vaultPolicy ?? "",
    input.amountLovelace,
    stringToHex(input.currencyCode),
    input.fiatAmountMinor,
    input.contentHash,
    input.duePosix,
  ]);
}

/** Encode `SettledReceipt { invoice_ref }` inline datum for supplier payout outputs. */
export function encodeSettledReceipt(invoiceRef: {
  txHash: string;
  outputIndex: number;
}): Data {
  return mConStr0([mConStr0([invoiceRef.txHash, invoiceRef.outputIndex])]);
}

function hexToUtf8(hex: string): string {
  if (!hex) return "";
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return new TextDecoder().decode(bytes);
}

type PlutusJson = {
  constructor?: number | bigint;
  fields?: PlutusJson[];
  int?: number | bigint;
  bytes?: string;
};

/** Decode an inline `InvoiceDatum` CBOR string from an escrow UTxO. */
export function decodeInvoiceDatum(
  datumCbor: string,
  networkId: 0 | 1 = 0,
): Omit<DecodedInvoice, "utxo" | "nftName"> {
  const json = deserializeDatum<PlutusJson>(datumCbor);
  const fields = json.fields ?? [];
  if (fields.length !== 8) {
    throw new Error(`Expected 8-field InvoiceDatum, got ${fields.length}`);
  }
  const [
    supplierNode,
    supplierVkhNode,
    vaultPolicyNode,
    amountNode,
    currencyNode,
    fiatNode,
    hashNode,
    dueNode,
  ] = fields;
  return {
    supplier: serializeAddressObj(supplierNode as never, networkId),
    supplierVkh: supplierVkhNode?.bytes ?? "",
    vaultPolicy: vaultPolicyNode?.bytes ?? "",
    amountLovelace: BigInt(amountNode?.int ?? 0),
    currencyCode: hexToUtf8(currencyNode?.bytes ?? ""),
    fiatAmountMinor: BigInt(fiatNode?.int ?? 0),
    contentHash: hashNode?.bytes ?? "",
    duePosix: Number(dueNode?.int ?? 0),
  };
}

/** Query and decode all live open Invoice UTxOs sitting at `invoice_escrow`. */
export async function fetchOpenInvoices(
  fetcher: IFetcher,
  settings: SettingsRef,
  networkId: 0 | 1 = 0,
): Promise<DecodedInvoice[]> {
  const escrow = deriveInvoiceEscrow(settings, networkId);
  const utxos = await fetcher.fetchAddressUTxOs(escrow.address);
  const invoices: DecodedInvoice[] = [];
  for (const raw of utxos) {
    const utxo = normalizeInlineUtxo(raw);
    const nftName = nftNameOf(utxo, escrow.policyId);
    if (!nftName || !utxo.output.plutusData) continue;
    try {
      const decoded = decodeInvoiceDatum(utxo.output.plutusData, networkId);
      invoices.push({ utxo, nftName, ...decoded });
    } catch {
      // Ignore malformed UTxOs at the script address
    }
  }
  return invoices;
}

/** High-level builder for creating, batch-settling, and cancelling NFT invoices. */
export class LintelInvoiceContract {
  readonly escrow: DerivedInvoiceEscrow;
  readonly settings: SettingsRef;
  readonly networkId: 0 | 1;
  private readonly provider: LintelProvider;
  private readonly wallet: TxWallet;
  private readonly builder: TxBuilder;

  constructor(input: {
    provider: LintelProvider;
    wallet: TxWallet;
    network: NetworkInput;
    settings: SettingsRef;
  }) {
    this.provider = input.provider;
    this.wallet = input.wallet;
    this.settings = input.settings;
    this.networkId = networkConfig(input.network).networkId === 1 ? 1 : 0;
    this.escrow = deriveInvoiceEscrow(input.settings, this.networkId);
    this.builder = new TxBuilder({ network: input.network, provider: input.provider });
  }

  async listOpen(): Promise<DecodedInvoice[]> {
    return fetchOpenInvoices(this.provider, this.settings, this.networkId);
  }

  /**
   * Mint a unique one-shot Invoice NFT and lock `InvoiceDatum` at `invoice_escrow`.
   */
  async createInvoice(
    invoice: InvoiceDatumInput,
    minDepositLovelace = 2_000_000n,
  ): Promise<{ built: BuiltTx; nftName: string; unit: string }> {
    const { utxos } = await this.builder.readPayer(this.wallet);
    const seed = utxos[0];
    if (!seed) throw new Error("No UTxOs found in wallet");

    const seedRef = { txHash: seed.txHash, outputIndex: seed.outputIndex };
    const nftName = invoiceTokenName(seedRef);
    const unit = this.escrow.policyId + nftName;

    const built = await this.builder.build(
      [
        spend.pubKey({ utxo: seed, label: "invoiceSeed" }),
        mint.plutus({
          script: this.escrow.script,
          redeemer: {
            data: mConStr0([mConStr0([seedRef.txHash, seedRef.outputIndex])]),
          },
          assets: { [nftName]: 1n },
        }),
        output({
          address: this.escrow.address,
          value: { lovelace: minDepositLovelace, [unit]: 1n },
          datum: { type: "inline", data: encodeInvoiceDatum(invoice) },
          label: "invoiceEscrow",
        }),
      ],
      { payer: this.wallet },
    );
    return { built, nftName, unit };
  }

  /**
   * Atomically settle 1..N open invoices in ONE Cardano transaction:
   *   - Burns every invoice's unique NFT (making double payment impossible)
   *   - Pays each supplier a distinct `SettledReceipt { invoice_ref }` output
   *   - Pays the aggregate protocol fee (`sum(calculateProtocolFee)`) to `fee_collector`
   *   - Attaches the global `ProtocolSettings` reference input
   */
  async settleInvoices(
    invoices: DecodedInvoice[],
    options?: {
      /** Override fee payment for adversarial testing. */
      overrideFeeLovelace?: bigint;
      /** Skip receipt datum on payouts for adversarial testing. */
      omitReceiptDatum?: boolean;
    },
  ): Promise<{
    built: BuiltTx;
    totalSupplierLovelace: bigint;
    totalFeeLovelace: bigint;
    protocolParams: LintelParams;
  }> {
    if (invoices.length === 0) {
      throw new Error("Select at least one invoice to settle");
    }
    const settingsUtxo = await findSettingsUtxo(this.provider, this.settings);
    if (!settingsUtxo) {
      throw new Error(
        `ProtocolSettings UTxO not found at ${this.settings.address}`,
      );
    }
    const { state } = decodeLintelSettings(
      settingsUtxo.output.plutusData!,
      this.networkId,
    );
    const protocolParams = state.current;

    const totalSupplierLovelace = invoices.reduce(
      (sum, inv) => sum + inv.amountLovelace,
      0n,
    );
    const computedFee = invoices.reduce(
      (sum, inv) => sum + calculateProtocolFee(inv.amountLovelace, protocolParams),
      0n,
    );
    const totalFeeLovelace = options?.overrideFeeLovelace ?? computedFee;

    const burnAssets: Record<string, bigint> = {};
    for (const inv of invoices) {
      burnAssets[inv.nftName] = -1n;
    }

    const spendParts: PartEntry[] = invoices.map((inv, idx) =>
      spend.plutus({
        utxo: inv.utxo,
        script: this.escrow.script,
        redeemer: { data: mConStr0([]) }, // Settle
        label: `invoice_${idx}`,
      }),
    );

    const supplierOutputs: PartEntry[] = invoices.map((inv) =>
      output({
        address: inv.supplier,
        value: { lovelace: inv.amountLovelace },
        ...(options?.omitReceiptDatum
          ? {}
          : {
              datum: {
                type: "inline",
                data: encodeSettledReceipt({
                  txHash: inv.utxo.input.txHash,
                  outputIndex: inv.utxo.input.outputIndex,
                }),
              },
            }),
      }),
    );

    const feeOutput: PartEntry =
      totalFeeLovelace > 0n
        ? output({
            address: protocolParams.feeCollector,
            value: { lovelace: totalFeeLovelace },
          })
        : false;

    const built = await this.builder.build(
      [
        spendParts,
        mint.plutus({
          script: this.escrow.script,
          redeemer: { data: mConStr1([]) }, // BurnInvoice
          assets: burnAssets,
        }),
        referenceInput({ utxo: settingsUtxo, label: "protocolSettings" }),
        supplierOutputs,
        feeOutput,
      ],
      { payer: this.wallet },
    );

    return {
      built,
      totalSupplierLovelace,
      totalFeeLovelace,
      protocolParams,
    };
  }

  /**
   * Cancel an unpaid invoice and burn its NFT.
   * Allowed if signed by `invoice.supplierVkh` OR after `invoice.duePosix`.
   */
  async cancelInvoice(
    invoice: DecodedInvoice,
    options?: { byExpiry?: boolean; nowMs?: number },
  ): Promise<BuiltTx> {
    const parts: PartEntry[] = [
      spend.plutus({
        utxo: invoice.utxo,
        script: this.escrow.script,
        redeemer: { data: mConStr1([]) }, // Cancel
      }),
      mint.plutus({
        script: this.escrow.script,
        redeemer: { data: mConStr1([]) }, // BurnInvoice
        assets: { [invoice.nftName]: -1n },
      }),
    ];
    if (options?.byExpiry) {
      const now = options.nowMs ?? (await chainTime(this.provider));
      parts.push(validity({ from: Math.max(now, invoice.duePosix + 2000) }));
    } else {
      parts.push(guard.pubKey({ keyHash: invoice.supplierVkh }));
    }
    return this.builder.build(parts, { payer: this.wallet });
  }
}
