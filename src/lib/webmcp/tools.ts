import type { WebMcpToolSpec } from "../types";

export const SQUADPILOT_TOOL_SPECS: WebMcpToolSpec[] = [
  {
    name: "set_treasury_wallet",
    description:
      "Load a Solana DAO multisig or vault address (or select a preset ID: 'defi-dao' or 'infra-multisig') and recompute treasury valuation & policy status.",
    readOnlyHint: false,
    inputSchema: {
      type: "object",
      properties: {
        walletAddress: {
          type: "string",
          description:
            "Solana Base58 wallet/Squads vault address, or 'defi-dao' / 'infra-multisig' preset key.",
        },
      },
      required: ["walletAddress"],
    },
  },
  {
    name: "configure_treasury_policies",
    description:
      "Update DAO treasury risk thresholds (monthly burn USD, minimum stablecoin runway in months, max single-asset %, minimum pool exit liquidity ratio).",
    readOnlyHint: false,
    inputSchema: {
      type: "object",
      properties: {
        monthlyBurnUsd: {
          type: "number",
          description: "Monthly DAO operating burn in USD (e.g. 35000).",
          minimum: 1000,
          maximum: 5000000,
        },
        minStablecoinRunwayMonths: {
          type: "number",
          description: "Minimum required stablecoin runway in months (e.g. 6).",
          minimum: 1,
          maximum: 36,
        },
        maxSingleAssetPct: {
          type: "number",
          description: "Maximum allowed share of any single non-stablecoin asset in % (e.g. 35).",
          minimum: 5,
          maximum: 95,
        },
        minExitLiquidityRatio: {
          type: "number",
          description: "Minimum Pool TVL / Holding Value ratio required for safe exit (e.g. 8).",
          minimum: 1,
          maximum: 100,
        },
      },
    },
  },
  {
    name: "get_treasury_state",
    description:
      "Inspect the complete active Solana treasury snapshot, holdings breakdown, policy breaches, and recommended rebalance actions as structured JSON.",
    readOnlyHint: true,
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "simulate_policy_check",
    description:
      "Evaluate current treasury holdings against active policies and return a concise pass/breach audit summary with actionable targets.",
    readOnlyHint: true,
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "draft_rebalance_plan",
    description:
      "Generate a structured Squads multisig rebalance proposal memo (JSON + Markdown) based on current policy breaches and pool exit impact.",
    readOnlyHint: true,
    inputSchema: {
      type: "object",
      properties: {
        proposalTitle: {
          type: "string",
          description: "Optional title for the generated Squads multisig rebalance proposal.",
        },
      },
    },
  },
  {
    name: "switch_workspace_view",
    description:
      "Navigate the SquadPilot workspace UI to a specific view ('overview', 'policies', 'agent_console', or 'webmcp_inspector').",
    readOnlyHint: false,
    inputSchema: {
      type: "object",
      properties: {
        view: {
          type: "string",
          enum: ["overview", "policies", "agent_console", "webmcp_inspector"],
          description: "Target workspace tab/view to display.",
        },
      },
      required: ["view"],
    },
  },
  {
    name: "clear_execution_log",
    description: "Clear the live WebMCP tool invocation audit trail.",
    readOnlyHint: false,
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "run_treasury_audit",
    description:
      "1-shot composite macro tool: optionally loads a wallet/preset, updates policy thresholds, evaluates all policy breaches, and drafts a Squads rebalance memo in a single call (eliminates multi-turn agent loops).",
    readOnlyHint: false,
    inputSchema: {
      type: "object",
      properties: {
        walletAddress: {
          type: "string",
          description: "Optional Solana Base58 address or preset ('defi-dao' / 'infra-multisig').",
        },
        monthlyBurnUsd: { type: "number", minimum: 1000, maximum: 5000000 },
        minStablecoinRunwayMonths: { type: "number", minimum: 1, maximum: 36 },
        maxSingleAssetPct: { type: "number", minimum: 5, maximum: 95 },
        minExitLiquidityRatio: { type: "number", minimum: 1, maximum: 100 },
        proposalTitle: { type: "string", description: "Optional Squads rebalance proposal title." },
      },
    },
  },
  {
    name: "fetch_jupiter_rebalance_quotes",
    description:
      "Fetch live Jupiter V6 swap quotes (with AMM depth fallback) and build a Squads V4 Multisig Batch Proposal JSON for all SELL_TO_USDC rebalance actions.",
    readOnlyHint: true,
    inputSchema: {
      type: "object",
      properties: {
        proposalTitle: {
          type: "string",
          description: "Optional Squads V4 proposal title.",
        },
      },
    },
  },
];
