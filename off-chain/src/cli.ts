import { MeshWallet } from "@meshsdk/core";
import { vestingScriptAddress } from "@contracts-library/meshjs";

import {
  bundledBlueprint,
  getLintelValidators,
  hasBundledBlueprint,
} from "./blueprint.js";
import {
  deriveInvoiceEscrow,
  LintelInvoiceContract,
} from "./invoice.js";
import { LintelPayrollContract } from "./payroll.js";
import {
  launchLintelSettings,
  LintelSettingsContract,
  settingsRefFor,
} from "./settings.js";
import {
  deriveVault,
  launchVaultConfigSettings,
  LintelVaultContract,
  mintLintelVault,
} from "./vault.js";
import {
  createSettingsFromEnv,
  createWalletFromEnv,
  DEPLOYMENT_FILE,
  loadDeployment,
  loadEnv,
  type ProtocolDeploymentManifest,
  resolveNetwork,
  saveDeployment,
  saveManifest,
  serializeParams,
  waitForTx,
  waitUntil,
} from "./node.js";

function usage(): never {
  console.log(`LintelFi off-chain CLI

Usage:
  npm run start                                     Show blueprint, env, and settings status
  npx tsx src/cli.ts settings-init [delayMs] [bps]  Launch global ProtocolSettings UTxO
  npx tsx src/cli.ts pause                          Propose and apply pause_protocol = true
  npx tsx src/cli.ts unpause                        Propose and apply pause_protocol = false
  npx tsx src/cli.ts deploy-demo [manifestPath]     Deploy full LintelFi suite (Settings + Vault + Invoices + Payroll)
`);
  process.exit(1);
}

async function cmdStatus(): Promise<void> {
  console.log("LintelFi Off-Chain Status\n");
  if (hasBundledBlueprint() && bundledBlueprint) {
    const validators = getLintelValidators(bundledBlueprint);
    console.log("  Blueprint: bundled");
    console.log(`    lintel_policy : ${validators.lintelPolicy.length / 2} bytes`);
    console.log(`    invoice_escrow: ${validators.invoiceEscrow.length / 2} bytes`);
  } else {
    console.log("  Blueprint: NOT bundled (run `just build-on-chain`)");
  }

  const res = loadEnv();
  if (!res.ok) {
    console.log(`  Env: missing ${res.missing.join(", ")}`);
    return;
  }
  console.log(`  Network : ${res.env.network}`);
  console.log(`  Provider: ${res.env.provider.kind}`);

  const deployment = loadDeployment();
  if (!deployment) {
    console.log(`  Settings: not deployed (${DEPLOYMENT_FILE} absent)`);
    return;
  }
  const ref = settingsRefFor(deployment, res.env.networkId);
  console.log(`  Settings address: ${ref.address}`);
  console.log(`  Settings policy : ${ref.policyId}`);
  const escrow = deriveInvoiceEscrow(ref, res.env.networkId);
  console.log(`  Invoice escrow  : ${escrow.address}`);
  console.log(`  Invoice policy  : ${escrow.policyId}`);

  const { settings } = await createSettingsFromEnv({
    env: res.env,
    deployment,
  });
  try {
    const state = await settings.read();
    console.log(`  pause_protocol  : ${state.current.pauseProtocol}`);
    console.log(`  fee_bps         : ${state.current.feeBps} (${(state.current.feeBps / 100).toFixed(2)}%)`);
    console.log(`  fee_collector   : ${state.current.feeCollector}`);
    console.log(`  min_fee_lovelace: ${state.current.minFeeLovelace}`);
  } catch (err) {
    console.log(`  Settings UTxO   : not readable (${(err as Error).message})`);
  }
}

