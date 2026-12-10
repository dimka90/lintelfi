import { getLiveProtocolSnapshot } from "@/lib/cardano-server";
import { LandingPage } from "@/components/LandingPage";
import type { ProtocolSnapshot } from "@/components/types";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const snapshot = (await getLiveProtocolSnapshot()) as ProtocolSnapshot;
  return <LandingPage initialSnapshot={snapshot} />;
}
