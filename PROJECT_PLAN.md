# SquadPilot — Project Plan (Solana Long Tail Hackathon · AI Agents Track)

> **Target Track:** `Long Tail: AI Agents with CoinGecko Data` (`$3,000 / $2,000 / $1,250 USDC` + 1-yr CoinGecko API Lite)  
> **Repository / Workspace:** `d:\miloop-agent-workspace\staging\squadpilot\` (100% separate original project from `TailGuard`)  
> **Core Thesis:** An autonomous **Solana DAO & Multisig Treasury Copilot** built **WebMCP-first** — where both external AI agents (Antigravity, Claude Code, Codex, WebMCP browsers) and built-in BYOK LLMs (Google Gemini API, OpenRouter, OpenAI-compatible) control the exact same structured WebMCP tool bus to monitor treasuries, enforce runway/concentration policies, and draft grounded rebalance proposals.

---

## Phased Execution Roadmap

### Phase 1 — Basic Architecture, Full WebMCP 1.0 Runtime & Dual-Control Plane *(CURRENT PHASE)*
**Goal:** Establish a clean Next.js 15 + TypeScript foundation with a **complete, non-half-baked WebMCP 1.0 implementation** and **two full AI control planes** sharing the exact same tool registry.
- **Deliverables:**
  1. **Clean App Scaffold (`staging/squadpilot/`):** Next.js 15 App Router, TypeScript strict mode, Tailwind v4 Swiss-Editorial dark UI, Vitest unit test suite.
  2. **Full WebMCP 1.0 Engine (`src/lib/webmcp/`):**
     - Imperative browser binding on `document.modelContext` and `navigator.modelContext` (`registerTool`, `unregisterTool`, `provideContext`, `clearContext`).
     - Declarative HTML `<form toolname="..." tooldescription="..." toolautosubmit="true">` with `SubmitEvent.agentInvoked` & `event.respondWith(...)` handling.
     - JSON Schema argument validation, live execution trace log (caller origin: `external-webmcp` | `byok-agent` | `mcp-http` | `human-ui`, latency ms, args, output), and `public/.well-known/webmcp.json`.
     - 7 stateful SquadPilot tools (`set_treasury_wallet`, `configure_treasury_policies`, `get_treasury_state`, `simulate_policy_check`, `draft_rebalance_plan`, `switch_workspace_view`, `clear_execution_log`).
  3. **Control Mode A — External Agent Bridge (`Antigravity / Claude Code / Codex / Chrome`):**
     - Standard HTTP JSON-RPC 2.0 **MCP Server** at `POST /api/mcp` (`initialize`, `tools/list`, `tools/call`) + copyable CLI/config snippets (`claude mcp add --transport http ...`).
     - Live **WebMCP Inspector** tab showing registered tools, schemas, declarative forms, and real-time invocation audit trail.
  4. **Control Mode B — Built-in BYOK Autonomous Agent (`Gemini API / OpenRouter / OpenAI-Compatible`):**
     - Server proxy `/api/agent/turn` supporting **Google Gemini Interactions API (`v1beta/interactions`)** AND **OpenRouter / OpenAI-compatible `/chat/completions`** (BYOK keys stay in browser memory/session only, never saved to disk or Git).
     - Multi-turn client-side agent loop that feeds WebMCP tool schemas to the LLM, executes returned `function_call` / `tool_calls` directly through the live browser WebMCP bus, and returns grounded results until completion.
  5. **Exit Gate:** `npm test` (Vitest WebMCP validation + MCP JSON-RPC + policy math PASS), `tsc --noEmit` 0 errors, `next build` clean, live browser verification of both control modes.

---

### Phase 2 — Live Solana Mainnet Treasury Scanner + CoinGecko Analyst API Intelligence *(NEXT — DO NOT START YET)*
- Wire live Solana RPC (`getBalance` + `getTokenAccountsByOwner`) to scan any Squads vault or Solana wallet address.
- Wire server-side **CoinGecko Analyst API** (`/simple/token_price/solana`, `/onchain/networks/solana/tokens/{mint}/pools`, `/tokens/{mint}/info`, `/ohlcv/hour`) to compute live USD valuation, **Stablecoin Runway (months)**, **Liquidity Exit Ratio** (holdings vs pool TVL), and **Top-10 / Authority Risk Flags**.
- Every number in agent outputs receives a verifiable CoinGecko endpoint + UTC timestamp citation.

---

### Phase 3 — Autonomous Policy Loop, Jupiter Rebalance Planner & Solana Devnet Execution *(FUTURE)*
- Add autonomous **Squads Multisig Proposal JSON/Markdown Generator** + Jupiter V6 rebalance quote builder.
- Add **Phantom/Solflare Solana Devnet Execution** (recording grounded treasury rebalance & policy audit memos on-chain with Solscan links).
- Add 1-click **"Run Autonomous Treasury Audit"** mission flow showing multi-step WebMCP choreography.

---

### Phase 4 — Polish, Dedicated AI Agents Demo Video, Deploy & Superteam Submission *(FUTURE)*
- Push to new public GitHub repo (`squadpilot-solana`), deploy to Vercel, verify production WebMCP + MCP + BYOK endpoints.
- Record dedicated `<= 3`-minute interactive 1080p demo video + `gemini-3.8-flash-tts` voiceover + W3C SVG thumbnail.
- Submit to `https://superteam.fun/earn/listing/long-tail-ai-agents-with-coingecko-data` (`0` credits, before `2026-12-16 06:59 WIB`).
