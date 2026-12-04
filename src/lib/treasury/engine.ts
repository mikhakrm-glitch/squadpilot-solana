import type {
  PolicyBreach,
  RebalanceAction,
  TreasuryHolding,
  TreasuryPolicyConfig,
  TreasurySnapshot,
} from "../types";

export const DEMO_DAO_PRESETS: Array<{
  label: string;
  walletAddress: string;
  monthlyBurnUsd: number;
  holdings: Array<Omit<TreasuryHolding, "valueUsd" | "sharePct" | "exitImpactPct">>;
}> = [
  {
    label: "Solana DeFi DAO (Volatile Long-Tail Heavy)",
    walletAddress: "SQD111VaultAlpha8xK9mP4vR2nT7wY5zB3cF6hJ9kL",
    monthlyBurnUsd: 35_000,
    holdings: [
      {
        symbol: "USDC",
        mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
        balanceUi: 112_000,
        priceUsd: 1.0,
        isStablecoin: true,
        poolTvlUsd: 50_000_000,
      },
      {
        symbol: "SOL",
        mint: "So11111111111111111111111111111111111111112",
        balanceUi: 1_250,
        priceUsd: 218.4,
        isStablecoin: false,
        poolTvlUsd: 28_000_000,
      },
      {
        symbol: "JUP",
        mint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
        balanceUi: 420_000,
        priceUsd: 0.23,
        isStablecoin: false,
        poolTvlUsd: 1_560_000,
      },
      {
        symbol: "BONK",
        mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
        balanceUi: 2_800_000_000,
        priceUsd: 0.000032,
        isStablecoin: false,
        poolTvlUsd: 890_000,
      },
    ],
  },
  {
    label: "Healthy AI Infra Multisig",
    walletAddress: "SQD222InfraSafe3mQ8pZ1wN6xK4vR9tY2bC5dF7gH8j",
    monthlyBurnUsd: 25_000,
    holdings: [
      {
        symbol: "USDC",
        mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
        balanceUi: 240_000,
        priceUsd: 1.0,
        isStablecoin: true,
        poolTvlUsd: 50_000_000,
      },
      {
        symbol: "SOL",
        mint: "So11111111111111111111111111111111111111112",
        balanceUi: 420,
        priceUsd: 218.4,
        isStablecoin: false,
        poolTvlUsd: 28_000_000,
      },
      {
        symbol: "PYTH",
        mint: "HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3",
        balanceUi: 160_000,
        priceUsd: 0.38,
        isStablecoin: false,
        poolTvlUsd: 2_100_000,
      },
    ],
  },
];

export const DEFAULT_POLICIES: TreasuryPolicyConfig = {
  monthlyBurnUsd: 35_000,
  minStablecoinRunwayMonths: 6.0,
  maxSingleAssetPct: 35.0,
  minExitLiquidityRatio: 8.0,
};

export function buildTreasurySnapshot(
  walletAddress: string,
  policies: TreasuryPolicyConfig
): TreasurySnapshot {
  const preset =
    DEMO_DAO_PRESETS.find((p) => p.walletAddress === walletAddress) ??
    DEMO_DAO_PRESETS[0];

  const isCustom = !DEMO_DAO_PRESETS.some((p) => p.walletAddress === walletAddress);
  const label = isCustom
    ? `Custom Solana Vault (${walletAddress.slice(0, 4)}...${walletAddress.slice(-4)})`
    : preset.label;

  return buildSnapshotFromHoldings(walletAddress, label, preset.holdings, policies, {
    dataMode: "phase1-structural-sandbox",
  });
}

