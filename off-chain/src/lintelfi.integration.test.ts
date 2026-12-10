import { beforeAll, describe, expect, it } from "vitest";
import { MeshWallet, type NetworkInput, YaciProvider } from "@meshsdk/core";

import {
  chainTime,
  fetchOpenInvoices,
  fetchPayrollStreams,
  hasBundledBlueprint,
  launchLintelSettings,
  launchVaultConfigSettings,
  LintelInvoiceContract,
  LintelPayrollContract,
  LintelSettingsContract,
  LintelVaultContract,
  mintLintelVault,
  type SettingsDeployment,
  settingsRefFor,
  type VaultDeployment,
} from "./index.js";
import {
  resolveNetwork,
  topupOnDevnet,
  waitForTx,
  waitUntil,
} from "./node.js";

// End-to-end integration tests running against a live ephemeral Yaci DevKit
// Cardano devnet (invoked by `just test` / `just test-integration`).
//
// Self-skips cleanly when INDEXER_URL is absent so `just test-off-chain` stays
// pure and fast offline.

const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
const adminUrl = (process.env.YACI_ADMIN_URL ?? "").trim();
const runLive = Boolean(indexerUrl && hasBundledBlueprint());

describe.skipIf(!runLive)("LintelFi live Yaci DevKit E2E protocol suite", () => {
  let provider: YaciProvider;
  let network: NetworkInput;

  let adminWallet: MeshWallet;
  let adminAddress: string;

  let collectorAddress: string;

  let supplier1Wallet: MeshWallet;
  let supplier1Address: string;

  let supplier2Wallet: MeshWallet;
  let supplier2Address: string;

  let attackerWallet: MeshWallet;
  let attackerAddress: string;

  let employeeWallet: MeshWallet;
  let employeeAddress: string;

  let settingsDeployment: SettingsDeployment;
  let settingsContract: LintelSettingsContract;
  let vaultDeployment: VaultDeployment;
  let vaultContract: LintelVaultContract;
  let invoiceContract: LintelInvoiceContract;

  beforeAll(async () => {
    provider = adminUrl
      ? new YaciProvider(indexerUrl, adminUrl)
      : new YaciProvider(indexerUrl);

    const makeWallet = async (fundAda?: string) => {
      const w = new MeshWallet({
        networkId: 0,
        fetcher: provider,
        submitter: provider,
        key: { type: "mnemonic", words: MeshWallet.brew() as string[] },
      });
      await w.init();
      const addr = await w.getChangeAddress();
      if (fundAda) {
        await topupOnDevnet(provider, addr, fundAda);
      }
      return { w, addr };
    };

    // Fund sequentially: Yaci's devnet faucet spends from a single funding UTxO
    // per block, so concurrent topup calls collide on the same input.
    const adm = await makeWallet("1000");
    const col = await makeWallet();
    const sup1 = await makeWallet("50");
    const sup2 = await makeWallet();
    const atk = await makeWallet();
    const emp = await makeWallet("30");

    adminWallet = adm.w;
    adminAddress = adm.addr;
    collectorAddress = col.addr;
    supplier1Wallet = sup1.w;
    supplier1Address = sup1.addr;
    supplier2Wallet = sup2.w;
    supplier2Address = sup2.addr;
    attackerWallet = atk.w;
    attackerAddress = atk.addr;
    employeeWallet = emp.w;
    employeeAddress = emp.addr;

    network = await resolveNetwork(
      {
        network: "preprod",
        networkId: 0,
        provider: { kind: "yaci", url: indexerUrl, adminUrl: adminUrl || undefined },
        mnemonic: [],
      },
      provider,
    );
  }, 120_000);

  it(
    "1. launches global ProtocolSettings (0.25% fee, 1 ADA floor, unpaused)",
    async () => {
      const { built, deployment, initialParams } = await launchLintelSettings({
        provider,
        wallet: adminWallet,
        network,
        applyDelay: 0,
        params: {
          pauseProtocol: false,
          feeBps: 25,
          feeCollector: collectorAddress,
          minFeeLovelace: 1_000_000n,
        },
      });
      await built.sign();
      await built.submit();
      const txHash = built.txHash;
      const ref = settingsRefFor(deployment, 0);
      await waitForTx(provider, txHash, ref.address);

      settingsDeployment = deployment;
      settingsContract = new LintelSettingsContract({
        provider,
        wallet: adminWallet,
        network,
        deployment,
        proposeTtlMs: 12_000, // fast 12s TTL on 1s-slot local devnet
      });

      const state = await settingsContract.read();
      expect(state.current).toEqual(initialParams);
      expect(state.pending).toBeNull();
    },
    60_000,
  );

  it(
    "2. creates smart_wallet Treasury with 3 withdraw-0 policies, deposits, and executes atomic 2-supplier batch payout",
    async () => {
      const cfg = await launchVaultConfigSettings({
        provider,
        wallet: adminWallet,
        network,
        threshold: 1,
        applyDelay: 0,
      });
      await cfg.built.sign();
      await cfg.built.submit();
      const cfgTx = cfg.built.txHash;
      await waitForTx(provider, cfgTx, adminAddress);

      const minted = await mintLintelVault({
        provider,
        wallet: adminWallet,
        network,
        name: "Kola Commerce Treasury",
        configSettings: cfg.configSettings,
        walletConfig: cfg.walletConfig,
        protocolSettings: settingsContract.ref,
        periodIntervalMs: 3_600_000, // 1 hour rolling window
        maxSpendLovelace: 40_000_000n, // 40 ADA cap per period
        approvedSuppliers: [supplier1Address, supplier2Address],
        feeCollector: collectorAddress,
      });
      await minted.built.sign();
      await minted.built.submit();
      const mintTx = minted.built.txHash;
      await waitForTx(provider, mintTx, minted.derived.walletAddress);

      vaultDeployment = minted.deployment;
      vaultContract = new LintelVaultContract({
        provider,
        wallet: adminWallet,
        network,
        deployment: vaultDeployment,
      });

      // Deposit 150 ADA into vault
      const depositTx = await vaultContract.deposit(150_000_000n);
      await depositTx.sign();
      await depositTx.submit();
      const depHash = depositTx.txHash;
      await waitForTx(provider, depHash, minted.derived.walletAddress);

      const beforeState = await vaultContract.fetchState();
      expect(beforeState.lovelace).toBeGreaterThanOrEqual(150_000_000n);
      expect(beforeState.periodState.accSpend).toBe(0);

      // Atomic 2-supplier batch payout: 15 ADA + 10 ADA + 1 ADA protocol fee = 26 ADA outflow
      const batch = await vaultContract.batchSpend({
        payouts: [
          { address: supplier1Address, lovelace: 15_000_000n },
          { address: supplier2Address, lovelace: 10_000_000n },
        ],
      });
      expect(batch.protocolFeeLovelace).toBe(1_000_000n);
      expect(batch.grossOutflowLovelace).toBe(26_000_000n);
      await batch.built.sign();
      await batch.built.submit();
      const batchTx = batch.built.txHash;
      await waitForTx(provider, batchTx, minted.derived.walletAddress);

      // Verify on-chain period spend updated to 26 ADA
      const afterState = await vaultContract.fetchState();
      expect(afterState.periodState.accSpend).toBe(26_000_000);
      expect(beforeState.lovelace - afterState.lovelace).toBe(26_000_000n);

      // Verify both suppliers received their exact outputs in the batch tx
      const batchOutputs = await provider.fetchUTxOs(batchTx);
      expect(
        batchOutputs.some(
          (u) =>
            u.output.address === supplier1Address &&
            u.output.amount.find((a) => a.unit === "lovelace")?.quantity ===
              "15000000",
        ),
      ).toBe(true);
      expect(
        batchOutputs.some(
          (u) =>
            u.output.address === supplier2Address &&
            u.output.amount.find((a) => a.unit === "lovelace")?.quantity ===
              "10000000",
        ),
      ).toBe(true);
    },
    120_000,
  );

  it(
    "3. adversarial on-chain attacks: rejects unapproved recipient, over-cap spend, and fee bypass",
    async () => {
      // Attack A: Unapproved attacker address -> full_recipient_allow_list rejects!
      await expect(
        vaultContract.batchSpend({
          payouts: [{ address: attackerAddress, lovelace: 5_000_000n }],
        }),
      ).rejects.toThrow();

      // Attack B: Exceeds 40 ADA rolling period cap (26 ADA spent + 20 ADA + 1 ADA fee = 47 > 40)
      await expect(
        vaultContract.batchSpend({
          payouts: [{ address: supplier1Address, lovelace: 20_000_000n }],
        }),
      ).rejects.toThrow();

      // Attack C: Skips mandatory protocol fee -> lintel_policy rejects!
      await expect(
        vaultContract.batchSpend({
          payouts: [{ address: supplier1Address, lovelace: 5_000_000n }],
          skipProtocolFee: true,
        }),
      ).rejects.toThrow();
    },
    60_000,
  );

  it(
    "4. mints 2 Invoice NFTs, blocks fee/receipt attacks, and atomically batch-settles both in 1 tx",
    async () => {
      invoiceContract = new LintelInvoiceContract({
        provider,
        wallet: adminWallet,
        network,
        settings: settingsContract.ref,
      });

      const due = (await chainTime(provider)) + 3_600_000;
      const inv1 = await invoiceContract.createInvoice({
        supplier: supplier1Address,
        amountLovelace: 12_000_000n,
        currencyCode: "NGN",
        fiatAmountMinor: 1_500_000_00n,
        contentHash: "aa".repeat(32),
        duePosix: due,
      });
      await inv1.built.sign();
      await inv1.built.submit();
      const tx1 = inv1.built.txHash;
      await waitForTx(provider, tx1, adminAddress);

      const inv2 = await invoiceContract.createInvoice({
        supplier: supplier2Address,
        amountLovelace: 18_000_000n,
        currencyCode: "USD",
        fiatAmountMinor: 120_00n,
        contentHash: "bb".repeat(32),
        duePosix: due,
      });
      await inv2.built.sign();
      await inv2.built.submit();
      const tx2 = inv2.built.txHash;
      await waitForTx(provider, tx2, adminAddress);

      const open = await fetchOpenInvoices(provider, settingsContract.ref, 0);
      expect(open).toHaveLength(2);

      // Adversarial Attack D: Underpay aggregate batch fee (1 ADA instead of 2 ADA) -> rejected!
      await expect(
        invoiceContract.settleInvoices(open, { overrideFeeLovelace: 1_000_000n }),
      ).rejects.toThrow();

      // Adversarial Attack E: Omit SettledReceipt inline datum -> rejected!
      await expect(
        invoiceContract.settleInvoices(open, { omitReceiptDatum: true }),
      ).rejects.toThrow();

      // Legitimate atomic batch settlement of BOTH invoices in ONE tx!
      const settled = await invoiceContract.settleInvoices(open);
      expect(settled.totalSupplierLovelace).toBe(30_000_000n);
      expect(settled.totalFeeLovelace).toBe(2_000_000n);
      await settled.built.sign();
      await settled.built.submit();
      const settleTx = settled.built.txHash;
      await waitForTx(provider, settleTx, adminAddress);

      // Both NFTs burned -> 0 open invoices left!
      const after = await fetchOpenInvoices(provider, settingsContract.ref, 0);
      expect(after).toHaveLength(0);
    },
    120_000,
  );

  it(
    "5. emergency pause halts vault spends & invoice settlements while allowing supplier cancel",
    async () => {
      // Mint an invoice owned by supplier1 before pausing
      const supInvoiceClient = new LintelInvoiceContract({
        provider,
        wallet: supplier1Wallet,
        network,
        settings: settingsContract.ref,
      });
      const due = (await chainTime(provider)) + 3_600_000;
      const created = await supInvoiceClient.createInvoice({
        supplier: supplier1Address,
        amountLovelace: 5_000_000n,
        currencyCode: "ADA",
        fiatAmountMinor: 5_00n,
        contentHash: "cc".repeat(32),
        duePosix: due,
      });
      await created.built.sign();
      await created.built.submit();
      const createTx = created.built.txHash;
      await waitForTx(provider, createTx, supplier1Address);

      // Propose & apply pause_protocol = true
      const { built: proposeTx, applyAfter } = await settingsContract.proposePaused(
        true,
        { ttlMs: 12_000 },
      );
      await proposeTx.sign();
      await proposeTx.submit();
      const pHash = proposeTx.txHash;
      await waitForTx(provider, pHash, settingsContract.ref.address);

      await waitUntil(provider, applyAfter + 2_000);
      const applyTx = await settingsContract.apply();
      await applyTx.sign();
      await applyTx.submit();
      const aHash = applyTx.txHash;
      await waitForTx(provider, aHash, settingsContract.ref.address);

      const pausedState = await settingsContract.read();
      expect(pausedState.current.pauseProtocol).toBe(true);

      // Vault spend MUST fail while paused (lintel_policy)
      await expect(
        vaultContract.batchSpend({
          payouts: [{ address: supplier1Address, lovelace: 4_000_000n }],
        }),
      ).rejects.toThrow();

      // Invoice settlement MUST fail while paused (invoice_escrow)
      const open = await fetchOpenInvoices(provider, settingsContract.ref, 0);
      expect(open).toHaveLength(1);
      await expect(invoiceContract.settleInvoices(open)).rejects.toThrow();

      // Supplier Cancel MUST SUCCEED even while paused (invariant I7)
      const cancelTx = await supInvoiceClient.cancelInvoice(open[0]);
      await cancelTx.sign();
      await cancelTx.submit();
      const cHash = cancelTx.txHash;
      await waitForTx(provider, cHash, supplier1Address);

      expect(await fetchOpenInvoices(provider, settingsContract.ref, 0)).toHaveLength(0);
    },
    120_000,
  );

  it(
    "6. locks and claims a linear payroll stream via contracts-library vesting",
    async () => {
      const employerPayroll = new LintelPayrollContract({
        provider,
        wallet: adminWallet,
        network,
      });
      const employeePayroll = new LintelPayrollContract({
        provider,
        wallet: employeeWallet,
        network,
      });

      const now = await chainTime(provider);
      // Already 50% vested at creation so employee can claim immediately
      const created = await employerPayroll.createStream({
        beneficiaryAddress: employeeAddress,
        totalLovelace: 20_000_000n,
        startTimeMs: now - 60_000,
        endTimeMs: now + 60_000,
        recoveryTimeMs: now + 300_000,
      });
      await created.built.sign();
      await created.built.submit();
      const lockTx = created.built.txHash;
      await waitForTx(provider, lockTx, employerPayroll.scriptAddress);

      const streams = await fetchPayrollStreams(provider, 0, now);
      const mine = streams.find((s) => s.utxo.input.txHash === lockTx);
      expect(mine).toBeDefined();
      expect(mine!.vestedLovelace).toBeGreaterThan(5_000_000n);

      // Employee claims vested portion; unvested remainder stays locked at script
      const claimBuilt = await employeePayroll.claimStream(
        mine!.utxo,
        mine!.datum,
      );
      await claimBuilt.sign();
      await claimBuilt.submit();
      const claimTx = claimBuilt.txHash;
      await waitForTx(provider, claimTx, employeeAddress);

      const afterClaim = await fetchPayrollStreams(provider, 0, await chainTime(provider));
      const continued = afterClaim.find((s) => s.utxo.input.txHash === claimTx);
      expect(continued).toBeDefined();
      expect(continued!.remainingLovelace).toBeLessThan(20_000_000n);
      expect(continued!.remainingLovelace).toBeGreaterThan(0n);
    },
    90_000,
  );
});
