import {
  buildSnapshotFromHoldings,
  buildTreasurySnapshot,
  DEFAULT_POLICIES,
  DEMO_DAO_PRESETS,
} from "../treasury/engine";
import { quoteRebalanceToUsdc, type JupiterRebalanceQuote } from "../solana/jupiter";
import {
  buildSquadsV4ProposalJson,
  buildSquadsV4ProposalMarkdown,
} from "../solana/squadsProposal";
import {
  assertNonCustodialToolSpec,
} from "../security/nonCustodial";
import {
  checkRateLimit,
  extractClientIp,
  generateHandshakeKey,
  redactSecrets,
  sanitizeUntrustedText,
  verifySecretConstantTime,
} from "../security/guard";
import { scanAndBuildLiveSnapshot } from "../treasury/liveScanner";
import type {
  ExternalMcpEvent,
  TreasuryPolicyConfig,
  TreasurySnapshot,
  WorkspaceView,
} from "../types";
import { validateToolArgs } from "../webmcp/engine";
import { SQUADPILOT_TOOL_SPECS } from "../webmcp/tools";

export interface McpAccessStatus {
  mode: "public-demo" | "enterprise-restricted";
  locked: boolean;
  envEnforced: boolean;
  misconfiguredFailClosed: boolean;
}

interface ServerSessionState {
  version: number;
  walletAddress: string;
  policies: TreasuryPolicyConfig;
  activeView: WorkspaceView;
  lastProposalMemo: string | null;
  cachedSnapshot: TreasurySnapshot | null;
  lastJupiterQuotes: JupiterRebalanceQuote[];
  lastExternalActivityIso: string | null;
  lastBlockLogMs: number;
  recentEvents: ExternalMcpEvent[];
  runtimeHandshakeKey: string | null;
}

const state: ServerSessionState = {
  version: 1,
  walletAddress: DEMO_DAO_PRESETS[0].walletAddress,
  policies: { ...DEFAULT_POLICIES },
  activeView: "overview",
  lastProposalMemo: null,
  cachedSnapshot: null,
  lastJupiterQuotes: [],
  lastExternalActivityIso: null,
  lastBlockLogMs: 0,
  recentEvents: [],
  runtimeHandshakeKey: null,
};

function getEnvHandshakeSecret(): string {
  return (process.env.MCP_SECRET_KEY || process.env.MCP_AUTH_TOKEN || "").trim();
}

export function getMcpAccessStatus(): McpAccessStatus {
  const envSecret = getEnvHandshakeSecret();
  const requireAuthFlag = process.env.SQUADPILOT_REQUIRE_MCP_AUTH === "true";
  const activeSecret = envSecret || state.runtimeHandshakeKey || "";
  const misconfiguredFailClosed = requireAuthFlag && !activeSecret;
  const locked = Boolean(activeSecret) || misconfiguredFailClosed;
  return {
    mode: locked ? "enterprise-restricted" : "public-demo",
    locked,
    envEnforced: Boolean(envSecret) || requireAuthFlag,
    misconfiguredFailClosed,
  };
}

export function extractHandshakeFromRequest(
  request: Request,
  bodyParams?: Record<string, unknown>
): string {
  const hdr = (request.headers.get("x-squadpilot-handshake") || "").trim();
  if (hdr) return hdr;
  const auth = (request.headers.get("authorization") || "").trim();
  if (auth.toLowerCase().startsWith("bearer ")) {
    return auth.slice(7).trim();
  }
  if (bodyParams && typeof bodyParams.handshakeKey === "string") {
    return bodyParams.handshakeKey.trim();
  }
  return "";
}

