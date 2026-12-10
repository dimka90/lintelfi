import { getLiveProtocolSnapshot } from "@/lib/cardano-server";
import { LintelWorkspace } from "@/components/LintelWorkspace";
import type { ProtocolSnapshot } from "@/components/types";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const snapshot = (await getLiveProtocolSnapshot()) as ProtocolSnapshot;
  return <LintelWorkspace initialSnapshot={snapshot} />;
}
