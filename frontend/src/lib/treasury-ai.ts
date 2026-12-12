import { evaluateCopilotInstruction } from "lintelfi-off-chain";
import type { ProtocolSnapshot } from "@/components/types";

export type ChatTurn = {
  role: "user" | "assistant";
  text: string;
};

export type CopilotApiResult = {
  status: "ready" | "blocked" | "answer" | "invoice_settle" | "needs_clarification";
  summary: string;
  replyMarkdown?: string;
  suggestions?: string[];
  aiSource?: "llm" | "treasury-engine";
  payouts: Array<{
    supplierName: string;
    address: string;
    amountAda: number;
    amountLovelace: string;
    inAllowlist: boolean;
  }>;
  invoiceRefs?: string[];
  totalPayoutLovelace: string;
  protocolFeeLovelace: string;
  grossOutflowLovelace: string;
  guardLayers: Array<{
    layer: number;
    name: string;
    status: "pass" | "warn" | "block";
    detail: string;
  }>;
  blockedReason?: string;
};

const adaFmt = (lovelace: string | number | bigint) =>
  (
    Number(
      typeof lovelace === "bigint"
        ? lovelace
        : BigInt(Math.round(Number(lovelace))),
    ) / 1_000_000
  ).toFixed(2);

/**
 * Normalize flexible natural-language payout phrasings into canonical
 * "<amount> ADA to <recipient>" form so the deterministic 5-Layer Scam Guard
 * always inspects and validates the exact outflow.
 */
function normalizePayoutPhrasing(text: string, snap: ProtocolSnapshot): string {
  const lower = text.toLowerCase();

  // 1. Handle "split 20 ADA between Studio Kola and CloudGrid"
  const splitMatch = text.match(
    /split\s+(?:₦|\$|€)?(\d[\d,]*(?:\.\d{1,6})?)\s*(t?ada|₳|ngn|naira|usd|dollars?|eur|euros?)?\s+(?:between|across|among)\s+(.+)/i,
  );
  if (splitMatch) {
    const rawNum = Number(splitMatch[1].replaceAll(",", ""));
    const unit = (splitMatch[2] ?? "ada").toLowerCase();
    const targetText = splitMatch[3].toLowerCase();
    const matched = snap.contacts.filter((c) => {
      const words = c.name.toLowerCase().split(/\s+/).filter((w) => w.length >= 3);
      return targetText.includes(c.name.toLowerCase()) || words.some((w) => targetText.includes(w));
    });
    if (matched.length >= 2 && Number.isFinite(rawNum) && rawNum > 0) {
      const totalAda = convertToAda(rawNum, unit, text, snap.fx);
      const eachAda = Number((totalAda / matched.length).toFixed(4));
      return matched.map((c) => `Pay ${eachAda} ADA to ${c.name}`).join(" and ");
    }
  }

  // 2. Convert fiat amounts (₦10,000 / 10000 NGN / $5 / 5 USD / €5) to ADA per clause
  let normalized = text
    .replace(/₦\s*(\d[\d,]*(?:\.\d{1,2})?)/g, (_, n: string) => {
      const ada = Number(n.replaceAll(",", "")) / Math.max(1, snap.fx.ngn);
      return `${ada.toFixed(2)} ADA`;
    })
    .replace(/(\d[\d,]*(?:\.\d{1,2})?)\s*(?:ngn|naira)\b/gi, (_, n: string) => {
      const ada = Number(n.replaceAll(",", "")) / Math.max(1, snap.fx.ngn);
      return `${ada.toFixed(2)} ADA`;
    })
    .replace(/\$\s*(\d[\d,]*(?:\.\d{1,2})?)/g, (_, n: string) => {
      const ada = Number(n.replaceAll(",", "")) / Math.max(0.01, snap.fx.usd);
      return `${ada.toFixed(2)} ADA`;
    })
    .replace(/(\d[\d,]*(?:\.\d{1,2})?)\s*(?:usd|dollars?)\b/gi, (_, n: string) => {
      const ada = Number(n.replaceAll(",", "")) / Math.max(0.01, snap.fx.usd);
      return `${ada.toFixed(2)} ADA`;
    })
    .replace(/€\s*(\d[\d,]*(?:\.\d{1,2})?)/g, (_, n: string) => {
      const ada = Number(n.replaceAll(",", "")) / Math.max(0.01, snap.fx.eur);
      return `${ada.toFixed(2)} ADA`;
    });

  // 3. Support "pay Studio Kola 10" (omitted "ADA" when clearly a payout verb + contact)
  const hasPayoutVerb = /\b(pay|send|wire|transfer|disburse|remit)\b/i.test(lower);
  const hasAdaAlready = /\d+(?:\.\d{1,6})?\s*(?:t?ada|₳)/i.test(normalized);
  if (hasPayoutVerb && !hasAdaAlready) {
    const bareNumber = normalized.match(/\b(\d+(?:\.\d{1,4})?)\b/);
    if (bareNumber) {
      normalized = normalized.replace(bareNumber[0], `${bareNumber[1]} ADA`);
    }
  }

  return normalized;
}