export function authorizeMcpRequest(
  request: Request,
  bodyParams?: Record<string, unknown>,
  options?: { recordBlockEvent?: boolean }
):
  | { ok: true; mode: "public-demo" | "enterprise-restricted" }
  | { ok: false; status: 401 | 429 | 503; error: string } {
  const status = getMcpAccessStatus();
  if (status.misconfiguredFailClosed) {
    return {
      ok: false,
      status: 503,
      error: "Server misconfigured: SQUADPILOT_REQUIRE_MCP_AUTH=true requires MCP_SECRET_KEY.",
    };
  }
  const activeSecret = getEnvHandshakeSecret() || state.runtimeHandshakeKey || "";
  if (!activeSecret) {
    return { ok: true, mode: "public-demo" };
  }

  const candidate = extractHandshakeFromRequest(request, bodyParams);
  if (verifySecretConstantTime(candidate, activeSecret)) {
    return { ok: true, mode: "enterprise-restricted" };
  }

  const globalFailLimit = checkRateLimit("global-mcp-auth-fail", 20, 60_000);
  if (!globalFailLimit.allowed) {
    return {
      ok: false,
      status: 429,
      error: `Too many invalid authentication attempts. Retry in ${globalFailLimit.retryAfterSec}s.`,
    };
  }

  if (options?.recordBlockEvent !== false) {
    const now = Date.now();
    if (now - state.lastBlockLogMs >= 5000) {
      state.lastBlockLogMs = now;
      const ip = extractClientIp(request);
      pushServerEvent({
        id: `mcp-blk-${now}-${Math.random().toString(36).slice(2, 7)}`,
        timestampIso: new Date(now).toISOString(),
        method: "security/block",
        toolName: "unauthorized_access_blocked",
        argsSummary: sanitizeUntrustedText(`ip=${ip}`, 64),
        ok: false,
        durationMs: 1,
        resultSummary:
          "Blocked external MCP call: invalid or missing Secret Handshake Key (HTTP 401).",
      });
    }
  }

  return {
    ok: false,
    status: 401,
    error:
      "Unauthorized: valid Secret Handshake Key required (Authorization: Bearer <key> or x-squadpilot-handshake).",
  };
}

export function configureRuntimeMcpAccess(params: {
  enable: boolean;
  currentKey?: string;
  newKey?: string;
}):
  | { ok: true; status: McpAccessStatus; handshakeKey?: string }
  | { ok: false; statusCode: number; error: string } {
  const envSecret = getEnvHandshakeSecret();
  if (envSecret || process.env.SQUADPILOT_REQUIRE_MCP_AUTH === "true") {
    return {
      ok: false,
      statusCode: 403,
      error: "Access policy is enforced via server environment variables and cannot be changed in UI.",
    };
  }

  if (state.runtimeHandshakeKey) {
    const providedCurrent = (params.currentKey || "").trim();
    if (!verifySecretConstantTime(providedCurrent, state.runtimeHandshakeKey)) {
      return {
        ok: false,
        statusCode: 401,
        error: "Valid active Secret Handshake Key is required to unlock or rotate access.",
      };
    }
  }

  if (!params.enable) {
    state.runtimeHandshakeKey = null;
    pushServerEvent({
      id: `mcp-sec-${Date.now()}`,
      timestampIso: new Date().toISOString(),
      method: "security/policy",
      toolName: "mcp_public_demo_enabled",
      argsSummary: "{}",
      ok: true,
      durationMs: 1,
      resultSummary: "Operator switched MCP gate back to Public Demo mode.",
    });
    return { ok: true, status: getMcpAccessStatus() };
  }

  const candidateNew = (params.newKey || "").trim();
  if (candidateNew && candidateNew.length < 12) {
    return {
      ok: false,
      statusCode: 400,
      error: "Custom Secret Handshake Key must be at least 12 characters long.",
    };
  }

  const finalKey = candidateNew || generateHandshakeKey();
  state.runtimeHandshakeKey = finalKey;
  pushServerEvent({
    id: `mcp-sec-${Date.now()}`,
    timestampIso: new Date().toISOString(),
    method: "security/policy",
    toolName: "mcp_enterprise_lock_enabled",
    argsSummary: "{}",
    ok: true,
    durationMs: 1,
    resultSummary: "Enterprise Secret Handshake Lock enabled: external MCP & treasury APIs now require key.",
  });
  return { ok: true, status: getMcpAccessStatus(), handshakeKey: finalKey };
}

