import { NextResponse } from "next/server";
import { authorizeMcpRequest } from "@/lib/mcp/serverState";
import {
  checkRateLimit,
  extractClientIp,
  isSameOriginBrowserRequest,
  redactSecrets,
} from "@/lib/security/guard";
import { DEFAULT_POLICIES } from "@/lib/treasury/engine";
import { scanAndBuildLiveSnapshot } from "@/lib/treasury/liveScanner";
import type { TreasuryPolicyConfig } from "@/lib/types";

export async function POST(request: Request) {
  if (!isSameOriginBrowserRequest(request)) {
    return NextResponse.json({ error: "Cross-site request blocked." }, { status: 403 });
  }

  const auth = authorizeMcpRequest(request, undefined, { recordBlockEvent: false });
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const rl = checkRateLimit(`treasury-scan:${extractClientIp(request)}`, 25, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: `Rate limit exceeded. Retry in ${rl.retryAfterSec}s.` },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
    );
  }

  try {
    const body = (await request.json()) as {
      walletAddress?: string;
      policies?: Partial<TreasuryPolicyConfig>;
    };
    const walletAddress = (body.walletAddress || "").trim();
    if (!walletAddress) {
      return NextResponse.json({ error: "walletAddress is required" }, { status: 400 });
    }
    const mergedPolicies: TreasuryPolicyConfig = {
      ...DEFAULT_POLICIES,
      ...(body.policies || {}),
    };
    const snapshot = await scanAndBuildLiveSnapshot(walletAddress, mergedPolicies);
    return NextResponse.json({ ok: true, snapshot });
  } catch (err) {
    return NextResponse.json(
      { error: redactSecrets(err instanceof Error ? err.message : "Live treasury scan failed") },
      { status: 400 }
    );
  }
}
