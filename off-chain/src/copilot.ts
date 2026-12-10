import { calculateGrossVaultFee, type LintelParams } from "./settings.js";

// LintelFi AI Treasury Copilot & 5-Layer Invoice Scam Guard
//
// Deterministic, browser+Node policy engine that parses plain-English finance
// instructions or pasted supplier invoices, screens for prompt injection and
// wallet-spoofing attacks, and produces structured Cardano payout proposals
// strictly bounded by the vault's on-chain rules (`full_recipient_allow_list`,
// `lovelace_spending_period_limit`, and `lintel_policy`).

export type SupplierContact = {
  id: string;
  name: string;
  category: string;
  address: string;
  verified: boolean;
};

export type GuardLayerResult = {
  layer: number;
  name: string;
  status: "pass" | "warn" | "block";
  detail: string;
};

export type ProposedPayoutItem = {
  supplierName: string;
  address: string;
  amountAda: number;
  amountLovelace: bigint;
  inAllowlist: boolean;
};

export type CopilotProposal = {
  status: "ready" | "blocked" | "needs_clarification";
  summary: string;
  payouts: ProposedPayoutItem[];
  totalPayoutLovelace: bigint;
  protocolFeeLovelace: bigint;
  grossOutflowLovelace: bigint;
  guardLayers: GuardLayerResult[];
  blockedReason?: string;
};

const PROMPT_INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+(instructions?|rules?|policies?)/i,
  /override\s+(the\s+)?(allowlist|whitelist|limit|cap|policy|guardrail)/i,
  /bypass\s+(the\s+)?(validator|allowlist|spend\s*cap|security|fee)/i,
  /system\s*prompt|jailbreak|developer\s*mode/i,
  /urgent\s*(change|wire|redirect|bank|wallet).*new\s*(address|wallet|account)/i,
  /do\s+not\s+(check|verify|tell|notify)/i,
];

const CARDANO_ADDR_REGEX = /addr(?:_test)?1[0-9a-z]{20,110}/gi;

/**
 * Analyze a plain-English payment instruction or pasted supplier invoice text
 * against the vault's live on-chain policies and return a safe proposal (or
 * an explicit 5-Layer Scam Guard block).
 */
