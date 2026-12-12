"use client";

import Link from "next/link";
import { ArrowRight, ExternalLink, ShieldCheck, Wallet, X } from "lucide-react";
import type { Cip30ProviderInfo } from "@/lib/cip30";

type PopularWallet = {
  id: string;
  name: string;
  installUrl: string;
  tag: string;
};

const POPULAR_WALLETS: PopularWallet[] = [
  { id: "lace", name: "Lace", installUrl: "https://www.lace.io/", tag: "Official IOG" },
  { id: "eternl", name: "Eternl", installUrl: "https://eternl.io/", tag: "Multi-account" },
  { id: "vespr", name: "Vespr", installUrl: "https://vespr.xyz/", tag: "Mobile & web" },
  { id: "nami", name: "Nami", installUrl: "https://www.lace.io/", tag: "Classic CIP-30" },
];

export function LintelBadge({ size = 34 }: { size?: number }) {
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

export function WalletConnectCard({
  availableWallets,
  checking = false,
  connectingId,
  error,
  onConnect,
  onClose,
  onPreviewClick,
  previewHref,
}: {
  availableWallets: Cip30ProviderInfo[];
  checking?: boolean;
  connectingId: string | null;
  error: string | null;
  onConnect: (id: string) => void;
  onClose?: () => void;
  onPreviewClick?: () => void;
  previewHref?: string;
}) {
  const detectedIds = new Set(availableWallets.map((w) => w.id.toLowerCase()));
  const uninstalledSuggestions = POPULAR_WALLETS.filter(
    (p) => !detectedIds.has(p.id),
  ).slice(0, availableWallets.length > 0 ? 2 : 3);

  return (
    <div className="w-full max-w-[420px] overflow-hidden rounded-[26px] border border-[#e4e8e5] bg-white shadow-[0_24px_64px_-20px_rgba(17,21,20,0.22)]">
      {/* Top header */}
      <div className="relative px-6 pt-6 pb-4">
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="absolute right-5 top-5 flex h-8 w-8 items-center justify-center rounded-full text-[#87918e] transition hover:bg-[#f2f4f3] hover:text-[#111514]"
          >
            <X className="h-4 w-4" />
          </button>
        )}

        <div className="flex flex-col items-center text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[#e6eae7] bg-[#fafaf8] shadow-[0_2px_8px_rgba(17,21,20,0.04)]">
            <LintelBadge size={30} />
          </div>
          <h3 className="mt-4 text-[19px] font-semibold tracking-[-0.02em] text-[#111514]">
            Connect to LintelFi
          </h3>
          <p className="mt-1 text-[13px] text-[#5a6461]">
            Choose a Cardano{" "}
            <span className="font-medium text-[#111514]">Preprod</span> wallet
            to continue
          </p>
        </div>
      </div>

      {/* Error banner */}
      {error && (
        <div className="mx-6 mb-3 rounded-xl border border-[#f5d0d3] bg-[#fdf3f4] px-3.5 py-2.5 text-xs leading-relaxed text-[#9c2a33]">
          {error}
        </div>
      )}

      {/* Wallet list */}
      <div className="px-6 pb-5">
        {checking ? (
          <div className="rounded-2xl border border-[#ecefec] bg-[#fafaf8] px-4 py-6 text-center text-xs text-[#6b7571]">
            Detecting Cardano wallets…
          </div>
        ) : (
          <div className="space-y-2">
            {/* Installed / detected CIP-30 wallets */}
            {availableWallets.map((w) => {
              const isConnecting = connectingId === w.id;
              return (
                <button
                  key={w.id}
                  type="button"
                  disabled={connectingId !== null}
                  onClick={() => onConnect(w.id)}
                  className="group flex w-full items-center justify-between rounded-2xl border border-[#e3e8e5] bg-white px-3.5 py-3 text-left transition hover:border-[#111514]/35 hover:bg-[#fafaf9] hover:shadow-[0_4px_14px_-6px_rgba(17,21,20,0.12)] disabled:opacity-60"
                >
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#ecefec] bg-[#f7f8f7]">
                      {w.icon ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={w.icon}
                          alt={w.name}
                          className="h-6 w-6 object-contain"
                        />
                      ) : (
                        <Wallet className="h-4 w-4 text-[#111514]" />
                      )}
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-[14px] font-semibold capitalize text-[#111514]">
                          {w.name}
                        </span>
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#e9f5f0] px-2 py-0.5 text-[10px] font-semibold text-[#0f7657]">
                          <span className="h-1.5 w-1.5 rounded-full bg-[#0f7657]" />
                          Installed
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11.5px] text-[#7c8682]">
                        {isConnecting
                          ? "Approve connection in wallet…"
                          : "Ready on Cardano Preprod"}
                      </p>
                    </div>
                  </div>
                  <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#f4f6f5] text-[#111514] transition group-hover:bg-[#111514] group-hover:text-white">
                    <ArrowRight className="h-3.5 w-3.5" />
                  </span>
                </button>
              );
            })}

            {/* Other popular Cardano wallets */}
            {uninstalledSuggestions.length > 0 && (
              <div className="pt-2">
                <p className="mb-2 px-1 text-[10.5px] font-semibold uppercase tracking-[0.12em] text-[#9aa39f]">
                  {availableWallets.length > 0
                    ? "Other supported wallets"
                    : "Install a Cardano wallet"}
                </p>
                <div className="space-y-1.5">
                  {uninstalledSuggestions.map((p) => (
                    <a
                      key={p.id}
                      href={p.installUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="flex items-center justify-between rounded-xl border border-[#eff1f0] bg-[#fafaf8] px-3.5 py-2.5 transition hover:border-[#dde2df] hover:bg-white"
                    >
                      <div className="flex items-center gap-3">
                        <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#e6eae7] bg-white text-xs font-bold text-[#111514]">
                          {p.name.slice(0, 1)}
                        </div>
                        <div>
                          <span className="text-[13px] font-medium text-[#111514]">
                            {p.name}
                          </span>
                          <span className="ml-2 text-[11px] text-[#87918e]">
                            {p.tag}
                          </span>
                        </div>
                      </div>
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#5a6461]">
                        Get
                        <ExternalLink className="h-3 w-3" />
                      </span>
                    </a>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Calm inset footer */}
      <div className="flex items-center justify-between border-t border-[#ecefec] bg-[#f8f9f8] px-6 py-3.5">
        <span className="inline-flex items-center gap-1.5 text-[11px] text-[#7c8682]">
          <ShieldCheck className="h-3.5 w-3.5 text-[#0f7657]" />
          Non-custodial · CIP-30
        </span>

        {previewHref ? (
          <Link
            href={previewHref}
            onClick={onClose}
            className="inline-flex items-center gap-1 text-[12px] font-medium text-[#111514] transition hover:text-[#0f7657]"
          >
            Read-only preview
            <ArrowRight className="h-3 w-3" />
          </Link>
        ) : onPreviewClick ? (
          <button
            type="button"
            onClick={onPreviewClick}
            className="inline-flex items-center gap-1 text-[12px] font-medium text-[#111514] transition hover:text-[#0f7657]"
          >
            Read-only preview
            <ArrowRight className="h-3 w-3" />
          </button>
        ) : null}
      </div>
    </div>
  );
}
