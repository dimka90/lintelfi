import { getLiveProtocolSnapshot } from "@/lib/cardano-server";
import { AppWorkspace } from "@/components/AppWorkspace";
import type { ProtocolSnapshot } from "@/components/types";

export const dynamic = "force-dynamic";

export default async function TreasuryAppPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; preview?: string }>;
}) {
  const params = await searchParams;
  const snapshot = (await getLiveProtocolSnapshot()) as ProtocolSnapshot;
  const validTabs = ["treasury", "copilot", "invoices", "payroll"] as const;
  const requested = params.tab as (typeof validTabs)[number] | undefined;
  const initialTab =
    requested && validTabs.includes(requested) ? requested : "treasury";
  return (
    <AppWorkspace
      initialSnapshot={snapshot}
      initialTab={initialTab}
      initialPreview={params.preview === "1"}
    />
  );
}
