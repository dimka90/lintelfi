import { NextResponse } from "next/server";
import { evaluateCopilotInstruction } from "lintelfi-off-chain";
import { getLiveProtocolSnapshot } from "@/lib/cardano-server";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as { text?: string };
    const text = (body.text ?? "").trim();
    if (!text) {
      return NextResponse.json({ error: "Instruction text is required" }, { status: 400 });
    }

    const snap = await getLiveProtocolSnapshot();
    if (!snap.deployed || !snap.vault || !snap.protocolParams) {
      return NextResponse.json(
        { error: "Protocol manifest not loaded yet." },
        { status: 400 },
      );
    }

    const result = evaluateCopilotInstruction({
      text,
      contacts: snap.contacts,
      allowedRecipients: snap.vault.allowedRecipients,
      maxSpendLovelace: BigInt(snap.vault.maxSpendLovelace),
      accSpendLovelace: BigInt(snap.vault.accSpend),
      vaultBalanceLovelace: BigInt(snap.vault.lovelace),
      protocolParams: {
        pauseProtocol: snap.protocolParams.pauseProtocol,
        feeBps: snap.protocolParams.feeBps,
        feeCollector: snap.protocolParams.feeCollector,
        minFeeLovelace: BigInt(snap.protocolParams.minFeeLovelace),
      },
    });

    return NextResponse.json({
      ...result,
      payouts: result.payouts.map((p) => ({
        ...p,
        amountLovelace: p.amountLovelace.toString(),
      })),
      totalPayoutLovelace: result.totalPayoutLovelace.toString(),
      protocolFeeLovelace: result.protocolFeeLovelace.toString(),
      grossOutflowLovelace: result.grossOutflowLovelace.toString(),
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 },
    );
  }
}
