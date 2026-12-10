"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileText,
  Layers,
  Lock,
  Pause,
  Play,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Terminal,
  Wallet,
} from "lucide-react";
import {
  cardanoscanAddrUrl,
  cardanoscanTxUrl,
  lovelaceToAda,
  type ProtocolSnapshot,
  shortHash,
} from "./types";

const TICKER_ITEMS = [
  { icon: Wallet, label: "Smart Wallet Treasury", badge: null },
  { icon: Lock, label: "24h Rolling Spend Caps", badge: null },
  { icon: ShieldCheck, label: "Cryptographic Allowlist", badge: null },
  { icon: Sparkles, label: "AI Treasury Copilot", badge: "AI" },
  { icon: ShieldAlert, label: "5-Layer Scam Guard", badge: null },
  { icon: FileText, label: "One-Shot Invoice NFTs", badge: null },
  { icon: Layers, label: "Atomic Batch Payouts", badge: null },
  { icon: Clock, label: "Linear Payroll Vesting", badge: null },
  { icon: CheckCircle2, label: "0.25% On-Chain Fee", badge: "Plutus V3" },
];

type AttackResult = {
  attackType: string;
  blocked: boolean;
  elapsedMs: number;
  validatorName: string;
  scriptHash?: string;
  rawError: string;
};