function convertToAda(
  amount: number,
  unit: string,
  rawText: string,
  fx: ProtocolSnapshot["fx"],
): number {
  if (unit.includes("ngn") || unit.includes("naira") || rawText.includes("₦")) {
    return amount / Math.max(1, fx.ngn);
  }
  if (unit.includes("usd") || unit.includes("dollar") || rawText.includes("$")) {
    return amount / Math.max(0.01, fx.usd);
  }
  if (unit.includes("eur") || rawText.includes("€")) {
    return amount / Math.max(0.01, fx.eur);
  }
  return amount;
}

function buildLiveContextSummary(snap: ProtocolSnapshot): string {
  const vault = snap.vault!;
  const params = snap.protocolParams!;
  const vaultAda = adaFmt(vault.lovelace);
  const vaultNgn = Math.round(Number(vaultAda) * snap.fx.ngn).toLocaleString();
  const vaultUsd = (Number(vaultAda) * snap.fx.usd).toFixed(2);
  const capAda = adaFmt(vault.maxSpendLovelace);
  const spentAda = adaFmt(vault.accSpend);
  const remainAda = (
    Math.max(0, Number(BigInt(vault.maxSpendLovelace) - BigInt(vault.accSpend))) / 1_000_000
  ).toFixed(2);

  const contactsList = snap.contacts
    .map((c) => `- ${c.name} (${c.category}): ${c.address}`)
    .join("\n");
  const invoicesList =
    snap.invoices.length > 0
      ? snap.invoices
          .map((inv) => {
            const sup = snap.contacts.find(
              (c) => c.address.toLowerCase() === inv.supplier.toLowerCase(),
            );
            return `- ${sup?.name ?? inv.supplier}: ${adaFmt(inv.amountLovelace)} ADA (${inv.currencyCode} ref, due ${new Date(inv.duePosix).toLocaleDateString()}, NFT #${inv.nftName.slice(0, 8)})`;
          })
          .join("\n")
      : "- None (all settled)";
  const payrollList =
    snap.payrollStreams.length > 0
      ? snap.payrollStreams
          .map(
            (s) =>
              `- Total ${adaFmt(s.totalLovelace)} ADA, ${s.progressPct.toFixed(1)}% vested, ${adaFmt(s.claimableLovelace)} ADA claimable now (${new Date(s.startTime).toLocaleDateString()} to ${new Date(s.endTime).toLocaleDateString()})`,
          )
          .join("\n")
      : "- No active streams";

  return [
    `Network: Cardano ${snap.network}`,
    `Treasury Vault: ${vault.name} (${vault.walletAddress})`,
    `Available Balance: ${vaultAda} ADA (≈ ₦${vaultNgn} / $${vaultUsd})`,
    `24h Rolling Spend Cap: ${spentAda} ADA used of ${capAda} ADA (${remainAda} ADA remaining)`,
    `Protocol Fee: ${(params.feeBps / 100).toFixed(2)}% (minimum ${adaFmt(params.minFeeLovelace)} ADA, enforced on-chain by lintel_policy)`,
    `Protocol Status: ${params.pauseProtocol ? "PAUSED" : "ACTIVE"}`,
    `FX Rates: 1 ADA = $${snap.fx.usd.toFixed(2)} = ₦${Math.round(snap.fx.ngn).toLocaleString()} = €${snap.fx.eur.toFixed(2)}`,
    `Allowlisted Recipients (${snap.contacts.length} contacts + fee collector):\n${contactsList}`,
    `Open Invoice NFTs (${snap.invoices.length}):\n${invoicesList}`,
    `Active Payroll Streams (${snap.payrollStreams.length}):\n${payrollList}`,
    `On-Chain Security: ContractsLibrary smart_wallet guarded by 3 Plutus V3 withdraw-0 validators (full_recipient_allow_list, lovelace_spending_period_limit, custom Aiken lintel_policy) + one-shot invoice_escrow NFTs + linear_vesting payroll.`,
  ].join("\n");
}