export function buildSnapshotFromHoldings(
  walletAddress: string,
  walletLabel: string,
  inputHoldings: Array<Omit<TreasuryHolding, "valueUsd" | "sharePct" | "exitImpactPct">>,
  policies: TreasuryPolicyConfig,
  meta: {
    dataMode: TreasurySnapshot["dataMode"];
    dataSourceMode?: TreasurySnapshot["dataSourceMode"];
    rpcLatencyMs?: number;
    citations?: TreasurySnapshot["citations"];
  }
): TreasurySnapshot {
  const rawValues = inputHoldings
    .map((h) => ({
      ...h,
      valueUsd: round2(h.balanceUi * h.priceUsd),
    }))
    .filter((h) => h.valueUsd >= 0.01)
    .sort((a, b) => b.valueUsd - a.valueUsd);

  const totalValueUsd = round2(rawValues.reduce((sum, h) => sum + h.valueUsd, 0));
  const stablecoinValueUsd = round2(
    rawValues.filter((h) => h.isStablecoin).reduce((sum, h) => sum + h.valueUsd, 0)
  );

  const holdings: TreasuryHolding[] = rawValues.map((h) => {
    const sharePct = totalValueUsd > 0 ? round2((h.valueUsd / totalValueUsd) * 100) : 0;
    const halfPool = Math.max(h.poolTvlUsd / 2, 100);
    const exitImpactPct = h.isStablecoin
      ? 0.01
      : round2((h.valueUsd / (halfPool + h.valueUsd)) * 100);
    return {
      ...h,
      sharePct,
      exitImpactPct,
    };
  });

  const burn = Math.max(1, policies.monthlyBurnUsd);
  const stablecoinRunwayMonths = round2(stablecoinValueUsd / burn);

  const breaches = evaluatePolicies(
    holdings,
    totalValueUsd,
    stablecoinValueUsd,
    stablecoinRunwayMonths,
    policies
  );

  const rebalancePlan = computeRebalancePlan(
    holdings,
    totalValueUsd,
    stablecoinValueUsd,
    policies
  );

  return {
    walletAddress,
    walletLabel,
    totalValueUsd,
    stablecoinValueUsd,
    stablecoinRunwayMonths,
    holdings,
    policies,
    breaches,
    rebalancePlan,
    lastUpdatedIso: new Date().toISOString(),
    dataMode: meta.dataMode,
    dataSourceMode: meta.dataSourceMode,
    rpcLatencyMs: meta.rpcLatencyMs,
    citations: meta.citations,
  };
}

