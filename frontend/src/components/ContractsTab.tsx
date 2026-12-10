"use client";

import { useState } from "react";
import { Check, Copy, ExternalLink, FileCode2, Receipt } from "lucide-react";
import {
  cardanoscanAddrUrl,
  cardanoscanTxUrl,
  type ProtocolSnapshot,
  shortHash,
} from "./types";

type Props = {
  snapshot: ProtocolSnapshot;
};

export function ContractsTab({ snapshot }: Props) {
  const [copied, setCopied] = useState<string | null>(null);

  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(value);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      // Clipboard unavailable
    }
  };

  if (!snapshot.contracts) {
    return (
      <div className="card-surface p-10 text-center text-sm text-[#5a6360]">
        No deployed contract registry loaded yet.
      </div>
    );
  }

  const c = snapshot.contracts;
  const rows = [
    {
      name: "Global ProtocolSettings",
      origin: "contracts-library · settings_typed",
      role: "Stores global pause_protocol, fee_bps, fee_collector, and min_fee_lovelace.",
      address: c.protocolSettings.address,
      hash: c.protocolSettings.policyId,
      hashLabel: "Policy ID",
    },
    ...(c.vault
      ? [
          {
            name: "Company Treasury Vault",
            origin: "contracts-library · smart_wallet",
            role: "Custodies treasury ADA/assets, enforces M-of-N floor and delegated withdraw-0 policies.",
            address: c.vault.walletAddress,
            hash: c.vault.walletPolicyId,
            hashLabel: "Policy ID",
          },
          {
            name: "Vault M-of-N Signer Config",
            origin: "contracts-library · settings",
            role: "Holds WalletConfig { members, threshold } read as a reference input.",
            address: c.vault.configSettingsAddress,
            hash: c.vault.configSettingsPolicyId,
            hashLabel: "Policy ID",
          },
          {
            name: "Rolling Period Spend Limit",
            origin: "contracts-library · lovelace_spending_period_limit",
            role: "Stateful withdraw-0 validator capping cumulative outflow per fixed time bucket.",
            address: null,
            hash: c.vault.periodLimitHash,
            hashLabel: "Script Hash",
          },
          {
            name: "Cryptographic Recipient Allowlist",
            origin: "contracts-library · full_recipient_allow_list",
            role: "Stateless withdraw-0 validator blocking payouts to any unapproved address.",
            address: null,
            hash: c.vault.allowListHash,
            hashLabel: "Script Hash",
          },
          {
            name: "LintelFi Protocol Policy",
            origin: "custom Aiken · lintel_policy.ak",
            role: "Custom withdraw-0 validator enforcing emergency pause + mandatory settlement fee.",
            address: null,
            hash: c.vault.lintelPolicyHash,
            hashLabel: "Script Hash",
          },
        ]
      : []),
    {
      name: "Invoice NFT Escrow",
      origin: "custom Aiken · invoice_escrow.ak",
      role: "One-shot Invoice NFT minting policy + atomic batch settlement with SettledReceipt anti-double-satisfaction.",
      address: c.invoiceEscrow.address,
      hash: c.invoiceEscrow.policyId,
      hashLabel: "Policy ID",
    },
    {
      name: "Continuous Payroll Vesting",
      origin: "contracts-library · vesting",
      role: "Linear vesting streams with partial employee claims and post-recovery employer clawback.",
      address: c.vestingScriptAddress,
      hash: "",
      hashLabel: "Script Address",
    },
  ];

  const txEntries = Object.entries(snapshot.txHashes ?? {});

  return (
    <div className="space-y-6">
      <section className="card-surface p-6 sm:p-7">
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-1.5 text-xs font-medium text-[#5a6360]">
              <FileCode2 className="h-3.5 w-3.5" />
              Plutus V3 On-Chain Registry · Cardano {snapshot.network}
            </div>
            <h2 className="mt-1 text-xl font-semibold text-[#111514]">
              Deployed Validators &amp; Policy IDs
            </h2>
            <p className="mt-0.5 text-sm text-[#5a6360]">
              Every script hash and address below is derived directly from the
              compiled CIP-57 blueprint and <code className="font-mono text-xs">@contracts-library/meshjs</code> v0.2.0.
            </p>
          </div>
          <span className="shrink-0 rounded-full bg-[#eaf5f0] px-3 py-1 text-xs font-medium text-[#0f7657]">
            {snapshot.providerLabel}
          </span>
        </div>

        <div className="mt-6 divide-y divide-[#e6e8e6]">
          {rows.map((row) => (
            <div
              key={row.name}
              className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0 max-w-xl">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-semibold text-[#111514]">{row.name}</p>
                  <span className="rounded-md bg-[#f2f3f1] px-2 py-0.5 font-mono text-[11px] text-[#5a6360]">
                    {row.origin}
                  </span>
                </div>
                <p className="mt-1 text-xs text-[#5a6360]">{row.role}</p>
              </div>

              <div className="flex flex-col items-start gap-1.5 sm:items-end">
                {row.hash && (
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] text-[#87918d]">{row.hashLabel}:</span>
                    <code className="rounded bg-[#f7f7f5] px-2 py-0.5 font-mono text-xs text-[#111514]">
                      {shortHash(row.hash, 12, 8)}
                    </code>
                    <button
                      type="button"
                      onClick={() => void copy(row.hash)}
                      className="rounded p-1 text-[#87918d] hover:bg-[#f2f3f1] hover:text-[#111514]"
                      title="Copy hash"
                    >
                      {copied === row.hash ? (
                        <Check className="h-3.5 w-3.5 text-[#0f7657]" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                )}

                {row.address && (
                  <div className="flex items-center gap-1.5">
                    <a
                      href={cardanoscanAddrUrl(row.address, snapshot.network)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-mono text-xs text-[#5a6360] underline decoration-[#d3d7d4] underline-offset-2 hover:text-[#111514]"
                    >
                      {shortHash(row.address, 14, 10)}
                      <ExternalLink className="h-3 w-3" />
                    </a>
                    <button
                      type="button"
                      onClick={() => void copy(row.address!)}
                      className="rounded p-1 text-[#87918d] hover:bg-[#f2f3f1] hover:text-[#111514]"
                      title="Copy address"
                    >
                      {copied === row.address ? (
                        <Check className="h-3.5 w-3.5 text-[#0f7657]" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>

      {txEntries.length > 0 && (
        <section className="card-surface p-6 sm:p-7">
          <div className="flex items-center gap-2">
            <Receipt className="h-4 w-4 text-[#5a6360]" />
            <h3 className="text-base font-semibold text-[#111514]">
              Verified Preprod Deployment Proofs
            </h3>
          </div>
          <p className="mt-0.5 text-xs text-[#5a6360]">
            Click any transaction hash to inspect live inputs, inline datums, and
            Plutus V3 script executions on Cardanoscan.
          </p>

          <div className="mt-4 divide-y divide-[#e6e8e6]">
            {txEntries.map(([label, hash]) => (
              <div
                key={label}
                className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0"
              >
                <span className="text-sm font-medium text-[#111514]">{label}</span>
                <a
                  href={cardanoscanTxUrl(hash, snapshot.network)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 font-mono text-xs text-[#0f7657] hover:underline"
                >
                  {shortHash(hash, 14, 10)}
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
