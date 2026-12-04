# SquadPilot — Autonomous Solana DAO & Multisig Treasury Copilot

**SquadPilot** is a **non-custodial Solana DAO & multisig treasury copilot** built around **WebMCP 1.0 + Dual-Control AI Architecture**, grounded in real-time **Solana Mainnet RPC** balances, **CoinGecko Analyst / Onchain API** depth & token security telemetry, and **Jupiter V6** swap quoting for unsigned **Squads V4** batch rebalance proposals.

> Built as a 100% original project for **Solana Long Tail Hackathon — Track: AI Agents with CoinGecko Data**.

---

## Why SquadPilot Exists (Value & Core Capabilities)

Treasury managers and DAO signers rarely lose funds from lack of price charts — they get caught by **thin DEX exit liquidity**, **hidden token Mint/Freeze authorities**, **low USDC burn runway**, and **slow manual multisig coordination**.

SquadPilot turns any Solana wallet or Squads V4 vault into a **verifiable, agent-ready treasury workspace**:

1. **Dual-Experience UI (`Standard` + `Expert` Modes):**
   - **Standard Mode:** Plain-English health diagnostics (*Total Balance*, *Safe Cash (USDC)*, *Cash Runway*, *Overall Health*, *Things to Watch*, *Suggested Next Steps*) with 1-tap AI quick prompts.
   - **Expert Mode:** Full 7-column liquidity & holder security telemetry, unsigned `Squads V4` JSON batch proposal export, `Verified Data Citations`, *WebMCP 1.0 Inspector & Trace*, and live Solana Devnet Memo attestation (`0 SOL` transfer).
2. **Dual-Control AI Plane (WebMCP 1.0 + JSON-RPC 2.0 MCP):**
   - **Built-in BYOK AI Assistant:** Bring your own **Google Gemini API** (`v1beta/interactions`), **OpenRouter**, or **OpenAI-compatible** HTTPS key (held strictly in browser RAM — never persisted to disk).
   - **External Agent Live Feed:** When **Antigravity (Chrome WebMCP)**, **Claude Code**, or **Codex CLI** connects via `window.__SQUADPILOT_WEBMCP__`, `navigator.modelContext`, declarative `<form toolname="...">`, or `POST /api/mcp`, the right chatroom **auto-switches into a real-time External Agent Live Feed** while syncing and highlighting updated workspace panels on the left.
