import { describe, expect, it } from "vitest";
import {
  authorizeMcpRequest,
  configureRuntimeMcpAccess,
  executeServerMcpTool,
  getServerSyncPayload,
} from "../mcp/serverState";
import {
  checkRateLimit,
  maskWalletAddress,
  redactSecrets,
  requireStrictBrowserSameOrigin,
  sanitizeUntrustedText,
  validateSafeExternalHttpsUrl,
  verifySecretConstantTime,
} from "../security/guard";
import { quoteRebalanceToUsdc } from "../solana/jupiter";
import {
  buildSquadsV4ProposalJson,
  SQUADS_V4_PROGRAM_ID,
} from "../solana/squadsProposal";
import { buildSnapshotFromHoldings, DEFAULT_POLICIES } from "../treasury/engine";
import type { WebMcpTraceEntry } from "../types";
import { validateToolArgs, WebMcpToolBus } from "./engine";
import { SQUADPILOT_TOOL_SPECS } from "./tools";
import webmcpManifest from "../../../public/.well-known/webmcp.json";
import { assertNonCustodialToolSpec } from "../security/nonCustodial";

describe("SquadPilot Phase 1 — Full WebMCP 1.0 & Dual-Control Foundation", () => {
  it("validates JSON Schema parameters strictly (required, enum, min/max)", () => {
    const viewSpec = SQUADPILOT_TOOL_SPECS.find((t) => t.name === "switch_workspace_view")!;
    expect(validateToolArgs(viewSpec.inputSchema, {}).ok).toBe(false);
    expect(validateToolArgs(viewSpec.inputSchema, { view: "invalid_tab" }).ok).toBe(false);
    expect(validateToolArgs(viewSpec.inputSchema, { view: "webmcp_inspector" })).toEqual({
      ok: true,
      cleanArgs: { view: "webmcp_inspector" },
    });

    const polSpec = SQUADPILOT_TOOL_SPECS.find((t) => t.name === "configure_treasury_policies")!;
    expect(validateToolArgs(polSpec.inputSchema, { maxSingleAssetPct: 120 }).ok).toBe(false);
    expect(validateToolArgs(polSpec.inputSchema, { maxSingleAssetPct: "" }).ok).toBe(false);
    expect(validateToolArgs(polSpec.inputSchema, { maxSingleAssetPct: true }).ok).toBe(false);
    expect(validateToolArgs(polSpec.inputSchema, ["not-an-object"]).ok).toBe(false);
    expect(validateToolArgs(polSpec.inputSchema, { maxSingleAssetPct: "30" })).toEqual({
      ok: true,
      cleanArgs: { maxSingleAssetPct: 30 },
    });
  });

  it("registers tools to WebMcpToolBus and logs execution trace with caller origin", async () => {
    const bus = new WebMcpToolBus();
    const traces: WebMcpTraceEntry[] = [];
    const viewSpec = SQUADPILOT_TOOL_SPECS.find((t) => t.name === "switch_workspace_view")!;

    bus.registerAll(
      [
        {
          ...viewSpec,
          execute: async (args) => ({ activeView: args.view }),
        },
      ],
      (entry) => traces.push(entry)
    );

    const out = await bus.invoke(
      "switch_workspace_view",
      { view: "policies" },
      "byok-agent",
      (entry) => traces.push(entry)
    );

    expect(out).toEqual({ activeView: "policies" });
    expect(traces).toHaveLength(1);
    expect(traces[0].origin).toBe("byok-agent");
    expect(traces[0].ok).toBe(true);
    expect(traces[0].toolName).toBe("switch_workspace_view");
  });

  it("executes HTTP MCP server tools cleanly across wallet presets and policy checks", async () => {
    const loadRes = await executeServerMcpTool("set_treasury_wallet", { walletAddress: "defi-dao" });
    expect(loadRes.ok).toBe(true);

    const checkRes = await executeServerMcpTool("simulate_policy_check", {});
    expect(checkRes.ok).toBe(true);
    if (checkRes.ok) {
      const data = checkRes.data as { status: string; breachCount: number };
      expect(data.breachCount).toBeGreaterThan(0);
      expect(["CRITICAL_BREACH", "WARN"]).toContain(data.status);
    }

    const draftRes = await executeServerMcpTool("draft_rebalance_plan", {
      proposalTitle: "Test Squads Rebalance",
    });
    expect(draftRes.ok).toBe(true);
    if (draftRes.ok) {
      const data = draftRes.data as { proposalTitle: string; markdownMemo: string };
      expect(data.proposalTitle).toBe("Test Squads Rebalance");
      expect(data.markdownMemo).toContain("SELL");
    }
  });

  it("rejects malformed Solana Base58 wallet addresses cleanly", async () => {
    const bad = await executeServerMcpTool("set_treasury_wallet", { walletAddress: "abc" });
    expect(bad.ok).toBe(false);
  });

  it("executes 1-shot composite run_treasury_audit macro tool in a single call", async () => {
    const res = await executeServerMcpTool("run_treasury_audit", {
      walletAddress: "infra-multisig",
      maxSingleAssetPct: 20,
      proposalTitle: "1-Shot Infra Rebalance",
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      const d = res.data as { breachCount: number; markdownMemo: string };
      expect(d.breachCount).toBeGreaterThan(0);
      expect(d.markdownMemo).toContain("1-Shot Infra Rebalance");
      expect(d.markdownMemo).toContain("SELL_TO_USDC");
    }
  });

  it("flags active Freeze Authority on non-stablecoin treasury holdings as CRITICAL", () => {
    const snap = buildSnapshotFromHoldings(
      "vines1vzrYbzLMRdu58ou5XTby4qAqVRLmqo36NKPTg",
      "Test Live Vault",
      [
        {
          symbol: "USDC",
          mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
          balanceUi: 250_000,
          priceUsd: 1,
          isStablecoin: true,
          poolTvlUsd: 50_000_000,
        },
        {
          symbol: "RISKY",
          mint: "RiskyMint1111111111111111111111111111111111",
          balanceUi: 10_000,
          priceUsd: 2,
          isStablecoin: false,
          poolTvlUsd: 1_000_000,
          freezeAuthorityActive: true,
        },
      ],
      DEFAULT_POLICIES,
      { dataMode: "live-solana-coingecko", dataSourceMode: "coingecko-pro" }
    );
    expect(snap.breaches.some((b) => b.id === "freeze-risky" && b.severity === "CRITICAL")).toBe(true);
  });

  it("builds Squads V4 Multisig Batch Proposal JSON & computes AMM fallback quotes", async () => {
    expect(SQUADPILOT_TOOL_SPECS.some((t) => t.name === "fetch_jupiter_rebalance_quotes")).toBe(true);

    const quote = await quoteRebalanceToUsdc({
      fromSymbol: "MOCK",
      fromMint: "INVALID_MINT_FOR_FALLBACK",
      amountUsd: 25_000,
      priceUsd: 2,
      poolTvlUsd: 500_000,
    });
    expect(quote.quoteSource).toBe("amm-depth-model");
    expect(quote.estimatedUsdcOut).toBeGreaterThan(20_000);
    expect(quote.priceImpactPct).toBeGreaterThan(0);

    const snap = buildSnapshotFromHoldings(
      "vines1vzrYbzLMRdu58ou5XTby4qAqVRLmqo36NKPTg",
      "Squads V4 Test Vault",
      [
        {
          symbol: "USDC",
          mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
          balanceUi: 20_000,
          priceUsd: 1,
          isStablecoin: true,
          poolTvlUsd: 50_000_000,
        },
        {
          symbol: "MOCK",
          mint: "INVALID_MINT_FOR_FALLBACK",
          balanceUi: 100_000,
          priceUsd: 2,
          isStablecoin: false,
          poolTvlUsd: 500_000,
        },
      ],
      DEFAULT_POLICIES,
      { dataMode: "phase1-structural-sandbox" }
    );
    const proposal = buildSquadsV4ProposalJson(snap, [quote], "Phase 3 Batch Rebalance");
    expect(proposal.schema).toBe("squads-v4-batch-proposal/1.0");
    expect(proposal.programId).toBe(SQUADS_V4_PROGRAM_ID);
    expect(proposal.proposalTitle).toBe("Phase 3 Batch Rebalance");
    expect(proposal.attestationDigest).toMatch(/^sqp_[0-9a-f]{8}$/);
    expect(proposal.instructions.length).toBeGreaterThan(0);
    expect(proposal.summary.estimatedTotalUsdcOut).toBeGreaterThan(0);
  });

  it("records external MCP tool activity events & increments sync version for live UI feed", async () => {
    const before = getServerSyncPayload().version;
    const res = await executeServerMcpTool("simulate_policy_check", {});
    expect(res.ok).toBe(true);
    const after = getServerSyncPayload();
    expect(after.version).toBe(before + 1);
    expect(after.recentEvents[0]?.toolName).toBe("simulate_policy_check");
    expect(after.recentEvents[0]?.ok).toBe(true);
  });

  it("enforces SSRF protection, secret redaction, metadata sanitization, and rate limiting", () => {
    expect(validateSafeExternalHttpsUrl("http://127.0.0.1:8080/v1").ok).toBe(false);
    expect(validateSafeExternalHttpsUrl("https://169.254.169.254/latest").ok).toBe(false);
    expect(validateSafeExternalHttpsUrl("https://192.168.1.10/v1").ok).toBe(false);
    expect(validateSafeExternalHttpsUrl("https://user:pass@api.openai.com/v1").ok).toBe(false);
    expect(validateSafeExternalHttpsUrl("https://api.openai.com/v1").ok).toBe(true);

    const leaked = "Error with key AIzaSyFAKE1234567890ABCDEFGHIJ and Bearer sk-testsecret1234567890";
    const cleaned = redactSecrets(leaked);
    expect(cleaned).not.toContain("AIzaSyFAKE1234567890ABCDEFGHIJ");
    expect(cleaned).not.toContain("sk-testsecret1234567890");
    expect(cleaned).toContain("[REDACTED_GEMINI_KEY]");

    expect(sanitizeUntrustedText("<script>alert(1)</script>\n\rSOL\t", 20)).toBe("scriptalert(1)/sc...");
    expect(maskWalletAddress("vines1vzrYbzLMRdu58ou5XTby4qAqVRLmqo36NKPTg")).toBe("vine••••KPTg");

    const key = `test-rl-${Date.now()}`;
    expect(checkRateLimit(key, 2, 10_000).allowed).toBe(true);
    expect(checkRateLimit(key, 2, 10_000).allowed).toBe(true);
    expect(checkRateLimit(key, 2, 10_000).allowed).toBe(false);
  });

  it("enforces Secret Handshake Access Gate (blocks 401 unauthorized & protects against unauthenticated unlock)", () => {
    expect(verifySecretConstantTime("sqp_hs_secret_1234", "sqp_hs_secret_1234")).toBe(true);
    expect(verifySecretConstantTime("wrong", "sqp_hs_secret_1234")).toBe(false);

    const lockRes = configureRuntimeMcpAccess({
      enable: true,
      newKey: "corp-handshake-2026",
    });
    expect(lockRes.ok).toBe(true);

    // Unauthenticated MCP request must fail with 401
    const unauthReq = new Request("http://localhost:3000/api/mcp", { method: "POST" });
    const blocked = authorizeMcpRequest(unauthReq);
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.status).toBe(401);

    // Request with valid x-squadpilot-handshake must succeed
    const goodReq = new Request("http://localhost:3000/api/mcp", {
      method: "POST",
      headers: { "x-squadpilot-handshake": "corp-handshake-2026" },
    });
    expect(authorizeMcpRequest(goodReq).ok).toBe(true);

    // Unauthorized attempt to disable lock must fail
    const badDisable = configureRuntimeMcpAccess({ enable: false, currentKey: "attacker" });
    expect(badDisable.ok).toBe(false);

    // Authorized disable restores public-demo cleanly for remaining tests
    const goodDisable = configureRuntimeMcpAccess({
      enable: false,
      currentKey: "corp-handshake-2026",
    });
    expect(goodDisable.ok).toBe(true);

    // Headerless non-browser POST to /api/mcp/access must fail strict same-origin guard
    const headerlessReq = new Request("http://localhost:3000/api/mcp/access", {
      method: "POST",
      headers: { host: "localhost:3000" },
    });
    expect(requireStrictBrowserSameOrigin(headerlessReq)).toBe(false);

    const sameOriginReq = new Request("http://localhost:3000/api/mcp/access", {
      method: "POST",
      headers: {
        host: "localhost:3000",
        origin: "http://localhost:3000",
        "sec-fetch-site": "same-origin",
      },
    });
    expect(requireStrictBrowserSameOrigin(sameOriginReq)).toBe(true);
  });

  it("enforces strictly non-custodial tool invariant (zero transfer/withdraw/key params)", async () => {
    for (const spec of SQUADPILOT_TOOL_SPECS) {
      const check = assertNonCustodialToolSpec(
        spec.name,
        Object.keys(spec.inputSchema.properties || {})
      );
      expect(check.ok).toBe(true);
    }
    for (const tool of webmcpManifest.tools) {
      const check = assertNonCustodialToolSpec(
        tool.name,
        Object.keys((tool.inputSchema as { properties?: Record<string, unknown> }).properties || {})
      );
      expect(check.ok).toBe(true);
    }

    for (const badName of ["withdraw_funds", "transfer_sol", "send_token", "execute_swap"]) {
      expect(assertNonCustodialToolSpec(badName, []).ok).toBe(false);
      const mcpBlocked = await executeServerMcpTool(badName, {});
      expect(mcpBlocked.ok).toBe(false);
    }
    expect(assertNonCustodialToolSpec("draft_rebalance_plan", ["recipient"]).ok).toBe(false);
    expect(assertNonCustodialToolSpec("draft_rebalance_plan", ["privateKey"]).ok).toBe(false);
  });
});
