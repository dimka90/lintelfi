"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowDown,
  ArrowRight,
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
  Wallet,
} from "lucide-react";
import { WalletConnectCard } from "./WalletConnectCard";
import {
  connectCip30Wallet,
  detectCip30Wallets,
  reconnectSavedWallet,
  type Cip30ProviderInfo,
  type ConnectedWallet,
} from "@/lib/cip30";
import {
  cardanoscanTxUrl,
  lovelaceToAda,
  type ProtocolSnapshot,
  shortHash,
} from "./types";

const TICKER_ITEMS = [
  { icon: Wallet, label: "Shared Company Vault", badge: null },
  { icon: Lock, label: "Daily Spending Limits", badge: null },
  { icon: ShieldCheck, label: "Approved Payee List", badge: null },
  { icon: Sparkles, label: "AI Payment Assistant", badge: "AI" },
  { icon: ShieldAlert, label: "Invoice Scam Guard", badge: null },
  { icon: FileText, label: "Zero Double-Paid Invoices", badge: null },
  { icon: Layers, label: "One-Click Batch Payouts", badge: null },
  { icon: Clock, label: "Automatic Salary Streaming", badge: null },
  { icon: CheckCircle2, label: "Enforced on Cardano", badge: "Live" },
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
  const router = useRouter();
  const [marqueePaused, setMarqueePaused] = useState(false);
  const [heroStage, setHeroStage] = useState<0 | 1 | 2>(0);
  const [attackBusy, setAttackBusy] = useState<string | null>(null);
  const [attackResult, setAttackResult] = useState<AttackResult | null>(null);

  // Persistent CIP-30 wallet state + landing Connect modal
  const [wallet, setWallet] = useState<ConnectedWallet | null>(null);
  const [connectModalOpen, setConnectModalOpen] = useState(false);
  const [availableWallets, setAvailableWallets] = useState<Cip30ProviderInfo[]>([]);
  const [connectingId, setConnectingId] = useState<string | null>(null);
  const [connectError, setConnectError] = useState<string | null>(null);

  useEffect(() => {
    const id = setInterval(() => {
      setHeroStage((prev) => ((prev + 1) % 3) as 0 | 1 | 2);
    }, 3400);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    setAvailableWallets(detectCip30Wallets());
    void reconnectSavedWallet().then((w) => {
      if (w) setWallet(w);
    });
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setConnectModalOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const openConnectOrTreasury = () => {
    if (wallet) {
      router.push("/app");
      return;
    }
    setAvailableWallets(detectCip30Wallets());
    setConnectError(null);
    setConnectModalOpen(true);
  };

  const handleLandingConnect = async (id: string) => {
    setConnectingId(id);
    setConnectError(null);
    try {
      const connected = await connectCip30Wallet(id);
      setWallet(connected);
      setConnectModalOpen(false);
      router.push("/app");
    } catch (err) {
      setConnectError(err instanceof Error ? err.message : String(err));
    } finally {
      setConnectingId(null);
    }
  };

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
              Live proof
            </a>
          </nav>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={openConnectOrTreasury}
              className="inline-flex items-center justify-center rounded-full bg-[#111514] px-5 py-2.5 text-[13px] font-medium text-white transition hover:bg-[#232927]"
            >
              {wallet ? "Open vault" : "Connect wallet"}
            </button>
          </div>
        </div>
      </header>

      {/* Hero Section — full-viewport fold with marquee pinned cleanly at bottom */}
      <section className="relative flex min-h-[calc(100vh-76px)] flex-col justify-between overflow-hidden">
        <div className="mx-auto grid w-full max-w-7xl flex-1 items-center gap-12 px-6 py-10 sm:px-10 lg:grid-cols-12 lg:py-12">
          {/* Left Editorial Column */}
          <div className="lg:col-span-5">
            <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#5a6461]">
              Smart business accounts on Cardano
            </div>

            <h1 className="mt-6 text-[44px] font-bold leading-[1.06] tracking-[-0.035em] text-[#111514] sm:text-[58px]">
              Company money,
              <br />
              protected by
              <br />
              unbreakable{" "}
              <span className="relative inline-block">
                rules.
                <span
                  aria-hidden="true"
                  className="absolute left-0 -bottom-1.5 h-2.5 w-full rounded-full bg-[#0f7657]/20"
                />
              </span>
            </h1>

            <p className="mt-7 max-w-md text-[16px] leading-[1.65] text-[#5a6461]">
              Pay multiple suppliers in one click, settle invoices without ever
              double-paying, and stream team salaries automatically. Built-in
              spending limits keep your funds safe, even if an account is
              compromised.
            </p>

            <div className="mt-9 flex flex-wrap items-center gap-4">
              <button
                type="button"
                onClick={openConnectOrTreasury}
                className="inline-flex items-center gap-2 rounded-full bg-[#0f7657] px-6 py-3.5 text-sm font-medium text-white shadow-[0_6px_20px_-6px_rgba(15,118,87,0.45)] transition hover:bg-[#0a5b42]"
              >
                {wallet ? "Open your vault" : "Get started"}
                <ArrowRight className="h-4 w-4" />
              </button>
              <a
                href="#security-proof"
                className="inline-flex items-center gap-1.5 px-3 py-3 text-sm font-medium text-[#111514] transition hover:text-[#0f7657]"
              >
                See it block an attack
                <ArrowDown className="h-4 w-4" />
              </a>
            </div>
          </div>

          {/* Right Architectural eUTxO Constellation — tight, cohesive cluster */}
          <div className="relative mx-auto w-full max-w-[590px] lg:col-span-7">
            <div className="relative h-[510px] w-full sm:h-[530px]">
              {/* Subtle orbital rings */}
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="animate-orbit-slow h-[370px] w-[370px] rounded-full border border-dashed border-[#0f7657]/18" />
              </div>
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="animate-orbit-reverse h-[250px] w-[250px] rounded-full border border-[#111514]/[0.07]" />
              </div>

              {/* Floating emerald badge */}
              <div className="absolute right-10 top-2 z-20 flex h-12 w-12 items-center justify-center rounded-full bg-[#0f7657] text-white shadow-[0_8px_20px_-4px_rgba(15,118,87,0.45)]">
                <span className="font-mono text-base font-semibold">₳</span>
              </div>

              {/* Card 1 (Top-left): Live Company Vault */}
              <div className="card-elevated absolute left-4 top-4 z-10 w-[285px] -rotate-2 p-6 sm:left-8 sm:w-[300px]">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#87918e]">
                    Company Vault
                  </span>
                  <span className="rounded-md bg-[#e9f5f0] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[#0f7657]">
                    LIVE
                  </span>
                </div>
                <p className="mt-3.5 text-3xl font-bold tracking-tight text-[#111514] tabular-nums">
                  {vaultAda.toFixed(2)} ADA
                </p>
                <p className="mt-1.5 text-[13px] text-[#5a6461] tabular-nums">
                  Daily limit: {spentAda.toFixed(0)} / {capAda.toFixed(0)} ADA used
                </p>
                <div className="mt-4 flex items-center justify-between border-t border-[#e6eae7] pt-3 text-xs text-[#87918e]">
                  <span>3 active safety rules</span>
                  <ShieldCheck className="h-4 w-4 text-[#0f7657]" />
                </div>
              </div>

              {/* Card 2 (Right): Verified Supplier Invoice */}
              <div className="card-elevated absolute right-2 top-[96px] z-10 w-[228px] rotate-2 p-5 sm:right-4 sm:w-[240px]">
                <div className="flex items-center justify-between">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#e9f5f0] text-[#0f7657]">
                    <FileText className="h-4 w-4" />
                  </div>
                  <span className="font-mono text-[11px] text-[#87918e]">
                    #{firstInvoice ? firstInvoice.nftName.slice(0, 6) : "99c4e3"}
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
                  <span>Paid once, never twice</span>
                  <CheckCircle2 className="h-4 w-4" />
                </div>
              </div>

              {/* Center Bridge Pill */}
              <div className="card-elevated absolute left-14 top-[220px] z-20 flex items-center gap-3 whitespace-nowrap rounded-2xl px-4 py-2.5 sm:left-[72px]">
                <LintelMark size={26} />
                <div className="leading-tight">
                  <p className="text-[13px] font-semibold text-[#111514]">
                    LintelFi
                  </p>
                  <p className="text-[11px] text-[#5a6461]">
                    Secured on Cardano
                  </p>
                </div>
              </div>

              {/* Card 3 (Bottom-left): Live Cycling Execution Card */}
              <div className="card-elevated absolute bottom-[64px] left-4 z-10 w-[305px] -rotate-1 p-6 sm:left-8 sm:w-[328px]">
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
                        ? "Automatic Security Guard"
                        : "Batch Supplier Payout"}
                    </p>
                    <p className="text-[13px] font-medium text-[#111514]">
                      {heroStage === 2
                        ? "Unknown wallet blocked"
                        : "2 approved suppliers · 1 click"}
                    </p>
                  </div>
                </div>

                <p className="mt-4 text-3xl font-bold tracking-tight text-[#111514] tabular-nums">
                  {heroStage === 2 ? "0.00 ADA lost" : "19.00 ADA"}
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
                      "Checking daily limit & approved list…"}
                    {heroStage === 1 &&
                      "Paid both suppliers in 1 transaction"}
                    {heroStage === 2 &&
                      "Stopped — recipient not on approved list"}
                  </span>
                </div>
              </div>

              {/* Bottom-right dark emerald floating action pill */}
              <Link
                href="/app"
                className="absolute bottom-2 right-3 z-20 flex items-center gap-3.5 rounded-2xl bg-[#0d6c50] px-5 py-3.5 text-white shadow-[0_12px_28px_-8px_rgba(13,108,80,0.55)] transition hover:bg-[#0a5b42] sm:right-5"
              >
                <div>
                  <p className="text-[13px] font-semibold">
                    Vaults. Invoices. Payroll.
                  </p>
                  <p className="text-xs text-white/80">
                    All your business money, one safe workspace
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
      <section
        id="how-it-works"
        className="scroll-mt-20 mx-auto max-w-6xl px-5 py-20 sm:px-8"
      >
        <div className="max-w-2xl">
          <p className="text-xs font-semibold uppercase tracking-[0.12em] text-[#0f7657]">
            How LintelFi works
          </p>
          <h2 className="mt-3 text-3xl font-bold tracking-[-0.025em] text-[#111514] sm:text-4xl">
            Let your team and AI pay bills without losing control.
          </h2>
        </div>

        <div className="mt-12 grid gap-6 md:grid-cols-3">
          {[
            {
              step: "01",
              title: "Set your spending rules once",
              desc: "Pick who your company is allowed to pay and set a daily budget cap. Cardano enforces those limits automatically on every single transfer.",
            },
            {
              step: "02",
              title: "Approve payouts in plain English",
              desc: "Tell LintelFi AI who to pay in ADA, Naira, or dollars, or paste a supplier bill. Our 5-layer guard catches fake invoices and swapped addresses before you sign.",
            },
            {
              step: "03",
              title: "Settle invoices & stream payroll",
              desc: "Pay multiple suppliers in one transaction with zero risk of double-paying, while employees withdraw earned salary continuously as it unlocks.",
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

      {/* Section 3: Interactive Live Security Proof — Unified Architectural Split Card */}
      <section
        id="security-proof"
        className="scroll-mt-20 border-y border-[#e6eae7] bg-white py-20"
      >
        <div className="mx-auto max-w-6xl px-5 sm:px-8">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold uppercase tracking-[0.12em] text-[#0f7657]">
              Live security demo
            </p>
            <h2 className="mt-3 text-3xl font-bold tracking-[-0.025em] text-[#111514] sm:text-4xl">
              Try to break our live vault right now.
            </h2>
            <p className="mt-3 text-[15px] leading-relaxed text-[#5a6461]">
              Even if a password is stolen or an AI assistant is tricked,
              Cardano stops bad transfers automatically. Pick any test below
              against our live{" "}
              <strong className="font-medium text-[#111514]">
                {vaultAda.toFixed(0)} ADA vault
              </strong>{" "}
              with no wallet needed.
            </p>
          </div>

          <div className="mt-10 grid overflow-hidden rounded-3xl border border-[#e7ebe9] bg-white shadow-[0_8px_32px_-12px_rgba(17,21,20,0.06)] lg:grid-cols-12">
            {/* Left: 3 crisp test rows */}
            <div className="flex flex-col divide-y divide-[#f0f2f1] lg:col-span-5 lg:border-r lg:border-[#f0f2f1]">
              {[
                {
                  id: "unapproved_recipient" as const,
                  label: "Send 5 ADA to a stranger's wallet",
                  tag: "Approved payee list",
                },
                {
                  id: "over_period_cap" as const,
                  label: "Spend past the 500 ADA daily limit",
                  tag: "24h spending cap",
                },
                {
                  id: "fee_bypass" as const,
                  label: "Skip the 0.25% settlement rule",
                  tag: "On-chain policy",
                },
              ].map((btn) => {
                const isSelected = attackResult?.attackType === btn.id;
                const isRunning = attackBusy === btn.id;
                return (
                  <button
                    key={btn.id}
                    type="button"
                    disabled={attackBusy !== null}
                    onClick={() => void runLiveAttack(btn.id)}
                    className={`flex flex-1 items-center justify-between gap-4 px-6 py-6 text-left transition disabled:opacity-50 ${
                      isSelected ? "bg-[#f8fbf9]" : "hover:bg-[#fafaf9]"
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="text-[14px] font-semibold text-[#111514]">
                        {btn.label}
                      </p>
                      <p className="mt-1 text-[12.5px] text-[#7c8682]">
                        {btn.tag}
                      </p>
                    </div>
                    <span
                      className={`inline-flex h-8 min-w-[66px] shrink-0 items-center justify-center rounded-xl border px-3 text-[12px] font-medium transition ${
                        isSelected
                          ? "border-[#cce7db] bg-[#eef8f3] text-[#0f7657]"
                          : "border-[#dfe4e1] bg-white text-[#111514]"
                      }`}
                    >
                      {isRunning ? "Testing…" : isSelected ? "Blocked" : "Test"}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Right: Matching-height Live Proof Panel */}
            <div className="flex flex-col bg-[#fafaf9] p-6 sm:p-8 lg:col-span-7">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#ecefed] pb-4 text-[12px]">
                <span className="font-mono text-[#6f7975]">
                  Vault{" "}
                  {initialSnapshot.vault
                    ? shortHash(initialSnapshot.vault.walletAddress, 14, 8)
                    : "preprod"}
                </span>
                <span className="inline-flex items-center gap-1.5 font-medium text-[#0f7657]">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#0f7657]" />
                  Cardano Preprod
                </span>
              </div>

              {!attackResult ? (
                <div className="flex flex-1 flex-col items-center justify-center py-12 text-center">
                  <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[#e3ece7] bg-white text-[#0f7657] shadow-[0_2px_10px_rgba(15,118,87,0.06)]">
                    <ShieldCheck className="h-5 w-5" />
                  </div>
                  <p className="mt-4 text-[14.5px] font-semibold text-[#111514]">
                    Pick any test on the left to watch Cardano block it live
                  </p>
                  <p className="mt-1 max-w-sm text-[12.5px] leading-relaxed text-[#7c8682]">
                    Runs a real Plutus V3 transaction check against our live{" "}
                    {vaultAda.toFixed(0)} ADA vault on Cardano Preprod.
                  </p>
                </div>
              ) : (
                <div className="mt-5 flex flex-1 flex-col justify-between space-y-4">
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#b91c1c]">
                        <ShieldAlert className="h-4 w-4" />
                        Blocked on-chain · {attackResult.validatorName}
                      </span>
                      <span className="font-mono text-[11.5px] text-[#7c8682]">
                        {attackResult.elapsedMs} ms
                      </span>
                    </div>
                    {attackResult.scriptHash && (
                      <p className="font-mono text-[11.5px] text-[#7c8682]">
                        Validator {shortHash(attackResult.scriptHash, 14, 10)}
                      </p>
                    )}
                  </div>
                  <pre className="max-h-44 overflow-auto rounded-2xl border border-[#e7ebe9] bg-white p-4 font-mono text-[11.5px] leading-relaxed text-[#5a6461] whitespace-pre-wrap break-all">
                    {attackResult.rawError}
                  </pre>
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Section 4: Live Preprod Proof Strip + Final CTA */}
      <section
        id="preprod-proofs"
        className="scroll-mt-20 mx-auto max-w-6xl px-5 py-20 sm:px-8"
      >
        <div className="card-surface p-8 sm:p-10">
          <div className="flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.12em] text-[#0f7657]">
                Live on Cardano Preprod
              </p>
              <h2 className="mt-2 text-2xl font-bold tracking-tight text-[#111514] sm:text-3xl">
                Ready to explore the live treasury?
              </h2>
              <p className="mt-2 text-sm text-[#5a6461]">
                Inspect the live vault, chat with LintelFi AI, settle open
                supplier invoices, and watch real-time payroll streaming.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={openConnectOrTreasury}
                className="inline-flex items-center gap-2 rounded-full bg-[#111514] px-6 py-3 text-sm font-medium text-white transition hover:bg-[#232927]"
              >
                {wallet ? "Open Vault" : "Get Started"}
                <ArrowRight className="h-4 w-4" />
              </button>
              {batchTx && (
                <a
                  href={cardanoscanTxUrl(batchTx, initialSnapshot.network)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#e6eae7] bg-white px-5 py-3 text-sm font-medium text-[#111514] transition hover:bg-[#f2f3f2]"
                >
                  View live batch payout
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              )}
            </div>
          </div>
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

      {/* Connect Cardano Wallet Modal — connects & auto-redirects straight to /app */}
      {connectModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#111514]/40 p-4 backdrop-blur-sm"
          onClick={() => setConnectModalOpen(false)}
        >
          <div onClick={(e) => e.stopPropagation()} className="w-full max-w-[420px]">
            <WalletConnectCard
              availableWallets={availableWallets}
              connectingId={connectingId}
              error={connectError}
              onConnect={(id) => void handleLandingConnect(id)}
              onClose={() => setConnectModalOpen(false)}
              previewHref="/app?preview=1"
            />
          </div>
        </div>
      )}
    </div>
  );
}
