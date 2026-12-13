import { NextResponse } from "next/server";
import { fetchOpenInvoices, fetchPayrollStreams } from "lintelfi-off-chain";
import {
  getCardanoServerContext,
  LintelInvoiceContract,
  LintelPayrollContract,
  LintelVaultContract,
  loadPreprodManifest,
  makeRemoteCip30Wallet,
} from "@/lib/cardano-server";

export const dynamic = "force-dynamic";

type BuildRequest = {
  changeAddress: string;
  utxos: unknown[];
  collateral?: unknown[];
  action:
    | { type: "vault_deposit"; lovelace: string }
    | {
        type: "vault_batch_spend";
        payouts: Array<{ address: string; lovelace: string }>;
      }
    | {
        type: "invoice_create";
        supplier: string;
        amountLovelace: string;
        currencyCode: string;
        fiatAmountMinor: string;
        contentHash: string;
        dueDays: number;
      }
    | { type: "invoice_batch_settle"; utxoRefs: string[] }
    | { type: "invoice_cancel"; utxoRef: string }
    | {
        type: "payroll_create";
        beneficiaryAddress: string;
        totalLovelace: string;
        durationDays: number;
      }
    | { type: "payroll_claim"; utxoRef: string };
};

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as BuildRequest;
    const ctx = getCardanoServerContext();
    const manifest = loadPreprodManifest();
    if (!manifest) {
      return NextResponse.json(
        { error: "No preprod deployment manifest found." },
        { status: 400 },
      );
    }

    const wallet = makeRemoteCip30Wallet({
      changeAddress: body.changeAddress,
      utxos: body.utxos,
      collateral: body.collateral,
    });

    const { action } = body;

    if (action.type === "vault_deposit") {
      if (!manifest.vault) throw new Error("No vault in deployment manifest");
      const vault = new LintelVaultContract({
        provider: ctx.provider,
        wallet,
        network: ctx.network,
        deployment: manifest.vault,
      });
      const built = await vault.deposit(BigInt(action.lovelace));
      return NextResponse.json({
        unsignedTxCbor: built.tx,
        txHash: built.txHash,
        summary: `Deposit ${(Number(action.lovelace) / 1_000_000).toFixed(2)} ADA into ${manifest.vault.name}`,
      });
    }

    if (action.type === "vault_batch_spend") {
      if (!manifest.vault) throw new Error("No vault in deployment manifest");
      const vault = new LintelVaultContract({
        provider: ctx.provider,
        wallet,
        network: ctx.network,
        deployment: manifest.vault,
      });
      const res = await vault.batchSpend({
        payouts: action.payouts.map((p) => ({
          address: p.address,
          lovelace: BigInt(p.lovelace),
        })),
      });
      return NextResponse.json({
        unsignedTxCbor: res.built.tx,
        txHash: res.built.txHash,
        summary: `Atomic payout of ${(Number(res.totalPayoutLovelace) / 1_000_000).toFixed(2)} ADA (+${(Number(res.protocolFeeLovelace) / 1_000_000).toFixed(2)} ADA protocol fee)`,
      });
    }

    if (action.type === "invoice_create") {
      const invContract = new LintelInvoiceContract({
        provider: ctx.provider,
        wallet,
        network: ctx.network,
        settings: manifest.protocolSettingsRef,
      });
      const duePosix =
        Date.now() + Math.max(1, action.dueDays) * 24 * 60 * 60 * 1000;
      const res = await invContract.createInvoice({
        supplier: action.supplier,
        amountLovelace: BigInt(action.amountLovelace),
        currencyCode: action.currencyCode || "USD",
        fiatAmountMinor: BigInt(action.fiatAmountMinor || "0"),
        contentHash:
          /^[0-9a-f]{64}$/i.test(action.contentHash)
            ? action.contentHash
            : "ab".repeat(32),
        duePosix,
      });
      return NextResponse.json({
        unsignedTxCbor: res.built.tx,
        txHash: res.built.txHash,
        summary: `Mint Invoice NFT (${res.nftName.slice(0, 12)}…) for ${(Number(action.amountLovelace) / 1_000_000).toFixed(2)} ADA`,
      });
    }

    if (action.type === "invoice_batch_settle") {
      const open = await fetchOpenInvoices(
        ctx.provider,
        manifest.protocolSettingsRef,
        ctx.networkId,
      );
      const selected = open.filter((inv) =>
        action.utxoRefs.includes(
          `${inv.utxo.input.txHash}#${inv.utxo.input.outputIndex}`,
        ),
      );
      if (selected.length === 0) {
        throw new Error("Selected invoice UTxO(s) are no longer open on chain.");
      }
      const invContract = new LintelInvoiceContract({
        provider: ctx.provider,
        wallet,
        network: ctx.network,
        settings: manifest.protocolSettingsRef,
      });
      const res = await invContract.settleInvoices(selected);
      return NextResponse.json({
        unsignedTxCbor: res.built.tx,
        txHash: res.built.txHash,
        summary: `Atomically settle ${selected.length} invoice(s): ${(Number(res.totalSupplierLovelace) / 1_000_000).toFixed(2)} ADA + ${(Number(res.totalFeeLovelace) / 1_000_000).toFixed(2)} ADA protocol fee`,
      });
    }

    if (action.type === "invoice_cancel") {
      const open = await fetchOpenInvoices(
        ctx.provider,
        manifest.protocolSettingsRef,
        ctx.networkId,
      );
      const target = open.find(
        (inv) =>
          `${inv.utxo.input.txHash}#${inv.utxo.input.outputIndex}` ===
          action.utxoRef,
      );
      if (!target) throw new Error("Invoice UTxO not found on chain.");
      const invContract = new LintelInvoiceContract({
        provider: ctx.provider,
        wallet,
        network: ctx.network,
        settings: manifest.protocolSettingsRef,
      });
      const built = await invContract.cancelInvoice(target);
      return NextResponse.json({
        unsignedTxCbor: built.tx,
        txHash: built.txHash,
        summary: `Cancel invoice NFT (${target.nftName.slice(0, 12)}…)`,
      });
    }

    if (action.type === "payroll_create") {
      const payroll = new LintelPayrollContract({
        provider: ctx.provider,
        wallet,
        network: ctx.network,
      });
      const now = Date.now();
      const durationMs = Math.max(1, action.durationDays) * 24 * 60 * 60 * 1000;
      const res = await payroll.createStream({
        beneficiaryAddress: action.beneficiaryAddress,
        totalLovelace: BigInt(action.totalLovelace),
        startTimeMs: now,
        endTimeMs: now + durationMs,
        recoveryTimeMs: now + durationMs + 30 * 24 * 60 * 60 * 1000,
      });
      return NextResponse.json({
        unsignedTxCbor: res.built.tx,
        txHash: res.built.txHash,
        summary: `Lock ${(Number(action.totalLovelace) / 1_000_000).toFixed(2)} ADA linear payroll stream (${action.durationDays} days)`,
      });
    }

    if (action.type === "payroll_claim") {
      const streams = await fetchPayrollStreams(ctx.provider, ctx.networkId);
      const target = streams.find(
        (s) =>
          `${s.utxo.input.txHash}#${s.utxo.input.outputIndex}` === action.utxoRef,
      );
      if (!target) throw new Error("Payroll stream UTxO not found on chain.");
      const payroll = new LintelPayrollContract({
        provider: ctx.provider,
        wallet,
        network: ctx.network,
      });
      const built = await payroll.claimStream(target.utxo, target.datum);
      return NextResponse.json({
        unsignedTxCbor: built.tx,
        txHash: built.txHash,
        summary: `Claim vested payroll ADA from stream ${action.utxoRef.slice(0, 12)}…`,
      });
    }

    return NextResponse.json({ error: "Unsupported action type" }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 400 },
    );
  }
}
