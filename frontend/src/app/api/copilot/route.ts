import { NextResponse } from "next/server";
import { getLiveProtocolSnapshot } from "@/lib/cardano-server";
import { handleTreasuryAiRequest, type ChatTurn } from "@/lib/treasury-ai";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as { text?: string; history?: ChatTurn[] };
    const text = (body.text ?? "").trim();
    if (!text) {
      return NextResponse.json(
        { error: "Instruction text is required" },
        { status: 400 },
      );
    }

    const snap = await getLiveProtocolSnapshot();
    if (!snap.deployed || !snap.vault || !snap.protocolParams) {
      return NextResponse.json(
        { error: "Protocol manifest not loaded yet." },
        { status: 400 },
      );
    }

    const result = await handleTreasuryAiRequest({
      text,
      history: Array.isArray(body.history) ? body.history : [],
      snap,
    });

    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 },
    );
  }
}
