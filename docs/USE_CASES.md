# SquadPilot — Real-World Use Cases

SquadPilot bridges **human treasury governance** and **autonomous AI agent operations** without ever holding custody of private keys or funds.

---

## 1. DAO Finance Steward: Monthly Runway & Concentration Monitoring
- **User:** DAO Treasury Lead / Finance Contributor (Standard or Expert Mode)
- **Trigger:** Token market drawdown or quarterly budget review.
- **Workflow:**
  1. Paste any Solana multisig/vault Base58 address (or click **Live Mainnet Vault**).
  2. Set **Monthly Expenses (USD)** and **Minimum Cash Reserve (Months)** in **Safety Rules** (`configure_treasury_policies`).
  3. Click **Quick Health Check** (`run_treasury_audit`) or ask the AI Assistant *"Is this wallet safe right now?"*.
- **Outcome:** Immediate `HEALTHY` / `Action Needed` assessment with exact USDC deficit and over-concentrated asset trim targets grounded in live Solana RPC + CoinGecko pricing.

## 2. Long-Tail SPL Token Risk & Exit Liquidity Audit
- **User:** DeFi Risk Analyst / Multisig Signer (Expert Mode)
- **Problem:** Spot value looks large on paper, but shallow DEX liquidity or active issuer Mint/Freeze authority exposes the DAO to rug or slippage losses.
- **Workflow:**
  1. Inspect **Vault composition & liquidity exit depth** table powered by CoinGecko Onchain `/pools` & `/info` APIs.
  2. Check **Pool TVL**, **Full-Exit Impact (%)**, **Top-10 Holder %**, **Freeze Active**, and **Mint Active** security flags.
  3. Inspect **Verified Data Citations** listing every CoinGecko & Solana RPC endpoint queried with UTC timestamps.
- **Outcome:** Flags unrevoked freeze authority (`CRITICAL`) and illiquid exits before signers approve any treasury move.

## 3. Automated Squads V4 Rebalance Batch Drafting + Jupiter V6 Quoting
- **User:** Squads V4 Multisig Proposer (Expert Mode)
- **Workflow:**
  1. Click **Fetch Jupiter Quotes** (`fetch_jupiter_rebalance_quotes`).
  2. Inspect executable Jupiter V6 route estimates (`estimatedUsdcOut`, `priceImpactPct`, route path) or transparent `x*y=k` fallback in sandbox mode.
  3. Click **Copy Squads V4 JSON** to export the unsigned `squads-v4-batch-proposal/1.0` payload for review in Squads, and optionally sign a **`0 SOL` Devnet Memo attestation** with Phantom or Solflare for verifiable audit history.
- **Outcome:** Cuts multisig proposal prep from manual spreadsheet + DEX tab switching to a single auditable JSON + Markdown packet.

## 4. Autonomous External Agent Co-Piloting (`Antigravity` / `Claude Code` / `Codex`)
- **User:** Engineering / Quant Ops Team
- **Workflow:**
  1. Connect an external CLI agent (`claude mcp add --transport http squadpilot http://localhost:3000/api/mcp`) or a WebMCP-enabled browser agent (`window.__SQUADPILOT_WEBMCP__`).
  2. As soon as the external agent calls `initialize`, `tools/list`, or `tools/call`, the browser right column **automatically switches to External Agent Live Feed** and highlights the corresponding left-side dashboard panel.
- **Outcome:** Full human visibility and real-time oversight over external autonomous agents acting on treasury analytics.

## 5. Enterprise Organization Deployment (Secret Handshake Gate + Privacy Shield)
- **User:** Security-Conscious Fund / Company deploying SquadPilot internally
- **Workflow:**
  1. Configure `MCP_SECRET_KEY` and `SQUADPILOT_REQUIRE_MCP_AUTH=true` (or click **Enable Secret Handshake Lock** in **Settings → Security & Privacy**).
  2. Distribute the `sqp_hs_...` handshake key only to authorized team browsers and internal CI/MCP agents (`x-squadpilot-handshake` or `Authorization: Bearer`).
  3. Enable **Privacy Shield** before screen-sharing calls to mask dollar totals and wallet addresses across cards, tables, and alerts.
- **Outcome:** Unauthorized external requests receive immediate `HTTP 401`, intrusion attempts stream visibly into the **External Agent Live Feed**, and zero API keys or session history touch persistent server storage.