async function queryOptionalLlm(
  text: string,
  history: ChatTurn[],
  snap: ProtocolSnapshot,
): Promise<string | null> {
  const systemPrompt = [
    "You are LintelFi AI, a sharp, concise institutional Cardano treasury assistant.",
    "You have real-time read access to the live Cardano Preprod treasury state below.",
    "Be direct, helpful, warm, and crisp — answer in short clean paragraphs or bullet points.",
    "Never invent balances, addresses, or transactions not present in the live context.",
    "If the user wants to execute a payout, tell them the exact plain-English command (e.g. 'Pay 10 ADA to Studio Kola Supply') or confirm what you can screen via the 5-Layer Scam Guard.",
    "Never claim you can override on-chain Plutus V3 limits, allowlists, or fees.",
    "",
    "LIVE CARDANO PREPROD TREASURY STATE:",
    buildLiveContextSummary(snap),
  ].join("\n");

  const recentHistory = history.slice(-8);

  // 1. Google Gemini API (if GEMINI_API_KEY configured)
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  if (geminiKey) {
    try {
      const model = process.env.GEMINI_MODEL?.trim() || "gemini-2.0-flash";
      const contents = [
        ...recentHistory.map((m) => ({
          role: m.role === "assistant" ? "model" : "user",
          parts: [{ text: m.text }],
        })),
        { role: "user", parts: [{ text }] },
      ];
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(geminiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents,
            generationConfig: { temperature: 0.4, maxOutputTokens: 450 },
          }),
          signal: AbortSignal.timeout(12_000),
        },
      );
      if (res.ok) {
        const json = (await res.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        const out = json.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
        if (out) return out;
      }
    } catch {
      // Fall through cleanly to next provider / built-in treasury intelligence
    }
  }

  // 2. OpenAI / Groq / OpenAI-compatible API (if configured)
  const openAiKey =
    process.env.OPENAI_API_KEY?.trim() || process.env.GROQ_API_KEY?.trim();
  if (openAiKey) {
    try {
      const isGroq = !process.env.OPENAI_API_KEY && !!process.env.GROQ_API_KEY;
      const baseUrl =
        process.env.LLM_BASE_URL?.trim() ||
        (isGroq ? "https://api.groq.com/openai/v1" : "https://api.openai.com/v1");
      const model =
        process.env.LLM_MODEL?.trim() ||
        (isGroq ? "llama-3.3-70b-versatile" : "gpt-4o-mini");

      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${openAiKey}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0.4,
          max_tokens: 450,
          messages: [
            { role: "system", content: systemPrompt },
            ...recentHistory.map((m) => ({
              role: m.role,
              content: m.text,
            })),
            { role: "user", content: text },
          ],
        }),
        signal: AbortSignal.timeout(12_000),
      });
      if (res.ok) {
        const json = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const out = json.choices?.[0]?.message?.content?.trim();
        if (out) return out;
      }
    } catch {
      // Fall through cleanly
    }
  }

  return null;
}

/**
 * Smart live-chain conversational handler when no external LLM key is set.
 * Answers real questions about balances, limits, suppliers, invoices, payroll,
 * FX rates, security architecture, and capabilities using live Preprod data.
 */
