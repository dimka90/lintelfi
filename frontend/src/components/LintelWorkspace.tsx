"use client";

import { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  ExternalLink,
  LogOut,
  RefreshCw,
  Wallet,
  X,
} from "lucide-react";
import {
  type Cip30ProviderInfo,
  connectCip30Wallet,
  type ConnectedWallet,
  detectCip30Wallets,
  executeCip30Action,
} from "@/lib/cip30";
import {
  cardanoscanTxUrl,
  type DisplayCurrency,
  type ProtocolSnapshot,
  shortHash,
} from "./types";
import { OverviewTab } from "./OverviewTab";
import { CopilotTab } from "./CopilotTab";
import { InvoicesPayrollTab } from "./InvoicesPayrollTab";
import { ContractsTab } from "./ContractsTab";

type TabId = "overview" | "copilot" | "invoices" | "contracts";

const TABS: Array<{ id: TabId; label: string }> = [
  { id: "overview", label: "Overview" },
  { id: "copilot", label: "AI Copilot & Security" },
  { id: "invoices", label: "Invoices & Payroll" },
  { id: "contracts", label: "Contracts" },
];

const CURRENCIES: DisplayCurrency[] = ["ADA", "NGN", "USD", "EUR"];

function LintelMark() {
  return (
    <svg
      width="26"
      height="26"
      viewBox="0 0 28 28"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <rect width="28" height="28" rx="8" fill="#111514" />
      <rect x="6" y="7.5" width="16" height="3.2" rx="1.2" fill="#FFFFFF" />
      <rect x="7.5" y="13" width="3.5" height="8" rx="1.2" fill="#FFFFFF" />
      <rect x="17" y="13" width="3.5" height="8" rx="1.2" fill="#34D399" />
    </svg>
  );
}

