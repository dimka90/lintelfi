export type DisplayCurrency = "ADA" | "NGN" | "USD" | "EUR";

export type ProtocolSnapshot = {
  deployed: boolean;
  deployedAt?: string;
  network: "preprod" | "preview" | "mainnet";
  providerLabel: string;
  fx: {
    usd: number;
    ngn: number;
    eur: number;
    source: "coingecko" | "fallback";
    updatedAt: string;
  };
  protocolParams: {
    pauseProtocol: boolean;
    feeBps: number;
    feeCollector: string;
    minFeeLovelace: string;
    settingsUtxoRef: string | null;
  } | null;
  vault: {
    utxoRef: string | null;
    lovelace: string;
    accSpend: number;
    periodEndMs: number;
    maxSpendLovelace: string;
    periodIntervalMs: number;
    spenderHashes: string[];
    allowedRecipients: string[];
    name: string;
    walletAddress: string;
    walletPolicyId: string;
    membersCount: number;
    threshold: number;
  } | null;
  invoices: Array<{
    utxoRef: string;
    txHash: string;
    outputIndex: number;
    nftName: string;
    supplier: string;
    supplierVkh: string;
    vaultPolicy: string;
    amountLovelace: string;
    currencyCode: string;
    fiatAmountMinor: string;
    contentHash: string;
    duePosix: number;
  }>;
  payrollStreams: Array<{
    utxoRef: string;
    txHash: string;
    outputIndex: number;
    beneficiaryHash: string;
    lockerHash: string;
    totalLovelace: string;
    remainingLovelace: string;
    vestedLovelace: string;
    claimableLovelace: string;
    progressPct: number;
    startTime: number;
    endTime: number;
    recoveryTime: number;
  }>;
  contacts: Array<{
    id: string;
    name: string;
    category: string;
    address: string;
    verified: boolean;
  }>;
  contracts: {
    protocolSettings: { policyId: string; tokenName: string; address: string };
    invoiceEscrow: { policyId: string; address: string };
    vestingScriptAddress: string;
    vault: {
      walletAddress: string;
      walletPolicyId: string;
      configSettingsAddress: string;
      configSettingsPolicyId: string;
      periodLimitHash: string;
      allowListHash: string;
      lintelPolicyHash: string;
    } | null;
  } | null;
  txHashes: Record<string, string>;
  liveReadError: string | null;
};

export function lovelaceToAda(lovelace: string | number | bigint): number {
  return Number(BigInt(lovelace)) / 1_000_000;
}

export function formatMoney(
  lovelace: string | number | bigint,
  currency: DisplayCurrency,
  fx: ProtocolSnapshot["fx"],
): string {
  const ada = lovelaceToAda(lovelace);
  if (currency === "ADA") {
    return `${ada.toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })} ADA`;
  }
  if (currency === "NGN") {
    return `₦${(ada * fx.ngn).toLocaleString("en-NG", {
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    })}`;
  }
  if (currency === "USD") {
    return `$${(ada * fx.usd).toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }
  return `€${(ada * fx.eur).toLocaleString("en-IE", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function shortHash(value: string, head = 10, tail = 8): string {
  if (!value || value.length <= head + tail + 3) return value;
  return `${value.slice(0, head)}…${value.slice(-tail)}`;
}

export function cardanoscanTxUrl(txHash: string, network = "preprod"): string {
  const prefix = network === "mainnet" ? "" : `${network}.`;
  return `https://${prefix}cardanoscan.io/transaction/${txHash}`;
}

export function cardanoscanAddrUrl(address: string, network = "preprod"): string {
  const prefix = network === "mainnet" ? "" : `${network}.`;
  return `https://${prefix}cardanoscan.io/address/${address}`;
}