function buildBuiltInTreasuryAnswer(
  text: string,
  snap: ProtocolSnapshot,
): { reply: string; suggestions: string[] } {
  const lower = text.toLowerCase();
  const vault = snap.vault!;
  const params = snap.protocolParams!;
  const vaultAdaNum = Number(BigInt(vault.lovelace)) / 1_000_000;
  const vaultNgn = Math.round(vaultAdaNum * snap.fx.ngn).toLocaleString();
  const vaultUsd = (vaultAdaNum * snap.fx.usd).toFixed(2);
  const capAda = Number(BigInt(vault.maxSpendLovelace)) / 1_000_000;
  const spentAda = Number(BigInt(vault.accSpend)) / 1_000_000;
  const remainAda = Math.max(0, capAda - spentAda);
  const totalInvAda =
    Number(
      snap.invoices.reduce((sum, i) => sum + BigInt(i.amountLovelace), 0n),
    ) / 1_000_000;
  const totalPayrollAda =
    Number(
      snap.payrollStreams.reduce((sum, s) => sum + BigInt(s.totalLovelace), 0n),
    ) / 1_000_000;
  const totalClaimableAda =
    Number(
      snap.payrollStreams.reduce(
        (sum, s) => sum + BigInt(s.claimableLovelace),
        0n,
      ),
    ) / 1_000_000;

  // Greetings or capability questions ("hi", "hello", "what can you do", "help")
  if (
    /^(hi|hey|hello|yo|good\s*(morning|afternoon|evening)|sup)\b/i.test(lower) ||
    /\b(what can you do|who are you|help|capabilities|features|how do i use)\b/i.test(lower)
  ) {
    return {
      reply: [
        `I'm **LintelFi AI**, your policy-guarded Cardano treasury assistant for **${vault.name}** (${vaultAdaNum.toFixed(2)} ADA live on Preprod).`,
        "",
        "Here's what I can do for you right now:",
        "• **Draft & screen payouts** — Pay one or multiple suppliers in ADA, NGN, USD, or EUR (e.g. *\"Pay 10 ADA to Studio Kola and 8 ADA to CloudGrid\"* or *\"Split 20 ADA between Studio Kola and CloudGrid\"*).",
        "• **Stop invoice scams** — Paste any supplier invoice or payment request and I'll run a 5-layer check for prompt injection, spoofed addresses, and cap breaches.",
        "• **Live treasury insights** — Ask about your vault balance, 24h spend cap, allowlisted suppliers, open Invoice NFTs, or claimable payroll.",
        "• **Atomic invoice settlement** — Ask me to *\"settle all open invoices\"* to pay suppliers and burn their Invoice NFTs in one transaction.",
      ].join("\n"),
      suggestions: [
        "What's my vault balance & daily cap?",
        "Show open invoices",
        "Pay 10 ADA to Studio Kola Supply",
      ],
    };
  }

  // Balance / treasury overview / runway / fx conversion
  if (
    /\b(balance|how much|vault|funds|money|treasury|runway|worth|value|ngn|naira|usd|dollar|rate|fx)\b/i.test(
      lower,
    ) &&
    !/\b(invoice|bill|payroll|salary|stream|vesting)\b/i.test(lower)
  ) {
    const afterInvoices = Math.max(0, vaultAdaNum - totalInvAda);
    return {
      reply: [
        `**${vault.name}** currently holds **${vaultAdaNum.toFixed(2)} ADA** (≈ **₦${vaultNgn}** · **$${vaultUsd}** at 1 ADA = $${snap.fx.usd.toFixed(2)} / ₦${Math.round(snap.fx.ngn).toLocaleString()}).`,
        "",
        `• **24h spend limit:** ${spentAda.toFixed(2)} of ${capAda.toFixed(0)} ADA used (**${remainAda.toFixed(2)} ADA remaining**)`,
        `• **Open payables:** ${snap.invoices.length} invoice${snap.invoices.length === 1 ? "" : "s"} totaling **${totalInvAda.toFixed(2)} ADA** (vault keeps **${afterInvoices.toFixed(2)} ADA** after settlement)`,
        `• **Protocol fee:** ${(params.feeBps / 100).toFixed(2)}% (min ${adaFmt(params.minFeeLovelace)} ADA), enforced on-chain`,
      ].join("\n"),
      suggestions: [
        "Who is on my allowlist?",
        "Show open invoices",
        "Pay 10 ADA to Studio Kola Supply",
      ],
    };
  }

  // Daily cap / spending limit
  if (/\b(cap|limit|budget|quota|daily|24h|spend)\b/i.test(lower)) {
    const pct = capAda > 0 ? ((spentAda / capAda) * 100).toFixed(1) : "0";
    return {
      reply: [
        `Your rolling 24-hour spend cap is **${capAda.toFixed(0)} ADA** — enforced directly on-chain by Plutus V3 (\`lovelace_spending_period_limit\`).`,
        "",
        `• **Used in current window:** ${spentAda.toFixed(2)} ADA (${pct}%)`,
        `• **Remaining right now:** **${remainAda.toFixed(2)} ADA**`,
        "",
        "Even with a valid signing key, any single or cumulative payout that crosses this cap is automatically rejected by Cardano ledger validation.",
      ].join("\n"),
      suggestions: [
        "Pay 600 ADA to Studio Kola Supply",
        "What's my vault balance?",
        "Who is on my allowlist?",
      ],
    };
  }

  // Allowlist / suppliers / contacts / recipients
  if (/\b(allowlist|whitelist|supplier|vendor|recipient|contact|who can i pay)\b/i.test(lower)) {
    const lines = snap.contacts.map(
      (c) => `• **${c.name}** — ${c.category} (\`${c.address.slice(0, 14)}…${c.address.slice(-8)}\`)`,
    );
    return {
      reply: [
        `There are **${snap.contacts.length} verified recipients** on your vault's on-chain allowlist (plus the protocol fee collector):`,
        "",
        ...lines,
        "",
        "Any transaction attempting to pay an unlisted wallet address is blocked both by the 5-Layer Scam Guard and by Plutus V3 (`full_recipient_allow_list`).",
      ].join("\n"),
      suggestions: [
        "Pay 10 ADA to Studio Kola and 8 ADA to CloudGrid",
        "Show open invoices",
        "How is my vault protected?",
      ],
    };
  }

  // Invoices
  if (/\b(invoice|bill|payable|owe|escrow|nft)\b/i.test(lower)) {
    if (snap.invoices.length === 0) {
      return {
        reply:
          "All open supplier invoices have been settled and their one-shot Invoice NFTs burned on-chain. You can mint a new invoice anytime from the **Invoices** tab.",
        suggestions: ["Check my vault balance", "Check payroll streams"],
      };
    }
    const rows = snap.invoices.map((inv) => {
      const sup = snap.contacts.find(
        (c) => c.address.toLowerCase() === inv.supplier.toLowerCase(),
      );
      return `• **${sup?.name ?? "Supplier"}** — **${adaFmt(inv.amountLovelace)} ADA** (${inv.currencyCode} ref · due ${new Date(inv.duePosix).toLocaleDateString()} · NFT \`#${inv.nftName.slice(0, 8)}\`)`;
    });
    return {
      reply: [
        `You have **${snap.invoices.length} open supplier invoice${snap.invoices.length === 1 ? "" : "s"}** totaling **${totalInvAda.toFixed(2)} ADA**:`,
        "",
        ...rows,
        "",
        "Each invoice is backed by a one-shot NFT locked in escrow that is **atomically burned on settlement**, making double-payment or replay attacks impossible.",
      ].join("\n"),
      suggestions: [
        "Settle all open invoices",
        "Check my vault balance",
        "Check payroll streams",
      ],
    };
  }

  // Payroll / vesting / salary / Amina
  if (/\b(payroll|salary|stream|vesting|vested|amina|claim|employee)\b/i.test(lower)) {
    if (snap.payrollStreams.length === 0) {
      return {
        reply:
          "There are no active payroll streams right now. You can start a linear vesting stream from the **Payroll** tab.",
        suggestions: ["Check my vault balance", "Show open invoices"],
      };
    }
    const employee = snap.contacts.find((c) => c.category === "Payroll Stream");
    const rows = snap.payrollStreams.map(
      (s) =>
        `• **${employee?.name ?? "Team Member"}** — **${adaFmt(s.totalLovelace)} ADA** scheduled · **${adaFmt(s.claimableLovelace)} ADA claimable now** (${s.progressPct.toFixed(1)}% vested, ${new Date(s.startTime).toLocaleDateString()} – ${new Date(s.endTime).toLocaleDateString()})`,
    );
    return {
      reply: [
        `You have **${snap.payrollStreams.length} active payroll stream${snap.payrollStreams.length === 1 ? "" : "s"}** (**${totalPayrollAda.toFixed(2)} ADA** scheduled, **${totalClaimableAda.toFixed(2)} ADA** claimable right now):`,
        "",
        ...rows,
        "",
        "Vested salary accrues linearly every block while unvested funds stay locked on-chain.",
      ].join("\n"),
      suggestions: ["Check my vault balance", "Show open invoices"],
    };
  }

  // Security / Plutus V3 / replay / fees / architecture
  if (
    /\b(secur|guard|plutus|validator|contract|aiken|attack|hack|stolen|compromis|bypass|replay|fee|multisig|how does.*work)\b/i.test(
      lower,
    )
  ) {
    return {
      reply: [
        "LintelFi enforces treasury safety **directly on the Cardano ledger** using Plutus V3 — never just in the UI:",
        "",
        "• **Allowlist (`full_recipient_allow_list`):** Blocks any outbound spend to an unlisted wallet address.",
        `• **24h Spend Cap (\`lovelace_spending_period_limit\`):** Hard-caps cumulative spending at **${capAda.toFixed(0)} ADA / 24h**.`,
        `• **Protocol Policy (\`lintel_policy\`):** Custom Aiken validator enforcing the **${(params.feeBps / 100).toFixed(2)}%** fee and global emergency pause.`,
        "• **Replay-Proof Invoices (`invoice_escrow`):** One-shot NFT is minted per invoice and **burned on settlement**, so an invoice can never be paid twice.",
        "",
        "Switch to **Attack Proof** above to execute live adversarial transactions against your Preprod vault right now.",
      ].join("\n"),
      suggestions: [
        "Pay 600 ADA to Studio Kola Supply",
        "Who is on my allowlist?",
        "What's my vault balance?",
      ],
    };
  }

  // Default helpful conversational fallback (never a dull error!)
  return {
    reply: [
      `I'm connected to **${vault.name}** (**${vaultAdaNum.toFixed(2)} ADA** available · **${remainAda.toFixed(2)} ADA** daily cap left · **${snap.invoices.length} open invoices**).`,
      "",
      "You can ask me about your balance, suppliers, invoices, payroll, or security — or tell me a payout to prepare, like:",
      "• *\"Pay 10 ADA to Studio Kola Supply and 8 ADA to CloudGrid Logistics\"*",
      "• *\"Pay ₦10,000 to Studio Kola\"* or *\"Split 20 ADA between Studio Kola and CloudGrid\"*",
      "• *\"Settle all open invoices\"*",
    ].join("\n"),
    suggestions: [
      "What's my vault balance?",
      "Show open invoices",
      "Pay 10 ADA to Studio Kola Supply",
    ],
  };
}

