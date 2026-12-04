import { NextResponse } from "next/server";
import { authorizeMcpRequest } from "@/lib/mcp/serverState";
import {
  checkRateLimit,
  extractClientIp,
  isSameOriginBrowserRequest,
  redactSecrets,
} from "@/lib/security/guard";
import { quoteRebalanceToUsdc } from "@/lib/solana/jupiter";
import type { TreasurySnapshot } from "@/lib/types";

interface QuoteActionInput {
  fromSymbol: string;
  fromMint: string;
  amountUsd: number;
  priceUsd: number;
  poolTvlUsd: number;
  dataMode?: "phase1-structural-sandbox" | "live-solana-coingecko";
}

export async function POST(request: Request) {
  if (!isSameOriginBrowserRequest(request)) {
    return NextResponse.json({ error: "Cross-site request blocked." }, { status: 403 });
  }

  const auth = authorizeMcpRequest(request, undefined, { recordBlockEvent: false });
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const rl = checkRateLimit(`rebalance-quotes:${extractClientIp(request)}`, 30, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: `Rate limit exceeded. Retry in ${rl.retryAfterSec}s.` },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
    );
  }

  try {
    const body = (await request.json()) as {
      actions?: QuoteActionInput[];
      snapshot?: TreasurySnapshot;
    };

    let actions: QuoteActionInput[] = body.actions || [];
    if (actions.length === 0 && body.snapshot) {
      const holdingsMap = new Map(
        body.snapshot.holdings.map((h) => [h.symbol.toUpperCase(), h])
      );
      actions = body.snapshot.rebalancePlan
        .filter((a) => a.action === "SELL_TO_USDC" && a.amountUsd > 0)
        .map((a) => {
          const h = holdingsMap.get(a.fromSymbol.toUpperCase());
          return {
            fromSymbol: a.fromSymbol,
            fromMint: h?.mint ?? "",
            amountUsd: a.amountUsd,
            priceUsd: h?.priceUsd ?? 1,
            poolTvlUsd: h?.poolTvlUsd ?? 100_000,
            dataMode: body.snapshot?.dataMode,
          };
        });
    }

    const sanitized = actions
      .slice(0, 6)
      .filter(
        (a) =>
          typeof a.fromSymbol === "string" &&
          Number.isFinite(a.amountUsd) &&
          a.amountUsd > 0 &&
          Number.isFinite(a.priceUsd) &&
          a.priceUsd > 0
      );

    const quotes = await Promise.all(sanitized.map((a) => quoteRebalanceToUsdc(a)));
    return NextResponse.json({ ok: true, quotes });
  } catch (err) {
    return NextResponse.json(
      { error: redactSecrets(err instanceof Error ? err.message : "Jupiter quote failed") },
      { status: 400 }
    );
  }
}