async function cmdSettingsInit(delayStr = "0", bpsStr = "25"): Promise<void> {
  const envRes = loadEnv();
  if (!envRes.ok) throw new Error(`Missing env vars: ${envRes.missing.join(", ")}`);
  const { wallet, provider } = await createWalletFromEnv(envRes.env);
  const network = await resolveNetwork(envRes.env, provider);
  const changeAddr = await wallet.getChangeAddress();

  const applyDelay = Number(delayStr);
  const feeBps = Number(bpsStr);
  const { built, deployment, initialParams } = await launchLintelSettings({
    provider,
    wallet,
    network,
    applyDelay,
    params: {
      pauseProtocol: false,
      feeBps,
      feeCollector: changeAddr,
      minFeeLovelace: 1_000_000n,
    },
  });
  await built.sign();
  await built.submit();
  const txHash = built.txHash;
  saveDeployment(deployment);
  const ref = settingsRefFor(deployment, envRes.env.networkId);
  console.log(`Launched ProtocolSettings tx: ${txHash}`);
  console.log(`  Address : ${ref.address}`);
  console.log(`  Policy  : ${ref.policyId}`);
  console.log(`  Fee     : ${initialParams.feeBps} bps (min ${initialParams.minFeeLovelace} lovelace)`);
  console.log("Waiting for confirmation...");
  await waitForTx(provider, txHash, ref.address);
  console.log("Confirmed.");
}

async function cmdSetPaused(paused: boolean): Promise<void> {
  const envRes = loadEnv();
  if (!envRes.ok) throw new Error(`Missing env vars: ${envRes.missing.join(", ")}`);
  const deployment = loadDeployment();
  if (!deployment) throw new Error(`${DEPLOYMENT_FILE} not found; run settings-init first.`);

  const isLocal = envRes.env.provider.kind === "yaci";
  const { settings, provider } = await createSettingsFromEnv({
    env: envRes.env,
    deployment,
    proposeTtlMs: isLocal ? 15_000 : 180_000,
  });

  const { built: proposeTx, applyAfter } = await settings.proposePaused(paused);
  await proposeTx.sign();
  await proposeTx.submit();
  const proposeHash = proposeTx.txHash;
  console.log(`Proposed pause_protocol=${paused} tx: ${proposeHash}`);
  await waitForTx(provider, proposeHash, settings.ref.address);

  console.log(`Waiting until ${new Date(applyAfter).toISOString()} to apply...`);
  await waitUntil(provider, applyAfter + 2_000);

  const applyTx = await settings.apply();
  await applyTx.sign();
  await applyTx.submit();
  const applyHash = applyTx.txHash;
  console.log(`Applied pause_protocol=${paused} tx: ${applyHash}`);
  await waitForTx(provider, applyHash, settings.ref.address);
  console.log("Confirmed.");
}

