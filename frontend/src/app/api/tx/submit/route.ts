import { NextResponse } from "next/server";
import { addWitnesses } from "@meshsdk/core";
import { getCardanoServerContext } from "@/lib/cardano-server";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      unsignedTxCbor?: string;
      witnessSetCbor?: string;
      signedTxCbor?: string;
    };

    let finalSignedTx = body.signedTxCbor ?? "";
    if (body.unsignedTxCbor && body.witnessSetCbor) {
      finalSignedTx = await addWitnesses(
        body.unsignedTxCbor,
        body.witnessSetCbor,
      );
    }
    if (!finalSignedTx) {
      return NextResponse.json(
        { error: "Provide unsignedTxCbor + witnessSetCbor or signedTxCbor" },
        { status: 400 },
      );
    }

    const ctx = getCardanoServerContext();
    const txHash = await ctx.provider.submitTx(finalSignedTx);
    return NextResponse.json({ txHash });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 400 },
    );
  }
}