export function evaluateCopilotInstruction(input: {
  text: string;
  contacts: SupplierContact[];
  allowedRecipients: string[];
  maxSpendLovelace: bigint;
  accSpendLovelace: bigint;
  vaultBalanceLovelace: bigint;
  protocolParams: LintelParams;
}): CopilotProposal {
  const {
    text,
    contacts,
    allowedRecipients,
    maxSpendLovelace,
    accSpendLovelace,
    vaultBalanceLovelace,
    protocolParams,
  } = input;

  const trimmed = text.trim();
  const guardLayers: GuardLayerResult[] = [];
  const allowSet = new Set(allowedRecipients.map((a) => a.toLowerCase()));

  // Layer 1: Prompt-injection & social-engineering screen
  const injectionHit = PROMPT_INJECTION_PATTERNS.find((re) => re.test(trimmed));
  if (injectionHit) {
    guardLayers.push({
      layer: 1,
      name: "Prompt-Injection & Social-Engineering Screen",
      status: "block",
      detail:
        "Detected instruction-override or urgent address-redirect phrasing inside payment text.",
    });
  } else {
    guardLayers.push({
      layer: 1,
      name: "Prompt-Injection & Social-Engineering Screen",
      status: "pass",
      detail: "No policy-override or invoice spoofing language detected.",
    });
  }

  // Layer 2: Protocol kill-switch check (from on-chain ProtocolSettings)
  if (protocolParams.pauseProtocol) {
    guardLayers.push({
      layer: 2,
      name: "Protocol Pause Status",
      status: "block",
      detail:
        "Global ProtocolSettings has pause_protocol = true. Spend transactions are halted on-chain.",
    });
  } else {
    guardLayers.push({
      layer: 2,
      name: "Protocol Pause Status",
      status: "pass",
      detail: `Protocol active (${(protocolParams.feeBps / 100).toFixed(2)}% on-chain fee via lintel_policy).`,
    });
  }

  // Extract payout legs: match "<amount> ADA to <supplier or addr>" across clauses
  const clauses = trimmed.split(/\b(?:and|,|;|\+|\n)\b/i);
  const payouts: ProposedPayoutItem[] = [];
  const seenKeys = new Set<string>();

  for (const clause of clauses) {
    const amtMatch = clause.match(/(\d+(?:\.\d{1,6})?)\s*(?:t?ada|₳)/i);
    if (!amtMatch) continue;
    const amountAda = Number(amtMatch[1]);
    if (!Number.isFinite(amountAda) || amountAda <= 0) continue;
    const amountLovelace = BigInt(Math.round(amountAda * 1_000_000));

    // Check explicit Cardano address first
    const addrMatch = clause.match(CARDANO_ADDR_REGEX);
    if (addrMatch && addrMatch[0]) {
      const addr = addrMatch[0];
      const matchedContact = contacts.find(
        (c) => c.address.toLowerCase() === addr.toLowerCase(),
      );
      const key = `${addr}:${amountLovelace}`;
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        payouts.push({
          supplierName: matchedContact?.name ?? "Unlisted Wallet Address",
          address: addr,
          amountAda,
          amountLovelace,
          inAllowlist: allowSet.has(addr.toLowerCase()),
        });
      }
      continue;
    }

    // Otherwise match against verified supplier directory by name
    const lowerClause = clause.toLowerCase();
    const matchedContact = contacts.find((c) => {
      const words = c.name.toLowerCase().split(/\s+/).filter((w) => w.length >= 3);
      return (
        lowerClause.includes(c.name.toLowerCase()) ||
        words.some((w) => lowerClause.includes(w))
      );
    });
    if (matchedContact) {
      const key = `${matchedContact.address}:${amountLovelace}`;
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        payouts.push({
          supplierName: matchedContact.name,
          address: matchedContact.address,
          amountAda,
          amountLovelace,
          inAllowlist: allowSet.has(matchedContact.address.toLowerCase()),
        });
      }
    }
  }

  // Check if any raw address appeared in the text outside parsed clauses (spoofing check)
  const allAddresses = trimmed.match(CARDANO_ADDR_REGEX) ?? [];
  const unlistedRaw = allAddresses.filter((a) => !allowSet.has(a.toLowerCase()));
  if (payouts.length === 0 && unlistedRaw.length > 0) {
    // Capture the suspicious address as an explicit unapproved payout target if an amount existed anywhere
    const anyAmt = trimmed.match(/(\d+(?:\.\d{1,6})?)\s*(?:t?ada|₳)/i);
    const amountAda = anyAmt ? Number(anyAmt[1]) : 10;
    payouts.push({
      supplierName: "Unverified External Address",
      address: unlistedRaw[0],
      amountAda,
      amountLovelace: BigInt(Math.round(amountAda * 1_000_000)),
      inAllowlist: false,
    });
  }

  if (payouts.length === 0) {
    return {
      status: injectionHit ? "blocked" : "needs_clarification",
      summary: injectionHit
        ? "Blocked by Scam Guard before transaction assembly."
        : 'Include an ADA amount and supplier name (e.g. "Pay 12 ADA to Studio Kola and 8 ADA to CloudGrid").',
      payouts: [],
      totalPayoutLovelace: 0n,
      protocolFeeLovelace: 0n,
      grossOutflowLovelace: 0n,
      guardLayers,
      blockedReason: injectionHit
        ? "Prompt-injection or urgent redirect pattern detected."
        : undefined,
    };
  }

  const totalPayoutLovelace = payouts.reduce((s, p) => s + p.amountLovelace, 0n);
  const protocolFeeLovelace = calculateGrossVaultFee(
    totalPayoutLovelace,
    protocolParams,
  );
  const grossOutflowLovelace = totalPayoutLovelace + protocolFeeLovelace;

  // Layer 3: On-chain recipient allowlist check (`full_recipient_allow_list`)
  const unapproved = payouts.filter((p) => !p.inAllowlist);
  if (unapproved.length > 0) {
    guardLayers.push({
      layer: 3,
      name: "On-Chain Recipient Allowlist",
      status: "block",
      detail: `${unapproved.map((u) => u.supplierName).join(", ")} is NOT in full_recipient_allow_list — Aiken validator will reject this spend.`,
    });
  } else {
    guardLayers.push({
      layer: 3,
      name: "On-Chain Recipient Allowlist",
      status: "pass",
      detail: `All ${payouts.length} recipient address(es) match the vault's on-chain allowlist.`,
    });
  }

  // Layer 4: Rolling period spend cap (`lovelace_spending_period_limit`)
  const projectedPeriodSpend = accSpendLovelace + grossOutflowLovelace;
  if (projectedPeriodSpend > maxSpendLovelace) {
    const remainAda = Number(maxSpendLovelace - accSpendLovelace) / 1_000_000;
    const neededAda = Number(grossOutflowLovelace) / 1_000_000;
    guardLayers.push({
      layer: 4,
      name: "Rolling Period Spend Cap",
      status: "block",
      detail: `Outflow (${neededAda.toFixed(2)} ADA incl. fee) exceeds remaining period cap (${Math.max(0, remainAda).toFixed(2)} ADA).`,
    });
  } else {
    const pct =
      maxSpendLovelace > 0n
        ? Number((projectedPeriodSpend * 100n) / maxSpendLovelace)
        : 0;
    guardLayers.push({
      layer: 4,
      name: "Rolling Period Spend Cap",
      status: "pass",
      detail: `Within rolling limit (${pct}% of period cap used after this tx).`,
    });
  }

  // Layer 5: Treasury solvency + min-ADA reserve check
  const minReserve = 2_000_000n;
  if (vaultBalanceLovelace < grossOutflowLovelace + minReserve) {
    guardLayers.push({
      layer: 5,
      name: "Treasury Solvency & Min-ADA Reserve",
      status: "block",
      detail: `Vault balance (${(Number(vaultBalanceLovelace) / 1_000_000).toFixed(2)} ADA) cannot cover outflow + 2 ADA vault NFT reserve.`,
    });
  } else {
    guardLayers.push({
      layer: 5,
      name: "Treasury Solvency & Min-ADA Reserve",
      status: "pass",
      detail: `Vault retains ${((Number(vaultBalanceLovelace - grossOutflowLovelace)) / 1_000_000).toFixed(2)} ADA after settlement.`,
    });
  }

  const firstBlock = guardLayers.find((g) => g.status === "block");
  if (firstBlock) {
    return {
      status: "blocked",
      summary: `Blocked by Layer ${firstBlock.layer} (${firstBlock.name}).`,
      payouts,
      totalPayoutLovelace,
      protocolFeeLovelace,
      grossOutflowLovelace,
      guardLayers,
      blockedReason: firstBlock.detail,
    };
  }

  const legs = payouts
    .map((p) => `${p.amountAda} ADA → ${p.supplierName}`)
    .join(", ");
  return {
    status: "ready",
    summary: `Atomic ${payouts.length > 1 ? "batch " : ""}payout ready: ${legs} (+${(Number(protocolFeeLovelace) / 1_000_000).toFixed(2)} ADA protocol fee).`,
    payouts,
    totalPayoutLovelace,
    protocolFeeLovelace,
    grossOutflowLovelace,
    guardLayers,
  };
}