export function LintelWorkspace({
  initialSnapshot,
}: {
  initialSnapshot: ProtocolSnapshot;
}) {
  const [snapshot, setSnapshot] = useState<ProtocolSnapshot>(initialSnapshot);
  const [tab, setTab] = useState<TabId>("overview");
  const [currency, setCurrency] = useState<DisplayCurrency>("ADA");
  const [refreshing, setRefreshing] = useState(false);

  const [availableWallets, setAvailableWallets] = useState<Cip30ProviderInfo[]>([]);
  const [walletMenuOpen, setWalletMenuOpen] = useState(false);
  const [wallet, setWallet] = useState<ConnectedWallet | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{
    kind: "success" | "error";
    title: string;
    detail?: string;
    txHash?: string;
  } | null>(null);

  useEffect(() => {
    setAvailableWallets(detectCip30Wallets());
  }, []);

  const refreshState = useCallback(async () => {
    setRefreshing(true);
    try {
      const res = await fetch("/api/state", { cache: "no-store" });
      if (res.ok) {
        const next = (await res.json()) as ProtocolSnapshot;
        setSnapshot(next);
      }
    } finally {
      setRefreshing(false);
    }
  }, []);

  const handleConnect = async (id: string) => {
    setWalletMenuOpen(false);
    try {
      const connected = await connectCip30Wallet(id);
      setWallet(connected);
      setToast({
        kind: "success",
        title: `Connected ${connected.name}`,
        detail: "Cardano Preprod wallet ready for signing.",
      });
    } catch (err) {
      setToast({
        kind: "error",
        title: "Wallet connection failed",
        detail: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const handleAction = async (action: Record<string, unknown>) => {
    if (!wallet) {
      setWalletMenuOpen(true);
      return;
    }
    setBusy(true);
    setToast(null);
    try {
      const res = await executeCip30Action(wallet, action);
      setToast({
        kind: "success",
        title: "Transaction submitted to Cardano Preprod",
        detail: res.summary,
        txHash: res.txHash,
      });
      setTimeout(() => void refreshState(), 4000);
    } catch (err) {
      setToast({
        kind: "error",
        title: "Transaction rejected",
        detail: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#f7f7f5] text-[#111514]">
      {/* Pure-white architectural header */}
      <header className="sticky top-0 z-30 border-b border-[#e6e8e6] bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3">
            <LintelMark />
            <div className="flex items-center gap-2.5">
              <span className="text-[15px] font-semibold tracking-tight text-[#111514]">
                LintelFi
              </span>
              <span className="hidden rounded-full border border-[#e6e8e6] bg-[#fafaf9] px-2.5 py-0.5 text-[11px] font-medium text-[#5a6360] sm:inline-flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 rounded-full bg-[#0f7657]" />
                Cardano {snapshot.network}
              </span>
            </div>
          </div>

          {/* Clean 4-tab pill navigation */}
          <nav className="hidden items-center rounded-xl border border-[#e6e8e6] bg-[#f7f7f5] p-1 md:flex">
            {TABS.map((item) => {
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`rounded-lg px-3.5 py-1.5 text-xs font-medium transition ${
                    active
                      ? "bg-white text-[#111514] shadow-xs"
                      : "text-[#5a6360] hover:text-[#111514]"
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Currency switcher + refresh + CIP-30 wallet connect */}
          <div className="flex items-center gap-2">
            <div className="hidden items-center rounded-lg border border-[#e6e8e6] bg-[#fafaf9] p-0.5 sm:flex">
              {CURRENCIES.map((cur) => (
                <button
                  key={cur}
                  type="button"
                  onClick={() => setCurrency(cur)}
                  className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
                    currency === cur
                      ? "bg-white text-[#111514] shadow-xs"
                      : "text-[#87918d] hover:text-[#111514]"
                  }`}
                >
                  {cur}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => void refreshState()}
              disabled={refreshing}
              title="Refresh live chain state"
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#e6e8e6] bg-white text-[#5a6360] transition hover:bg-[#f2f3f1] hover:text-[#111514]"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
              />
            </button>

            <div className="relative">
              {wallet ? (
                <div className="flex items-center gap-1.5 rounded-xl border border-[#e6e8e6] bg-white px-3 py-2 text-xs font-medium text-[#111514]">
                  <span className="h-2 w-2 rounded-full bg-[#0f7657]" />
                  <span>{wallet.name}</span>
                  <span className="hidden font-mono text-[#87918d] sm:inline">
                    {shortHash(wallet.changeAddressHex, 6, 4)}
                  </span>
                  <button
                    type="button"
                    onClick={() => setWallet(null)}
                    title="Disconnect wallet"
                    className="ml-1 text-[#87918d] hover:text-[#111514]"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setAvailableWallets(detectCip30Wallets());
                    setWalletMenuOpen((v) => !v);
                  }}
                  className="inline-flex items-center gap-2 rounded-xl bg-[#111514] px-3.5 py-2 text-xs font-medium text-white transition hover:bg-[#232927]"
                >
                  <Wallet className="h-3.5 w-3.5" />
                  Connect Wallet
                </button>
              )}

              {walletMenuOpen && !wallet && (
                <div className="absolute right-0 mt-2 w-64 rounded-2xl border border-[#e6e8e6] bg-white p-3 shadow-lg">
                  <div className="flex items-center justify-between pb-2 border-b border-[#e6e8e6]">
                    <span className="text-xs font-semibold text-[#111514]">
                      Cardano Preprod Wallets
                    </span>
                    <button
                      type="button"
                      onClick={() => setWalletMenuOpen(false)}
                      className="text-[#87918d] hover:text-[#111514]"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  {availableWallets.length === 0 ? (
                    <p className="mt-2.5 text-xs leading-relaxed text-[#5a6360]">
                      No CIP-30 wallet extension detected. Install{" "}
                      <span className="font-medium text-[#111514]">Lace</span> or{" "}
                      <span className="font-medium text-[#111514]">Eternl</span>{" "}
                      set to Preprod to sign transactions — or inspect live
                      on-chain state &amp; run Plutus V3 attack simulations right
                      now in read-only mode.
                    </p>
                  ) : (
                    <div className="mt-2 space-y-1">
                      {availableWallets.map((w) => (
                        <button
                          key={w.id}
                          type="button"
                          onClick={() => void handleConnect(w.id)}
                          className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-xs font-medium text-[#111514] transition hover:bg-[#f2f3f1]"
                        >
                          <span>{w.name}</span>
                          <span className="text-[11px] text-[#87918d]">CIP-30</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Mobile navigation row */}
        <div className="flex gap-1 overflow-x-auto border-t border-[#e6e8e6] px-4 py-2 md:hidden">
          {TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`shrink-0 rounded-lg px-3 py-1.5 text-xs font-medium ${
                tab === item.id
                  ? "bg-[#111514] text-white"
                  : "text-[#5a6360]"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-6xl px-4 py-7 sm:px-6 sm:py-9">
        {toast && (
          <div
            className={`mb-6 flex items-start justify-between gap-4 rounded-2xl border p-4 ${
              toast.kind === "success"
                ? "border-[#cce7db] bg-[#eaf5f0]"
                : "border-[#fecaca] bg-[#fef2f2]"
            }`}
          >
            <div className="flex items-start gap-2.5">
              <CheckCircle2
                className={`mt-0.5 h-4 w-4 shrink-0 ${
                  toast.kind === "success" ? "text-[#0f7657]" : "text-[#b91c1c]"
                }`}
              />
              <div>
                <p className="text-sm font-semibold text-[#111514]">{toast.title}</p>
                {toast.detail && (
                  <p className="mt-0.5 text-xs text-[#5a6360]">{toast.detail}</p>
                )}
                {toast.txHash && (
                  <a
                    href={cardanoscanTxUrl(toast.txHash, snapshot.network)}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-1.5 inline-flex items-center gap-1 font-mono text-xs font-medium text-[#0f7657] hover:underline"
                  >
                    View on Cardanoscan ({shortHash(toast.txHash, 12, 8)})
                    <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="text-[#87918d] hover:text-[#111514]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {snapshot.liveReadError && (
          <div className="mb-6 rounded-2xl border border-[#fde68a] bg-[#fef9eb] px-4 py-3 text-xs text-[#92400e]">
            Live chain query note: {snapshot.liveReadError}
          </div>
        )}

        {tab === "overview" && (
          <OverviewTab
            snapshot={snapshot}
            currency={currency}
            walletConnected={wallet !== null}
            busy={busy}
            onAction={handleAction}
            onJumpToTab={setTab}
          />
        )}
        {tab === "copilot" && (
          <CopilotTab
            snapshot={snapshot}
            currency={currency}
            walletConnected={wallet !== null}
            busy={busy}
            onAction={handleAction}
          />
        )}
        {tab === "invoices" && (
          <InvoicesPayrollTab
            snapshot={snapshot}
            currency={currency}
            walletConnected={wallet !== null}
            busy={busy}
            onAction={handleAction}
          />
        )}
        {tab === "contracts" && <ContractsTab snapshot={snapshot} />}
      </main>

      <footer className="border-t border-[#e6e8e6] bg-white">
        <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-5 text-xs text-[#87918d] sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <span>
            LintelFi · Policy-Enforced Business &amp; DAO Treasury on Cardano (Plutus V3)
          </span>
          <span className="font-mono">
            Provider: {snapshot.providerLabel} · FX: 1 ADA ≈ ${snapshot.fx.usd.toFixed(2)} / ₦
            {Math.round(snapshot.fx.ngn).toLocaleString()}
          </span>
        </div>
      </footer>
    </div>
  );
}