async function cmdDeployDemo(manifestPath = "../deployments/preprod.json"): Promise<void> {
  const envRes = loadEnv();
  if (!envRes.ok) throw new Error(`Missing env vars: ${envRes.missing.join(", ")}`);

  const { wallet, provider } = await createWalletFromEnv(envRes.env);
  const network = await resolveNetwork(envRes.env, provider);
  const networkId = envRes.env.networkId;
  const adminAddress = await wallet.getChangeAddress();

  // Dedicated protocol fee collector + demo supplier & employee addresses
  // (only their public addresses are needed as recipients / beneficiaries).
  const collectorWallet = new MeshWallet({
    networkId,
    key: { type: "mnemonic", words: MeshWallet.brew() as string[] },
  });
  await collectorWallet.init();
  const supplier1Wallet = new MeshWallet({
    networkId,
    key: { type: "mnemonic", words: MeshWallet.brew() as string[] },
  });
  await supplier1Wallet.init();
  const supplier2Wallet = new MeshWallet({
    networkId,
    key: { type: "mnemonic", words: MeshWallet.brew() as string[] },
  });
  await supplier2Wallet.init();
  const employeeWallet = new MeshWallet({
    networkId,
    key: { type: "mnemonic", words: MeshWallet.brew() as string[] },
  });
  await employeeWallet.init();

  const collectorAddr = await collectorWallet.getChangeAddress();
  const supplier1Addr = await supplier1Wallet.getChangeAddress();
  const supplier2Addr = await supplier2Wallet.getChangeAddress();
  const employeeAddr = await employeeWallet.getChangeAddress();
  const txHashes: Record<string, string> = {};

  console.log(`Deploying LintelFi to ${envRes.env.network} from ${adminAddress}`);

  // 1. Launch global ProtocolSettings (0.25% fee, 1 ADA floor, unpaused)
  const settingsLaunch = await launchLintelSettings({
    provider,
    wallet,
    network,
    applyDelay: 0,
    params: {
      pauseProtocol: false,
      feeBps: 25,
      feeCollector: collectorAddr,
      minFeeLovelace: 1_000_000n,
    },
  });
  await settingsLaunch.built.sign();
  await settingsLaunch.built.submit();
  txHashes.launchProtocolSettings = settingsLaunch.built.txHash;
  saveDeployment(settingsLaunch.deployment);
  const settingsRef = settingsRefFor(settingsLaunch.deployment, networkId);
  console.log(`1/7 ProtocolSettings launched: ${txHashes.launchProtocolSettings}`);
  await waitForTx(provider, txHashes.launchProtocolSettings, adminAddress);

  // 2. Launch Vault WalletConfig settings (1-of-1 demo owner floor; supports M-of-N)
  const configLaunch = await launchVaultConfigSettings({
    provider,
    wallet,
    network,
    threshold: 1,
    applyDelay: 0,
  });
  await configLaunch.built.sign();
  await configLaunch.built.submit();
  txHashes.launchVaultConfig = configLaunch.built.txHash;
  console.log(`2/7 Vault WalletConfig launched: ${txHashes.launchVaultConfig}`);
  await waitForTx(provider, txHashes.launchVaultConfig, adminAddress);

  // 3. Mint Treasury Vault + register all 3 withdraw-0 policy scripts
  const vaultMint = await mintLintelVault({
    provider,
    wallet,
    network,
    name: "Kola Commerce Treasury",
    configSettings: configLaunch.configSettings,
    walletConfig: configLaunch.walletConfig,
    protocolSettings: settingsRef,
    periodIntervalMs: 86_400_000, // 24-hour rolling cap
    maxSpendLovelace: 500_000_000n, // 500 ADA / day
    approvedSuppliers: [supplier1Addr, supplier2Addr],
    feeCollector: collectorAddr,
  });
  await vaultMint.built.sign();
  await vaultMint.built.submit();
  txHashes.mintVault = vaultMint.built.txHash;
  console.log(`3/7 Treasury Vault minted: ${txHashes.mintVault}`);
  await waitForTx(provider, txHashes.mintVault, vaultMint.derived.walletAddress);

  // 4. Deposit 120 ADA into Treasury Vault
  const vault = new LintelVaultContract({
    provider,
    wallet,
    network,
    deployment: vaultMint.deployment,
  });
  const depositTx = await vault.deposit(120_000_000n);
  await depositTx.sign();
  await depositTx.submit();
  txHashes.depositVault = depositTx.txHash;
  console.log(`4/7 Deposited 120 ADA to vault: ${txHashes.depositVault}`);
  await waitForTx(provider, txHashes.depositVault, vaultMint.derived.walletAddress);

  // 5. Execute a live atomic 2-supplier batch payout (10 ADA + 8 ADA + 1 ADA protocol fee)
  const batchSpend = await vault.batchSpend({
    payouts: [
      { address: supplier1Addr, lovelace: 10_000_000n },
      { address: supplier2Addr, lovelace: 8_000_000n },
    ],
  });
  await batchSpend.built.sign();
  await batchSpend.built.submit();
  txHashes.batchPayout = batchSpend.built.txHash;
  console.log(`5/7 Atomic batch payout confirmed: ${txHashes.batchPayout}`);
  await waitForTx(provider, txHashes.batchPayout, vaultMint.derived.walletAddress);

  // 6. Mint 2 open NFT-backed Supplier Invoices (left open on chain for live judge inspection/settlement!)
  const invoiceContract = new LintelInvoiceContract({
    provider,
    wallet,
    network,
    settings: settingsRef,
  });
  const due7Days = Date.now() + 7 * 24 * 60 * 60 * 1000;
  const inv1 = await invoiceContract.createInvoice({
    supplier: supplier1Addr,
    amountLovelace: 15_000_000n,
    currencyCode: "NGN",
    fiatAmountMinor: 1_850_000_00n, // ₦1,850,000.00 ref
    contentHash: "11".repeat(32),
    duePosix: due7Days,
  });
  await inv1.built.sign();
  await inv1.built.submit();
  txHashes.createInvoice1 = inv1.built.txHash;
  console.log(`6a/7 Invoice #1 NFT minted: ${txHashes.createInvoice1}`);
  await waitForTx(provider, txHashes.createInvoice1, adminAddress);

  const inv2 = await invoiceContract.createInvoice({
    supplier: supplier2Addr,
    amountLovelace: 12_000_000n,
    currencyCode: "USD",
    fiatAmountMinor: 84_00n, // $84.00 ref
    contentHash: "22".repeat(32),
    duePosix: due7Days,
  });
  await inv2.built.sign();
  await inv2.built.submit();
  txHashes.createInvoice2 = inv2.built.txHash;
  console.log(`6b/7 Invoice #2 NFT minted: ${txHashes.createInvoice2}`);
  await waitForTx(provider, txHashes.createInvoice2, adminAddress);

  // 7. Lock a live 30-day linear payroll stream (30 ADA) via contracts-library vesting
  const payroll = new LintelPayrollContract({ provider, wallet, network });
  const now = Date.now();
  const stream = await payroll.createStream({
    beneficiaryAddress: employeeAddr,
    totalLovelace: 30_000_000n,
    startTimeMs: now - 3 * 24 * 60 * 60 * 1000, // started 3 days ago so already visibly vesting
    endTimeMs: now + 27 * 24 * 60 * 60 * 1000,
    recoveryTimeMs: now + 60 * 24 * 60 * 60 * 1000,
  });
  await stream.built.sign();
  await stream.built.submit();
  txHashes.createPayrollStream = stream.built.txHash;
  console.log(`7/7 Payroll vesting stream locked: ${txHashes.createPayrollStream}`);
  await waitForTx(provider, txHashes.createPayrollStream, payroll.scriptAddress);

  const derived = deriveVault(vaultMint.deployment, networkId);
  const escrow = deriveInvoiceEscrow(settingsRef, networkId);

  const manifest: ProtocolDeploymentManifest = {
    network: envRes.env.network,
    deployedAt: new Date().toISOString(),
    operatorAddress: adminAddress,
    protocolSettings: settingsLaunch.deployment,
    protocolSettingsRef: settingsRef,
    initialParams: serializeParams(settingsLaunch.initialParams),
    invoiceEscrow: {
      policyId: escrow.policyId,
      address: escrow.address,
    },
    vestingScriptAddress: vestingScriptAddress(networkId),
    vault: {
      ...vaultMint.deployment,
      walletPolicyId: derived.walletPolicyId,
      walletAddress: derived.walletAddress,
      periodLimitHash: derived.periodLimitHash,
      allowListHash: derived.allowListHash,
      lintelPolicyHash: derived.lintelPolicyHash,
      configSettingsAddress: derived.configSettingsRef.address,
      configSettingsPolicyId: derived.configSettingsRef.policyId,
    },
    demoContacts: [
      {
        id: "sup-1",
        name: "Studio Kola Supply",
        category: "Packaging & Print",
        address: supplier1Addr,
        verified: true,
      },
      {
        id: "sup-2",
        name: "CloudGrid Logistics",
        category: "Cloud & Shipping",
        address: supplier2Addr,
        verified: true,
      },
      {
        id: "emp-1",
        name: "Amina Bello (Ops Lead)",
        category: "Payroll Stream",
        address: employeeAddr,
        verified: true,
      },
    ],
    txHashes,
  };

  saveManifest(manifest, manifestPath);
  console.log(`\nSaved deployment manifest to ${manifestPath}`);
}

const [, , cmd, ...args] = process.argv;
try {
  if (!cmd || cmd === "status") {
    await cmdStatus();
  } else if (cmd === "settings-init") {
    await cmdSettingsInit(args[0], args[1]);
  } else if (cmd === "pause") {
    await cmdSetPaused(true);
  } else if (cmd === "unpause") {
    await cmdSetPaused(false);
  } else if (cmd === "deploy-demo") {
    await cmdDeployDemo(args[0]);
  } else {
    usage();
  }
} catch (err) {
  console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