function pushServerEvent(event: ExternalMcpEvent) {
  state.lastExternalActivityIso = event.timestampIso;
  state.recentEvents = [event, ...state.recentEvents].slice(0, 30);
  state.version++;
}

export function recordServerMcpLifecycleEvent(
  method: "initialize" | "tools/list",
  detail: string
) {
  pushServerEvent({
    id: `mcp-ev-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestampIso: new Date().toISOString(),
    method,
    toolName: method,
    argsSummary: "{}",
    ok: true,
    durationMs: 1,
    resultSummary: detail,
  });
}

export function getServerSyncPayload() {
  return {
    version: state.version,
    walletAddress: state.walletAddress,
    policies: state.policies,
    activeView: state.activeView,
    lastProposalMemo: state.lastProposalMemo,
    snapshot: state.cachedSnapshot,
    jupiterQuotes: state.lastJupiterQuotes,
    lastExternalActivityIso: state.lastExternalActivityIso,
    recentEvents: state.recentEvents,
  };
}

const BASE58_MINT_OR_WALLET = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function resolvePresetWallet(
  input: string
): { ok: true; address: string } | { ok: false; error: string } {
  const raw = input.trim();
  if (raw.toLowerCase() === "defi-dao") return { ok: true, address: DEMO_DAO_PRESETS[0].walletAddress };
  if (raw.toLowerCase() === "infra-multisig") return { ok: true, address: DEMO_DAO_PRESETS[1].walletAddress };
  if (DEMO_DAO_PRESETS.some((p) => p.walletAddress === raw)) return { ok: true, address: raw };
  if (!BASE58_MINT_OR_WALLET.test(raw)) {
    return {
      ok: false,
      error: "Invalid Solana wallet address. Provide a Base58 address (32-44 chars), 'defi-dao', or 'infra-multisig'.",
    };
  }
  return { ok: true, address: raw };
}

export function getServerSnapshot(): TreasurySnapshot {
  if (state.cachedSnapshot && state.cachedSnapshot.walletAddress === state.walletAddress) {
    return buildSnapshotFromHoldings(
      state.cachedSnapshot.walletAddress,
      state.cachedSnapshot.walletLabel,
      state.cachedSnapshot.holdings,
      state.policies,
      {
        dataMode: state.cachedSnapshot.dataMode,
        dataSourceMode: state.cachedSnapshot.dataSourceMode,
        rpcLatencyMs: state.cachedSnapshot.rpcLatencyMs,
        citations: state.cachedSnapshot.citations,
      }
    );
  }
  return buildTreasurySnapshot(state.walletAddress, state.policies);
}

export async function executeServerMcpTool(
  name: string,
  rawArgs: Record<string, unknown>
): Promise<{ ok: true; data: unknown } | { ok: false; error: string }> {
  const t0 = Date.now();
  const res = await runServerMcpToolInner(name, rawArgs);
  const durationMs = Math.max(1, Date.now() - t0);
  const argsJson = redactSecrets(JSON.stringify(rawArgs || {}));
  const argsSummary = sanitizeUntrustedText(argsJson, 120);
  let resultSummary = "";
  if (res.ok) {
    const rawOut = redactSecrets(JSON.stringify(res.data));
    resultSummary = sanitizeUntrustedText(rawOut, 160);
  } else {
    resultSummary = sanitizeUntrustedText(redactSecrets(res.error), 160);
  }
  pushServerEvent({
    id: `mcp-ev-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestampIso: new Date().toISOString(),
    method: "tools/call",
    toolName: name,
    argsSummary,
    ok: res.ok,
    durationMs,
    resultSummary,
  });
  return res;
}