export function evaluatePolicies(
  holdings: TreasuryHolding[],
  totalValueUsd: number,
  stablecoinValueUsd: number,
  runwayMonths: number,
  policies: TreasuryPolicyConfig
): PolicyBreach[] {
  const breaches: PolicyBreach[] = [];

  if (runwayMonths < policies.minStablecoinRunwayMonths) {
    const targetUsdc = policies.monthlyBurnUsd * policies.minStablecoinRunwayMonths;
    const deficit = Math.max(0, round2(targetUsdc - stablecoinValueUsd));
    breaches.push({
      id: "runway-deficit",
      severity: runwayMonths < policies.minStablecoinRunwayMonths * 0.6 ? "CRITICAL" : "WARN",
      rule: "Minimum Stablecoin Runway",
      actual: `${runwayMonths.toFixed(1)} months ($${stablecoinValueUsd.toLocaleString("en-US")})`,
      target: `>= ${policies.minStablecoinRunwayMonths.toFixed(1)} months ($${targetUsdc.toLocaleString("en-US")})`,
      recommendation: `Convert ~$${deficit.toLocaleString("en-US")} of overweight non-stable holdings into USDC.`,
    });
  }

  for (const h of holdings) {
    if (!h.isStablecoin && h.sharePct > policies.maxSingleAssetPct) {
      const excessUsd = round2(
        ((h.sharePct - policies.maxSingleAssetPct) / 100) * totalValueUsd
      );
      breaches.push({
        id: `concentration-${h.symbol.toLowerCase()}`,
        severity: h.sharePct > policies.maxSingleAssetPct * 1.25 ? "CRITICAL" : "WARN",
        rule: `Single-Asset Concentration Cap (${h.symbol})`,
        actual: `${h.sharePct.toFixed(1)}% ($${h.valueUsd.toLocaleString("en-US")})`,
        target: `<= ${policies.maxSingleAssetPct.toFixed(1)}%`,
        recommendation: `Trim ~$${excessUsd.toLocaleString("en-US")} of ${h.symbol} to restore diversification.`,
      });
    }

    if (!h.isStablecoin && h.freezeAuthorityActive) {
      breaches.push({
        id: `freeze-${h.symbol.toLowerCase()}`,
        severity: "CRITICAL",
        rule: `Active Freeze Authority (${h.symbol})`,
        actual: "Issuer can freeze vault token account",
        target: "Freeze authority revoked",
        recommendation: `Avoid holding unrevoked freeze-authority assets (${h.symbol}) in DAO treasury.`,
      });
    } else if (!h.isStablecoin && h.mintAuthorityActive) {
      breaches.push({
        id: `mint-${h.symbol.toLowerCase()}`,
        severity: "WARN",
        rule: `Active Mint Authority (${h.symbol})`,
        actual: "Supply can be diluted by issuer",
        target: "Mint authority revoked",
        recommendation: `Cap ${h.symbol} exposure or verify institutional issuer governance.`,
      });
    }

    if (!h.isStablecoin && h.valueUsd > 0) {
      const liqRatio = h.poolTvlUsd / h.valueUsd;
      if (liqRatio < policies.minExitLiquidityRatio) {
        breaches.push({
          id: `liquidity-${h.symbol.toLowerCase()}`,
          severity: liqRatio < policies.minExitLiquidityRatio * 0.5 ? "CRITICAL" : "WARN",
          rule: `Minimum Exit Liquidity Depth (${h.symbol})`,
          actual: `${liqRatio.toFixed(1)}x Pool TVL (${h.exitImpactPct.toFixed(2)}% full-exit impact)`,
          target: `>= ${policies.minExitLiquidityRatio.toFixed(1)}x Pool TVL`,
          recommendation: `Split ${h.symbol} exits across TWAP clips or reduce treasury exposure.`,
        });
      }
    }
  }

  return breaches;
}

export function computeRebalancePlan(
  holdings: TreasuryHolding[],
  totalValueUsd: number,
  stablecoinValueUsd: number,
  policies: TreasuryPolicyConfig
): RebalanceAction[] {
  const actions: RebalanceAction[] = [];
  const targetUsdc = policies.monthlyBurnUsd * policies.minStablecoinRunwayMonths;
  let usdcShortfall = Math.max(0, targetUsdc - stablecoinValueUsd);

  const nonStables = holdings
    .filter((h) => !h.isStablecoin && h.valueUsd > 0)
    .sort((a, b) => b.sharePct - a.sharePct);

  for (const h of nonStables) {
    const capUsd = (policies.maxSingleAssetPct / 100) * totalValueUsd;
    const excessConcentration = Math.max(0, h.valueUsd - capUsd);
    let sellUsd = excessConcentration;

    if (usdcShortfall > 0 && sellUsd < usdcShortfall) {
      const room = Math.max(0, h.valueUsd * 0.5 - sellUsd);
      sellUsd += Math.min(usdcShortfall - sellUsd, room);
    }

    sellUsd = round2(sellUsd);
    if (sellUsd >= 500) {
      const halfPool = Math.max(h.poolTvlUsd / 2, 100);
      const impact = round2((sellUsd / (halfPool + sellUsd)) * 100);
      actions.push({
        id: `rebalance-${h.symbol.toLowerCase()}`,
        action: "SELL_TO_USDC",
        fromSymbol: h.symbol,
        toSymbol: "USDC",
        amountUsd: sellUsd,
        estimatedImpactPct: impact,
        reason:
          excessConcentration > 0
            ? `Reduce ${h.symbol} from ${h.sharePct.toFixed(1)}% below ${policies.maxSingleAssetPct}% cap & bolster USDC runway.`
            : `Replenish USDC runway toward ${policies.minStablecoinRunwayMonths} months.`,
      });
      usdcShortfall = Math.max(0, usdcShortfall - sellUsd);
    }
  }

  return actions;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
