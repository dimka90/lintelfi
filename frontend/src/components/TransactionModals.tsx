"use client";

import { useState } from "react";
import {
  ArrowDownLeft,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  FileText,
  Loader2,
  ShieldCheck,
  X,
} from "lucide-react";
import type { ConnectedWallet } from "@/lib/cip30";
import {
  cardanoscanTxUrl,
  formatMoney,
  lovelaceToAda,
  type DisplayCurrency,
  type ProtocolSnapshot,
  shortHash,
} from "./types";

export type ModalKind = null | "deposit" | "payout" | "invoice" | "payroll";

export type TxReceiptState = {
  title: string;
  actionLabel: string;
  amountAda?: number;
  destination: string;
  summary: string;
  txHash: string;
  confirmed: boolean;
};

function sanitizeDecimalInput(raw: string): string {
  const cleaned = raw.replace(/[^0-9.]/g, "");
  const parts = cleaned.split(".");
  if (parts.length <= 1) return cleaned;
  return `${parts[0]}.${parts.slice(1).join("").slice(0, 6)}`;
}

function AmountField({
  label,
  value,
  onChange,
  fx,
  currency,
  walletBalanceAda,
  presets = ["5", "10", "25", "50"],
  showMax = false,
}: {
  label: string;
  value: string;
  onChange: (val: string) => void;
  fx: ProtocolSnapshot["fx"];
  currency: DisplayCurrency;
  walletBalanceAda?: number;
  presets?: string[];
  showMax?: boolean;
}) {
  const numeric = Number(value);
  const validAmt = Number.isFinite(numeric) && numeric > 0 ? numeric : 0;
  const approxUsd = validAmt * fx.usd;
  const approxNgn = validAmt * fx.ngn;
  const approxEur = validAmt * fx.eur;

  return (
    <div>
      <div className="flex items-center justify-between">
        <label className="text-xs font-medium text-[#5a6461]">{label}</label>
        {walletBalanceAda !== undefined && (
          <span className="font-mono text-[11px] text-[#7c8682] tabular-nums">
            Wallet: {walletBalanceAda.toFixed(2)} tADA
          </span>
        )}
      </div>

      <div className="mt-2 rounded-2xl border border-[#dfe4e1] bg-[#fafaf8] px-4 py-3.5 transition focus-within:border-[#111514] focus-within:bg-white focus-within:shadow-[0_0_0_3px_rgba(17,21,20,0.06)]">
        <div className="flex items-center justify-between gap-3">
          <input
            type="text"
            inputMode="decimal"
            autoComplete="off"
            placeholder="0.00"
            value={value}
            onChange={(e) => onChange(sanitizeDecimalInput(e.target.value))}
            className="w-full bg-transparent text-[28px] font-bold tracking-tight text-[#111514] tabular-nums placeholder:text-[#c5ccc8] focus:outline-none"
          />
          <span className="shrink-0 rounded-full border border-[#e3e8e5] bg-white px-3 py-1 font-mono text-xs font-semibold text-[#111514]">
            ADA
          </span>
        </div>

        <div className="mt-2 flex items-center justify-between text-[11.5px] text-[#7c8682] tabular-nums">
          <span>
            {validAmt > 0
              ? currency === "EUR"
                ? `≈ €${approxEur.toFixed(2)} · $${approxUsd.toFixed(2)}`
                : `≈ ₦${Math.round(approxNgn).toLocaleString()} · $${approxUsd.toFixed(2)}`
              : "Type any ADA amount"}
          </span>
          {showMax && walletBalanceAda !== undefined && walletBalanceAda > 3 && (
            <button
              type="button"
              onClick={() =>
                onChange(Math.max(1, Math.floor(walletBalanceAda - 2.5)).toString())
              }
              className="font-mono text-[11px] font-semibold text-[#0f7657] hover:underline"
            >
              Max
            </button>
          )}
        </div>
      </div>

      <div className="mt-2.5 flex flex-wrap gap-1.5">
        {presets.map((p) => {
          const active = value === p;
          return (
            <button
              key={p}
              type="button"
              onClick={() => onChange(p)}
              className={`rounded-full px-3 py-1 font-mono text-[11.5px] font-medium transition ${
                active
                  ? "bg-[#111514] text-white"
                  : "border border-[#e4e8e5] bg-white text-[#5a6461] hover:border-[#111514]/40 hover:text-[#111514]"
              }`}
            >
              {p} ADA
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function ActionModal({
  modal,
  snapshot,
  currency,
  wallet,
  busy,
  remainingCap,
  onClose,
  onSubmitAction,
}: {
  modal: ModalKind;
  snapshot: ProtocolSnapshot;
  currency: DisplayCurrency;
  wallet: ConnectedWallet | null;
  busy: boolean;
  remainingCap: bigint;
  onClose: () => void;
  onSubmitAction: (
    action: Record<string, unknown>,
    receiptMeta: {
      title: string;
      actionLabel: string;
      amountAda?: number;
      destination: string;
    },
  ) => void;
}) {
  const vault = snapshot.vault;
  const params = snapshot.protocolParams;
  const suppliers = snapshot.contacts.filter((c) => c.category !== "Payroll Stream");
  const walletBalanceAda =
    wallet?.balanceLovelace !== undefined
      ? lovelaceToAda(wallet.balanceLovelace.toString())
      : undefined;

  const [depositAda, setDepositAda] = useState("");
  const [payoutSupplierIdx, setPayoutSupplierIdx] = useState(0);
  const [payoutAda, setPayoutAda] = useState("10");
  const [newInvSupplierIdx, setNewInvSupplierIdx] = useState(0);
  const [useCustomSupplier, setUseCustomSupplier] = useState(false);
  const [customSupplierAddress, setCustomSupplierAddress] = useState("");
  const [newInvAda, setNewInvAda] = useState("12");
  const [newInvCurrency, setNewInvCurrency] = useState("NGN");
  const teamMembers = [
    ...snapshot.contacts.filter((c) => c.category === "Payroll Stream"),
    ...snapshot.contacts.filter((c) => c.category !== "Payroll Stream"),
  ];
  const [payrollMemberIdx, setPayrollMemberIdx] = useState(0);
  const [useCustomPayrollAddr, setUseCustomPayrollAddr] = useState(false);
  const [payrollRecipient, setPayrollRecipient] = useState("");
  const [payrollAda, setPayrollAda] = useState("20");
  const [payrollDays, setPayrollDays] = useState("30");

  if (!modal) return null;

  const depositNum = Number(depositAda);
  const depositValid = Number.isFinite(depositNum) && depositNum >= 2;
  const payoutNum = Number(payoutAda);
  const payoutValid = Number.isFinite(payoutNum) && payoutNum >= 2;
  const payoutFeeAda =
    payoutValid && params
      ? Math.max(
          (payoutNum * params.feeBps) / 10_000,
          lovelaceToAda(params.minFeeLovelace),
        )
      : 0;
  const invNum = Number(newInvAda);
  const customSupplierValid = /^addr(_test)?1[0-9a-z]{20,}/i.test(
    customSupplierAddress.trim(),
  );
  const invValid =
    Number.isFinite(invNum) &&
    invNum >= 2 &&
    (!useCustomSupplier || customSupplierValid);
  const payrollNum = Number(payrollAda);
  const payrollDaysNum = Number(payrollDays);
  const customPayrollValid = /^addr(_test)?1[0-9a-z]{20,}/i.test(
    payrollRecipient.trim(),
  );
  const payrollValid =
    (!useCustomPayrollAddr || customPayrollValid) &&
    Number.isFinite(payrollNum) &&
    payrollNum >= 5 &&
    Number.isFinite(payrollDaysNum) &&
    payrollDaysNum >= 1;

  const meta =
    modal === "deposit"
      ? {
          icon: ArrowDownLeft,
          iconBg: "bg-[#e9f5f0] text-[#0f7657]",
          title: "Deposit to Treasury",
          subtitle: vault
            ? `${vault.name} · ${shortHash(vault.walletAddress, 12, 8)}`
            : "Smart wallet treasury on Preprod",
        }
      : modal === "payout"
        ? {
            icon: ArrowUpRight,
            iconBg: "bg-[#111514] text-white",
            title: "Send Guarded Payout",
            subtitle: "Enforced by allowlist, 24h cap & on-chain policy",
          }
        : modal === "invoice"
          ? {
              icon: FileText,
              iconBg: "bg-[#e9f5f0] text-[#0f7657]",
              title: "Create invoice",
              subtitle: "Create a verifiable supplier bill on Cardano",
            }
          : {
              icon: Clock,
              iconBg: "bg-[#e9f5f0] text-[#0f7657]",
              title: "Create Payroll Stream",
              subtitle: "Continuous linear salary stream on Cardano",
            };

  const Icon = meta.icon;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-[#111514]/40 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="my-auto max-h-[92vh] w-full max-w-[460px] overflow-y-auto rounded-[26px] border border-[#e4e8e5] bg-white shadow-[0_24px_64px_-20px_rgba(17,21,20,0.24)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="flex items-start justify-between gap-3 border-b border-[#eff2f0] px-6 py-5">
          <div className="flex items-center gap-3.5">
            <div
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl ${meta.iconBg}`}
            >
              <Icon className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-[16px] font-semibold tracking-[-0.015em] text-[#111514]">
                {meta.title}
              </h3>
              <p className="mt-0.5 text-xs text-[#6f7975]">{meta.subtitle}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="flex h-8 w-8 items-center justify-center rounded-full text-[#87918e] transition hover:bg-[#f2f4f3] hover:text-[#111514]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="px-6 py-5">
          {modal === "deposit" && (
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                if (!depositValid) return;
                onSubmitAction(
                  {
                    type: "vault_deposit",
                    lovelace: BigInt(Math.round(depositNum * 1_000_000)).toString(),
                  },
                  {
                    title: "Deposit Submitted",
                    actionLabel: "Treasury Deposit",
                    amountAda: depositNum,
                    destination: vault?.name ?? "Treasury Vault",
                  },
                );
              }}
            >
              <AmountField
                label="Deposit amount"
                value={depositAda}
                onChange={setDepositAda}
                fx={snapshot.fx}
                currency={currency}
                walletBalanceAda={walletBalanceAda}
                showMax
              />

              <div className="space-y-2 rounded-2xl border border-[#ecefec] bg-[#f8f9f8] p-3.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-[#6f7975]">Destination vault</span>
                  <span className="font-medium text-[#111514]">
                    {vault?.name ?? "Kola Commerce Treasury"}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[#6f7975]">Protocol fee</span>
                  <span className="font-mono font-medium text-[#0f7657]">
                    0% (free deposit)
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[#6f7975]">Network</span>
                  <span className="font-mono text-[#111514]">Cardano Preprod</span>
                </div>
              </div>

              <button
                type="submit"
                disabled={busy || !depositValid}
                className="flex w-full items-center justify-center gap-2 rounded-full bg-[#111514] py-3.5 text-sm font-medium text-white transition hover:bg-[#232927] disabled:cursor-not-allowed disabled:opacity-45"
              >
                {busy ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Approve in {wallet?.name ?? "wallet"}…
                  </>
                ) : (
                  <>
                    {depositValid
                      ? `Deposit ${depositNum.toFixed(2)} ADA`
                      : "Enter amount (min 2 ADA)"}
                    {depositValid && <ArrowRight className="h-4 w-4" />}
                  </>
                )}
              </button>
            </form>
          )}

          {modal === "payout" && (
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                const sup = suppliers[payoutSupplierIdx] ?? suppliers[0];
                if (!sup || !payoutValid) return;
                onSubmitAction(
                  {
                    type: "vault_batch_spend",
                    payouts: [
                      {
                        address: sup.address,
                        lovelace: BigInt(
                          Math.round(payoutNum * 1_000_000),
                        ).toString(),
                      },
                    ],
                  },
                  {
                    title: "Supplier Payout Submitted",
                    actionLabel: "Guarded Vault Payout",
                    amountAda: payoutNum,
                    destination: sup.name,
                  },
                );
              }}
            >
              <div>
                <label className="text-xs font-medium text-[#5a6461]">
                  Approved supplier (on-chain allowlist)
                </label>
                <div className="mt-2 space-y-1.5">
                  {suppliers.map((s, idx) => {
                    const active = payoutSupplierIdx === idx;
                    return (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => setPayoutSupplierIdx(idx)}
                        className={`flex w-full items-center justify-between rounded-2xl border px-3.5 py-2.5 text-left transition ${
                          active
                            ? "border-[#111514] bg-[#fafaf8]"
                            : "border-[#e6eae7] bg-white hover:border-[#cfd6d2]"
                        }`}
                      >
                        <div>
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-semibold text-[#111514]">
                              {s.name}
                            </span>
                            <CheckCircle2 className="h-3.5 w-3.5 text-[#0f7657]" />
                          </div>
                          <p className="mt-0.5 font-mono text-[11px] text-[#7c8682]">
                            {s.category} · {shortHash(s.address, 10, 6)}
                          </p>
                        </div>
                        <span
                          className={`h-4 w-4 rounded-full border flex items-center justify-center ${
                            active
                              ? "border-[#111514] bg-[#111514] text-white"
                              : "border-[#cfd6d2]"
                          }`}
                        >
                          {active && <Check className="h-2.5 w-2.5" />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <AmountField
                label="Payout amount"
                value={payoutAda}
                onChange={setPayoutAda}
                fx={snapshot.fx}
                currency={currency}
                presets={["5", "10", "25", "50"]}
              />

              <div className="space-y-1.5 rounded-2xl border border-[#ecefec] bg-[#f8f9f8] p-3.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-[#6f7975]">On-chain protocol fee</span>
                  <span className="font-mono font-medium text-[#111514]">
                    {payoutFeeAda.toFixed(2)} ADA (lintel_policy)
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[#6f7975]">24h cap remaining</span>
                  <span className="font-mono text-[#0f7657]">
                    {formatMoney(remainingCap, currency, snapshot.fx)}
                  </span>
                </div>
              </div>

              <button
                type="submit"
                disabled={busy || !payoutValid}
                className="flex w-full items-center justify-center gap-2 rounded-full bg-[#111514] py-3.5 text-sm font-medium text-white transition hover:bg-[#232927] disabled:cursor-not-allowed disabled:opacity-45"
              >
                {busy ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Approve in {wallet?.name ?? "wallet"}…
                  </>
                ) : (
                  <>
                    Sign &amp; Send {payoutValid ? `${payoutNum.toFixed(2)} ADA` : "Payout"}
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </button>
            </form>
          )}

          {modal === "invoice" && (
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                const sup = suppliers[newInvSupplierIdx] ?? suppliers[0];
                const supplierAddress = useCustomSupplier
                  ? customSupplierAddress.trim()
                  : sup?.address;
                const supplierLabel = useCustomSupplier
                  ? shortHash(customSupplierAddress.trim(), 12, 8)
                  : sup?.name ?? "Supplier";
                if (!supplierAddress || !invValid) return;
                const fiatMinor =
                  newInvCurrency === "NGN"
                    ? BigInt(Math.round(invNum * snapshot.fx.ngn * 100))
                    : newInvCurrency === "EUR"
                      ? BigInt(Math.round(invNum * snapshot.fx.eur * 100))
                      : BigInt(Math.round(invNum * snapshot.fx.usd * 100));
                onSubmitAction(
                  {
                    type: "invoice_create",
                    supplier: supplierAddress,
                    amountLovelace: BigInt(Math.round(invNum * 1_000_000)).toString(),
                    currencyCode: newInvCurrency,
                    fiatAmountMinor: fiatMinor.toString(),
                    contentHash: "ab".repeat(32),
                    dueDays: 7,
                  },
                  {
                    title: "Invoice Created",
                    actionLabel: "On-chain Invoice",
                    amountAda: invNum,
                    destination: supplierLabel,
                  },
                );
              }}
            >
              <div>
                <div className="flex items-center justify-between">
                  <label className="text-xs font-medium text-[#5a6461]">
                    Supplier
                  </label>
                  <button
                    type="button"
                    onClick={() => setUseCustomSupplier((v) => !v)}
                    className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[#0f7657] hover:underline"
                  >
                    {useCustomSupplier ? (
                      <>
                        <ArrowLeft className="h-3 w-3" />
                        Back to suppliers
                      </>
                    ) : (
                      "+ Custom address"
                    )}
                  </button>
                </div>

                {!useCustomSupplier ? (
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    {suppliers.map((s, idx) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => setNewInvSupplierIdx(idx)}
                        className={`rounded-2xl border px-3 py-2.5 text-left transition ${
                          newInvSupplierIdx === idx
                            ? "border-[#111514] bg-[#fafaf8]"
                            : "border-[#e6eae7] bg-white hover:border-[#cfd6d2]"
                        }`}
                      >
                        <p className="truncate text-xs font-semibold text-[#111514]">
                          {s.name}
                        </p>
                        <p className="mt-0.5 truncate text-[11px] text-[#7c8682]">
                          {s.category}
                        </p>
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="mt-2">
                    <input
                      type="text"
                      value={customSupplierAddress}
                      onChange={(e) => setCustomSupplierAddress(e.target.value)}
                      placeholder="Paste any Cardano Preprod address (addr_test1…)"
                      className="w-full rounded-2xl border border-[#dfe4e1] bg-[#fafaf8] px-3.5 py-3 font-mono text-xs text-[#111514] transition focus:border-[#111514] focus:bg-white focus:outline-none"
                    />
                    {customSupplierAddress.trim().length > 0 &&
                      !customSupplierValid && (
                        <p className="mt-1 text-[11px] text-[#b91c1c]">
                          Enter a valid Cardano address starting with addr_test1…
                        </p>
                      )}
                  </div>
                )}
              </div>

              <AmountField
                label="Invoice amount"
                value={newInvAda}
                onChange={setNewInvAda}
                fx={snapshot.fx}
                currency={currency}
                presets={["10", "15", "25", "50"]}
              />

              <div>
                <label className="text-xs font-medium text-[#5a6461]">
                  Reference currency
                </label>
                <div className="mt-2 grid grid-cols-4 gap-1.5">
                  {(["NGN", "USD", "EUR", "ADA"] as const).map((code) => (
                    <button
                      key={code}
                      type="button"
                      onClick={() => setNewInvCurrency(code)}
                      className={`rounded-xl py-2 font-mono text-xs font-medium transition ${
                        newInvCurrency === code
                          ? "bg-[#111514] text-white"
                          : "border border-[#e4e8e5] bg-white text-[#5a6461] hover:text-[#111514]"
                      }`}
                    >
                      {code}
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="submit"
                disabled={busy || !invValid}
                className="flex w-full items-center justify-center gap-2 rounded-full bg-[#111514] py-3.5 text-sm font-medium text-white transition hover:bg-[#232927] disabled:cursor-not-allowed disabled:opacity-45"
              >
                {busy ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Creating invoice…
                  </>
                ) : (
                  <>
                    Create {invValid ? `${invNum.toFixed(2)} ADA ` : ""}invoice
                  </>
                )}
              </button>
            </form>
          )}

          {modal === "payroll" && (
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                if (!payrollValid) return;
                const chosenMember = teamMembers[payrollMemberIdx] ?? teamMembers[0];
                const targetAddress = useCustomPayrollAddr
                  ? payrollRecipient.trim()
                  : chosenMember?.address;
                const targetLabel = useCustomPayrollAddr
                  ? shortHash(payrollRecipient.trim(), 12, 8)
                  : chosenMember?.name ?? "Team Member";
                if (!targetAddress) return;
                onSubmitAction(
                  {
                    type: "payroll_create",
                    beneficiaryAddress: targetAddress,
                    totalLovelace: BigInt(
                      Math.round(payrollNum * 1_000_000),
                    ).toString(),
                    durationDays: Math.round(payrollDaysNum),
                  },
                  {
                    title: "Payroll Stream Created",
                    actionLabel: "Linear Vesting Lock",
                    amountAda: payrollNum,
                    destination: targetLabel,
                  },
                );
              }}
            >
              <div>
                <div className="flex items-center justify-between">
                  <label className="text-xs font-medium text-[#5a6461]">
                    Recipient
                  </label>
                  <button
                    type="button"
                    onClick={() => setUseCustomPayrollAddr((v) => !v)}
                    className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[#0f7657] hover:underline"
                  >
                    {useCustomPayrollAddr ? (
                      <>
                        <ArrowLeft className="h-3 w-3" />
                        Back to team
                      </>
                    ) : (
                      "+ Custom address"
                    )}
                  </button>
                </div>

                {!useCustomPayrollAddr ? (
                  <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {teamMembers.slice(0, 2).map((m, idx) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setPayrollMemberIdx(idx)}
                        className={`rounded-2xl border px-3 py-2.5 text-left transition ${
                          payrollMemberIdx === idx
                            ? "border-[#111514] bg-[#fafaf8]"
                            : "border-[#e6eae7] bg-white hover:border-[#cfd6d2]"
                        }`}
                      >
                        <p className="truncate text-xs font-semibold text-[#111514]">
                          {m.name}
                        </p>
                        <p className="mt-0.5 truncate text-[11px] text-[#7c8682]">
                          {m.category}
                        </p>
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="mt-2">
                    <input
                      type="text"
                      value={payrollRecipient}
                      onChange={(e) => setPayrollRecipient(e.target.value)}
                      placeholder="Paste employee Cardano address (addr_test1…)"
                      className="w-full rounded-2xl border border-[#dfe4e1] bg-[#fafaf8] px-3.5 py-3 font-mono text-xs text-[#111514] transition focus:border-[#111514] focus:bg-white focus:outline-none"
                    />
                    {payrollRecipient.trim().length > 0 &&
                      !customPayrollValid && (
                        <p className="mt-1 text-[11px] text-[#b91c1c]">
                          Enter a valid Cardano address starting with addr_test1…
                        </p>
                      )}
                  </div>
                )}
              </div>

              <AmountField
                label="Total stream amount"
                value={payrollAda}
                onChange={setPayrollAda}
                fx={snapshot.fx}
                currency={currency}
                presets={["10", "20", "30", "50"]}
              />

              <div>
                <label className="text-xs font-medium text-[#5a6461]">
                  Vesting duration (days)
                </label>
                <div className="mt-1.5 flex items-center gap-2">
                  <input
                    type="text"
                    inputMode="numeric"
                    value={payrollDays}
                    onChange={(e) =>
                      setPayrollDays(e.target.value.replace(/[^0-9]/g, ""))
                    }
                    className="w-24 rounded-xl border border-[#dfe4e1] bg-[#fafaf8] px-3.5 py-2 font-mono text-sm font-semibold text-[#111514] focus:border-[#111514] focus:bg-white focus:outline-none"
                  />
                  <div className="flex gap-1.5">
                    {["7", "14", "30", "90"].map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => setPayrollDays(d)}
                        className={`rounded-full px-3 py-1.5 font-mono text-[11px] font-medium transition ${
                          payrollDays === d
                            ? "bg-[#111514] text-white"
                            : "border border-[#e4e8e5] bg-white text-[#5a6461] hover:text-[#111514]"
                        }`}
                      >
                        {d}d
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <button
                type="submit"
                disabled={busy || !payrollValid}
                className="flex w-full items-center justify-center gap-2 rounded-full bg-[#111514] py-3.5 text-sm font-medium text-white transition hover:bg-[#232927] disabled:cursor-not-allowed disabled:opacity-45"
              >
                {busy ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Locking Payroll Stream…
                  </>
                ) : (
                  <>
                    Lock {payrollValid ? `${payrollNum.toFixed(2)} ADA` : "Stream"}
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </button>
            </form>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-[#eff2f0] bg-[#f8f9f8] px-6 py-3 text-[11px] text-[#7c8682]">
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5 text-[#0f7657]" />
            Non-custodial · Signed in {wallet?.name ?? "wallet"}
          </span>
          <span className="font-mono">Plutus V3</span>
        </div>
      </div>
    </div>
  );
}

export function TransactionReceiptModal({
  receipt,
  network,
  fx,
  onClose,
}: {
  receipt: TxReceiptState;
  network: string;
  fx: ProtocolSnapshot["fx"];
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);

  const copyHash = () => {
    void navigator.clipboard.writeText(receipt.txHash);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#111514]/45 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[430px] overflow-hidden rounded-[26px] border border-[#e4e8e5] bg-white shadow-[0_28px_72px_-20px_rgba(17,21,20,0.28)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="relative px-6 pt-7 pb-5 text-center">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close receipt"
            className="absolute right-5 top-5 flex h-8 w-8 items-center justify-center rounded-full text-[#87918e] transition hover:bg-[#f2f4f3] hover:text-[#111514]"
          >
            <X className="h-4 w-4" />
          </button>

          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[#e9f5f0] text-[#0f7657] ring-8 ring-[#e9f5f0]/50">
            <CheckCircle2 className="h-7 w-7" />
          </div>

          <h3 className="mt-4 text-[19px] font-semibold tracking-[-0.02em] text-[#111514]">
            {receipt.title}
          </h3>
          <p className="mt-1 text-xs text-[#6f7975]">{receipt.summary}</p>

          {receipt.amountAda !== undefined && (
            <div className="mt-5">
              <p className="text-[34px] font-bold tracking-tight text-[#111514] tabular-nums">
                {receipt.amountAda.toFixed(2)}{" "}
                <span className="text-xl font-semibold text-[#5a6461]">ADA</span>
              </p>
              <p className="mt-0.5 font-mono text-xs text-[#7c8682] tabular-nums">
                ≈ ₦{Math.round(receipt.amountAda * fx.ngn).toLocaleString()} · $
                {(receipt.amountAda * fx.usd).toFixed(2)}
              </p>
            </div>
          )}
        </div>

        <div className="px-6 pb-5">
          <div className="space-y-2.5 rounded-2xl border border-[#ecefec] bg-[#f8f9f8] p-4 text-xs">
            <div className="flex items-center justify-between gap-4">
              <span className="text-[#6f7975]">Action</span>
              <span className="font-medium text-[#111514]">
                {receipt.actionLabel}
              </span>
            </div>
            <div className="flex items-center justify-between gap-4">
              <span className="text-[#6f7975]">Destination</span>
              <span className="font-medium text-[#111514]">
                {receipt.destination}
              </span>
            </div>
            <div className="flex items-center justify-between gap-4">
              <span className="text-[#6f7975]">Status</span>
              {receipt.confirmed ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[#e9f5f0] px-2.5 py-0.5 font-medium text-[#0f7657]">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#0f7657]" />
                  Confirmed on-chain
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[#eef2f0] px-2.5 py-0.5 font-medium text-[#3f4745]">
                  <Loader2 className="h-3 w-3 animate-spin text-[#0f7657]" />
                  Confirming on Preprod…
                </span>
              )}
            </div>
            <div className="flex items-center justify-between gap-4 border-t border-[#e6eae7] pt-2.5">
              <span className="text-[#6f7975]">Tx hash</span>
              <button
                type="button"
                onClick={copyHash}
                className="inline-flex items-center gap-1.5 font-mono text-[11px] font-medium text-[#111514] hover:text-[#0f7657]"
              >
                {shortHash(receipt.txHash, 10, 8)}
                {copied ? (
                  <Check className="h-3.5 w-3.5 text-[#0f7657]" />
                ) : (
                  <Copy className="h-3.5 w-3.5 text-[#87918e]" />
                )}
              </button>
            </div>
          </div>

          <div className="mt-5 grid grid-cols-2 gap-2.5">
            <a
              href={cardanoscanTxUrl(receipt.txHash, network)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center justify-center gap-1.5 rounded-full border border-[#e3e8e5] bg-white py-3 text-xs font-semibold text-[#111514] transition hover:bg-[#f6f7f6]"
            >
              Cardanoscan
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
            <button
              type="button"
              onClick={onClose}
              className="rounded-full bg-[#111514] py-3 text-xs font-semibold text-white transition hover:bg-[#232927]"
            >
              Done
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