3. **100% Non-Custodial Security & Privacy by Design:**
   - **Zero fund-moving tools:** Runtime guards (`assertNonCustodialToolSpec`) forbid any withdrawal, transfer, key export, or swap-execution tool/parameter across both client WebMCP and server MCP.
   - **Enterprise Secret Handshake Gate:** Deploy in **Public Demo** mode or lock `POST /api/mcp`, `GET /api/mcp?sync=1`, `/api/treasury/*`, and `/api/agent/turn` behind a **constant-time verified `Secret Handshake Key`** (`MCP_SECRET_KEY` env or runtime UI lock) with live HTTP `401` intrusion alerts.
   - **Privacy Shield & Defense-in-Depth:** One-click USD/wallet masking, instant session wipe, strict HTTPS SSRF validation, same-origin CSRF guards, secret redaction, payload size caps, rate limiting, and security HTTP headers (`X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `nosniff`).

---

## Architecture Overview

```mermaid
flowchart LR
    U["Human Operator (Standard / Expert UI)"] --> BUS["WebMcpToolBus (9 Non-Custodial Tools)"]
    BYOK["BYOK AI Agent (/api/agent/turn)"] --> BUS
    EXT["External Agents (Antigravity / Claude Code / Codex)"] -->|"WebMCP 1.0 / HTTP MCP (/api/mcp)"| BUS
    EXT -->|"/api/mcp?sync=1 (1.5s Live Feed Sync)"| U
    BUS --> SCAN["Solana Mainnet RPC + CoinGecko Onchain API"]
    BUS --> JUP["Jupiter V6 Quote Engine + AMM Depth Model"]
    BUS --> SQ["Unsigned Squads V4 Batch Proposal JSON"]
    U -->|"Optional Human Wallet Click Only (0 SOL)"| DEV["Solana Devnet Memo Attestation"]
```

---

## Real-World Use Cases

For full step-by-step workflows and persona scenarios, see [`docs/USE_CASES.md`](docs/USE_CASES.md).

1. **DAO Runway & Burn Stress-Testing:** Compute exact stablecoin runway months against monthly operating burn and generate exact `SELL_TO_USDC` rebalance sizes (`run_treasury_audit`).
2. **Pre-Exit DEX Slippage & Rug-Risk Screening:** Check Pool TVL vs position size (`Full-Exit Impact %`), Mint/Freeze authorities, and Top-10 holder concentration from CoinGecko Onchain API before voting.
3. **Zero-Loop External CLI Copilot (`Claude Code` / `Codex`):** Connect local coding/finance agents over HTTP MCP (`POST /api/mcp`) and watch every tool execution stream live in the browser UI alongside synchronized policy highlights.
4. **Screen-Share Safe Executive Reviews:** Toggle **Privacy Shield** in **Settings** to mask exact dollar amounts and wallet strings while preserving percentage allocations and risk statuses.
5. **Organization-Gated Enterprise Deployment:** Set `MCP_SECRET_KEY` + `SQUADPILOT_REQUIRE_MCP_AUTH=true` so only authorized treasury signers and internal agents carrying the Secret Handshake Key can query endpoints.

---

## WebMCP 1.0 & HTTP MCP Tool Catalog (9 Tools)

All 9 tools are exposed identically across `/.well-known/webmcp.json`, `window.__SQUADPILOT_WEBMCP__`, `navigator.modelContext` / `document.modelContext`, declarative HTML forms (`set_treasury_wallet`, `configure_treasury_policies`), and `POST /api/mcp`:

| Tool | Read-Only | Purpose |
|---|---:|---|
| `run_treasury_audit` | `false` | 1-shot composite scan: loads wallet/preset, applies policies, audits breaches, drafts Squads memo |
| `set_treasury_wallet` | `false` | Loads Solana Base58 wallet or sandbox preset (`defi-dao`, `infra-multisig`) |
| `configure_treasury_policies` | `false` | Updates burn USD, min runway months, max single-asset %, and min liquidity ratio |
| `get_treasury_state` | `true` | Returns complete structured snapshot, holdings, citations, and breaches |
| `simulate_policy_check` | `true` | Evaluates active thresholds (`HEALTHY`, `WARN`, `CRITICAL_BREACH`) |
| `fetch_jupiter_rebalance_quotes` | `true` | Fetches Jupiter V6 quotes (with `x*y=k` fallback) & builds Squads V4 Batch JSON |
| `draft_rebalance_plan` | `true` | Synthesizes structured Squads proposal JSON + Markdown memo |
| `switch_workspace_view` | `false` | Switches UI tab (`overview`, `policies`, `webmcp_inspector`) |
| `clear_execution_log` | `false` | Clears live WebMCP invocation audit trace |

---

## Security & Privacy Controls

- **Non-Custodial Runtime Invariant (`src/lib/security/nonCustodial.ts`):** `assertNonCustodialToolSpec` blocks any tool or parameter referencing transfers, withdrawals, recipients, private keys, or swap execution at both WebMCP registration and server MCP dispatch.
- **Enterprise Secret Handshake (`src/lib/mcp/serverState.ts`, `src/lib/security/guard.ts`):** Constant-time SHA-256 + `crypto.timingSafeEqual` check across `Authorization: Bearer`, `x-squadpilot-handshake`, or `handshakeKey`; fails closed (`503`) if `SQUADPILOT_REQUIRE_MCP_AUTH=true` without a provisioned secret.
- **Input, Transport & Header Hardening (`next.config.ts`, `src/app/api/**`):**
  - `validateSafeExternalHttpsUrl`: enforces HTTPS-only custom AI endpoints and blocks RFC1918, loopback, and cloud metadata IPs (SSRF protection).
  - `requireStrictBrowserSameOrigin` / `isSameOriginBrowserRequest`: blocks cross-site CSRF (`403`).
  - `redactSecrets`: scrubs API key patterns from server error responses and audit summaries.
  - Security response headers: `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Permissions-Policy`.

---

## Local Quickstart

```bash
# 1. Install dependencies
npm install

# 2. Configure environment variables
cp .env.example .env.local
# Set COINGECKO_API_KEY (Pro Analyst or Demo) and optional SOLANA_RPC_URL
# Optionally set MCP_SECRET_KEY for enterprise locked deployment

# 3. Run unit tests, typecheck, and production build
npm test
npm run typecheck
npm run build

# 4. Start production server
npm run start
```

Open **`http://localhost:3000`** in Chrome/Edge:
- Click **Settings** (top-right gear icon) to switch **Light / Dark Mode**, enter your free **BYOK Gemini / OpenRouter API key**, toggle **Privacy Shield**, or enable the **MCP Access Gate (Secret Handshake Lock)**.

---

## Interface Screenshots

- **Standard Mode (Light Editorial):** [`docs/screenshots/shot_1_standard_light.png`](docs/screenshots/shot_1_standard_light.png)
- **Editorial Dark Mode + Formatted Agent Answer + Live Sync:** [`docs/screenshots/shot_4_chat_answer_dark.png`](docs/screenshots/shot_4_chat_answer_dark.png)
- **Expert Mode Full Telemetry & Solana Devnet Attestation:** [`docs/screenshots/shot_5_expert_dark_full.png`](docs/screenshots/shot_5_expert_dark_full.png)
- **Auto-Switch External Agent Live Feed (`HTTP MCP` + `WebMCP`):** [`docs/screenshots/shot_6_external_live_feed.png`](docs/screenshots/shot_6_external_live_feed.png)
- **Privacy Shield (`Mask USD & Wallet`):** [`docs/screenshots/shot_7_privacy_shield.png`](docs/screenshots/shot_7_privacy_shield.png)
- **Enterprise MCP Access Gate (`Secret Handshake Key`):** [`docs/screenshots/shot_8_enterprise_mcp_lock.png`](docs/screenshots/shot_8_enterprise_mcp_lock.png)
- **Live Intrusion Detection (`HTTP 401` Blocked Feed Alert):** [`docs/screenshots/shot_9_live_feed_intrusion_alert.png`](docs/screenshots/shot_9_live_feed_intrusion_alert.png)

---

## Attribution

- **Powered by [CoinGecko API](https://www.coingecko.com/en/api)** (Analyst Onchain API & Public Onchain endpoints for live Solana SPL pricing, pool TVL depth, and token holder/authority risk signals).
- Live SPL & native SOL vault balances via **Solana Mainnet RPC**; optional `0 SOL` audit attestations via **Solana Devnet Memo Program**.
