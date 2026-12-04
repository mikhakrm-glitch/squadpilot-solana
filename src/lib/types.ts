export type WorkspaceView = "overview" | "policies" | "agent_console" | "webmcp_inspector";

export type ToolCallerOrigin =
  | "external-webmcp"
  | "byok-agent"
  | "mcp-http"
  | "human-ui"
  | "declarative-form";

export type CoinGeckoMode = "coingecko-pro" | "coingecko-demo" | "geckoterminal-public";

export interface TreasuryHolding {
  symbol: string;
  mint: string;
  balanceUi: number;
  priceUsd: number;
  valueUsd: number;
  sharePct: number;
  isStablecoin: boolean;
  poolTvlUsd: number;
  exitImpactPct: number;
  topPoolAddress?: string | null;
  topPoolDex?: string | null;
  mintAuthorityActive?: boolean | null;
  freezeAuthorityActive?: boolean | null;
  top10HolderPct?: number | null;
}

export interface TreasuryPolicyConfig {
  monthlyBurnUsd: number;
  minStablecoinRunwayMonths: number;
  maxSingleAssetPct: number;
  minExitLiquidityRatio: number; // poolTvlUsd / holdingValueUsd
}

export interface PolicyBreach {
  id: string;
  severity: "CRITICAL" | "WARN";
  rule: string;
  actual: string;
  target: string;
  recommendation: string;
}

export interface RebalanceAction {
  id: string;
  action: "SELL_TO_USDC" | "HOLD_RESERVE";
  fromSymbol: string;
  toSymbol: string;
  amountUsd: number;
  reason: string;
  estimatedImpactPct: number;
}

export interface DataCitation {
  provider: "CoinGecko Onchain API" | "Solana Mainnet RPC";
  endpoint: string;
  fetchedAtIso: string;
  detail: string;
}

export interface TreasurySnapshot {
  walletAddress: string;
  walletLabel: string;
  totalValueUsd: number;
  stablecoinValueUsd: number;
  stablecoinRunwayMonths: number;
  holdings: TreasuryHolding[];
  policies: TreasuryPolicyConfig;
  breaches: PolicyBreach[];
  rebalancePlan: RebalanceAction[];
  lastUpdatedIso: string;
  dataMode: "phase1-structural-sandbox" | "live-solana-coingecko";
  dataSourceMode?: CoinGeckoMode;
  rpcLatencyMs?: number;
  citations?: DataCitation[];
}

export interface WebMcpJsonSchema {
  type: "object";
  properties: Record<
    string,
    {
      type: "string" | "number" | "boolean" | "object" | "array";
      description?: string;
      enum?: string[];
      minimum?: number;
      maximum?: number;
    }
  >;
  required?: string[];
}

export interface WebMcpToolSpec {
  name: string;
  description: string;
  readOnlyHint?: boolean;
  inputSchema: WebMcpJsonSchema;
}

export interface WebMcpRegisteredTool extends WebMcpToolSpec {
  execute: (args: Record<string, unknown>, origin?: ToolCallerOrigin) => Promise<unknown>;
}

export interface WebMcpTraceEntry {
  id: string;
  timestampIso: string;
  toolName: string;
  origin: ToolCallerOrigin;
  args: Record<string, unknown>;
  ok: boolean;
  durationMs: number;
  resultPreview: string;
}

export type ByokProvider = "gemini" | "openrouter" | "openai-compatible";

export interface AgentMessage {
  id: string;
  role: "user" | "assistant" | "tool";
  content: string;
  toolName?: string;
  toolArgs?: Record<string, unknown>;
  timestampIso: string;
}

export interface ExternalMcpEvent {
  id: string;
  timestampIso: string;
  method: string;
  toolName: string;
  argsSummary: string;
  ok: boolean;
  durationMs: number;
  resultSummary: string;
}
