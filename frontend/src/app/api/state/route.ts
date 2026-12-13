import { NextResponse } from "next/server";
import { getLiveProtocolSnapshot } from "@/lib/cardano-server";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const snapshot = await getLiveProtocolSnapshot(true);
    return NextResponse.json(snapshot);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 },
    );
  }
}
