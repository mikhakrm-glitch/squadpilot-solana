import type { TreasurySnapshot } from "../types";
import type { JupiterRebalanceQuote } from "./jupiter";

export const SQUADS_V4_PROGRAM_ID = "SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf";
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

export interface SquadsV4InstructionItem {
  index: number;
  action: "SELL_TO_USDC" | "HOLD_RESERVE";
  fromSymbol: string;
  fromMint: string;
  toSymbol: string;
  toMint: string;
  amountUsd: number;
  estimatedUsdcOut: number;
  priceImpactPct: number;
  routeLabel: string;
  quoteSource: "jupiter-v6" | "amm-depth-model";
  reason: string;
}

export interface SquadsV4ProposalPayload {
  schema: "squads-v4-batch-proposal/1.0";
  programId: string;
  vaultAddress: string;
  vaultLabel: string;
  proposalTitle: string;
  createdAtIso: string;
  dataMode: TreasurySnapshot["dataMode"];
  summary: {
    totalValueUsd: number;
    stablecoinValueUsd: number;
    stablecoinRunwayMonths: number;
    breachCount: number;
    actionsCount: number;
    estimatedTotalUsdcOut: number;
  };
  instructions: SquadsV4InstructionItem[];
  attestationDigest: string;
}

function djb2Hex(input: string): string {
  let hash = 5381;
  for (let i = 0; i < input.length; i++) {
    hash = ((hash << 5) + hash) ^ input.charCodeAt(i);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export function buildSquadsV4ProposalJson(
  snapshot: TreasurySnapshot,
  jupiterQuotes: JupiterRebalanceQuote[] = [],
  proposalTitle?: string
): SquadsV4ProposalPayload {
  const title =
    proposalTitle && proposalTitle.trim()
      ? proposalTitle.trim()
      : `Squads Treasury Rebalance — ${snapshot.walletLabel}`;

  const quoteBySymbol = new Map<string, JupiterRebalanceQuote>();
  for (const q of jupiterQuotes) {
    quoteBySymbol.set(q.fromSymbol.toUpperCase(), q);
  }

  const holdingBySymbol = new Map(
    snapshot.holdings.map((h) => [h.symbol.toUpperCase(), h])
  );

  const instructions: SquadsV4InstructionItem[] = snapshot.rebalancePlan.map(
    (action, idx) => {
      const sym = action.fromSymbol.toUpperCase();
      const quote = quoteBySymbol.get(sym);
      const holding = holdingBySymbol.get(sym);

      const estimatedUsdcOut = quote
        ? quote.estimatedUsdcOut
        : Number((action.amountUsd * (1 - action.estimatedImpactPct / 100)).toFixed(2));

      return {
        index: idx + 1,
        action: action.action,
        fromSymbol: action.fromSymbol,
        fromMint: quote?.fromMint ?? holding?.mint ?? "UNKNOWN_MINT",
        toSymbol: action.toSymbol,
        toMint: USDC_MINT,
        amountUsd: action.amountUsd,
        estimatedUsdcOut,
        priceImpactPct: quote ? quote.priceImpactPct : action.estimatedImpactPct,
        routeLabel: quote ? quote.routeLabel : "AMM Depth Estimate",
        quoteSource: quote ? quote.quoteSource : "amm-depth-model",
        reason: action.reason,
      };
    }
  );

  const estimatedTotalUsdcOut = Number(
    instructions
      .filter((i) => i.action === "SELL_TO_USDC")
      .reduce((acc, i) => acc + i.estimatedUsdcOut, 0)
      .toFixed(2)
  );

  const digestSeed = `${snapshot.walletAddress}|${snapshot.totalValueUsd}|${instructions
    .map((i) => `${i.fromSymbol}:${i.amountUsd}:${i.estimatedUsdcOut}`)
    .join(",")}`;

  return {
    schema: "squads-v4-batch-proposal/1.0",
    programId: SQUADS_V4_PROGRAM_ID,
    vaultAddress: snapshot.walletAddress,
    vaultLabel: snapshot.walletLabel,
    proposalTitle: title,
    createdAtIso: snapshot.lastUpdatedIso,
    dataMode: snapshot.dataMode,
    summary: {
      totalValueUsd: snapshot.totalValueUsd,
      stablecoinValueUsd: snapshot.stablecoinValueUsd,
      stablecoinRunwayMonths: snapshot.stablecoinRunwayMonths,
      breachCount: snapshot.breaches.length,
      actionsCount: instructions.length,
      estimatedTotalUsdcOut,
    },
    instructions,
    attestationDigest: `sqp_${djb2Hex(digestSeed)}`,
  };
}

export function buildSquadsV4ProposalMarkdown(
  snapshot: TreasurySnapshot,
  jupiterQuotes: JupiterRebalanceQuote[] = [],
  proposalTitle?: string
): string {
  const payload = buildSquadsV4ProposalJson(snapshot, jupiterQuotes, proposalTitle);
  const lines = [
    `# ${payload.proposalTitle}`,
    `- Squads V4 Program: \`${payload.programId}\``,
    `- Vault: \`${payload.vaultAddress}\``,
    `- Total Value: $${payload.summary.totalValueUsd.toLocaleString("en-US")}`,
    `- Stablecoin Runway: ${payload.summary.stablecoinRunwayMonths.toFixed(1)} months`,
    `- Attestation Digest: \`${payload.attestationDigest}\``,
  ];

  if (payload.instructions.length === 0) {
    lines.push("- No rebalance actions required; all treasury policies pass.");
  } else {
    for (const item of payload.instructions) {
      lines.push(
        `- [#${item.index}] ${item.action} $${item.amountUsd.toLocaleString("en-US")} ${item.fromSymbol} -> ${item.toSymbol} | est. out $${item.estimatedUsdcOut.toLocaleString("en-US")} (${item.priceImpactPct}% impact via ${item.routeLabel}) | ${item.reason}`
      );
    }
  }

  return lines.join("\n");
}
