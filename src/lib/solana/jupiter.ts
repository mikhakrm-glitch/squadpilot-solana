import { SOL_MINT, USDC_MINT } from "./walletScanner";

export interface JupiterRebalanceQuote {
  fromSymbol: string;
  fromMint: string;
  amountUsd: number;
  estimatedUsdcOut: number;
  priceImpactPct: number;
  routeLabel: string;
  quoteSource: "jupiter-v6" | "amm-depth-model";
}

const KNOWN_DECIMALS: Record<string, number> = {
  [SOL_MINT]: 9,
  [USDC_MINT]: 6,
  JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN: 6,
  DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263: 5,
  HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3: 6,
};

/**
 * Queries Jupiter V6 (`lite-api.jup.ag/swap/v1/quote`) for live executable
 * Token -> USDC rebalance quotes with a transparent x*y=k fallback.
 */
export async function quoteRebalanceToUsdc(params: {
  fromSymbol: string;
  fromMint: string;
  amountUsd: number;
  priceUsd: number;
  poolTvlUsd: number;
  dataMode?: "phase1-structural-sandbox" | "live-solana-coingecko";
}): Promise<JupiterRebalanceQuote> {
  const { fromSymbol, fromMint, amountUsd, priceUsd, poolTvlUsd, dataMode } = params;
  if (fromMint === USDC_MINT || priceUsd <= 0 || amountUsd <= 0) {
    return {
      fromSymbol,
      fromMint,
      amountUsd,
      estimatedUsdcOut: amountUsd,
      priceImpactPct: 0,
      routeLabel: "Direct USDC",
      quoteSource: "jupiter-v6",
    };
  }

  const decimals = KNOWN_DECIMALS[fromMint] ?? 6;
  const tokenQty = amountUsd / priceUsd;
  const rawIn = Math.max(1, Math.round(tokenQty * Math.pow(10, decimals)));

  if (dataMode !== "phase1-structural-sandbox") {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4500);
      const url = `https://lite-api.jup.ag/swap/v1/quote?inputMint=${encodeURIComponent(
        fromMint
      )}&outputMint=${USDC_MINT}&amount=${rawIn}&slippageBps=100`;
      const res = await fetch(url, {
        headers: { Accept: "application/json" },
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (res.ok) {
        const q = (await res.json()) as {
          outAmount?: string;
          priceImpactPct?: string;
          routePlan?: Array<{ swapInfo?: { label?: string } }>;
        };
        if (q.outAmount) {
          const usdcOut = Math.round((Number(q.outAmount) / 1_000_000) * 100) / 100;
          const divergence = Math.abs(usdcOut - amountUsd) / amountUsd;
          if (divergence <= 0.35) {
            const impactPct =
              Math.round(Math.abs(parseFloat(q.priceImpactPct || "0")) * 10_000) / 100;
            const labels = (q.routePlan || [])
              .map((r) => r.swapInfo?.label)
              .filter(Boolean)
              .slice(0, 2)
              .join(" → ");
            return {
              fromSymbol,
              fromMint,
              amountUsd,
              estimatedUsdcOut: usdcOut,
              priceImpactPct: impactPct,
              routeLabel: labels || "Jupiter V6",
              quoteSource: "jupiter-v6",
            };
          }
        }
      }
    } catch {
      // transparent constant-product fallback below
    }
  }

  const halfPool = Math.max(poolTvlUsd / 2, 100);
  const impactPct = Math.round((amountUsd / (halfPool + amountUsd)) * 10_000) / 100;
  const usdcOut = Math.round(amountUsd * (1 - impactPct / 100) * 100) / 100;
  return {
    fromSymbol,
    fromMint,
    amountUsd,
    estimatedUsdcOut: usdcOut,
    priceImpactPct: impactPct,
    routeLabel: "x·y=k Reserve Model",
    quoteSource: "amm-depth-model",
  };
}