async function runServerMcpToolInner(
  name: string,
  rawArgs: Record<string, unknown>
): Promise<{ ok: true; data: unknown } | { ok: false; error: string }> {
  const custodialCheck = assertNonCustodialToolSpec(name, Object.keys(rawArgs || {}));
  if (!custodialCheck.ok) {
    return { ok: false, error: custodialCheck.error };
  }
  const spec = SQUADPILOT_TOOL_SPECS.find((t) => t.name === name);
  if (!spec) {
    return { ok: false, error: `Unknown MCP tool: ${name}` };
  }
  const validated = validateToolArgs(spec.inputSchema, rawArgs || {});
  if (!validated.ok) {
    return { ok: false, error: validated.error };
  }
  const args = validated.cleanArgs;

  switch (name) {
    case "set_treasury_wallet": {
      const resolved = resolvePresetWallet(String(args.walletAddress));
      if (!resolved.ok) return { ok: false, error: resolved.error };
      state.walletAddress = resolved.address;
      state.lastJupiterQuotes = [];
      try {
        state.cachedSnapshot = await scanAndBuildLiveSnapshot(resolved.address, state.policies);
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : "Live scan failed" };
      }
      return { ok: true, data: state.cachedSnapshot };
    }
    case "configure_treasury_policies": {
      if (typeof args.monthlyBurnUsd === "number") state.policies.monthlyBurnUsd = args.monthlyBurnUsd;
      if (typeof args.minStablecoinRunwayMonths === "number") {
        state.policies.minStablecoinRunwayMonths = args.minStablecoinRunwayMonths;
      }
      if (typeof args.maxSingleAssetPct === "number") {
        state.policies.maxSingleAssetPct = args.maxSingleAssetPct;
      }
      if (typeof args.minExitLiquidityRatio === "number") {
        state.policies.minExitLiquidityRatio = args.minExitLiquidityRatio;
      }
      state.cachedSnapshot = getServerSnapshot();
      return { ok: true, data: state.cachedSnapshot };
    }
    case "get_treasury_state": {
      return { ok: true, data: getServerSnapshot() };
    }
    case "simulate_policy_check": {
      const snap = getServerSnapshot();
      return {
        ok: true,
        data: {
          walletAddress: snap.walletAddress,
          totalValueUsd: snap.totalValueUsd,
          stablecoinRunwayMonths: snap.stablecoinRunwayMonths,
          breachCount: snap.breaches.length,
          status: snap.breaches.some((b) => b.severity === "CRITICAL")
            ? "CRITICAL_BREACH"
            : snap.breaches.length > 0
              ? "WARN"
              : "HEALTHY",
          breaches: snap.breaches,
        },
      };
    }
    case "draft_rebalance_plan": {
      const snap = getServerSnapshot();
      const title =
        typeof args.proposalTitle === "string" && args.proposalTitle.trim()
          ? args.proposalTitle.trim()
          : `Squads Treasury Rebalance — ${snap.walletLabel}`;
      return {
        ok: true,
        data: {
          proposalTitle: title,
          walletAddress: snap.walletAddress,
          actionsCount: snap.rebalancePlan.length,
          actions: snap.rebalancePlan,
          markdownMemo: [
            `# ${title}`,
            `- Vault: \`${snap.walletAddress}\``,
            `- Total Value: $${snap.totalValueUsd.toLocaleString("en-US")}`,
            `- Stablecoin Runway: ${snap.stablecoinRunwayMonths.toFixed(1)} mo`,
            ...snap.rebalancePlan.map(
              (a) =>
                `- **${a.action}** $${a.amountUsd.toLocaleString("en-US")} ${a.fromSymbol} -> ${a.toSymbol} (est. impact ${a.estimatedImpactPct}%) — ${a.reason}`
            ),
          ].join("\n"),
        },
      };
    }
    case "switch_workspace_view": {
      state.activeView = String(args.view) as WorkspaceView;
      return { ok: true, data: { activeView: state.activeView } };
    }
    case "clear_execution_log": {
      state.recentEvents = [];
      return { ok: true, data: { cleared: true, scope: "server-mcp" } };
    }
    case "run_treasury_audit": {
      if (typeof args.walletAddress === "string" && args.walletAddress.trim()) {
        const resolved = resolvePresetWallet(args.walletAddress);
        if (!resolved.ok) return { ok: false, error: resolved.error };
        state.walletAddress = resolved.address;
      }
      if (typeof args.monthlyBurnUsd === "number") state.policies.monthlyBurnUsd = args.monthlyBurnUsd;
      if (typeof args.minStablecoinRunwayMonths === "number") {
        state.policies.minStablecoinRunwayMonths = args.minStablecoinRunwayMonths;
      }
      if (typeof args.maxSingleAssetPct === "number") {
        state.policies.maxSingleAssetPct = args.maxSingleAssetPct;
      }
      if (typeof args.minExitLiquidityRatio === "number") {
        state.policies.minExitLiquidityRatio = args.minExitLiquidityRatio;
      }
      let snap: TreasurySnapshot;
      try {
        snap = await scanAndBuildLiveSnapshot(state.walletAddress, state.policies);
        state.cachedSnapshot = snap;
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : "Live scan failed" };
      }
      const title =
        typeof args.proposalTitle === "string" && args.proposalTitle.trim()
          ? args.proposalTitle.trim()
          : `Squads Treasury Rebalance — ${snap.walletLabel}`;
      const memo = [
        `# ${title}`,
        `- Vault: \`${snap.walletAddress}\``,
        `- Total Value: $${snap.totalValueUsd.toLocaleString("en-US")}`,
        `- Stablecoin Runway: ${snap.stablecoinRunwayMonths.toFixed(1)} months`,
        ...(snap.rebalancePlan.length > 0
          ? snap.rebalancePlan.map(
              (a) =>
                `- **${a.action}** $${a.amountUsd.toLocaleString("en-US")} ${a.fromSymbol} -> ${a.toSymbol} (est. impact ${a.estimatedImpactPct}%) — ${a.reason}`
            )
          : ["- No rebalance actions required; all treasury policies pass."]),
      ].join("\n");
      state.lastProposalMemo = memo;
      return {
        ok: true,
        data: {
          walletAddress: snap.walletAddress,
          walletLabel: snap.walletLabel,
          totalValueUsd: snap.totalValueUsd,
          stablecoinRunwayMonths: snap.stablecoinRunwayMonths,
          breachCount: snap.breaches.length,
          breaches: snap.breaches,
          rebalancePlan: snap.rebalancePlan,
          markdownMemo: memo,
        },
      };
    }
    case "fetch_jupiter_rebalance_quotes": {
      const snap = getServerSnapshot();
      const holdingsMap = new Map(
        snap.holdings.map((h) => [h.symbol.toUpperCase(), h])
      );
      const sellActions = snap.rebalancePlan.filter(
        (a) => a.action === "SELL_TO_USDC" && a.amountUsd > 0
      );
      const quotes = await Promise.all(
        sellActions.map((act) => {
          const holding = holdingsMap.get(act.fromSymbol.toUpperCase());
          return quoteRebalanceToUsdc({
            fromSymbol: act.fromSymbol,
            fromMint: holding?.mint ?? "",
            amountUsd: act.amountUsd,
            priceUsd: holding?.priceUsd ?? 1,
            poolTvlUsd: holding?.poolTvlUsd ?? 100000,
            dataMode: snap.dataMode,
          });
        })
      );
      const title =
        typeof args.proposalTitle === "string" && args.proposalTitle.trim()
          ? args.proposalTitle.trim()
          : undefined;
      const squadsProposal = buildSquadsV4ProposalJson(snap, quotes, title);
      state.lastJupiterQuotes = quotes;
      state.lastProposalMemo = buildSquadsV4ProposalMarkdown(snap, quotes, title);
      return {
        ok: true,
        data: {
          quotesCount: quotes.length,
          quotes,
          squadsProposal,
        },
      };
    }
    default:
      return { ok: false, error: `Unhandled MCP tool: ${name}` };
  }
}