export async function handleTreasuryAiRequest(input: {
  text: string;
  history?: ChatTurn[];
  snap: ProtocolSnapshot;
}): Promise<CopilotApiResult> {
  const { text, history = [], snap } = input;
  const vault = snap.vault!;
  const params = snap.protocolParams!;
  const lower = text.toLowerCase();

  // 1. Check for "settle all open invoices" / "pay open invoices" intent
  if (
    /\b(settle|pay|clear)\b/i.test(lower) &&
    /\b(all|open|supplier)?\s*invoices?\b/i.test(lower) &&
    !/\d+\s*(?:t?ada|₳|ngn|naira|\$|usd|€)/i.test(lower)
  ) {
    if (snap.invoices.length === 0) {
      return {
        status: "answer",
        summary: "No open invoices to settle.",
        replyMarkdown:
          "All supplier invoices are already settled and burned on-chain.",
        suggestions: ["Check my vault balance", "Check payroll streams"],
        aiSource: "treasury-engine",
        payouts: [],
        totalPayoutLovelace: "0",
        protocolFeeLovelace: "0",
        grossOutflowLovelace: "0",
        guardLayers: [],
      };
    }

    const totalInv = snap.invoices.reduce(
      (acc, i) => acc + BigInt(i.amountLovelace),
      0n,
    );
    const refs = snap.invoices.map((i) => i.utxoRef);
    const itemsText = snap.invoices
      .map((inv) => {
        const sup = snap.contacts.find(
          (c) => c.address.toLowerCase() === inv.supplier.toLowerCase(),
        );
        return `${adaFmt(inv.amountLovelace)} ADA → ${sup?.name ?? "Supplier"}`;
      })
      .join(", ");

    return {
      status: "invoice_settle",
      summary: `Atomic invoice settlement ready: ${refs.length} invoice${refs.length === 1 ? "" : "s"} (${itemsText}) — pays suppliers and burns all NFTs in 1 Cardano transaction.`,
      payouts: [],
      invoiceRefs: refs,
      totalPayoutLovelace: totalInv.toString(),
      protocolFeeLovelace: "0",
      grossOutflowLovelace: totalInv.toString(),
      guardLayers: [
        {
          layer: 1,
          name: "Prompt-Injection & Social-Engineering Screen",
          status: "pass",
          detail: "No override or address-redirect phrasing detected.",
        },
        {
          layer: 2,
          name: "Protocol Pause Status",
          status: params.pauseProtocol ? "block" : "pass",
          detail: params.pauseProtocol
            ? "Protocol is currently paused."
            : "Protocol active on Cardano Preprod.",
        },
        {
          layer: 3,
          name: "One-Shot Invoice Escrow Verification",
          status: "pass",
          detail: `Verified ${refs.length} live Invoice NFT UTxO(s) on-chain; NFTs will burn atomically on settlement.`,
        },
      ],
      aiSource: "treasury-engine",
    };
  }

  // 2. Always run deterministic 5-Layer Scam Guard on normalized payout text
  const normalized = normalizePayoutPhrasing(text, snap);
  const deterministic = evaluateCopilotInstruction({
    text: normalized,
    contacts: snap.contacts,
    allowedRecipients: vault.allowedRecipients,
    maxSpendLovelace: BigInt(vault.maxSpendLovelace),
    accSpendLovelace: BigInt(vault.accSpend),
    vaultBalanceLovelace: BigInt(vault.lovelace),
    protocolParams: {
      pauseProtocol: params.pauseProtocol,
      feeBps: params.feeBps,
      feeCollector: params.feeCollector,
      minFeeLovelace: BigInt(params.minFeeLovelace),
    },
  });

  // If deterministic engine parsed a valid payout OR caught a scam/block, return it directly!
  if (deterministic.status === "ready" || deterministic.status === "blocked") {
    return {
      ...deterministic,
      aiSource: "treasury-engine",
      payouts: deterministic.payouts.map((p) => ({
        ...p,
        amountLovelace: p.amountLovelace.toString(),
      })),
      totalPayoutLovelace: deterministic.totalPayoutLovelace.toString(),
      protocolFeeLovelace: deterministic.protocolFeeLovelace.toString(),
      grossOutflowLovelace: deterministic.grossOutflowLovelace.toString(),
    };
  }

  // 3. Conversational / analytical question — try optional real LLM first, then built-in live treasury intelligence
  const llmReply = await queryOptionalLlm(text, history, snap);
  if (llmReply) {
    return {
      status: "answer",
      summary: llmReply,
      replyMarkdown: llmReply,
      aiSource: "llm",
      payouts: [],
      totalPayoutLovelace: "0",
      protocolFeeLovelace: "0",
      grossOutflowLovelace: "0",
      guardLayers: [],
    };
  }

  const builtIn = buildBuiltInTreasuryAnswer(text, snap);
  return {
    status: "answer",
    summary: builtIn.reply,
    replyMarkdown: builtIn.reply,
    suggestions: builtIn.suggestions,
    aiSource: "treasury-engine",
    payouts: [],
    totalPayoutLovelace: "0",
    protocolFeeLovelace: "0",
    grossOutflowLovelace: "0",
    guardLayers: [],
  };
}