export function LintelMark({ size = 28 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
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

export function LandingPage({
  initialSnapshot,
}: {
  initialSnapshot: ProtocolSnapshot;
}) {
  const [marqueePaused, setMarqueePaused] = useState(false);
  const [heroStage, setHeroStage] = useState<0 | 1 | 2>(0);
  const [attackBusy, setAttackBusy] = useState<string | null>(null);
  const [attackResult, setAttackResult] = useState<AttackResult | null>(null);

  useEffect(() => {
    const id = setInterval(() => {
      setHeroStage((prev) => ((prev + 1) % 3) as 0 | 1 | 2);
    }, 3400);
    return () => clearInterval(id);
  }, []);

  const vaultAda = initialSnapshot.vault
    ? lovelaceToAda(initialSnapshot.vault.lovelace)
    : 554;
  const spentAda = initialSnapshot.vault
    ? lovelaceToAda(initialSnapshot.vault.accSpend)
    : 19;
  const capAda = initialSnapshot.vault
    ? lovelaceToAda(initialSnapshot.vault.maxSpendLovelace)
    : 500;
  const firstInvoice = initialSnapshot.invoices[0];
  const batchTx = initialSnapshot.txHashes?.batchPayout;

  const runLiveAttack = async (
    attackType: "unapproved_recipient" | "over_period_cap" | "fee_bypass",
  ) => {
    setAttackBusy(attackType);
    try {
      const res = await fetch("/api/attack/simulate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ attackType }),
      });
      const data = (await res.json()) as AttackResult;
      setAttackResult(data);
    } finally {
      setAttackBusy(null);
    }
  };

  return (
    <div className="min-h-screen bg-[#fafaf8] text-[#111514] flex flex-col">
      {/* Top Navbar — floating centered capsule pill */}
      <header className="sticky top-0 z-30 bg-[#fafaf8]/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-6 py-4 sm:px-10">
          <Link href="/" className="flex items-center gap-2.5">
            <LintelMark size={28} />
            <span className="text-[17px] font-bold tracking-tight text-[#111514]">
              LintelFi<span className="text-[#0f7657]">.</span>
            </span>
          </Link>

          <nav className="hidden items-center gap-1 rounded-full border border-[#e6eae7] bg-white px-2 py-1.5 shadow-[0_2px_10px_rgba(17,21,20,0.04)] md:flex">
            <a
              href="#how-it-works"
              className="rounded-full px-4 py-1.5 text-[13px] font-medium text-[#3f4745] transition hover:bg-[#f4f6f5] hover:text-[#111514]"
            >
              How it works
            </a>
            <a
              href="#security-proof"
              className="rounded-full px-4 py-1.5 text-[13px] font-medium text-[#3f4745] transition hover:bg-[#f4f6f5] hover:text-[#111514]"
            >
              Live Plutus guard
            </a>
            <Link
              href="/app?tab=invoices"
              className="rounded-full px-4 py-1.5 text-[13px] font-medium text-[#3f4745] transition hover:bg-[#f4f6f5] hover:text-[#111514]"
            >
              Invoices &amp; payroll
            </Link>
            <a
              href="#preprod-proofs"
              className="rounded-full px-4 py-1.5 text-[13px] font-medium text-[#3f4745] transition hover:bg-[#f4f6f5] hover:text-[#111514]"
            >
              Proof of execution
            </a>
          </nav>

          <div className="flex items-center gap-3">
            <span className="hidden items-center gap-1.5 rounded-full border border-[#e6eae7] bg-white px-3 py-1.5 text-xs font-medium text-[#5a6461] sm:inline-flex">
              <span className="h-1.5 w-1.5 rounded-full bg-[#0f7657]" />
              Preprod live
            </span>
            <Link
              href="/app"
              className="rounded-full bg-[#111514] px-5 py-2.5 text-[13px] font-medium text-white transition hover:bg-[#232927]"
            >
              Open treasury
            </Link>
          </div>
        </div>
      </header>

      {/* Hero Section — full-viewport fold with marquee pinned cleanly at bottom */}
      <section className="relative flex min-h-[calc(100vh-76px)] flex-col justify-between overflow-hidden">
        <div className="mx-auto grid w-full max-w-7xl flex-1 items-center gap-12 px-6 py-10 sm:px-10 lg:grid-cols-12 lg:py-12">
          {/* Left Editorial Column */}
          <div className="lg:col-span-5">
            <div className="flex items-center gap-3 text-[11px] font-semibold uppercase tracking-[0.14em] text-[#5a6461]">
              <span className="h-px w-6 bg-[#111514]/30" />
              Smart treasury for businesses, DAOs &amp; AI agents
            </div>

            <h1 className="mt-6 text-[46px] font-bold leading-[1.05] tracking-[-0.035em] text-[#111514] sm:text-[60px]">
              Treasury rules
              <br />
              enforced by
              <br />
              <span className="relative inline-block">
                Cardano ledger.
                <span
                  aria-hidden="true"
                  className="absolute left-0 -bottom-1.5 h-2.5 w-full rounded-full bg-[#0f7657]/20"
                />
              </span>
            </h1>

            <p className="mt-7 max-w-md text-[16px] leading-[1.65] text-[#5a6461]">
              Custody company and DAO funds inside a{" "}
              <span className="font-medium text-[#111514]">smart_wallet</span>{" "}
              vault. Batch-pay verified suppliers, burn one-shot Invoice NFTs,
              and stream payroll — while Plutus V3 spend caps and allowlists
              stop rogue keys on-chain.
            </p>

            <div className="mt-9 flex flex-wrap items-center gap-4">
              <Link
                href="/app"
                className="inline-flex items-center gap-2 rounded-full bg-[#0f7657] px-6 py-3.5 text-sm font-medium text-white shadow-[0_6px_20px_-6px_rgba(15,118,87,0.45)] transition hover:bg-[#0a5b42]"
              >
                Launch LintelFi
                <ArrowRight className="h-4 w-4" />
              </Link>
              <a
                href="#security-proof"
                className="inline-flex items-center gap-1.5 px-3 py-3 text-sm font-medium text-[#111514] transition hover:text-[#0f7657]"
              >
                Test live attack guard
                <ArrowDown className="h-4 w-4" />
              </a>
            </div>
          </div>

          {/* Right Architectural eUTxO Constellation — generous large tactile cards */}
          <div className="relative mx-auto w-full max-w-[650px] lg:col-span-7">
            <div className="relative h-[520px] w-full sm:h-[550px]">
              {/* Subtle orbital rings */}
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="animate-orbit-slow h-[410px] w-[410px] rounded-full border border-dashed border-[#0f7657]/18" />
              </div>
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="animate-orbit-reverse h-[280px] w-[280px] rounded-full border border-[#111514]/[0.07]" />
              </div>

              {/* Floating emerald badge */}
              <div className="absolute right-8 top-0 z-20 flex h-12 w-12 items-center justify-center rounded-full bg-[#0f7657] text-white shadow-[0_8px_20px_-4px_rgba(15,118,87,0.45)]">
                <span className="font-mono text-base font-semibold">₳</span>
              </div>

              {/* Card 1 (Top-left): Live Smart Treasury Vault */}
              <div className="card-elevated absolute left-0 top-2 z-10 w-[290px] -rotate-2 p-6 sm:left-3 sm:w-[318px]">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#87918e]">
                    Smart Treasury Vault
                  </span>
                  <span className="rounded-md bg-[#e9f5f0] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[#0f7657]">
                    PREPROD
                  </span>
                </div>
                <p className="mt-3.5 text-3xl font-bold tracking-tight text-[#111514] tabular-nums">
                  {vaultAda.toFixed(2)} ADA
                </p>
                <p className="mt-1.5 text-[13px] text-[#5a6461] tabular-nums">
                  24h cap: {spentAda.toFixed(0)} / {capAda.toFixed(0)} ADA used
                </p>
                <div className="mt-4 flex items-center justify-between border-t border-[#e6eae7] pt-3 text-xs text-[#87918e]">
                  <span>3 withdraw-0 policies</span>
                  <ArrowUpRight className="h-4 w-4 text-[#111514]" />
                </div>
              </div>

              {/* Card 2 (Right): One-Shot Invoice NFT */}
              <div className="card-elevated absolute right-0 top-[92px] z-10 w-[235px] rotate-2 p-5 sm:w-[252px]">
                <div className="flex items-center justify-between">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#e9f5f0] text-[#0f7657]">
                    <FileText className="h-4 w-4" />
                  </div>
                  <span className="font-mono text-[11px] text-[#87918e]">
                    NFT #{firstInvoice ? firstInvoice.nftName.slice(0, 6) : "99c4e3"}
                  </span>
                </div>
                <p className="mt-4 text-2xl font-bold tracking-tight text-[#111514] tabular-nums">
                  {firstInvoice
                    ? `${lovelaceToAda(firstInvoice.amountLovelace).toFixed(0)} ADA`
                    : "15 ADA"}
                </p>
                <p className="mt-1 text-[13px] text-[#5a6461]">
                  Studio Kola Supply
                </p>
                <div className="mt-4 flex items-center justify-between border-t border-[#e6eae7] pt-3 text-xs font-medium text-[#0f7657]">
                  <span>Burns on settle</span>
                  <ArrowUpRight className="h-4 w-4" />
                </div>
              </div>

              {/* Center-Left Bridge Pill — clear spacing from Invoice NFT card */}
              <div className="card-elevated absolute left-8 top-[224px] z-20 flex items-center gap-3 whitespace-nowrap rounded-2xl px-5 py-3 sm:left-12">
                <LintelMark size={28} />
                <div className="leading-tight">
                  <p className="text-[13px] font-semibold text-[#111514]">
                    LintelFi
                  </p>
                  <p className="text-[11px] text-[#5a6461]">
                    Plutus V3 · ContractsLibrary
                  </p>
                </div>
              </div>

              {/* Card 3 (Bottom-left): Live Cycling Atomic Execution Card */}
              <div className="card-elevated absolute bottom-[80px] left-1 z-10 w-[315px] -rotate-1 p-6 sm:left-3 sm:w-[348px]">
                <div className="flex items-center gap-3">
                  <div
                    className={`flex h-9 w-9 items-center justify-center rounded-xl ${
                      heroStage === 2
                        ? "bg-[#fef2f2] text-[#b91c1c]"
                        : "bg-[#e9f5f0] text-[#0f7657]"
                    }`}
                  >
                    {heroStage === 2 ? (
                      <ShieldAlert className="h-4 w-4" />
                    ) : (
                      <Layers className="h-4 w-4" />
                    )}
                  </div>
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-[#87918e]">
                      {heroStage === 2
                        ? "Plutus V3 Guardrail"
                        : "Atomic Batch Settlement"}
                    </p>
                    <p className="text-[13px] font-medium text-[#111514]">
                      {heroStage === 2
                        ? "Unlisted wallet attempted"
                        : "2 suppliers + 0.25% fee"}
                    </p>
                  </div>
                </div>

                <p className="mt-4 text-3xl font-bold tracking-tight text-[#111514] tabular-nums">
                  {heroStage === 2 ? "0.00 ADA moved" : "19.00 ADA"}
                </p>

                <div className="mt-3 flex items-center gap-2 text-[13px]">
                  <span
                    className={`h-2 w-2 rounded-full ${
                      heroStage === 2
                        ? "bg-[#b91c1c]"
                        : heroStage === 1
                          ? "bg-[#0f7657]"
                          : "bg-[#0f7657] animate-pulse"
                    }`}
                  />
                  <span
                    className={
                      heroStage === 2
                        ? "font-medium text-[#b91c1c]"
                        : "text-[#5a6461]"
                    }
                  >
                    {heroStage === 0 &&
                      "Validating allowlist, cap & fee on-chain…"}
                    {heroStage === 1 &&
                      "Confirmed in 1 Cardano tx · Receipts pinned"}
                    {heroStage === 2 &&
                      "Rejected by full_recipient_allow_list"}
                  </span>
                </div>
              </div>

              {/* Bottom-right dark emerald floating action pill */}
              <Link
                href="/app"
                className="absolute bottom-0 right-0 z-20 flex items-center gap-3.5 rounded-2xl bg-[#0d6c50] px-5 py-3.5 text-white shadow-[0_12px_28px_-8px_rgba(13,108,80,0.55)] transition hover:bg-[#0a5b42]"
              >
                <div>
                  <p className="text-[13px] font-semibold">
                    Vaults. Invoices. Payroll.
                  </p>
                  <p className="text-xs text-white/80">
                    One ledger-enforced Cardano workspace
                  </p>
                </div>
                <ArrowRight className="h-4 w-4 shrink-0" />
              </Link>
            </div>
          </div>
        </div>

        {/* Full-Width Edge-to-Edge Capability Marquee Strip */}
        <div className="relative border-y border-[#e6eae7] bg-white py-3.5 overflow-hidden">
          <div
            className={`animate-marquee gap-3 px-4 ${
              marqueePaused ? "animate-marquee-paused" : ""
            }`}
          >
            {[...TICKER_ITEMS, ...TICKER_ITEMS].map((item, idx) => {
              const Icon = item.icon;
              return (
                <div
                  key={`${item.label}-${idx}`}
                  className="inline-flex shrink-0 items-center gap-2.5 rounded-full border border-[#e6eae7] bg-[#fafaf8] px-3.5 py-1.5 text-xs font-medium text-[#111514]"
                >
                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#e9f5f0] text-[#0f7657]">
                    <Icon className="h-3.5 w-3.5" />
                  </span>
                  <span>{item.label}</span>
                  {item.badge && (
                    <span className="rounded-full bg-[#0f7657] px-2 py-0.5 text-[10px] font-semibold text-white">
                      {item.badge}
                    </span>
                  )}
                </div>
              );
            })}
          </div>

          {/* Right fade + pause toggle */}
          <div className="pointer-events-none absolute inset-y-0 right-0 w-24 bg-gradient-to-l from-white via-white/90 to-transparent" />
          <button
            type="button"
            onClick={() => setMarqueePaused((p) => !p)}
            aria-label={marqueePaused ? "Resume carousel" : "Pause carousel"}
            className="absolute right-4 top-1/2 -translate-y-1/2 flex h-8 w-8 items-center justify-center rounded-full border border-[#e6eae7] bg-white text-[#5a6461] shadow-xs transition hover:text-[#111514]"
          >
            {marqueePaused ? (
              <Play className="h-3.5 w-3.5" />
            ) : (
              <Pause className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      </section>

      {/* Section 2: Clean 3-Step Story — Generous Whitespace */}
      <section id="how-it-works" className="mx-auto max-w-6xl px-5 py-20 sm:px-8">
        <div className="max-w-2xl">
          <p className="text-xs font-semibold uppercase tracking-[0.12em] text-[#0f7657]">
            How LintelFi works
          </p>
          <h2 className="mt-3 text-3xl font-bold tracking-[-0.025em] text-[#111514] sm:text-4xl">
            Delegate operations without ever surrendering custody.
          </h2>
        </div>

        <div className="mt-12 grid gap-6 md:grid-cols-3">
          {[
            {
              step: "01",
              title: "Lock treasury guardrails on-chain",
              desc: "Deploy a ContractsLibrary smart_wallet with rolling 24h budget caps, a cryptographic supplier allowlist, and our custom lintel_policy validator.",
            },
            {
              step: "02",
              title: "Propose payouts in plain English",
              desc: "Finance staff or AI agents paste supplier invoices or type payout requests. Our 5-Layer Scam Guard catches prompt injection and address spoofing before signing.",
            },
            {
              step: "03",
              title: "Settle batches & payroll atomically",
              desc: "Pay multiple suppliers or burn multiple Invoice NFTs in one deterministic Cardano transaction, while employees stream continuous salary via linear vesting.",
            },
          ].map((card) => (
            <div key={card.step} className="card-surface p-7">
              <span className="font-mono text-xs font-semibold text-[#0f7657]">
                {card.step}
              </span>
              <h3 className="mt-4 text-lg font-semibold text-[#111514]">
                {card.title}
              </h3>
              <p className="mt-2.5 text-sm leading-relaxed text-[#5a6461]">
                {card.desc}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* Section 3: Interactive Live Plutus V3 Attack Guard — Right on Home Page */}
      <section
        id="security-proof"
        className="border-y border-[#e6eae7] bg-white py-20"
      >
        <div className="mx-auto max-w-6xl px-5 sm:px-8">
          <div className="grid items-start gap-12 lg:grid-cols-12">
            <div className="lg:col-span-5">
              <div className="inline-flex items-center gap-1.5 rounded-full bg-[#fef2f2] px-3 py-1 text-xs font-medium text-[#b91c1c]">
                <Terminal className="h-3.5 w-3.5" />
                Live Plutus V3 Verification
              </div>
              <h2 className="mt-4 text-3xl font-bold tracking-[-0.025em] text-[#111514]">
                Even a stolen AI key cannot drain the vault.
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-[#5a6461]">
                Click any attack below to run a real Plutus V3 script evaluation
                against our live{" "}
                <strong className="font-medium text-[#111514]">
                  {vaultAda.toFixed(0)} ADA Cardano Preprod
                </strong>{" "}
                treasury UTxO right now — no wallet required.
              </p>

              <div className="mt-6 flex flex-col gap-2.5">
                {[
                  {
                    id: "unapproved_recipient" as const,
                    label: "Try draining 5 ADA to an unlisted wallet",
                    tag: "full_recipient_allow_list",
                  },
                  {
                    id: "over_period_cap" as const,
                    label: "Try spending past the 500 ADA daily cap",
                    tag: "lovelace_spending_period_limit",
                  },
                  {
                    id: "fee_bypass" as const,
                    label: "Try skipping the 0.25% protocol fee",
                    tag: "lintel_policy (custom Aiken)",
                  },
                ].map((btn) => (
                  <button
                    key={btn.id}
                    type="button"
                    disabled={attackBusy !== null}
                    onClick={() => void runLiveAttack(btn.id)}
                    className="flex items-center justify-between gap-3 rounded-2xl border border-[#e6eae7] bg-[#fafaf8] px-4 py-3.5 text-left transition hover:border-[#111514] hover:bg-white disabled:opacity-50"
                  >
                    <div>
                      <p className="text-sm font-medium text-[#111514]">
                        {btn.label}
                      </p>
                      <p className="mt-0.5 font-mono text-[11px] text-[#87918e]">
                        {btn.tag}
                      </p>
                    </div>
                    <span className="shrink-0 rounded-full bg-white border border-[#e6eae7] px-3 py-1 text-xs font-medium text-[#111514]">
                      {attackBusy === btn.id ? "Running…" : "Test"}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            <div className="lg:col-span-7">
              <div className="card-surface p-6 sm:p-8 bg-[#fafaf8]">
                <div className="flex items-center justify-between border-b border-[#e6eae7] pb-4">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wider text-[#5a6461]">
                      On-Chain Evaluator Output
                    </p>
                    <p className="mt-0.5 text-xs text-[#87918e]">
                      Target Vault:{" "}
                      <span className="font-mono">
                        {initialSnapshot.vault
                          ? shortHash(initialSnapshot.vault.walletAddress, 16, 10)
                          : "preprod"}
                      </span>
                    </p>
                  </div>
                  <span className="rounded-full bg-[#e9f5f0] px-2.5 py-1 text-[11px] font-medium text-[#0f7657]">
                    {initialSnapshot.providerLabel}
                  </span>
                </div>

                {!attackResult ? (
                  <div className="py-12 text-center">
                    <ShieldCheck className="mx-auto h-9 w-9 text-[#0f7657]" />
                    <p className="mt-3 text-sm font-medium text-[#111514]">
                      Select any attack on the left to watch Plutus V3 reject it
                    </p>
                    <p className="mt-1 text-xs text-[#5a6461]">
                      Executes live MeshJS transaction assembly &amp; Plutus V3
                      validation against real Cardano Preprod UTxOs.
                    </p>
                  </div>
                ) : (
                  <div className="mt-5 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#fef2f2] px-3 py-1 text-xs font-semibold text-[#b91c1c]">
                        <ShieldAlert className="h-3.5 w-3.5" />
                        REJECTED ON-CHAIN
                      </span>
                      <span className="font-mono text-xs text-[#87918e]">
                        {attackResult.elapsedMs} ms
                      </span>
                    </div>
                    <p className="text-sm font-semibold text-[#111514]">
                      {attackResult.validatorName}
                    </p>
                    {attackResult.scriptHash && (
                      <p className="font-mono text-xs text-[#5a6461]">
                        Script hash: {attackResult.scriptHash}
                      </p>
                    )}
                    <pre className="max-h-48 overflow-auto rounded-xl border border-[#fecaca] bg-white p-4 font-mono text-xs leading-relaxed text-[#7f1d1d] whitespace-pre-wrap break-all">
                      {attackResult.rawError}
                    </pre>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Section 4: Live Preprod Proof Strip + Final CTA */}
      <section
        id="preprod-proofs"
        className="mx-auto max-w-6xl px-5 py-20 sm:px-8"
      >
        <div className="card-surface p-8 sm:p-10">
          <div className="flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.12em] text-[#0f7657]">
                Verified on Cardano Preprod
              </p>
              <h2 className="mt-2 text-2xl font-bold tracking-tight text-[#111514] sm:text-3xl">
                Ready to inspect the full treasury workspace?
              </h2>
              <p className="mt-2 text-sm text-[#5a6461]">
                8 composed Plutus V3 validators deployed live with open Invoice
                NFTs, a 30-day payroll stream, and an atomic batch payout proof.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Link
                href="/app"
                className="inline-flex items-center gap-2 rounded-full bg-[#111514] px-6 py-3 text-sm font-medium text-white transition hover:bg-[#232927]"
              >
                Open LintelFi App
                <ArrowRight className="h-4 w-4" />
              </Link>
              {batchTx && (
                <a
                  href={cardanoscanTxUrl(batchTx, initialSnapshot.network)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#e6eae7] bg-white px-5 py-3 text-sm font-medium text-[#111514] transition hover:bg-[#f2f3f2]"
                >
                  Inspect Batch Tx
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              )}
            </div>
          </div>

          {initialSnapshot.contracts && (
            <div className="mt-8 grid gap-4 border-t border-[#e6eae7] pt-6 sm:grid-cols-3">
              <div>
                <p className="text-[11px] uppercase tracking-wider text-[#87918e]">
                  Treasury Vault (smart_wallet)
                </p>
                <a
                  href={cardanoscanAddrUrl(
                    initialSnapshot.contracts.vault?.walletAddress ?? "",
                    initialSnapshot.network,
                  )}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-1 inline-flex items-center gap-1 font-mono text-xs text-[#111514] hover:text-[#0f7657]"
                >
                  {shortHash(
                    initialSnapshot.contracts.vault?.walletAddress ?? "",
                    14,
                    8,
                  )}
                  <ExternalLink className="h-3 w-3" />
                </a>
              </div>
              <div>
                <p className="text-[11px] uppercase tracking-wider text-[#87918e]">
                  Invoice Escrow (custom Aiken)
                </p>
                <a
                  href={cardanoscanAddrUrl(
                    initialSnapshot.contracts.invoiceEscrow.address,
                    initialSnapshot.network,
                  )}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-1 inline-flex items-center gap-1 font-mono text-xs text-[#111514] hover:text-[#0f7657]"
                >
                  {shortHash(
                    initialSnapshot.contracts.invoiceEscrow.address,
                    14,
                    8,
                  )}
                  <ExternalLink className="h-3 w-3" />
                </a>
              </div>
              <div>
                <p className="text-[11px] uppercase tracking-wider text-[#87918e]">
                  Protocol Policy (lintel_policy)
                </p>
                <p className="mt-1 font-mono text-xs text-[#111514]">
                  {shortHash(
                    initialSnapshot.contracts.vault?.lintelPolicyHash ?? "",
                    14,
                    8,
                  )}
                </p>
              </div>
            </div>
          )}
        </div>
      </section>

      <footer className="mt-auto border-t border-[#e6eae7] bg-white">
        <div className="mx-auto flex max-w-6xl flex-col gap-2 px-5 py-6 text-xs text-[#87918e] sm:flex-row sm:items-center sm:justify-between sm:px-8">
          <span>
            LintelFi · Built for the Cardano DevX Hackathon (Plutus V3 +
            ContractsLibrary)
          </span>
          <span className="font-mono">
            1 ADA ≈ ${initialSnapshot.fx.usd.toFixed(2)} / ₦
            {Math.round(initialSnapshot.fx.ngn).toLocaleString()}
          </span>
        </div>
      </footer>
    </div>
  );
}
