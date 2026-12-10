"use client";

import { useState } from "react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  ExternalLink,
  ShieldCheck,
  Users,
} from "lucide-react";
import {
  cardanoscanAddrUrl,
  type DisplayCurrency,
  formatMoney,
  lovelaceToAda,
  type ProtocolSnapshot,
  shortHash,
} from "./types";

type Props = {
  snapshot: ProtocolSnapshot;
  currency: DisplayCurrency;
  walletConnected: boolean;
  busy: boolean;
  onAction: (action: Record<string, unknown>) => Promise<void>;
  onJumpToTab: (tab: "overview" | "copilot" | "invoices" | "contracts") => void;
};

export function OverviewTab({
  snapshot,
  currency,
  walletConnected,
  busy,
  onAction,
  onJumpToTab,
}: Props) {
  const [depositAda, setDepositAda] = useState("25");
  const [quickSupplierIdx, setQuickSupplierIdx] = useState(0);
  const [quickAmountAda, setQuickAmountAda] = useState("10");

  const vault = snapshot.vault;
  const params = snapshot.protocolParams;
  const suppliers = snapshot.contacts.filter((c) => c.category !== "Payroll Stream");

  if (!vault || !params) {
    return (
      <div className="card-surface p-10 text-center">
        <p className="text-sm font-medium text-[#111514]">
          Treasury deployment not found yet
        </p>
        <p className="mt-1.5 text-sm text-[#5a6360]">
          Run <code className="font-mono text-xs bg-[#f2f3f1] px-1.5 py-0.5 rounded">just -f off-chain/Justfile deploy-demo</code> to deploy LintelFi to Cardano Preprod.
        </p>
      </div>
    );
  }

  const vaultLovelace = BigInt(vault.lovelace);
  const maxSpend = BigInt(vault.maxSpendLovelace);
  const accSpend = BigInt(vault.accSpend);
  const capPct =
    maxSpend > 0n
      ? Math.min(100, Math.round((Number(accSpend) / Number(maxSpend)) * 100))
      : 0;
  const remainingCap = maxSpend > accSpend ? maxSpend - accSpend : 0n;

  const selectedSupplier = suppliers[quickSupplierIdx] ?? suppliers[0];

  const handleDeposit = async (e: React.FormEvent) => {
    e.preventDefault();
    const ada = Number(depositAda);
    if (!Number.isFinite(ada) || ada <= 0) return;
    await onAction({
      type: "vault_deposit",
      lovelace: BigInt(Math.round(ada * 1_000_000)).toString(),
    });
  };

  const handleQuickPay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSupplier) return;
    const ada = Number(quickAmountAda);
    if (!Number.isFinite(ada) || ada <= 0) return;
    await onAction({
      type: "vault_batch_spend",
      payouts: [
        {
          address: selectedSupplier.address,
          lovelace: BigInt(Math.round(ada * 1_000_000)).toString(),
        },
      ],
    });
  };

  return (
    <div className="space-y-6">
      {/* Primary Treasury Balance Card */}
      <section className="card-surface p-7 sm:p-8">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#eaf5f0] px-2.5 py-1 text-xs font-medium text-[#0f7657]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#0f7657]" />
                {params.pauseProtocol ? "Protocol Paused" : "On-Chain Guardrails Active"}
              </span>
              <span className="text-xs text-[#5a6360]">
                {vault.name} · {vault.threshold}-of-{vault.membersCount} Multisig Floor
              </span>
            </div>

            <div className="mt-4">
              <p className="text-xs font-medium uppercase tracking-wider text-[#87918d]">
                Treasury Vault Balance
              </p>
              <div className="mt-1.5 flex flex-wrap items-baseline gap-3">
                <h1 className="text-4xl font-semibold tracking-tight text-[#111514] tabular-nums sm:text-5xl">
                  {formatMoney(vaultLovelace, currency, snapshot.fx)}
                </h1>
                {currency !== "ADA" && (
                  <span className="text-sm font-medium text-[#5a6360] font-mono tabular-nums">
                    {lovelaceToAda(vaultLovelace).toFixed(2)} ADA
                  </span>
                )}
              </div>
              <p className="mt-2 text-xs text-[#87918d] font-mono">
                Script:{" "}
                <a
                  href={cardanoscanAddrUrl(vault.walletAddress, snapshot.network)}
                  target="_blank"
                  rel="noreferrer"
                  className="text-[#5a6360] underline decoration-[#d3d7d4] underline-offset-2 hover:text-[#111514]"
                >
                  {shortHash(vault.walletAddress, 18, 12)}
                </a>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => onJumpToTab("copilot")}
              className="inline-flex items-center gap-2 rounded-xl bg-[#111514] px-4 py-2.5 text-sm font-medium text-white transition hover:bg-[#232927]"
            >
              <ArrowUpRight className="h-4 w-4" />
              Pay with AI Copilot
            </button>
            <button
              type="button"
              onClick={() => onJumpToTab("invoices")}
              className="inline-flex items-center gap-2 rounded-xl border border-[#e6e8e6] bg-white px-4 py-2.5 text-sm font-medium text-[#111514] transition hover:bg-[#f2f3f1]"
            >
              Open Invoices ({snapshot.invoices.length})
            </button>
          </div>
        </div>

        {/* Clean 3-column metrics strip */}
        <div className="mt-8 grid gap-4 border-t border-[#e6e8e6] pt-6 sm:grid-cols-3">
          <div>
            <div className="flex items-center justify-between text-xs text-[#5a6360]">
              <span>24h Rolling Spend Cap</span>
              <span className="font-mono tabular-nums">{capPct}% used</span>
            </div>
            <p className="mt-1.5 text-lg font-semibold text-[#111514] tabular-nums">
              {formatMoney(accSpend, currency, snapshot.fx)}{" "}
              <span className="text-sm font-normal text-[#87918d]">
                / {formatMoney(maxSpend, currency, snapshot.fx)}
              </span>
            </p>
            <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-[#f2f3f1]">
              <div
                className="h-full rounded-full bg-[#0f7657] transition-all"
                style={{ width: `${capPct}%` }}
              />
            </div>
            <p className="mt-1.5 text-xs text-[#87918d] tabular-nums">
              {formatMoney(remainingCap, currency, snapshot.fx)} remaining this window
            </p>
          </div>

          <div className="sm:border-l sm:border-[#e6e8e6] sm:pl-6">
            <p className="text-xs text-[#5a6360]">Protocol Fee (On-Chain)</p>
            <p className="mt-1.5 text-lg font-semibold text-[#111514] tabular-nums">
              {(params.feeBps / 100).toFixed(2)}%{" "}
              <span className="text-sm font-normal text-[#87918d]">
                (min {lovelaceToAda(params.minFeeLovelace).toFixed(2)} ADA)
              </span>
            </p>
            <p className="mt-2 text-xs text-[#87918d]">
              Enforced by <code className="font-mono">lintel_policy</code> via{" "}
              <code className="font-mono">settings_typed</code>
            </p>
          </div>

          <div className="sm:border-l sm:border-[#e6e8e6] sm:pl-6">
            <p className="text-xs text-[#5a6360]">Active Commitments</p>
            <p className="mt-1.5 text-lg font-semibold text-[#111514] tabular-nums">
              {snapshot.invoices.length}{" "}
              {snapshot.invoices.length === 1 ? "Open Invoice" : "Open Invoices"} ·{" "}
              {snapshot.payrollStreams.length}{" "}
              {snapshot.payrollStreams.length === 1
                ? "Payroll Stream"
                : "Payroll Streams"}
            </p>
            <p className="mt-2 text-xs text-[#87918d]">
              {vault.allowedRecipients.length} allowlisted addresses on{" "}
              <code className="font-mono">preprod</code>
            </p>
          </div>
        </div>
      </section>

      {/* Two-column workspace: Active On-Chain Policies + Quick Actions */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left: Active Plutus V3 Guardrails + Approved Suppliers */}
        <div className="space-y-6 lg:col-span-7">
          <div className="card-surface p-6">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-semibold text-[#111514]">
                  Active On-Chain Policies
                </h2>
                <p className="mt-0.5 text-xs text-[#5a6360]">
                  Every vault spend invokes all three withdraw-0 Plutus V3 validators simultaneously.
                </p>
              </div>
              <ShieldCheck className="h-5 w-5 text-[#0f7657]" />
            </div>

            <div className="mt-5 divide-y divide-[#e6e8e6]">
              {[
                {
                  name: "Rolling Period Budget Cap",
                  script: "lovelace_spending_period_limit",
                  origin: "contracts-library",
                  rule: `Max ${lovelaceToAda(maxSpend).toFixed(0)} ADA per ${Math.round(vault.periodIntervalMs / 3_600_000)}h window`,
                  hash: snapshot.contracts?.vault?.periodLimitHash ?? "",
                },
                {
                  name: "Cryptographic Recipient Allowlist",
                  script: "full_recipient_allow_list",
                  origin: "contracts-library",
                  rule: `Only ${vault.allowedRecipients.length} verified addresses may receive vault funds`,
                  hash: snapshot.contracts?.vault?.allowListHash ?? "",
                },
                {
                  name: "Protocol Pause & Settlement Fee",
                  script: "lintel_policy",
                  origin: "custom Aiken",
                  rule: `${(params.feeBps / 100).toFixed(2)}% fee to ProtocolSettings collector + emergency pause check`,
                  hash: snapshot.contracts?.vault?.lintelPolicyHash ?? "",
                },
              ].map((policy) => (
                <div
                  key={policy.script}
                  className="flex items-start justify-between gap-4 py-3.5 first:pt-0 last:pb-0"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-medium text-[#111514]">
                        {policy.name}
                      </p>
                      <span className="rounded-md bg-[#f2f3f1] px-2 py-0.5 font-mono text-[11px] text-[#5a6360]">
                        {policy.origin}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-[#5a6360]">{policy.rule}</p>
                  </div>
                  <span className="shrink-0 font-mono text-[11px] text-[#87918d]">
                    {shortHash(policy.hash, 8, 6)}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="card-surface p-6">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-semibold text-[#111514]">
                  Verified Supplier Directory
                </h2>
                <p className="mt-0.5 text-xs text-[#5a6360]">
                  Pinned inside the vault&apos;s on-chain allowlist script hash.
                </p>
              </div>
              <Users className="h-4 w-4 text-[#87918d]" />
            </div>

            <div className="mt-4 divide-y divide-[#e6e8e6]">
              {snapshot.contacts.map((contact) => {
                const isAllowlisted = vault.allowedRecipients
                  .map((a) => a.toLowerCase())
                  .includes(contact.address.toLowerCase());
                return (
                  <div
                    key={contact.id}
                    className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="text-sm font-medium text-[#111514]">
                          {contact.name}
                        </p>
                        {isAllowlisted && (
                          <CheckCircle2 className="h-3.5 w-3.5 text-[#0f7657]" />
                        )}
                      </div>
                      <p className="mt-0.5 text-xs text-[#87918d]">
                        {contact.category} ·{" "}
                        <span className="font-mono">
                          {shortHash(contact.address, 14, 10)}
                        </span>
                      </p>
                    </div>
                    <a
                      href={cardanoscanAddrUrl(contact.address, snapshot.network)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex shrink-0 items-center gap-1 text-xs text-[#5a6360] hover:text-[#111514]"
                    >
                      Explorer
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Right: Clean Deposit & Direct Guarded Payout forms */}
        <div className="space-y-6 lg:col-span-5">
          <form onSubmit={handleDeposit} className="card-surface p-6">
            <div className="flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#f2f3f1] text-[#111514]">
                <ArrowDownLeft className="h-4 w-4" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-[#111514]">
                  Fund Treasury Vault
                </h3>
                <p className="text-xs text-[#5a6360]">
                  Deposit tADA via <code className="font-mono">smart_wallet</code> Deposit path
                </p>
              </div>
            </div>

            <div className="mt-4">
              <label className="block text-xs font-medium text-[#5a6360]">
                Amount (ADA)
              </label>
              <div className="mt-1.5 flex gap-2">
                <input
                  type="number"
                  min="2"
                  step="1"
                  value={depositAda}
                  onChange={(e) => setDepositAda(e.target.value)}
                  className="w-full rounded-xl border border-[#e6e8e6] bg-[#fafaf9] px-3.5 py-2.5 text-sm font-mono tabular-nums text-[#111514] focus:border-[#111514] focus:bg-white focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={!walletConnected || busy}
                  className="shrink-0 rounded-xl bg-[#111514] px-4 py-2.5 text-sm font-medium text-white transition hover:bg-[#232927] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {busy ? "Signing…" : "Deposit"}
                </button>
              </div>
              {!walletConnected && (
                <p className="mt-2 text-xs text-[#87918d]">
                  Connect a Preprod CIP-30 wallet (Lace, Eternl, Nami) to sign.
                </p>
              )}
            </div>
          </form>

          <form onSubmit={handleQuickPay} className="card-surface p-6">
            <div className="flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#eaf5f0] text-[#0f7657]">
                <ArrowUpRight className="h-4 w-4" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-[#111514]">
                  Direct Supplier Payout
                </h3>
                <p className="text-xs text-[#5a6360]">
                  Validated on-chain against allowlist, 24h cap &amp; protocol fee
                </p>
              </div>
            </div>

            <div className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-medium text-[#5a6360]">
                  Approved Supplier
                </label>
                <select
                  value={quickSupplierIdx}
                  onChange={(e) => setQuickSupplierIdx(Number(e.target.value))}
                  className="mt-1.5 w-full rounded-xl border border-[#e6e8e6] bg-[#fafaf9] px-3 py-2.5 text-sm text-[#111514] focus:border-[#111514] focus:bg-white focus:outline-none"
                >
                  {suppliers.map((s, idx) => (
                    <option key={s.id} value={idx}>
                      {s.name} ({s.category})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#5a6360]">
                  Payout Amount (ADA)
                </label>
                <input
                  type="number"
                  min="2"
                  step="1"
                  value={quickAmountAda}
                  onChange={(e) => setQuickAmountAda(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-[#e6e8e6] bg-[#fafaf9] px-3.5 py-2.5 text-sm font-mono tabular-nums text-[#111514] focus:border-[#111514] focus:bg-white focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={!walletConnected || busy || !selectedSupplier}
                className="w-full rounded-xl bg-[#111514] px-4 py-2.5 text-sm font-medium text-white transition hover:bg-[#232927] disabled:cursor-not-allowed disabled:opacity-45"
              >
                {busy ? "Building & Signing…" : "Send Guarded Payout"}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
