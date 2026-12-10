"use client";

import { useState } from "react";
import {
  CheckSquare,
  Clock,
  ExternalLink,
  FileText,
  Layers,
  Plus,
  Square,
} from "lucide-react";
import {
  cardanoscanTxUrl,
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
};

export function InvoicesPayrollTab({
  snapshot,
  currency,
  walletConnected,
  busy,
  onAction,
}: Props) {
  const [selectedInvoices, setSelectedInvoices] = useState<string[]>([]);
  const [newSupplierIdx, setNewSupplierIdx] = useState(0);
  const [newInvoiceAda, setNewInvoiceAda] = useState("12");
  const [newInvoiceCurrency, setNewInvoiceCurrency] = useState("NGN");

  const [payrollRecipient, setPayrollRecipient] = useState(
    snapshot.contacts.find((c) => c.category === "Payroll Stream")?.address ??
      snapshot.contacts[0]?.address ??
      "",
  );
  const [payrollAda, setPayrollAda] = useState("20");
  const [payrollDays, setPayrollDays] = useState("30");

  const suppliers = snapshot.contacts.filter((c) => c.category !== "Payroll Stream");

  const toggleInvoice = (ref: string) => {
    setSelectedInvoices((prev) =>
      prev.includes(ref) ? prev.filter((r) => r !== ref) : [...prev, ref],
    );
  };

  const handleBatchSettle = async () => {
    const refs =
      selectedInvoices.length > 0
        ? selectedInvoices
        : snapshot.invoices.map((i) => i.utxoRef);
    if (refs.length === 0) return;
    await onAction({ type: "invoice_batch_settle", utxoRefs: refs });
    setSelectedInvoices([]);
  };

  const handleCreateInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    const sup = suppliers[newSupplierIdx] ?? suppliers[0];
    const ada = Number(newInvoiceAda);
    if (!sup || !Number.isFinite(ada) || ada <= 0) return;
    const fiatMinor =
      newInvoiceCurrency === "NGN"
        ? BigInt(Math.round(ada * snapshot.fx.ngn * 100))
        : newInvoiceCurrency === "EUR"
          ? BigInt(Math.round(ada * snapshot.fx.eur * 100))
          : BigInt(Math.round(ada * snapshot.fx.usd * 100));
    await onAction({
      type: "invoice_create",
      supplier: sup.address,
      amountLovelace: BigInt(Math.round(ada * 1_000_000)).toString(),
      currencyCode: newInvoiceCurrency,
      fiatAmountMinor: fiatMinor.toString(),
      contentHash: "ab".repeat(32),
      dueDays: 7,
    });
  };

  const handleCreateStream = async (e: React.FormEvent) => {
    e.preventDefault();
    const ada = Number(payrollAda);
    const days = Number(payrollDays);
    if (!payrollRecipient.trim() || !Number.isFinite(ada) || ada <= 0) return;
    await onAction({
      type: "payroll_create",
      beneficiaryAddress: payrollRecipient.trim(),
      totalLovelace: BigInt(Math.round(ada * 1_000_000)).toString(),
      durationDays: Number.isFinite(days) && days >= 1 ? days : 30,
    });
  };

  return (
    <div className="space-y-8">
      {/* Section 1: Verifiable NFT-Backed Supplier Invoices */}
      <section className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="inline-flex items-center gap-1.5 text-xs font-medium text-[#5a6360]">
              <FileText className="h-3.5 w-3.5" />
              Custom Aiken Validator · <code className="font-mono">invoice_escrow</code>
            </div>
            <h2 className="mt-1 text-xl font-semibold text-[#111514]">
              Verifiable NFT Supplier Invoices
            </h2>
            <p className="mt-0.5 text-sm text-[#5a6360]">
              Each invoice is backed by a one-shot NFT. Settling burns the NFT,
              tags each payout with <code className="font-mono text-xs">SettledReceipt</code>{" "}
              (anti-double-satisfaction), and supports atomic multi-invoice batching.
            </p>
          </div>

          {snapshot.invoices.length > 0 && (
            <button
              type="button"
              disabled={!walletConnected || busy}
              onClick={() => void handleBatchSettle()}
              className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-[#111514] px-4 py-2.5 text-sm font-medium text-white transition hover:bg-[#232927] disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Layers className="h-4 w-4" />
              {busy
                ? "Signing…"
                : `Batch Settle ${
                    selectedInvoices.length > 0
                      ? selectedInvoices.length
                      : snapshot.invoices.length
                  } in 1 Cardano Tx`}
            </button>
          )}
        </div>

        <div className="grid gap-6 lg:grid-cols-12">
          {/* Open Invoices List */}
          <div className="card-surface p-6 lg:col-span-8">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#111514]">
                Open On-Chain Invoices ({snapshot.invoices.length})
              </h3>
              <span className="text-xs text-[#87918d]">
                Click rows to select for atomic batch settlement
              </span>
            </div>

            {snapshot.invoices.length === 0 ? (
              <div className="mt-6 rounded-xl border border-dashed border-[#d3d7d4] p-8 text-center">
                <p className="text-sm font-medium text-[#111514]">
                  All invoices settled
                </p>
                <p className="mt-1 text-xs text-[#5a6360]">
                  Mint a new verifiable Invoice NFT using the form on the right.
                </p>
              </div>
            ) : (
              <div className="mt-4 divide-y divide-[#e6e8e6]">
                {snapshot.invoices.map((inv) => {
                  const checked = selectedInvoices.includes(inv.utxoRef);
                  const matchedContact = snapshot.contacts.find(
                    (c) => c.address.toLowerCase() === inv.supplier.toLowerCase(),
                  );
                  const dueDate = new Date(inv.duePosix).toLocaleDateString("en-US", {
                    month: "short",
                    day: "numeric",
                    year: "numeric",
                  });
                  return (
                    <div
                      key={inv.utxoRef}
                      onClick={() => toggleInvoice(inv.utxoRef)}
                      className="flex cursor-pointer items-center justify-between gap-4 py-4 first:pt-2 last:pb-0 transition hover:bg-[#fafaf9] -mx-2 px-2 rounded-lg"
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        {checked ? (
                          <CheckSquare className="mt-0.5 h-4 w-4 shrink-0 text-[#111514]" />
                        ) : (
                          <Square className="mt-0.5 h-4 w-4 shrink-0 text-[#87918d]" />
                        )}
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-sm font-medium text-[#111514]">
                              {matchedContact?.name ?? shortHash(inv.supplier, 12, 8)}
                            </p>
                            <span className="rounded-md bg-[#f2f3f1] px-2 py-0.5 font-mono text-[11px] text-[#5a6360]">
                              NFT {inv.nftName.slice(0, 10)}…
                            </span>
                            <span className="rounded-md bg-[#eaf5f0] px-2 py-0.5 text-[11px] font-medium text-[#0f7657]">
                              {inv.currencyCode} ref
                            </span>
                          </div>
                          <p className="mt-1 text-xs text-[#87918d]">
                            Due {dueDate} · UTxO{" "}
                            <a
                              href={cardanoscanTxUrl(inv.txHash, snapshot.network)}
                              target="_blank"
                              rel="noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="font-mono underline decoration-[#d3d7d4] hover:text-[#111514]"
                            >
                              {inv.txHash.slice(0, 10)}…#{inv.outputIndex}
                            </a>
                          </p>
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <p className="text-sm font-semibold font-mono tabular-nums text-[#111514]">
                          {formatMoney(inv.amountLovelace, currency, snapshot.fx)}
                        </p>
                        {currency !== "ADA" && (
                          <p className="text-xs font-mono text-[#87918d]">
                            {lovelaceToAda(inv.amountLovelace).toFixed(2)} ADA
                          </p>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Mint New Invoice NFT Form */}
          <form onSubmit={handleCreateInvoice} className="card-surface p-6 lg:col-span-4">
            <div className="flex items-center gap-2">
              <Plus className="h-4 w-4 text-[#111514]" />
              <h3 className="text-sm font-semibold text-[#111514]">
                Mint Supplier Invoice NFT
              </h3>
            </div>
            <p className="mt-1 text-xs text-[#5a6360]">
              Locks a unique one-shot Invoice NFT at <code className="font-mono">invoice_escrow</code>.
            </p>

            <div className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-medium text-[#5a6360]">
                  Supplier
                </label>
                <select
                  value={newSupplierIdx}
                  onChange={(e) => setNewSupplierIdx(Number(e.target.value))}
                  className="mt-1.5 w-full rounded-xl border border-[#e6e8e6] bg-[#fafaf9] px-3 py-2 text-sm text-[#111514] focus:border-[#111514] focus:bg-white focus:outline-none"
                >
                  {suppliers.map((s, idx) => (
                    <option key={s.id} value={idx}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-medium text-[#5a6360]">
                    Amount (ADA)
                  </label>
                  <input
                    type="number"
                    min="2"
                    step="1"
                    value={newInvoiceAda}
                    onChange={(e) => setNewInvoiceAda(e.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-[#e6e8e6] bg-[#fafaf9] px-3 py-2 text-sm font-mono tabular-nums text-[#111514] focus:border-[#111514] focus:bg-white focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#5a6360]">
                    Reference FX
                  </label>
                  <select
                    value={newInvoiceCurrency}
                    onChange={(e) => setNewInvoiceCurrency(e.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-[#e6e8e6] bg-[#fafaf9] px-3 py-2 text-sm text-[#111514] focus:border-[#111514] focus:bg-white focus:outline-none"
                  >
                    <option value="NGN">NGN (₦)</option>
                    <option value="USD">USD ($)</option>
                    <option value="EUR">EUR (€)</option>
                    <option value="ADA">ADA</option>
                  </select>
                </div>
              </div>

              <button
                type="submit"
                disabled={!walletConnected || busy || suppliers.length === 0}
                className="w-full rounded-xl bg-[#111514] px-4 py-2.5 text-sm font-medium text-white transition hover:bg-[#232927] disabled:cursor-not-allowed disabled:opacity-45"
              >
                {busy ? "Minting…" : "Mint Invoice NFT"}
              </button>
            </div>
          </form>
        </div>
      </section>

      {/* Section 2: Continuous Payroll & Retainer Streaming */}
      <section className="space-y-4 border-t border-[#e6e8e6] pt-8">
        <div>
          <div className="inline-flex items-center gap-1.5 text-xs font-medium text-[#5a6360]">
            <Clock className="h-3.5 w-3.5" />
            ContractsLibrary Validator · <code className="font-mono">vesting</code>
          </div>
          <h2 className="mt-1 text-xl font-semibold text-[#111514]">
            Continuous Payroll &amp; Retainer Streams
          </h2>
          <p className="mt-0.5 text-sm text-[#5a6360]">
            Linear vesting schedules enforced on-chain — employees claim vested
            ADA at any time while unvested funds remain schedule-protected.
          </p>
        </div>

        <div className="grid gap-6 lg:grid-cols-12">
          <div className="card-surface p-6 lg:col-span-8">
            <h3 className="text-sm font-semibold text-[#111514]">
              Active On-Chain Streams ({snapshot.payrollStreams.length})
            </h3>

            {snapshot.payrollStreams.length === 0 ? (
              <div className="mt-5 rounded-xl border border-dashed border-[#d3d7d4] p-8 text-center text-sm text-[#5a6360]">
                No active payroll streams found for this treasury.
              </div>
            ) : (
              <div className="mt-4 space-y-4">
                {snapshot.payrollStreams.map((stream) => (
                  <div
                    key={stream.utxoRef}
                    className="rounded-xl border border-[#e6e8e6] bg-[#fafaf9] p-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <p className="text-sm font-medium text-[#111514]">
                          Beneficiary{" "}
                          <span className="font-mono text-xs text-[#5a6360]">
                            {shortHash(stream.beneficiaryHash, 10, 8)}
                          </span>
                        </p>
                        <p className="mt-0.5 text-xs text-[#87918d]">
                          {new Date(stream.startTime).toLocaleDateString()} →{" "}
                          {new Date(stream.endTime).toLocaleDateString()} ·{" "}
                          <a
                            href={cardanoscanTxUrl(stream.txHash, snapshot.network)}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-0.5 font-mono underline decoration-[#d3d7d4] hover:text-[#111514]"
                          >
                            {stream.txHash.slice(0, 10)}…
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        </p>
                      </div>

                      <div className="text-right">
                        <p className="text-sm font-semibold font-mono tabular-nums text-[#111514]">
                          {formatMoney(stream.totalLovelace, currency, snapshot.fx)}
                        </p>
                        <p className="text-xs text-[#0f7657] font-mono tabular-nums">
                          {stream.progressPct.toFixed(1)}% vested (
                          {lovelaceToAda(stream.claimableLovelace).toFixed(2)} ADA
                          claimable)
                        </p>
                      </div>
                    </div>

                    <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-[#e6e8e6]">
                      <div
                        className="h-full rounded-full bg-[#0f7657]"
                        style={{ width: `${Math.min(100, stream.progressPct)}%` }}
                      />
                    </div>

                    <div className="mt-3 flex justify-end">
                      <button
                        type="button"
                        disabled={
                          !walletConnected ||
                          busy ||
                          BigInt(stream.claimableLovelace) <= 0n
                        }
                        onClick={() =>
                          void onAction({
                            type: "payroll_claim",
                            utxoRef: stream.utxoRef,
                          })
                        }
                        className="rounded-lg border border-[#e6e8e6] bg-white px-3 py-1.5 text-xs font-medium text-[#111514] transition hover:border-[#111514] disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        Claim Vested ADA
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <form onSubmit={handleCreateStream} className="card-surface p-6 lg:col-span-4">
            <h3 className="text-sm font-semibold text-[#111514]">
              Create Payroll Stream
            </h3>
            <p className="mt-1 text-xs text-[#5a6360]">
              Lock ADA on a linear vesting schedule via <code className="font-mono">vesting</code>.
            </p>

            <div className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-medium text-[#5a6360]">
                  Employee / Contractor Address
                </label>
                <input
                  type="text"
                  value={payrollRecipient}
                  onChange={(e) => setPayrollRecipient(e.target.value)}
                  placeholder="addr_test1..."
                  className="mt-1.5 w-full rounded-xl border border-[#e6e8e6] bg-[#fafaf9] px-3 py-2 text-xs font-mono text-[#111514] focus:border-[#111514] focus:bg-white focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-medium text-[#5a6360]">
                    Total (ADA)
                  </label>
                  <input
                    type="number"
                    min="5"
                    step="1"
                    value={payrollAda}
                    onChange={(e) => setPayrollAda(e.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-[#e6e8e6] bg-[#fafaf9] px-3 py-2 text-sm font-mono tabular-nums text-[#111514] focus:border-[#111514] focus:bg-white focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#5a6360]">
                    Duration (Days)
                  </label>
                  <input
                    type="number"
                    min="1"
                    step="1"
                    value={payrollDays}
                    onChange={(e) => setPayrollDays(e.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-[#e6e8e6] bg-[#fafaf9] px-3 py-2 text-sm font-mono tabular-nums text-[#111514] focus:border-[#111514] focus:bg-white focus:outline-none"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={!walletConnected || busy}
                className="w-full rounded-xl bg-[#111514] px-4 py-2.5 text-sm font-medium text-white transition hover:bg-[#232927] disabled:cursor-not-allowed disabled:opacity-45"
              >
                {busy ? "Locking Stream…" : "Lock Payroll Stream"}
              </button>
            </div>
          </form>
        </div>
      </section>
    </div>
  );
}
