"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Bot,
  CheckCircle2,
  Copy,
  Cpu,
  Eye,
  EyeOff,
  KeyRound,
  Layers,
  Moon,
  Play,
  Send,
  Settings,
  ShieldCheck,
  Sliders,
  Sparkles,
  Sun,
  Terminal,
  Trash2,
  Wallet,
  X,
  Zap,
} from "lucide-react";
import { DevnetTreasuryCommit } from "@/components/DevnetTreasuryCommit";
import { FormattedAgentText } from "@/components/FormattedAgentText";
import { resolvePresetWallet } from "@/lib/mcp/serverState";
import { maskUsdInText, maskWalletAddress } from "@/lib/security/nonCustodial";
import type { JupiterRebalanceQuote } from "@/lib/solana/jupiter";
import {
  buildSquadsV4ProposalJson,
  buildSquadsV4ProposalMarkdown,
} from "@/lib/solana/squadsProposal";
import {
  buildSnapshotFromHoldings,
  buildTreasurySnapshot,
  DEFAULT_POLICIES,
  DEMO_DAO_PRESETS,
} from "@/lib/treasury/engine";
import type {
  AgentMessage,
  ByokProvider,
  ExternalMcpEvent,
  TreasuryPolicyConfig,
  TreasurySnapshot,
  WebMcpRegisteredTool,
  WebMcpTraceEntry,
  WorkspaceView,
} from "@/lib/types";
import { WebMcpToolBus } from "@/lib/webmcp/engine";
import { SQUADPILOT_TOOL_SPECS } from "@/lib/webmcp/tools";

type AgentSubmitEvent = React.FormEvent<HTMLFormElement> & {
  nativeEvent: SubmitEvent & {
    agentInvoked?: boolean;
    respondWith?: (p: Promise<unknown>) => void;
  };
};

const HOLDING_COLORS = ["#1C7C63", "#16332B", "#D49A2A", "#C2412D", "#2C6B74"];
const STANDARD_DEFAULT_GOAL =
  "Check if this wallet's cash reserve and token spread are healthy, and suggest simple swap steps.";
const EXPERT_DEFAULT_GOAL =
  "Audit the active Solana DAO treasury against policy, tighten maxSingleAssetPct to 30%, and draft a Squads rebalance plan.";

function describeToolThinking(toolName: string): string {
  switch (toolName) {
    case "set_treasury_wallet":
      return "Scanning Solana wallet balances...";
    case "run_treasury_audit":
      return "Auditing treasury reserves & safety rules...";
    case "get_treasury_state":
      return "Reading live token holdings...";
    case "simulate_policy_check":
      return "Checking cash runway & token concentration...";
    case "configure_treasury_policies":
      return "Updating safety rules on workspace...";
    case "fetch_jupiter_rebalance_quotes":
      return "Fetching live swap estimates...";
    case "draft_rebalance_plan":
      return "Preparing rebalance steps...";
    case "switch_workspace_view":
      return "Switching workspace view...";
    default:
      return "Analyzing treasury data...";
  }
}
const LIVE_SOLANA_SHOWCASE_WALLET = "vines1vzrYbzLMRdu58ou5XTby4qAqVRLmqo36NKPTg";

export function SquadPilotWorkspace() {
  const [darkMode, setDarkMode] = useState(false);
  const [walletAddress, setWalletAddress] = useState(DEMO_DAO_PRESETS[0].walletAddress);
  const [walletInput, setWalletInput] = useState(DEMO_DAO_PRESETS[0].walletAddress);
  const [policies, setPolicies] = useState<TreasuryPolicyConfig>({ ...DEFAULT_POLICIES });
  const [policyDraft, setPolicyDraft] = useState<TreasuryPolicyConfig>({ ...DEFAULT_POLICIES });
  const [liveSnapshot, setLiveSnapshot] = useState<TreasurySnapshot | null>(null);
  const [scanningLive, setScanningLive] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [activeView, setActiveView] = useState<WorkspaceView>("overview");
  const [traceLog, setTraceLog] = useState<WebMcpTraceEntry[]>([]);
  const [webMcpBindings, setWebMcpBindings] = useState<string[]>([]);
  const [webMcpMode, setWebMcpMode] = useState<"native" | "polyfill">("polyfill");
  const [proposalMemo, setProposalMemo] = useState<string | null>(null);
  const [jupiterQuotes, setJupiterQuotes] = useState<JupiterRebalanceQuote[]>([]);
  const [quotingJupiter, setQuotingJupiter] = useState(false);
  const [copiedSquadsJson, setCopiedSquadsJson] = useState(false);
  const [policyCheckNote, setPolicyCheckNote] = useState<string | null>(null);
  const [copiedCmd, setCopiedCmd] = useState(false);
  const lastServerVersionRef = useRef<number>(1);

  const [controlTab, setControlTab] = useState<"byok" | "external">("byok");
  const [uiMode, setUiMode] = useState<"standard" | "expert">("standard");

  // BYOK Agent State (strictly in browser memory)
  const [provider, setProvider] = useState<ByokProvider>("gemini");
  const [apiKey, setApiKey] = useState("");
  const [modelName, setModelName] = useState("gemini-3.5-flash-lite");
  const [customBaseUrl, setCustomBaseUrl] = useState("https://api.openai.com/v1");
  const [goalInput, setGoalInput] = useState(
    "Check if this wallet's cash reserve and token spread are healthy, and suggest simple swap steps."
  );
  const [agentRunning, setAgentRunning] = useState(false);
  const [agentThinkingLabel, setAgentThinkingLabel] = useState("Thinking · Reading request...");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [privacyMode, setPrivacyMode] = useState(false);
  const [sessionWiped, setSessionWiped] = useState(false);
  const [mcpAccessMode, setMcpAccessMode] = useState<"public-demo" | "enterprise-restricted">(
    "public-demo"
  );
  const [mcpEnvEnforced, setMcpEnvEnforced] = useState(false);
  const [mcpHandshakeKey, setMcpHandshakeKey] = useState("");
  const [mcpSyncBlocked, setMcpSyncBlocked] = useState(false);
  const [mcpAccessMsg, setMcpAccessMsg] = useState<string | null>(null);
  const [mcpAccessErr, setMcpAccessErr] = useState<string | null>(null);
  const [copiedHandshake, setCopiedHandshake] = useState(false);
  const mcpHandshakeRef = useRef("");
  mcpHandshakeRef.current = mcpHandshakeKey;
  const [agentHighlightSection, setAgentHighlightSection] = useState<
    "wallet" | "kpis" | "breaches" | "rebalance" | "policies" | null
  >(null);
  const [externalFeedOpen, setExternalFeedOpen] = useState(false);
  const [externalEvents, setExternalEvents] = useState<
    Array<{
      id: string;
      timestampIso: string;
      sourceLabel: string;
      toolName: string;
      argsSummary: string;
      ok: boolean;
      durationMs: number;
      resultSummary: string;
    }>
  >([]);
  const seenExternalIdsRef = useRef<Set<string>>(new Set());
  const [agentError, setAgentError] = useState<string | null>(null);
  const [messages, setMessages] = useState<AgentMessage[]>([]);

  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const walletSectionRef = useRef<HTMLElement | null>(null);
  const kpiSectionRef = useRef<HTMLDivElement | null>(null);
  const breachesSectionRef = useRef<HTMLDivElement | null>(null);
  const rebalanceSectionRef = useRef<HTMLDivElement | null>(null);
  const policiesSectionRef = useRef<HTMLDivElement | null>(null);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Sync light/dark theme class on <html> and UI mode preference
  useEffect(() => {
    try {
      const saved = localStorage.getItem("squadpilot_theme");
      if (saved === "dark") {
        setDarkMode(true);
        document.documentElement.classList.add("dark");
      }
      const savedUiMode = localStorage.getItem("squadpilot_ui_mode");
      if (savedUiMode === "expert") {
        setUiMode("expert");
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const switchUiMode = (mode: "standard" | "expert") => {
    setUiMode(mode);
    if (mode === "standard") {
      setControlTab("byok");
      if (activeView === "webmcp_inspector") {
        setActiveView("overview");
      }
      if (goalInput === EXPERT_DEFAULT_GOAL) {
        setGoalInput(STANDARD_DEFAULT_GOAL);
      }
    } else if (goalInput === STANDARD_DEFAULT_GOAL) {
      setGoalInput(EXPERT_DEFAULT_GOAL);
    }
    try {
      localStorage.setItem("squadpilot_ui_mode", mode);
    } catch {
      // ignore
    }
  };

  const applyTheme = (nextDark: boolean) => {
    setDarkMode(nextDark);
    document.documentElement.classList.toggle("dark", nextDark);
    document.documentElement.style.colorScheme = nextDark ? "dark" : "light";
    try {
      localStorage.setItem("squadpilot_theme", nextDark ? "dark" : "light");
    } catch {
      // ignore
    }
  };

  const applyPrivacyMode = (nextPrivacy: boolean) => {
    setPrivacyMode(nextPrivacy);
    try {
      localStorage.setItem("squadpilot_privacy_mode", nextPrivacy ? "1" : "0");
    } catch {
      // ignore
    }
  };

  const wipeSessionData = () => {
    setApiKey("");
    setMessages([]);
    setAgentError(null);
    setTraceLog([]);
    setExternalEvents([]);
    seenExternalIdsRef.current.clear();
    setExternalFeedOpen(false);
    setControlTab("byok");
    setProposalMemo(null);
    setPolicyCheckNote(null);
    setJupiterQuotes([]);
    setMcpHandshakeKey("");
    setMcpAccessMsg(null);
    setMcpAccessErr(null);
    try {
      localStorage.removeItem("squadpilot_theme");
      localStorage.removeItem("squadpilot_ui_mode");
      localStorage.removeItem("squadpilot_privacy_mode");
    } catch {
      // ignore
    }
    setSessionWiped(true);
    setTimeout(() => setSessionWiped(false), 2200);
  };

  const formatUsd = (amount: number): string =>
    privacyMode ? "$••••••" : `$${amount.toLocaleString("en-US")}`;

  const formatUsdText = (text: string): string =>
    privacyMode ? maskUsdInText(text) : text;

  const getMcpAuthHeaders = useCallback((): Record<string, string> => {
    const key = mcpHandshakeRef.current.trim();
    return key ? { "x-squadpilot-handshake": key } : {};
  }, []);

  const refreshMcpAccessStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/mcp/access", {
        headers: getMcpAuthHeaders(),
      });
      if (!res.ok) return;
      const data = (await res.json()) as {
        mode?: "public-demo" | "enterprise-restricted";
        envEnforced?: boolean;
        callerAuthorized?: boolean;
      };
      if (data.mode) setMcpAccessMode(data.mode);
      setMcpEnvEnforced(Boolean(data.envEnforced));
      setMcpSyncBlocked(Boolean(data.mode === "enterprise-restricted" && !data.callerAuthorized));
    } catch {
      // ignore transient offline checks
    }
  }, [getMcpAuthHeaders]);

  const handleToggleMcpLock = async (enable: boolean) => {
    setMcpAccessMsg(null);
    setMcpAccessErr(null);
    const trimmed = mcpHandshakeKey.trim();
    try {
      const res = await fetch("/api/mcp/access", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          enable
            ? { enable: true, newKey: trimmed || undefined }
            : { enable: false, currentKey: trimmed }
        ),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        status?: { mode: "public-demo" | "enterprise-restricted"; envEnforced: boolean };
        handshakeKey?: string;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        setMcpAccessErr(data.error || "Failed to update MCP access policy.");
        return;
      }
      if (data.status) {
        setMcpAccessMode(data.status.mode);
        setMcpEnvEnforced(data.status.envEnforced);
      }
      if (enable && data.handshakeKey) {
        setMcpHandshakeKey(data.handshakeKey);
        setMcpSyncBlocked(false);
        setMcpAccessMsg(
          "Enterprise Secret Handshake Lock enabled. Unauthorized agents now receive HTTP 401."
        );
      } else if (!enable) {
        setMcpSyncBlocked(false);
        setMcpAccessMsg("Switched back to Public Demo access.");
      }
    } catch (err) {
      setMcpAccessErr(err instanceof Error ? err.message : "Failed to update MCP lock.");
    }
  };

  useEffect(() => {
    try {
      const savedPrivacy = localStorage.getItem("squadpilot_privacy_mode");
      if (savedPrivacy === "1") setPrivacyMode(true);
    } catch {
      // ignore
    }
    void refreshMcpAccessStatus();
  }, [refreshMcpAccessStatus]);

  useEffect(() => {
    if (!settingsOpen) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") setSettingsOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [settingsOpen]);

  const busRef = useRef<WebMcpToolBus | null>(null);
  if (!busRef.current) busRef.current = new WebMcpToolBus();

  const snapshot = useMemo(() => {
    if (liveSnapshot && liveSnapshot.walletAddress === walletAddress) {
      return buildSnapshotFromHoldings(
        liveSnapshot.walletAddress,
        liveSnapshot.walletLabel,
        liveSnapshot.holdings,
        policies,
        {
          dataMode: liveSnapshot.dataMode,
          dataSourceMode: liveSnapshot.dataSourceMode,
          rpcLatencyMs: liveSnapshot.rpcLatencyMs,
          citations: liveSnapshot.citations,
        }
      );
    }
    return buildTreasurySnapshot(walletAddress, policies);
  }, [liveSnapshot, walletAddress, policies]);

  const squadsProposal = useMemo(
    () => buildSquadsV4ProposalJson(snapshot, jupiterQuotes),
    [snapshot, jupiterQuotes]
  );

  const displayWalletLabel = privacyMode
    ? `${snapshot.walletLabel.split("(")[0].trim()} (${maskWalletAddress(snapshot.walletAddress)})`
    : snapshot.walletLabel;

  const fetchOrBuildWallet = useCallback(
    async (rawWallet: string, pols: TreasuryPolicyConfig): Promise<TreasurySnapshot> => {
      const resolved = resolvePresetWallet(rawWallet);
      if (!resolved.ok) throw new Error(resolved.error);
      const addr = resolved.address;
      const isSandbox = DEMO_DAO_PRESETS.some((p) => p.walletAddress === addr);
      if (isSandbox) {
        setLiveSnapshot(null);
        setScanError(null);
        setWalletAddress(addr);
        setWalletInput(addr);
        return buildTreasurySnapshot(addr, pols);
      }

      setScanningLive(true);
      setScanError(null);
      try {
        const res = await fetch("/api/treasury/scan", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...getMcpAuthHeaders(),
          },
          body: JSON.stringify({ walletAddress: addr, policies: pols }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Live Solana scan failed");
        const snap = data.snapshot as TreasurySnapshot;
        setLiveSnapshot(snap);
        setWalletAddress(addr);
        setWalletInput(addr);
        return snap;
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Live Solana scan failed";
        setScanError(msg);
        throw new Error(msg);
      } finally {
        setScanningLive(false);
      }
    },
    []
  );

  const stateRef = useRef({ walletAddress, policies, snapshot, activeView });
  stateRef.current = { walletAddress, policies, snapshot, activeView };

  const triggerLeftSync = useCallback(
    (
      section: "wallet" | "kpis" | "breaches" | "rebalance" | "policies",
      targetView?: WorkspaceView
    ) => {
      if (targetView) {
        setActiveView((cur) => {
          if (targetView === "webmcp_inspector" && uiMode === "standard") return cur;
          return targetView;
        });
      }
      setAgentHighlightSection(section);
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = setTimeout(() => {
        setAgentHighlightSection(null);
      }, 4500);

      requestAnimationFrame(() => {
        const refMap = {
          wallet: walletSectionRef.current,
          kpis: kpiSectionRef.current,
          breaches: breachesSectionRef.current,
          rebalance: rebalanceSectionRef.current,
          policies: policiesSectionRef.current,
        };
        refMap[section]?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      });
    },
    [uiMode]
  );

  const appendTrace = useCallback(
    (entry: WebMcpTraceEntry) => {
      setTraceLog((prev) => [entry, ...prev].slice(0, 60));
      if (entry.origin === "external-webmcp" || entry.origin === "declarative-form") {
        setExternalFeedOpen(true);
        if (!seenExternalIdsRef.current.has(entry.id)) {
          seenExternalIdsRef.current.add(entry.id);
          const argsStr = JSON.stringify(entry.args || {});
          setExternalEvents((prev) =>
            [
              {
                id: entry.id,
                timestampIso: entry.timestampIso,
                sourceLabel:
                  entry.origin === "declarative-form"
                    ? "Declarative WebMCP"
                    : "Browser WebMCP",
                toolName: entry.toolName,
                argsSummary: argsStr.length > 120 ? `${argsStr.slice(0, 117)}...` : argsStr,
                ok: entry.ok,
                durationMs: entry.durationMs,
                resultSummary: entry.resultPreview,
              },
              ...prev,
            ].slice(0, 40)
          );
        }
      }
      if (entry.origin !== "human-ui" && entry.ok) {
        switch (entry.toolName) {
          case "set_treasury_wallet":
            setJupiterQuotes([]);
            triggerLeftSync("wallet", "overview");
            break;
          case "configure_treasury_policies":
            triggerLeftSync("policies", "policies");
            break;
          case "run_treasury_audit":
          case "get_treasury_state":
          case "simulate_policy_check":
            triggerLeftSync("breaches", "overview");
            break;
          case "fetch_jupiter_rebalance_quotes":
          case "draft_rebalance_plan":
            triggerLeftSync("rebalance", "overview");
            break;
          case "http_mcp_sync":
            triggerLeftSync("kpis");
            break;
          default:
            break;
        }
      }
    },
    [triggerLeftSync]
  );

  useEffect(() => {
    const el = chatScrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages.length, agentRunning, agentThinkingLabel]);

  const buildTools = useCallback((): WebMcpRegisteredTool[] => {
    const specMap = new Map(SQUADPILOT_TOOL_SPECS.map((s) => [s.name, s]));
    const spec = (name: string) => specMap.get(name)!;

    return [
      {
        ...spec("set_treasury_wallet"),
        execute: async (args) => {
          return fetchOrBuildWallet(String(args.walletAddress), stateRef.current.policies);
        },
      },
      {
        ...spec("configure_treasury_policies"),
        execute: async (args) => {
          const nextPol: TreasuryPolicyConfig = {
            monthlyBurnUsd:
              typeof args.monthlyBurnUsd === "number"
                ? args.monthlyBurnUsd
                : stateRef.current.policies.monthlyBurnUsd,
            minStablecoinRunwayMonths:
              typeof args.minStablecoinRunwayMonths === "number"
                ? args.minStablecoinRunwayMonths
                : stateRef.current.policies.minStablecoinRunwayMonths,
            maxSingleAssetPct:
              typeof args.maxSingleAssetPct === "number"
                ? args.maxSingleAssetPct
                : stateRef.current.policies.maxSingleAssetPct,
            minExitLiquidityRatio:
              typeof args.minExitLiquidityRatio === "number"
                ? args.minExitLiquidityRatio
                : stateRef.current.policies.minExitLiquidityRatio,
          };
          setPolicies(nextPol);
          setPolicyDraft(nextPol);
          const cur = stateRef.current.snapshot;
          return buildSnapshotFromHoldings(
            cur.walletAddress,
            cur.walletLabel,
            cur.holdings,
            nextPol,
            {
              dataMode: cur.dataMode,
              dataSourceMode: cur.dataSourceMode,
              rpcLatencyMs: cur.rpcLatencyMs,
              citations: cur.citations,
            }
          );
        },
      },
      {
        ...spec("get_treasury_state"),
        execute: async () => stateRef.current.snapshot,
      },
      {
        ...spec("simulate_policy_check"),
        execute: async () => {
          const s = stateRef.current.snapshot;
          const status = s.breaches.some((b) => b.severity === "CRITICAL")
            ? "CRITICAL_BREACH"
            : s.breaches.length > 0
              ? "WARN"
              : "HEALTHY";
          setPolicyCheckNote(
            `${status}: ${s.breaches.length} breach(es) · Runway ${s.stablecoinRunwayMonths.toFixed(1)} mo`
          );
          return {
            walletAddress: s.walletAddress,
            totalValueUsd: s.totalValueUsd,
            stablecoinRunwayMonths: s.stablecoinRunwayMonths,
            breachCount: s.breaches.length,
            status,
            breaches: s.breaches,
          };
        },
      },
      {
        ...spec("draft_rebalance_plan"),
        execute: async (args) => {
          const s = stateRef.current.snapshot;
          const title =
            typeof args.proposalTitle === "string" && args.proposalTitle.trim()
              ? args.proposalTitle.trim()
              : `Squads Treasury Rebalance — ${s.walletLabel}`;
          const memo = [
            `# ${title}`,
            `- Vault: ${s.walletAddress}`,
            `- Total Value: $${s.totalValueUsd.toLocaleString("en-US")}`,
            `- Stablecoin Runway: ${s.stablecoinRunwayMonths.toFixed(1)} months`,
            ...(s.rebalancePlan.length > 0
              ? s.rebalancePlan.map(
                  (a) =>
                    `- ${a.action} $${a.amountUsd.toLocaleString("en-US")} ${a.fromSymbol} -> ${a.toSymbol} (est. impact ${a.estimatedImpactPct}%) | ${a.reason}`
                )
              : ["- No rebalance actions required; all treasury policies pass."]),
          ].join("\n");
          setProposalMemo(memo);
          return { proposalTitle: title, actions: s.rebalancePlan, markdownMemo: memo };
        },
      },
      {
        ...spec("switch_workspace_view"),
        execute: async (args) => {
          const view = String(args.view) as WorkspaceView;
          setActiveView(view);
          return { ok: true, activeView: view };
        },
      },
      {
        ...spec("clear_execution_log"),
        execute: async () => {
          setTraceLog([]);
          return { cleared: true };
        },
      },
      {
        ...spec("run_treasury_audit"),
        execute: async (args) => {
          const nextPol: TreasuryPolicyConfig = {
            monthlyBurnUsd:
              typeof args.monthlyBurnUsd === "number"
                ? args.monthlyBurnUsd
                : stateRef.current.policies.monthlyBurnUsd,
            minStablecoinRunwayMonths:
              typeof args.minStablecoinRunwayMonths === "number"
                ? args.minStablecoinRunwayMonths
                : stateRef.current.policies.minStablecoinRunwayMonths,
            maxSingleAssetPct:
              typeof args.maxSingleAssetPct === "number"
                ? args.maxSingleAssetPct
                : stateRef.current.policies.maxSingleAssetPct,
            minExitLiquidityRatio:
              typeof args.minExitLiquidityRatio === "number"
                ? args.minExitLiquidityRatio
                : stateRef.current.policies.minExitLiquidityRatio,
          };
          setPolicies(nextPol);
          setPolicyDraft(nextPol);
          const targetWallet =
            typeof args.walletAddress === "string" && args.walletAddress.trim()
              ? args.walletAddress.trim()
              : stateRef.current.walletAddress;
          const nextSnap = await fetchOrBuildWallet(targetWallet, nextPol);
          const title =
            typeof args.proposalTitle === "string" && args.proposalTitle.trim()
              ? args.proposalTitle.trim()
              : `Squads Treasury Rebalance — ${nextSnap.walletLabel}`;
          const memo = [
            `# ${title}`,
            `- Vault: ${nextSnap.walletAddress}`,
            `- Total Value: $${nextSnap.totalValueUsd.toLocaleString("en-US")}`,
            `- Stablecoin Runway: ${nextSnap.stablecoinRunwayMonths.toFixed(1)} months`,
            ...(nextSnap.rebalancePlan.length > 0
              ? nextSnap.rebalancePlan.map(
                  (a) =>
                    `- ${a.action} $${a.amountUsd.toLocaleString("en-US")} ${a.fromSymbol} -> ${a.toSymbol} (est. impact ${a.estimatedImpactPct}%) | ${a.reason}`
                )
              : ["- No rebalance actions required; all treasury policies pass."]),
          ].join("\n");
          setProposalMemo(memo);
          const status = nextSnap.breaches.some((b) => b.severity === "CRITICAL")
            ? "CRITICAL_BREACH"
            : nextSnap.breaches.length > 0
              ? "WARN"
              : "HEALTHY";
          setPolicyCheckNote(
            `${status}: ${nextSnap.breaches.length} breach(es) · Runway ${nextSnap.stablecoinRunwayMonths.toFixed(1)} mo`
          );
          return {
            walletAddress: nextSnap.walletAddress,
            walletLabel: nextSnap.walletLabel,
            totalValueUsd: nextSnap.totalValueUsd,
            stablecoinRunwayMonths: nextSnap.stablecoinRunwayMonths,
            status,
            breachCount: nextSnap.breaches.length,
            breaches: nextSnap.breaches,
            rebalancePlan: nextSnap.rebalancePlan,
            markdownMemo: memo,
          };
        },
      },
      {
        ...spec("fetch_jupiter_rebalance_quotes"),
        execute: async (args) => {
          const curSnap = stateRef.current.snapshot;
          setQuotingJupiter(true);
          try {
            const res = await fetch("/api/treasury/rebalance-quotes", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                ...getMcpAuthHeaders(),
              },
              body: JSON.stringify({ snapshot: curSnap }),
            });
            const data = (await res.json()) as {
              ok?: boolean;
              quotes?: JupiterRebalanceQuote[];
              error?: string;
            };
            if (!res.ok || !data.ok) {
              throw new Error(data.error ?? `Jupiter quote request failed (${res.status})`);
            }
            const quotes = data.quotes ?? [];
            setJupiterQuotes(quotes);
            const title =
              typeof args.proposalTitle === "string" && args.proposalTitle.trim()
                ? args.proposalTitle.trim()
                : undefined;
            const proposal = buildSquadsV4ProposalJson(curSnap, quotes, title);
            const md = buildSquadsV4ProposalMarkdown(curSnap, quotes, title);
            setProposalMemo(md);
            return {
              quotesCount: quotes.length,
              quotes,
              squadsProposal: proposal,
            };
          } finally {
            setQuotingJupiter(false);
          }
        },
      },
    ];
  }, []);

  useEffect(() => {
    const bus = busRef.current!;
    const tools = buildTools();
    const res = bus.registerAll(tools, appendTrace);
    setWebMcpBindings(res.boundTargets);
    setWebMcpMode(res.mode);
    return () => bus.unregisterAll();
  }, [appendTrace, buildTools]);

  useEffect(() => {
    const timer = setInterval(async () => {
      try {
        const res = await fetch("/api/mcp?sync=1", {
          headers: getMcpAuthHeaders(),
        });
        if (res.status === 401 || res.status === 503) {
          setMcpAccessMode("enterprise-restricted");
          setMcpSyncBlocked(true);
          return;
        }
        if (!res.ok) return;
        setMcpSyncBlocked(false);
        const data = (await res.json()) as {
          version: number;
          walletAddress: string;
          policies: TreasuryPolicyConfig;
          activeView: WorkspaceView;
          lastProposalMemo: string | null;
          snapshot?: TreasurySnapshot | null;
          jupiterQuotes?: JupiterRebalanceQuote[];
          recentEvents?: ExternalMcpEvent[];
        };
        if (data.version > lastServerVersionRef.current) {
          lastServerVersionRef.current = data.version;
          setLiveSnapshot(data.snapshot ?? null);
          setWalletAddress(data.walletAddress);
          setWalletInput(data.walletAddress);
          setPolicies(data.policies);
          setPolicyDraft(data.policies);
          setActiveView(data.activeView);
          if (data.lastProposalMemo) setProposalMemo(data.lastProposalMemo);
          if (Array.isArray(data.jupiterQuotes)) {
            setJupiterQuotes(data.jupiterQuotes);
          }

          const newServerEvents = (data.recentEvents || []).filter(
            (ev) => !seenExternalIdsRef.current.has(ev.id)
          );
          if (newServerEvents.length > 0) {
            for (const ev of newServerEvents) seenExternalIdsRef.current.add(ev.id);
            setExternalFeedOpen(true);
            setExternalEvents((prev) =>
              [
                ...newServerEvents.map((ev) => ({
                  id: ev.id,
                  timestampIso: ev.timestampIso,
                  sourceLabel: ev.method === "tools/call" ? "HTTP MCP Tool" : "HTTP MCP Session",
                  toolName: ev.toolName,
                  argsSummary: ev.argsSummary,
                  ok: ev.ok,
                  durationMs: ev.durationMs,
                  resultSummary: ev.resultSummary,
                })),
                ...prev,
              ].slice(0, 40)
            );
          }

          const latestTool = data.recentEvents?.[0]?.toolName ?? "http_mcp_sync";
          appendTrace({
            id: `mcp-sync-${data.version}`,
            timestampIso: new Date().toISOString(),
            toolName: latestTool,
            origin: "mcp-http",
            args: { version: data.version },
            ok: true,
            durationMs: data.recentEvents?.[0]?.durationMs ?? 1,
            resultPreview:
              data.recentEvents?.[0]?.resultSummary ||
              `Synced external /api/mcp state v${data.version}`,
          });
        }
      } catch {
        // ignore transient errors
      }
    }, 1500);
    return () => clearInterval(timer);
  }, [appendTrace, getMcpAuthHeaders]);

  function handleWalletFormSubmit(e: AgentSubmitEvent) {
    e.preventDefault();
    const isAgent = Boolean(e.nativeEvent?.agentInvoked);
    const origin = isAgent ? "declarative-form" : "human-ui";
    const promise = busRef.current!.invoke(
      "set_treasury_wallet",
      { walletAddress: walletInput },
      origin,
      appendTrace
    );
    if (isAgent && typeof e.nativeEvent?.respondWith === "function") {
      e.nativeEvent.respondWith(promise);
    }
  }

  function handlePoliciesFormSubmit(e: AgentSubmitEvent) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const isAgent = Boolean(e.nativeEvent?.agentInvoked);
    const origin = isAgent ? "declarative-form" : "human-ui";
    const promise = busRef.current!.invoke(
      "configure_treasury_policies",
      {
        monthlyBurnUsd: Number(form.get("monthlyBurnUsd")),
        minStablecoinRunwayMonths: Number(form.get("minStablecoinRunwayMonths")),
        maxSingleAssetPct: Number(form.get("maxSingleAssetPct")),
        minExitLiquidityRatio: Number(form.get("minExitLiquidityRatio")),
      },
      origin,
      appendTrace
    );
    if (isAgent && typeof e.nativeEvent?.respondWith === "function") {
      e.nativeEvent.respondWith(promise);
    }
  }

  async function runByokAgent(e: React.FormEvent) {
    e.preventDefault();
    const goal = goalInput.trim();
    if (!goal || agentRunning) return;
    if (!apiKey.trim()) {
      setSettingsOpen(true);
      setAgentError("Enter a Gemini or OpenRouter API key in Settings first (kept in browser memory).");
      return;
    }

    setAgentRunning(true);
    setAgentThinkingLabel("Thinking · Understanding your request...");
    setAgentError(null);
    setGoalInput("");

    const pushMsg = (m: Omit<AgentMessage, "id" | "timestampIso">) =>
      setMessages((prev) => [
        ...prev,
        {
          ...m,
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          timestampIso: new Date().toISOString(),
        },
      ]);

    pushMsg({ role: "user", content: goal });

    try {
      const MAX_STEPS = 6;
      if (provider === "gemini") {
        let activeModel = modelName;
        let prevInteractionId: string | undefined;
        let pendingResults: Array<{ call_id: string; name: string; result: string }> | undefined;
        let completed = false;

        for (let step = 0; step < MAX_STEPS; step++) {
          const res = await fetch("/api/agent/turn", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...getMcpAuthHeaders(),
            },
            body: JSON.stringify({
              provider: "gemini",
              apiKey,
              model: activeModel,
              prompt: step === 0 ? goal : undefined,
              previousInteractionId: prevInteractionId,
              toolResults: pendingResults,
            }),
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || "Gemini agent turn failed");
          if (typeof data.effectiveModel === "string" && data.effectiveModel) {
            activeModel = data.effectiveModel;
          }

          prevInteractionId = data.interactionId;
          const calls = (data.toolCalls || []) as Array<{
            id: string;
            name: string;
            arguments: Record<string, unknown>;
          }>;

          if (calls.length === 0) {
            pushMsg({
              role: "assistant",
              content: data.text || "Completed WebMCP treasury workflow.",
            });
            completed = true;
            break;
          }

          pendingResults = [];
          for (const tc of calls) {
            setAgentThinkingLabel(describeToolThinking(tc.name));
            pushMsg({
              role: "tool",
              content: `${tc.name}(${JSON.stringify(tc.arguments)})`,
              toolName: tc.name,
              toolArgs: tc.arguments,
            });
            const toolOut = await busRef.current!.invoke(
              tc.name,
              tc.arguments,
              "byok-agent",
              appendTrace
            );
            pendingResults.push({
              call_id: tc.id,
              name: tc.name,
              result: JSON.stringify(toolOut),
            });
          }
          setAgentThinkingLabel("Thinking · Writing clear summary...");
        }
        if (!completed) {
          pushMsg({
            role: "assistant",
            content: "Stopped after 6 autonomous WebMCP tool turns.",
          });
        }
      } else {
        const oaiMessages: Array<Record<string, unknown>> = [{ role: "user", content: goal }];
        let completed = false;

        for (let step = 0; step < MAX_STEPS; step++) {
          const res = await fetch("/api/agent/turn", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...getMcpAuthHeaders(),
            },
            body: JSON.stringify({
              provider,
              apiKey,
              model: modelName,
              baseUrl: customBaseUrl,
              messages: oaiMessages,
            }),
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || "OpenRouter/OpenAI turn failed");

          if (data.rawAssistantMessage) oaiMessages.push(data.rawAssistantMessage);
          const calls = (data.toolCalls || []) as Array<{
            id: string;
            name: string;
            arguments: Record<string, unknown>;
          }>;

          if (calls.length === 0) {
            pushMsg({
              role: "assistant",
              content: data.text || "Completed WebMCP treasury workflow.",
            });
            completed = true;
            break;
          }

          for (const tc of calls) {
            setAgentThinkingLabel(describeToolThinking(tc.name));
            pushMsg({
              role: "tool",
              content: `${tc.name}(${JSON.stringify(tc.arguments)})`,
              toolName: tc.name,
              toolArgs: tc.arguments,
            });
            const toolOut = await busRef.current!.invoke(
              tc.name,
              tc.arguments,
              "byok-agent",
              appendTrace
            );
            oaiMessages.push({
              role: "tool",
              tool_call_id: tc.id,
              content: JSON.stringify(toolOut),
            });
          }
          setAgentThinkingLabel("Thinking · Writing clear summary...");
        }
        if (!completed) {
          pushMsg({
            role: "assistant",
            content: "Stopped after 6 autonomous WebMCP tool turns.",
          });
        }
      }
    } catch (err) {
      setAgentError(err instanceof Error ? err.message : "Agent execution error");
    } finally {
      setAgentRunning(false);
    }
  }

  const criticalCount = snapshot.breaches.filter((b) => b.severity === "CRITICAL").length;
  const runwayFillPct = Math.min(
    100,
    Math.round((snapshot.stablecoinRunwayMonths / Math.max(policies.minStablecoinRunwayMonths, 1)) * 100)
  );

  return (
    <div className="min-h-screen">
      {/* Sticky Editorial Header + Theme Toggle */}
      <header
        className="sticky top-0 z-30 border-b backdrop-blur-xl"
        style={{
          backgroundColor: "var(--bg-header)",
          borderColor: "var(--border-card)",
        }}
      >
        <div className="mx-auto flex max-w-[1520px] flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <div
              className="flex h-10 w-10 items-center justify-center rounded-xl"
              style={{
                backgroundColor: "var(--accent-primary)",
                color: "var(--accent-primary-text)",
              }}
            >
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="font-editorial text-2xl font-bold leading-none tracking-tight">
                  SquadPilot
                </h1>
                <span
                  className="rounded-full px-2.5 py-0.5 font-mono-num text-[10px] font-bold uppercase tracking-wider"
                  style={{
                    backgroundColor: "var(--accent-pill-bg)",
                    color: "var(--accent-teal)",
                    border: "1px solid var(--border-card)",
                  }}
                >
                  {uiMode === "standard"
                    ? snapshot.dataMode === "live-solana-coingecko"
                      ? "Live Wallet"
                      : "Sample Wallet"
                    : snapshot.dataMode === "live-solana-coingecko"
                      ? snapshot.dataSourceMode === "coingecko-pro"
                        ? "Live RPC + CoinGecko Analyst API"
                        : "Live RPC + CoinGecko Onchain"
                      : "Phase 2 · Sandbox + Live RPC Ready"}
                </span>
              </div>
              <p className="mt-0.5 text-xs" style={{ color: "var(--text-secondary)" }}>
                {uiMode === "standard"
                  ? "Simple Solana Treasury Health & Rebalance Assistant"
                  : "Autonomous Solana DAO & Multisig Treasury Copilot · Dual-Control Agent Architecture"}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {/* Standard / Expert Pill Switcher in Header */}
            <div
              className="inline-flex items-center gap-1 rounded-full p-1 font-mono-num text-[11px] font-bold"
              role="tablist"
              aria-label="UI Experience Mode"
              style={{
                backgroundColor: "var(--bg-card)",
                border: "1px solid var(--border-card)",
              }}
            >
              <button
                type="button"
                role="tab"
                aria-selected={uiMode === "standard"}
                onClick={() => switchUiMode("standard")}
                className="flex cursor-pointer items-center gap-1 rounded-full px-3 py-1 transition"
                style={
                  uiMode === "standard"
                    ? {
                        backgroundColor: "var(--accent-primary)",
                        color: "var(--accent-primary-text)",
                      }
                    : { color: "var(--text-secondary)" }
                }
              >
                Standard
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={uiMode === "expert"}
                onClick={() => switchUiMode("expert")}
                className="flex cursor-pointer items-center gap-1 rounded-full px-3 py-1 transition"
                style={
                  uiMode === "expert"
                    ? {
                        backgroundColor: "var(--accent-primary)",
                        color: "var(--accent-primary-text)",
                      }
                    : { color: "var(--text-secondary)" }
                }
              >
                Expert
              </button>
            </div>

            {/* Settings Sheet Button (Web Icon, No Emoji) */}
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              aria-label="Open Settings"
              title="Settings (Appearance & AI Key)"
              className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full transition"
              style={{
                backgroundColor: "var(--bg-card)",
                color: "var(--text-primary)",
                border: "1px solid var(--border-card)",
              }}
            >
              <Settings className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Original 8 + 4 Grid Layout */}
      <div className="mx-auto max-w-[1520px] px-4 py-6 sm:px-6 lg:px-8">
        <div className="grid gap-6 lg:grid-cols-12">
          {/* LEFT WORKSPACE (8 cols) */}
          <div className="space-y-5 lg:col-span-8">
            {/* Hero Vault Selector + Declarative Form #1 */}
            <section
              ref={walletSectionRef}
              className="theme-card rounded-2xl p-4 sm:p-5 transition-shadow duration-300"
              style={
                agentHighlightSection === "wallet"
                  ? { boxShadow: "0 0 0 2px var(--accent-teal)" }
                  : undefined
              }
            >
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <span
                  className="inline-flex items-center gap-1.5 font-mono-num text-[11px] font-bold uppercase tracking-wider"
                  style={{ color: "var(--text-secondary)" }}
                >
                  <Wallet className="h-3.5 w-3.5" style={{ color: "var(--accent-teal)" }} />
                  {uiMode === "standard" ? "Choose a Solana Wallet" : "Target Solana DAO Multisig / Vault"}
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      void busRef.current!.invoke(
                        "set_treasury_wallet",
                        { walletAddress: LIVE_SOLANA_SHOWCASE_WALLET },
                        "human-ui",
                        appendTrace
                      )
                    }
                    className="rounded-lg px-2.5 py-1 font-mono-num text-[11px] font-semibold transition"
                    style={
                      walletAddress === LIVE_SOLANA_SHOWCASE_WALLET
                        ? {
                            backgroundColor: "var(--accent-primary)",
                            color: "var(--accent-primary-text)",
                          }
                        : {
                            backgroundColor: "var(--bg-butter)",
                            color: "var(--text-primary)",
                            border: "1px solid var(--border-card)",
                          }
                    }
                  >
                    {scanningLive
                      ? uiMode === "standard"
                        ? "Checking..."
                        : "Scanning Mainnet..."
                      : uiMode === "standard"
                        ? "Try Live Wallet"
                        : "Live Mainnet Vault"}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void busRef.current!.invoke(
                        "set_treasury_wallet",
                        { walletAddress: "defi-dao" },
                        "human-ui",
                        appendTrace
                      )
                    }
                    className="rounded-lg px-2.5 py-1 font-mono-num text-[11px] font-semibold transition"
                    style={
                      walletAddress === DEMO_DAO_PRESETS[0].walletAddress
                        ? {
                            backgroundColor: "var(--accent-primary)",
                            color: "var(--accent-primary-text)",
                          }
                        : {
                            backgroundColor: "var(--bg-subcard)",
                            color: "var(--text-secondary)",
                            border: "1px solid var(--border-card)",
                          }
                    }
                  >
                    {uiMode === "standard" ? "Sample Growth Fund" : "DeFi DAO Preset"}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void busRef.current!.invoke(
                        "set_treasury_wallet",
                        { walletAddress: "infra-multisig" },
                        "human-ui",
                        appendTrace
                      )
                    }
                    className="rounded-lg px-2.5 py-1 font-mono-num text-[11px] font-semibold transition"
                    style={
                      walletAddress === DEMO_DAO_PRESETS[1].walletAddress
                        ? {
                            backgroundColor: "var(--accent-primary)",
                            color: "var(--accent-primary-text)",
                          }
                        : {
                            backgroundColor: "var(--bg-subcard)",
                            color: "var(--text-secondary)",
                            border: "1px solid var(--border-card)",
                          }
                    }
                  >
                    {uiMode === "standard" ? "Sample Safe Fund" : "Infra Multisig Preset"}
                  </button>
                </div>
              </div>

              <form
                onSubmit={handleWalletFormSubmit}
                className="flex flex-wrap items-center gap-2.5"
                {...({
                  toolname: "set_treasury_wallet",
                  tooldescription:
                    "Load a Solana DAO multisig or vault address (or preset 'defi-dao' / 'infra-multisig').",
                  toolautosubmit: "true",
                } as Record<string, unknown>)}
              >
                <div className="relative flex-1 min-w-[240px]">
                  <input
                    type={privacyMode ? "password" : "text"}
                    name="walletAddress"
                    value={walletInput}
                    onChange={(e) => setWalletInput(e.target.value)}
                    placeholder={
                      uiMode === "standard"
                        ? "Paste any Solana wallet address to inspect..."
                        : "Paste Solana Base58 Vault Address or 'defi-dao' / 'infra-multisig'..."
                    }
                    aria-label="Solana DAO Vault Address"
                    {...({
                      toolparamdescription: "Solana Base58 vault address or preset key",
                    } as Record<string, unknown>)}
                    className="w-full rounded-xl px-3.5 py-2.5 font-mono-num text-xs focus:outline-none"
                    style={{
                      backgroundColor: "var(--bg-input)",
                      color: "var(--text-primary)",
                      border: "1px solid var(--border-input)",
                    }}
                  />
                </div>
                <button
                  type="submit"
                  className="rounded-xl px-4 py-2.5 font-mono-num text-xs font-bold uppercase transition"
                  style={{
                    backgroundColor: "var(--bg-subcard)",
                    color: "var(--text-primary)",
                    border: "1px solid var(--border-input)",
                  }}
                >
                  {uiMode === "standard" ? "Open Wallet" : "Load Vault"}
                </button>
                <button
                  type="button"
                  disabled={scanningLive}
                  onClick={() =>
                    void busRef.current!.invoke("run_treasury_audit", {}, "human-ui", appendTrace)
                  }
                  className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 font-mono-num text-xs font-extrabold uppercase transition disabled:opacity-50"
                  style={{
                    backgroundColor: "var(--accent-primary)",
                    color: "var(--accent-primary-text)",
                  }}
                >
                  <Zap className="h-3.5 w-3.5" />
                  {scanningLive
                    ? "Checking..."
                    : uiMode === "standard"
                      ? "Quick Health Check"
                      : "1-Shot Audit"}
                </button>
              </form>
              {scanError && (
                <div
                  className="mt-2.5 rounded-xl px-3 py-2 text-xs"
                  style={{
                    backgroundColor: "var(--accent-danger-bg)",
                    color: "var(--accent-danger)",
                    border: "1px solid var(--border-card)",
                  }}
                >
                  {scanError}
                </div>
              )}
            </section>

            {/* Accessible Tab Bar */}
            <nav
              className="flex gap-1 overflow-x-auto overflow-y-hidden border-b pb-0"
              style={{ borderColor: "var(--border-card)" }}
              role="tablist"
              aria-label="SquadPilot Workspace Views"
            >
              {(
                uiMode === "standard"
                  ? ([
                      ["overview", "1. Treasury Health"],
                      ["policies", "2. Safety Rules"],
                    ] as const)
                  : ([
                      ["overview", "1. Treasury Overview"],
                      ["policies", "2. Policy Guardrails (Declarative WebMCP)"],
                      ["webmcp_inspector", "3. WebMCP 1.0 Inspector & Trace"],
                    ] as const)
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={activeView === id}
                  onClick={() =>
                    void busRef.current!.invoke(
                      "switch_workspace_view",
                      { view: id },
                      "human-ui",
                      appendTrace
                    )
                  }
                  className="flex-none cursor-pointer px-4 py-2.5 font-mono-num text-xs font-bold transition"
                  style={{
                    color: activeView === id ? "var(--accent-primary)" : "var(--text-secondary)",
                  }}
                >
                  {label}
                </button>
              ))}
            </nav>

            {/* VIEW 1: TREASURY OVERVIEW */}
            {activeView === "overview" && (
              <div className="space-y-5">
                {/* 4 KPI Cards (Last card uses Kitchen Table Warm Butter highlight!) */}
                <div
                  ref={kpiSectionRef}
                  className="grid grid-cols-2 gap-3.5 sm:grid-cols-4 rounded-2xl transition-shadow duration-300"
                  style={
                    agentHighlightSection === "kpis"
                      ? { boxShadow: "0 0 0 2px var(--accent-teal)" }
                      : undefined
                  }
                >
                  <div className="theme-card rounded-2xl p-4">
                    <div
                      className="text-xs font-medium"
                      style={{ color: "var(--text-secondary)" }}
                    >
                      {uiMode === "standard" ? "Total Balance" : "Total Treasury"}
                    </div>
                    <div className="mt-1.5 font-mono-num text-2xl font-extrabold tracking-tight">
                      {formatUsd(snapshot.totalValueUsd)}
                    </div>
                    <div className="mt-1 font-mono-num text-[11px]" style={{ color: "var(--text-muted)" }}>
                      {snapshot.holdings.length} {uiMode === "standard" ? "tokens" : "SPL Assets"}
                    </div>
                  </div>

                  <div className="theme-card rounded-2xl p-4">
                    <div
                      className="text-xs font-medium"
                      style={{ color: "var(--text-secondary)" }}
                    >
                      {uiMode === "standard" ? "Safe Cash (USDC)" : "Stablecoin Reserve"}
                    </div>
                    <div
                      className="mt-1.5 font-mono-num text-2xl font-extrabold tracking-tight"
                      style={{ color: "var(--accent-teal)" }}
                    >
                      {formatUsd(snapshot.stablecoinValueUsd)}
                    </div>
                    <div className="mt-1 font-mono-num text-[11px]" style={{ color: "var(--text-muted)" }}>
                      {snapshot.totalValueUsd > 0
                        ? `${((snapshot.stablecoinValueUsd / snapshot.totalValueUsd) * 100).toFixed(1)}% ${uiMode === "standard" ? "in cash" : "of vault"}`
                        : "0%"}
                    </div>
                  </div>

                  <div className="theme-card rounded-2xl p-4">
                    <div
                      className="text-xs font-medium"
                      style={{ color: "var(--text-secondary)" }}
                    >
                      {uiMode === "standard" ? "Cash Runway" : "Stablecoin Runway"}
                    </div>
                    <div
                      className="mt-1.5 font-mono-num text-2xl font-extrabold tracking-tight"
                      style={{
                        color:
                          snapshot.stablecoinRunwayMonths < policies.minStablecoinRunwayMonths
                            ? "var(--accent-danger)"
                            : "var(--accent-teal)",
                      }}
                    >
                      {snapshot.stablecoinRunwayMonths.toFixed(1)} mo
                    </div>
                    <div
                      className="mt-2 h-1.5 w-full overflow-hidden rounded-full"
                      style={{ backgroundColor: "var(--bg-subcard)" }}
                    >
                      <div
                        className="h-full rounded-full transition-all"
                        style={{
                          width: `${runwayFillPct}%`,
                          backgroundColor:
                            snapshot.stablecoinRunwayMonths < policies.minStablecoinRunwayMonths
                              ? "var(--accent-danger)"
                              : "var(--accent-teal)",
                        }}
                      />
                    </div>
                  </div>

                  <div className="theme-butter rounded-2xl p-4">
                    <div
                      className="text-xs font-semibold"
                      style={{ color: "var(--text-secondary)" }}
                    >
                      {uiMode === "standard" ? "Overall Health" : "Policy Status"}
                    </div>
                    <div
                      className="mt-1.5 font-mono-num text-2xl font-extrabold tracking-tight"
                      style={{
                        color:
                          criticalCount > 0
                            ? "var(--accent-danger)"
                            : snapshot.breaches.length > 0
                              ? "var(--accent-ochre)"
                              : "var(--accent-teal)",
                      }}
                    >
                      {uiMode === "standard"
                        ? snapshot.breaches.length === 0
                          ? "Healthy"
                          : criticalCount > 0
                            ? "Action Needed"
                            : "Review"
                        : snapshot.breaches.length === 0
                          ? "PASS"
                          : `${snapshot.breaches.length} BREACH${snapshot.breaches.length > 1 ? "ES" : ""}`}
                    </div>
                    <div className="mt-1 font-mono-num text-[11px]" style={{ color: "var(--text-secondary)" }}>
                      {uiMode === "standard"
                        ? `${snapshot.breaches.length} safety alert${snapshot.breaches.length === 1 ? "" : "s"}`
                        : `Cap ≤ ${policies.maxSingleAssetPct}% · Target ≥ ${policies.minStablecoinRunwayMonths}m`}
                    </div>
                  </div>
                </div>

                {/* Vault Composition & Responsive Table */}
                <div className="theme-card rounded-2xl p-4 sm:p-5">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="font-editorial text-xl font-bold">
                        {uiMode === "standard"
                          ? "Your Tokens"
                          : "Vault composition & liquidity exit depth"}
                      </h2>
                      <p className="text-xs" style={{ color: "var(--text-secondary)" }}>
                        {uiMode === "standard"
                          ? snapshot.dataMode === "live-solana-coingecko"
                            ? `${displayWalletLabel} · Live Solana prices`
                            : `${displayWalletLabel} · Sample portfolio`
                          : `${displayWalletLabel} · ${
                              snapshot.dataMode === "live-solana-coingecko"
                                ? `Live Mainnet (${snapshot.rpcLatencyMs ?? 0}ms RPC + ${snapshot.dataSourceMode})`
                                : "Sandbox Preset (click Live Mainnet Vault or paste any Solana address)"
                            }`}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 font-mono-num text-[11px]">
                      {snapshot.holdings.map((h, i) => (
                        <span key={h.symbol} className="inline-flex items-center gap-1.5">
                          <span
                            className="h-2.5 w-2.5 rounded-xs"
                            style={{ backgroundColor: HOLDING_COLORS[i % HOLDING_COLORS.length] }}
                          />
                          {h.symbol} {h.sharePct.toFixed(1)}%
                        </span>
                      ))}
                    </div>
                  </div>

                  <div
                    className="mb-4 flex h-3 w-full overflow-hidden rounded-full p-0.5"
                    style={{
                      backgroundColor: "var(--bg-subcard)",
                      border: "1px solid var(--border-card)",
                    }}
                    role="img"
                    aria-label="Treasury asset allocation bar"
                  >
                    {snapshot.holdings.map((h, i) => (
                      <div
                        key={h.symbol}
                        style={{
                          width: `${Math.max(1.5, h.sharePct)}%`,
                          backgroundColor: HOLDING_COLORS[i % HOLDING_COLORS.length],
                        }}
                        className="h-full first:rounded-l-full last:rounded-r-full transition-all"
                        title={`${h.symbol}: ${h.sharePct.toFixed(1)}%`}
                      />
                    ))}
                  </div>

                  <div
                    tabIndex={0}
                    role="region"
                    aria-label="Solana vault holdings"
                    className="table-wrapper"
                    style={{ border: "1px solid var(--border-card)" }}
                  >
                    <table className="font-mono-num text-xs">
                      <thead>
                        <tr
                          className="border-b text-[11px] uppercase"
                          style={{
                            borderColor: "var(--border-card)",
                            color: "var(--text-secondary)",
                          }}
                        >
                          <th scope="col" className="px-3.5 py-2.5 text-left">Asset</th>
                          {uiMode === "expert" && (
                            <th scope="col" className="px-3.5 py-2.5 text-left">Balance</th>
                          )}
                          <th scope="col" className="px-3.5 py-2.5 text-left">Value (USD)</th>
                          <th scope="col" className="px-3.5 py-2.5 text-left">Share</th>
                          {uiMode === "expert" && (
                            <>
                              <th scope="col" className="px-3.5 py-2.5 text-left">Pool TVL</th>
                              <th scope="col" className="px-3.5 py-2.5 text-left">Full-Exit Impact</th>
                            </>
                          )}
                          <th scope="col" className="px-3.5 py-2.5 text-left">
                            {uiMode === "standard" ? "Safety" : "Security"}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {snapshot.holdings.length === 0 ? (
                          <tr>
                            <td colSpan={uiMode === "expert" ? 7 : 4} className="px-3.5 py-6 text-center text-xs" style={{ color: "var(--text-muted)" }}>
                              No SPL or native SOL balances &gt;= $0.50 found in this Solana wallet.
                            </td>
                          </tr>
                        ) : (
                          snapshot.holdings.map((h) => (
                            <tr
                              key={h.symbol}
                              className="border-b last:border-b-0"
                              style={{ borderColor: "var(--border-card)" }}
                            >
                              <th scope="row" className="px-3.5 py-2.5 font-bold">
                                {h.symbol}
                              </th>
                              {uiMode === "expert" && (
                                <td
                                  data-label="Balance"
                                  className="px-3.5 py-2.5"
                                  style={{ color: "var(--text-secondary)" }}
                                >
                                  {h.balanceUi.toLocaleString("en-US")}
                                </td>
                              )}
                              <td data-label="Value" className="px-3.5 py-2.5 font-semibold">
                                {formatUsd(h.valueUsd)}
                              </td>
                              <td
                                data-label="Share"
                                className="px-3.5 py-2.5 font-bold"
                                style={{
                                  color:
                                    !h.isStablecoin && h.sharePct > policies.maxSingleAssetPct
                                      ? "var(--accent-danger)"
                                      : "var(--accent-teal)",
                                }}
                              >
                                {h.sharePct.toFixed(1)}%
                              </td>
                              {uiMode === "expert" && (
                                <>
                                  <td
                                    data-label="Pool TVL"
                                    className="px-3.5 py-2.5"
                                    style={{ color: "var(--text-secondary)" }}
                                  >
                                    {formatUsd(h.poolTvlUsd)}
                                    {h.topPoolDex ? (
                                      <span className="ml-1 text-[10px]" style={{ color: "var(--text-muted)" }}>
                                        · {h.topPoolDex}
                                      </span>
                                    ) : null}
                                  </td>
                                  <td
                                    data-label="Exit Impact"
                                    className="px-3.5 py-2.5 font-semibold"
                                    style={{ color: "var(--accent-ochre)" }}
                                  >
                                    {h.exitImpactPct.toFixed(2)}%
                                  </td>
                                </>
                              )}
                              <td data-label="Security" className="px-3.5 py-2.5">
                                {uiMode === "standard" ? (
                                  h.freezeAuthorityActive || h.mintAuthorityActive ? (
                                    <span className="rounded px-2 py-0.5 text-[10px] font-bold" style={{ backgroundColor: "var(--accent-danger-bg)", color: "var(--accent-danger)" }}>
                                      Token Risk
                                    </span>
                                  ) : !h.isStablecoin && h.sharePct > policies.maxSingleAssetPct ? (
                                    <span className="rounded px-2 py-0.5 text-[10px] font-bold" style={{ backgroundColor: "var(--accent-warn-bg)", color: "var(--accent-ochre)" }}>
                                      Overweight
                                    </span>
                                  ) : (
                                    <span className="text-[11px] font-semibold" style={{ color: "var(--accent-teal)" }}>
                                      Safe
                                    </span>
                                  )
                                ) : h.freezeAuthorityActive ? (
                                  <span className="rounded px-1.5 py-0.5 text-[10px] font-bold" style={{ backgroundColor: "var(--accent-danger-bg)", color: "var(--accent-danger)" }}>
                                    Freeze Active
                                  </span>
                                ) : h.mintAuthorityActive ? (
                                  <span className="rounded px-1.5 py-0.5 text-[10px] font-bold" style={{ backgroundColor: "var(--accent-warn-bg)", color: "var(--accent-ochre)" }}>
                                    Mint Active
                                  </span>
                                ) : h.top10HolderPct !== null && h.top10HolderPct !== undefined ? (
                                  <span className="text-[11px]" style={{ color: "var(--text-secondary)" }}>
                                    Top-10: {h.top10HolderPct.toFixed(1)}%
                                  </span>
                                ) : (
                                  <span className="text-[11px]" style={{ color: "var(--accent-teal)" }}>
                                    Verified
                                  </span>
                                )}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Breaches & Rebalance Bento */}
                <div className="grid gap-4 md:grid-cols-2">
                  <div
                    ref={breachesSectionRef}
                    className="theme-card rounded-2xl p-4 sm:p-5 transition-shadow duration-300"
                    style={
                      agentHighlightSection === "breaches"
                        ? { boxShadow: "0 0 0 2px var(--accent-teal)" }
                        : undefined
                    }
                  >
                    <h3 className="mb-3 flex items-center gap-2 font-editorial text-lg font-bold">
                      <AlertTriangle className="h-4 w-4" style={{ color: "var(--accent-ochre)" }} />
                      {uiMode === "standard"
                        ? snapshot.breaches.length === 0
                          ? "Safety Status: Looking Good"
                          : `Things to Watch (${snapshot.breaches.length})`
                        : `Policy violations (${snapshot.breaches.length})`}
                    </h3>
                    {snapshot.breaches.length === 0 ? (
                      <div
                        className="flex items-center gap-2 rounded-xl p-3.5 text-xs font-semibold"
                        style={{
                          backgroundColor: "var(--accent-pill-bg)",
                          color: "var(--accent-teal)",
                        }}
                      >
                        <CheckCircle2 className="h-4 w-4 shrink-0" />
                        {uiMode === "standard"
                          ? "Everything looks healthy! Your cash reserve and token spread are in safe ranges."
                          : "All treasury policies satisfied."}
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        {snapshot.breaches.map((b) => (
                          <div key={b.id} className="theme-subcard rounded-xl p-3 text-xs">
                            <div className="flex items-center justify-between gap-2 font-bold">
                              <span>{b.rule}</span>
                              <span
                                className="rounded-md px-2 py-0.5 font-mono-num text-[10px]"
                                style={{
                                  backgroundColor:
                                    b.severity === "CRITICAL"
                                      ? "var(--accent-danger-bg)"
                                      : "var(--accent-warn-bg)",
                                  color:
                                    b.severity === "CRITICAL"
                                      ? "var(--accent-danger)"
                                      : "var(--accent-ochre)",
                                }}
                              >
                                {uiMode === "standard"
                                  ? b.severity === "CRITICAL"
                                    ? "Needs Attention"
                                    : "Heads Up"
                                  : b.severity}
                              </span>
                            </div>
                            {uiMode === "expert" && (
                              <div
                                className="mt-1 font-mono-num text-[11px]"
                                style={{ color: "var(--text-secondary)" }}
                              >
                                Actual: {formatUsdText(b.actual)} · Target: {formatUsdText(b.target)}
                              </div>
                            )}
                            <p className="mt-1" style={{ color: "var(--text-secondary)" }}>
                              {formatUsdText(b.recommendation)}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div
                    ref={rebalanceSectionRef}
                    className="theme-card rounded-2xl p-4 sm:p-5 transition-shadow duration-300"
                    style={
                      agentHighlightSection === "rebalance"
                        ? { boxShadow: "0 0 0 2px var(--accent-teal)" }
                        : undefined
                    }
                  >
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <h3 className="flex items-center gap-2 font-editorial text-lg font-bold">
                        <Layers className="h-4 w-4" style={{ color: "var(--accent-teal)" }} />
                        {uiMode === "standard"
                          ? `Suggested Next Steps (${snapshot.rebalancePlan.length})`
                          : `Rebalance actions (${snapshot.rebalancePlan.length})`}
                      </h3>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            void busRef.current!.invoke(
                              "simulate_policy_check",
                              {},
                              "human-ui",
                              appendTrace
                            )
                          }
                          className="rounded-lg px-2.5 py-1 font-mono-num text-[11px] font-bold transition"
                          style={{
                            backgroundColor: "var(--bg-subcard)",
                            color: "var(--text-primary)",
                            border: "1px solid var(--border-input)",
                          }}
                        >
                          {uiMode === "standard" ? "Check Health" : "Run Policy Check"}
                        </button>
                        <button
                          type="button"
                          disabled={quotingJupiter}
                          onClick={() =>
                            void busRef.current!.invoke(
                              "fetch_jupiter_rebalance_quotes",
                              {},
                              "human-ui",
                              appendTrace
                            )
                          }
                          className="rounded-lg px-2.5 py-1 font-mono-num text-[11px] font-bold transition disabled:opacity-50"
                          style={{
                            backgroundColor: "var(--bg-subcard)",
                            color: "var(--accent-teal)",
                            border: "1px solid var(--border-input)",
                          }}
                        >
                          {quotingJupiter
                            ? "Quoting..."
                            : uiMode === "standard"
                              ? "Get Swap Estimate"
                              : "Fetch Jupiter Quotes"}
                        </button>
                        {uiMode === "expert" && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                void navigator.clipboard.writeText(
                                  JSON.stringify(squadsProposal, null, 2)
                                );
                                setCopiedSquadsJson(true);
                                setTimeout(() => setCopiedSquadsJson(false), 1800);
                              }}
                              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-mono-num text-[11px] font-bold transition"
                              style={{
                                backgroundColor: "var(--bg-subcard)",
                                color: "var(--text-primary)",
                                border: "1px solid var(--border-input)",
                              }}
                            >
                              <Copy className="h-3 w-3" />
                              {copiedSquadsJson ? "Copied V4 JSON" : "Copy Squads V4 JSON"}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void busRef.current!.invoke(
                                  "draft_rebalance_plan",
                                  {},
                                  "human-ui",
                                  appendTrace
                                )
                              }
                              className="rounded-lg px-2.5 py-1 font-mono-num text-[11px] font-bold transition"
                              style={{
                                backgroundColor: "var(--accent-primary)",
                                color: "var(--accent-primary-text)",
                              }}
                            >
                              Draft Squads Memo
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    {policyCheckNote && (
                      <div
                        className="mb-2.5 rounded-lg px-3 py-2 font-mono-num text-[11px] font-semibold"
                        style={{
                          backgroundColor: "var(--accent-pill-bg)",
                          color: "var(--accent-teal)",
                          border: "1px solid var(--border-card)",
                        }}
                      >
                        {uiMode === "standard"
                          ? snapshot.breaches.length === 0
                            ? `Healthy · Cash lasts ${snapshot.stablecoinRunwayMonths.toFixed(1)} months`
                            : `Action Needed · ${snapshot.breaches.length} safety alert${snapshot.breaches.length === 1 ? "" : "s"} · Cash lasts ${snapshot.stablecoinRunwayMonths.toFixed(1)} mo`
                          : policyCheckNote}
                      </div>
                    )}

                    <div className="space-y-2.5">
                      {snapshot.rebalancePlan.length === 0 ? (
                        <div
                          className="theme-subcard rounded-xl p-3 text-xs"
                          style={{ color: "var(--text-secondary)" }}
                        >
                          No rebalance trades needed under current policy thresholds.
                        </div>
                      ) : (
                        snapshot.rebalancePlan.map((act) => {
                          const liveQuote = jupiterQuotes.find(
                            (q) => q.fromSymbol.toUpperCase() === act.fromSymbol.toUpperCase()
                          );
                          return (
                            <div key={act.id} className="theme-subcard rounded-xl p-3 text-xs">
                              <div className="flex flex-wrap justify-between gap-2 font-mono-num font-bold">
                                <span style={{ color: "var(--accent-teal)" }}>
                                  {uiMode === "standard"
                                    ? `Move ${formatUsd(act.amountUsd)} of ${act.fromSymbol} to Safe Cash (USDC)`
                                    : `SELL ${formatUsd(act.amountUsd)} ${act.fromSymbol} → USDC`}
                                </span>
                                <span style={{ color: "var(--text-muted)" }}>
                                  {liveQuote
                                    ? uiMode === "standard"
                                      ? `Est. receive ${formatUsd(liveQuote.estimatedUsdcOut)} USDC`
                                      : `est. ${formatUsd(liveQuote.estimatedUsdcOut)} USDC (${liveQuote.priceImpactPct}% slip · ${liveQuote.routeLabel})`
                                    : uiMode === "standard"
                                      ? `Low swap fee (~${act.estimatedImpactPct}%)`
                                      : `~${act.estimatedImpactPct}% slip`}
                                </span>
                              </div>
                              <p className="mt-1" style={{ color: "var(--text-secondary)" }}>
                                {act.reason}
                              </p>
                            </div>
                          );
                        })
                      )}
                    </div>

                    {uiMode === "expert" && proposalMemo && (
                      <pre
                        className="mt-3 max-h-40 overflow-auto rounded-xl p-3 font-mono-num text-[11px] leading-relaxed"
                        style={{
                          backgroundColor: "var(--bg-code)",
                          color: "var(--text-code)",
                        }}
                      >
                        {proposalMemo}
                      </pre>
                    )}

                    {uiMode === "expert" && <DevnetTreasuryCommit proposal={squadsProposal} />}

                    {uiMode === "expert" && snapshot.citations && snapshot.citations.length > 0 && (
                      <div className="mt-3 space-y-1 border-t pt-2.5" style={{ borderColor: "var(--border-card)" }}>
                        <div className="font-mono-num text-[10px] font-bold uppercase" style={{ color: "var(--text-muted)" }}>
                          Verified Data Citations (Zero Hallucination)
                        </div>
                        {snapshot.citations.map((c, idx) => (
                          <div key={idx} className="font-mono-num text-[10px]" style={{ color: "var(--text-secondary)" }}>
                            [{c.provider}] {c.endpoint} — {c.detail}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* VIEW 2: POLICIES (ALWAYS MOUNTED IN DOM FOR WEBMCP DISCOVERY) */}
            <div
              ref={policiesSectionRef}
              className={
                activeView === "policies"
                  ? "theme-card rounded-2xl p-5 transition-shadow duration-300"
                  : "hidden"
              }
              style={
                agentHighlightSection === "policies"
                  ? { boxShadow: "0 0 0 2px var(--accent-teal)" }
                  : undefined
              }
            >
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Sliders className="h-4 w-4" style={{ color: "var(--accent-teal)" }} />
                  <h2 className="font-editorial text-xl font-bold">
                    {uiMode === "standard"
                      ? "Your Safety Rules"
                      : "Treasury policy guardrails (Declarative WebMCP)"}
                  </h2>
                </div>
                {uiMode === "expert" && (
                  <span
                    className="rounded-md px-2 py-0.5 font-mono-num text-[10px]"
                    style={{
                      backgroundColor: "var(--bg-butter)",
                      color: "var(--text-primary)",
                      border: "1px solid var(--border-card)",
                    }}
                  >
                    form[toolname=&quot;configure_treasury_policies&quot;]
                  </span>
                )}
              </div>
              <form
                onSubmit={handlePoliciesFormSubmit}
                className="grid gap-4 sm:grid-cols-2"
                {...({
                  toolname: "configure_treasury_policies",
                  tooldescription:
                    "Update DAO treasury risk thresholds (monthly burn USD, min stablecoin runway, max single-asset %, min pool liquidity ratio).",
                  toolautosubmit: "true",
                } as Record<string, unknown>)}
              >
                <label className="theme-subcard block rounded-xl p-3 text-xs">
                  <span
                    className="font-mono-num text-[11px] uppercase"
                    style={{ color: "var(--text-secondary)" }}
                  >
                    {uiMode === "standard" ? "Monthly Expenses (USD)" : "Monthly Burn (USD)"}
                  </span>
                  {uiMode === "standard" && (
                    <span className="mt-0.5 block text-[11px]" style={{ color: "var(--text-muted)" }}>
                      How much your wallet or team spends per month.
                    </span>
                  )}
                  <input
                    type="number"
                    name="monthlyBurnUsd"
                    value={policyDraft.monthlyBurnUsd}
                    onChange={(e) =>
                      setPolicyDraft((p) => ({ ...p, monthlyBurnUsd: Number(e.target.value) }))
                    }
                    min={1000}
                    step={1000}
                    className="mt-1.5 w-full rounded-lg px-3 py-2 font-mono-num text-sm font-semibold focus:outline-none"
                    style={{
                      backgroundColor: "var(--bg-input)",
                      color: "var(--text-primary)",
                      border: "1px solid var(--border-input)",
                    }}
                  />
                </label>
                <label className="theme-subcard block rounded-xl p-3 text-xs">
                  <span
                    className="font-mono-num text-[11px] uppercase"
                    style={{ color: "var(--text-secondary)" }}
                  >
                    {uiMode === "standard"
                      ? "Minimum Cash Reserve (Months)"
                      : "Min Stablecoin Runway (Months)"}
                  </span>
                  {uiMode === "standard" && (
                    <span className="mt-0.5 block text-[11px]" style={{ color: "var(--text-muted)" }}>
                      How many months of USDC cash to keep ready.
                    </span>
                  )}
                  <input
                    type="number"
                    name="minStablecoinRunwayMonths"
                    value={policyDraft.minStablecoinRunwayMonths}
                    onChange={(e) =>
                      setPolicyDraft((p) => ({
                        ...p,
                        minStablecoinRunwayMonths: Number(e.target.value),
                      }))
                    }
                    min={1}
                    max={36}
                    step={0.5}
                    className="mt-1.5 w-full rounded-lg px-3 py-2 font-mono-num text-sm font-semibold focus:outline-none"
                    style={{
                      backgroundColor: "var(--bg-input)",
                      color: "var(--text-primary)",
                      border: "1px solid var(--border-input)",
                    }}
                  />
                </label>
                <label className="theme-subcard block rounded-xl p-3 text-xs">
                  <span
                    className="font-mono-num text-[11px] uppercase"
                    style={{ color: "var(--text-secondary)" }}
                  >
                    {uiMode === "standard"
                      ? "Max Share in One Token (%)"
                      : "Max Single-Asset Share (%)"}
                  </span>
                  {uiMode === "standard" && (
                    <span className="mt-0.5 block text-[11px]" style={{ color: "var(--text-muted)" }}>
                      Alert if any single coin grows too large in your wallet.
                    </span>
                  )}
                  <input
                    type="number"
                    name="maxSingleAssetPct"
                    value={policyDraft.maxSingleAssetPct}
                    onChange={(e) =>
                      setPolicyDraft((p) => ({ ...p, maxSingleAssetPct: Number(e.target.value) }))
                    }
                    min={5}
                    max={95}
                    step={1}
                    className="mt-1.5 w-full rounded-lg px-3 py-2 font-mono-num text-sm font-semibold focus:outline-none"
                    style={{
                      backgroundColor: "var(--bg-input)",
                      color: "var(--text-primary)",
                      border: "1px solid var(--border-input)",
                    }}
                  />
                </label>
                <label
                  className={
                    uiMode === "expert" ? "theme-subcard block rounded-xl p-3 text-xs" : "hidden"
                  }
                >
                  <span
                    className="font-mono-num text-[11px] uppercase"
                    style={{ color: "var(--text-secondary)" }}
                  >
                    Min Pool Exit Liquidity Ratio (x)
                  </span>
                  <input
                    type="number"
                    name="minExitLiquidityRatio"
                    value={policyDraft.minExitLiquidityRatio}
                    onChange={(e) =>
                      setPolicyDraft((p) => ({
                        ...p,
                        minExitLiquidityRatio: Number(e.target.value),
                      }))
                    }
                    min={1}
                    max={100}
                    step={1}
                    className="mt-1.5 w-full rounded-lg px-3 py-2 font-mono-num text-sm font-semibold focus:outline-none"
                    style={{
                      backgroundColor: "var(--bg-input)",
                      color: "var(--text-primary)",
                      border: "1px solid var(--border-input)",
                    }}
                  />
                </label>
                <div className="sm:col-span-2">
                  <button
                    type="submit"
                    className="rounded-xl px-5 py-2.5 font-mono-num text-xs font-extrabold uppercase transition"
                    style={{
                      backgroundColor: "var(--accent-primary)",
                      color: "var(--accent-primary-text)",
                    }}
                  >
                    {uiMode === "standard" ? "Save Safety Rules" : "Apply Policies via WebMCP"}
                  </button>
                </div>
              </form>
            </div>

            {/* VIEW 3: FULL WEBMCP 1.0 INSPECTOR & TRACE */}
            {activeView === "webmcp_inspector" && (
              <div className="space-y-4">
                <div className="theme-card rounded-2xl p-4 sm:p-5">
                  <h2 className="mb-3 font-editorial text-xl font-bold">
                    Registered WebMCP 1.0 tools ({SQUADPILOT_TOOL_SPECS.length})
                  </h2>
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    {SQUADPILOT_TOOL_SPECS.map((t) => (
                      <div
                        key={t.name}
                        className="theme-subcard flex flex-col justify-between rounded-xl p-3"
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className="font-mono-num text-xs font-bold"
                              style={{ color: "var(--accent-teal)" }}
                            >
                              {t.name}()
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                const sampleArgs =
                                  t.name === "set_treasury_wallet"
                                    ? { walletAddress: "infra-multisig" }
                                    : t.name === "configure_treasury_policies"
                                      ? { maxSingleAssetPct: 30 }
                                      : t.name === "switch_workspace_view"
                                        ? { view: "overview" }
                                        : t.name === "run_treasury_audit"
                                          ? { walletAddress: "defi-dao", maxSingleAssetPct: 30 }
                                          : {};
                                void busRef.current!.invoke(
                                  t.name,
                                  sampleArgs,
                                  "human-ui",
                                  appendTrace
                                );
                              }}
                              className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-mono-num text-[10px] font-bold"
                              style={{
                                backgroundColor: "var(--bg-card)",
                                color: "var(--text-primary)",
                                border: "1px solid var(--border-input)",
                              }}
                            >
                              <Play className="h-2.5 w-2.5" /> Test
                            </button>
                          </div>
                          <p
                            className="mt-1.5 text-[11px] leading-relaxed"
                            style={{ color: "var(--text-secondary)" }}
                          >
                            {t.description}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="theme-card rounded-2xl p-4 sm:p-5">
                  <div className="mb-3 flex items-center justify-between">
                    <h3 className="flex items-center gap-2 font-editorial text-lg font-bold">
                      <Activity className="h-4 w-4" style={{ color: "var(--accent-teal)" }} />
                      Live WebMCP tool invocation audit trail ({traceLog.length})
                    </h3>
                    <button
                      type="button"
                      onClick={() =>
                        void busRef.current!.invoke("clear_execution_log", {}, "human-ui", appendTrace)
                      }
                      className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-mono-num text-[11px]"
                      style={{
                        backgroundColor: "var(--bg-subcard)",
                        color: "var(--text-secondary)",
                        border: "1px solid var(--border-card)",
                      }}
                    >
                      <Trash2 className="h-3 w-3" /> Clear
                    </button>
                  </div>
                  {traceLog.length === 0 ? (
                    <p className="font-mono-num text-xs" style={{ color: "var(--text-muted)" }}>
                      No tool invocations yet. Trigger 1-Shot Audit, a preset, declarative form, BYOK agent, or external MCP call.
                    </p>
                  ) : (
                    <div className="max-h-72 space-y-2 overflow-y-auto pr-1 font-mono-num text-[11px]">
                      {traceLog.map((tr) => (
                        <div key={tr.id} className="theme-subcard rounded-xl p-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-bold" style={{ color: "var(--accent-teal)" }}>
                              {tr.toolName}({JSON.stringify(tr.args)})
                            </span>
                            <div className="flex items-center gap-2">
                              <span
                                className="rounded px-1.5 py-0.5 text-[10px] font-bold"
                                style={{
                                  backgroundColor: "var(--bg-butter)",
                                  color: "var(--text-primary)",
                                }}
                              >
                                {tr.origin}
                              </span>
                              <span style={{ color: "var(--text-muted)" }}>{tr.durationMs}ms</span>
                            </div>
                          </div>
                          <div className="mt-1 truncate" style={{ color: "var(--text-secondary)" }}>
                            {tr.resultPreview}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* RIGHT DUAL-CONTROL COPILOT DOCK (4 cols — Chat or Auto External Agent Live Feed) */}
          <div className="lg:col-span-4 lg:sticky lg:top-20 lg:self-start">
            <aside className="theme-card flex flex-col rounded-2xl p-4 sm:p-5 lg:h-[calc(100vh-7rem)] lg:min-h-[540px]">
              <div className="mb-3 flex items-center justify-between gap-2">
                <span
                  className="inline-flex items-center gap-1.5 font-mono-num text-[11px] font-bold uppercase tracking-wider"
                  style={{ color: "var(--text-secondary)" }}
                >
                  {externalFeedOpen || (uiMode === "expert" && controlTab === "external") ? (
                    <>
                      <span className="relative flex h-2 w-2 shrink-0">
                        <span
                          className="absolute inline-flex h-full w-full animate-ping rounded-full opacity-75"
                          style={{ backgroundColor: "var(--accent-teal)" }}
                        />
                        <span
                          className="relative inline-flex h-2 w-2 rounded-full"
                          style={{ backgroundColor: "var(--accent-teal)" }}
                        />
                      </span>
                      External Agent Live Feed
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-3.5 w-3.5" style={{ color: "var(--accent-ochre)" }} />
                      {uiMode === "standard" ? "AI Treasury Assistant" : "Dual-Control Plane"}
                    </>
                  )}
                </span>
                <div className="flex items-center gap-2">
                  {externalFeedOpen || (uiMode === "expert" && controlTab === "external") ? (
                    <button
                      type="button"
                      onClick={() => {
                        setExternalFeedOpen(false);
                        setControlTab("byok");
                      }}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-0.5 font-mono-num text-[10px] font-semibold transition"
                      style={{
                        backgroundColor: "var(--bg-subcard)",
                        color: "var(--text-primary)",
                        border: "1px solid var(--border-card)",
                      }}
                    >
                      <Bot className="h-2.5 w-2.5" />
                      Back to Chat
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setSettingsOpen(true)}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-0.5 font-mono-num text-[10px] font-semibold transition"
                      style={{
                        backgroundColor: apiKey.trim()
                          ? "var(--accent-pill-bg)"
                          : "var(--bg-butter)",
                        color: apiKey.trim() ? "var(--accent-teal)" : "var(--text-primary)",
                        border: "1px solid var(--border-card)",
                      }}
                    >
                      <KeyRound className="h-2.5 w-2.5" />
                      {apiKey.trim() ? "Key Ready" : "Set AI Key"}
                    </button>
                  )}
                  {uiMode === "expert" && (
                    <span className="font-mono-num text-[11px] font-semibold" style={{ color: "var(--accent-teal)" }}>
                      {traceLog.length} calls
                    </span>
                  )}
                </div>
              </div>

              {!(externalFeedOpen || (uiMode === "expert" && controlTab === "external")) ? (
                <div className="flex min-h-0 flex-1 flex-col gap-3">
                  {/* Chat Messages Stream: User Bubble (Right) + Agent Answer (No Bubble) + Dynamic Thinking */}
                  <div
                    ref={chatScrollRef}
                    className="flex-1 min-h-[260px] space-y-4 overflow-y-auto pr-1.5 text-[13px]"
                  >
                    {messages.filter((m) => m.role !== "tool").length === 0 && !agentRunning ? (
                      <div className="py-2 text-xs leading-relaxed" style={{ color: "var(--text-secondary)" }}>
                        {uiMode === "standard" ? (
                          <>
                            Add your free AI key in{" "}
                            <button
                              type="button"
                              onClick={() => setSettingsOpen(true)}
                              className="cursor-pointer font-semibold underline decoration-dotted underline-offset-4"
                              style={{ color: "var(--accent-teal)" }}
                            >
                              Settings
                            </button>{" "}
                            and ask anything about this wallet. The dashboard on the left updates live as the assistant checks your funds.
                          </>
                        ) : (
                          <>
                            Configure your BYOK key in{" "}
                            <button
                              type="button"
                              onClick={() => setSettingsOpen(true)}
                              className="cursor-pointer font-semibold underline decoration-dotted underline-offset-4"
                              style={{ color: "var(--accent-teal)" }}
                            >
                              Settings
                            </button>{" "}
                            and send a prompt — the LLM autonomously orchestrates{" "}
                            <code className="font-mono-num font-bold">WebMCP 1.0</code> tools and updates the left workspace live.
                          </>
                        )}
                      </div>
                    ) : (
                      messages
                        .filter((m) => m.role !== "tool")
                        .map((m) =>
                          m.role === "user" ? (
                            <div key={m.id} className="flex justify-end">
                              <div
                                className="max-w-[85%] rounded-2xl px-3.5 py-2.5 text-[13px] font-medium leading-relaxed"
                                style={{
                                  backgroundColor: "var(--bg-subcard)",
                                  color: "var(--text-primary)",
                                  border: "1px solid var(--border-card)",
                                }}
                              >
                                {m.content}
                              </div>
                            </div>
                          ) : (
                            <div key={m.id} className="w-full py-0.5">
                              <FormattedAgentText text={m.content} />
                            </div>
                          )
                        )
                    )}

                    {agentRunning && (
                      <div className="flex items-center gap-2.5 py-1 text-xs">
                        <span className="relative flex h-2.5 w-2.5 shrink-0">
                          <span
                            className="absolute inline-flex h-full w-full animate-ping rounded-full opacity-75"
                            style={{ backgroundColor: "var(--accent-teal)" }}
                          />
                          <span
                            className="relative inline-flex h-2.5 w-2.5 rounded-full"
                            style={{ backgroundColor: "var(--accent-teal)" }}
                          />
                        </span>
                        <span
                          className="thinking-shimmer font-mono-num text-xs font-medium"
                          style={{ color: "var(--accent-teal)" }}
                        >
                          {agentThinkingLabel}
                        </span>
                      </div>
                    )}
                  </div>

                  {uiMode === "standard" && messages.filter((m) => m.role !== "tool").length === 0 && (
                    <div className="flex shrink-0 flex-wrap gap-1.5">
                      {[
                        "Is this wallet safe right now?",
                        "How much USDC cash should we hold?",
                        "Suggest simple swaps to reduce risk",
                      ].map((quickPrompt) => (
                        <button
                          key={quickPrompt}
                          type="button"
                          onClick={() => setGoalInput(quickPrompt)}
                          className="cursor-pointer rounded-full px-2.5 py-1 text-[11px] font-medium transition"
                          style={{
                            backgroundColor: "var(--bg-subcard)",
                            color: "var(--text-secondary)",
                            border: "1px solid var(--border-card)",
                          }}
                        >
                          {quickPrompt}
                        </button>
                      ))}
                    </div>
                  )}

                  {agentError && (
                    <div
                      className="shrink-0 rounded-lg p-2.5 text-xs"
                      style={{
                        backgroundColor: "var(--accent-danger-bg)",
                        color: "var(--accent-danger)",
                        border: "1px solid var(--border-card)",
                      }}
                    >
                      {agentError}
                    </div>
                  )}

                  {/* Bottom Rounded Composer with SEND inside bottom-right (matches sketch) */}
                  <form
                    onSubmit={runByokAgent}
                    className="shrink-0 rounded-2xl p-2.5 transition"
                    style={{
                      backgroundColor: "var(--bg-input)",
                      border: "1px solid var(--border-input)",
                    }}
                  >
                    <textarea
                      rows={2}
                      value={goalInput}
                      onChange={(e) => setGoalInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.shiftKey) {
                          e.preventDefault();
                          void runByokAgent(e);
                        }
                      }}
                      placeholder="Ask about this treasury... (Enter to send)"
                      className="w-full resize-none bg-transparent px-1 py-0.5 text-xs focus:outline-none"
                      style={{ color: "var(--text-primary)" }}
                    />
                    <div className="mt-1.5 flex items-center justify-between gap-2">
                      <span className="px-1 font-mono-num text-[10px]" style={{ color: "var(--text-muted)" }}>
                        {agentRunning ? "Processing..." : "Shift + Enter for new line"}
                      </span>
                      <button
                        type="submit"
                        disabled={agentRunning}
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-1.5 font-mono-num text-[11px] font-extrabold uppercase transition disabled:opacity-50"
                        style={{
                          backgroundColor: "var(--accent-primary)",
                          color: "var(--accent-primary-text)",
                        }}
                      >
                        <Send className="h-3 w-3" />
                        Send
                      </button>
                    </div>
                  </form>
                </div>
            ) : (
              <div className="flex min-h-0 flex-1 flex-col gap-3 text-xs">
                <div className="flex-1 min-h-[220px] space-y-2.5 overflow-y-auto pr-1.5">
                  {externalEvents.length === 0 ? (
                    <div
                      className="theme-subcard rounded-xl p-3.5 leading-relaxed"
                      style={{ color: "var(--text-secondary)" }}
                    >
                      Waiting for external agent connections (Antigravity browser WebMCP or CLI MCP via{" "}
                      <code className="font-mono-num font-bold">/api/mcp</code>). Calls will stream here live and sync the workspace automatically.
                    </div>
                  ) : (
                    externalEvents.map((ev) => (
                      <div
                        key={ev.id}
                        className="theme-subcard rounded-xl p-3 text-xs transition"
                        style={{ borderColor: ev.ok ? "var(--border-card)" : "var(--accent-danger)" }}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <span className="font-mono-num font-bold" style={{ color: "var(--accent-teal)" }}>
                            {ev.toolName}()
                          </span>
                          <div className="flex items-center gap-1.5 font-mono-num text-[10px]">
                            <span
                              className="rounded px-1.5 py-0.5 font-semibold"
                              style={{
                                backgroundColor: "var(--accent-pill-bg)",
                                color: "var(--accent-teal)",
                              }}
                            >
                              {ev.sourceLabel}
                            </span>
                            <span style={{ color: "var(--text-muted)" }}>{ev.durationMs}ms</span>
                            <span
                              className="rounded px-1.5 py-0.5 font-bold"
                              style={{
                                backgroundColor: ev.ok
                                  ? "var(--accent-pill-bg)"
                                  : "var(--accent-danger-bg)",
                                color: ev.ok ? "var(--accent-teal)" : "var(--accent-danger)",
                              }}
                            >
                              {ev.ok ? "OK" : "ERR"}
                            </span>
                          </div>
                        </div>
                        {ev.argsSummary && ev.argsSummary !== "{}" && (
                          <div
                            className="mt-1.5 truncate font-mono-num text-[10.5px]"
                            style={{ color: "var(--text-secondary)" }}
                          >
                            args: {ev.argsSummary}
                          </div>
                        )}
                        <div
                          className="mt-1 line-clamp-2 text-[11px] leading-snug"
                          style={{ color: "var(--text-muted)" }}
                        >
                          {ev.resultSummary}
                        </div>
                      </div>
                    ))
                  )}
                </div>

                <div className="shrink-0 space-y-2.5 border-t pt-2.5" style={{ borderColor: "var(--border-card)" }}>
                  <div className="theme-subcard rounded-xl p-3">
                    <div
                      className="font-mono-num text-[10px] font-bold uppercase"
                      style={{ color: "var(--accent-teal)" }}
                    >
                      1. Browser WebMCP 1.0 (Antigravity / Chrome)
                    </div>
                    <pre
                      className="mt-1.5 overflow-x-auto rounded-lg p-2 font-mono-num text-[10px]"
                      style={{
                        backgroundColor: "var(--bg-code)",
                        color: "var(--text-code)",
                      }}
                    >
                      {`await window.__SQUADPILOT_WEBMCP__.callTool(\n  "run_treasury_audit",\n  { walletAddress: "infra-multisig" }\n)`}
                    </pre>
                  </div>

                  <div className="theme-subcard rounded-xl p-3">
                    <div className="flex items-center justify-between">
                      <span
                        className="font-mono-num text-[10px] font-bold uppercase"
                        style={{ color: "var(--accent-teal)" }}
                      >
                        2. HTTP MCP Bridge (Claude Code / Codex)
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          const origin =
                            typeof window !== "undefined" ? window.location.origin : "http://localhost:3000";
                          const headerFlag =
                            mcpAccessMode === "enterprise-restricted"
                              ? ` --header "x-squadpilot-handshake: ${mcpHandshakeKey || "<YOUR_HANDSHAKE_KEY>"}"`
                              : "";
                          void navigator.clipboard.writeText(
                            `claude mcp add --transport http squadpilot ${origin}/api/mcp${headerFlag}`
                          );
                          setCopiedCmd(true);
                          setTimeout(() => setCopiedCmd(false), 1800);
                        }}
                        className="inline-flex cursor-pointer items-center gap-1 rounded px-2 py-0.5 font-mono-num text-[10px]"
                        style={{
                          backgroundColor: "var(--bg-card)",
                          color: "var(--text-primary)",
                          border: "1px solid var(--border-input)",
                        }}
                      >
                        <Copy className="h-3 w-3" /> {copiedCmd ? "Copied!" : "Copy"}
                      </button>
                    </div>
                    <pre
                      className="mt-1.5 overflow-x-auto rounded-lg p-2 font-mono-num text-[10px]"
                      style={{
                        backgroundColor: "var(--bg-code)",
                        color: "var(--text-code)",
                      }}
                    >
                      claude mcp add --transport http squadpilot http://localhost:3000/api/mcp
                    </pre>
                  </div>
                </div>
              </div>
            )}
            </aside>
          </div>
        </div>

        {/* Mandatory CoinGecko Attribution + Moved WebMCP Info Footer */}
        <footer
          className="mt-8 space-y-3 border-t pt-5 text-xs"
          style={{ borderColor: "var(--border-card)", color: "var(--text-secondary)" }}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              {uiMode === "standard"
                ? "SquadPilot — Simple Solana Treasury Health & Rebalance Assistant."
                : "SquadPilot — Autonomous Solana DAO & Multisig Treasury Copilot (WebMCP 1.0 + Dual-Control)."}
            </div>
            <div className="flex flex-wrap items-center gap-3 font-mono-num">
              <a
                href="https://www.coingecko.com/en/api"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-semibold underline decoration-dotted underline-offset-4"
                style={{ color: "var(--accent-teal)" }}
              >
                Powered by CoinGecko API
                <ArrowUpRight className="h-3 w-3" />
              </a>
              {uiMode === "expert" && (
                <>
                  <span>·</span>
                  <span>Live Balances via Solana Mainnet RPC</span>
                </>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  if (uiMode === "standard") switchUiMode("expert");
                  setActiveView("webmcp_inspector");
                  setControlTab("external");
                }}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 font-mono-num text-[11px] font-bold uppercase transition"
                style={{
                  backgroundColor: "var(--bg-butter)",
                  color: "var(--text-primary)",
                  border: "1px solid var(--border-card)",
                }}
              >
                <Cpu className="h-3.5 w-3.5" style={{ color: "var(--accent-ochre)" }} />
                {webMcpBindings.length > 0
                  ? `WebMCP ${webMcpMode === "native" ? "Native" : "Polyfill"} (${webMcpBindings.length}) · ${SQUADPILOT_TOOL_SPECS.length} Tools`
                  : `WebMCP 1.0 Ready · ${SQUADPILOT_TOOL_SPECS.length} Tools`}
              </button>
              <a
                href="/.well-known/webmcp.json"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 rounded-full px-3 py-1 font-mono-num text-[11px] font-bold uppercase transition"
                style={{
                  backgroundColor: "var(--bg-card)",
                  color: "var(--text-primary)",
                  border: "1px solid var(--border-card)",
                }}
              >
                /.well-known/webmcp.json
                <ArrowUpRight className="h-3 w-3" />
              </a>
              <a
                href="/api/mcp"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 rounded-full px-3 py-1 font-mono-num text-[11px] font-bold uppercase transition"
                style={{
                  backgroundColor: "var(--accent-pill-bg)",
                  color: "var(--accent-teal)",
                  border: "1px solid var(--border-card)",
                }}
              >
                HTTP MCP: /api/mcp
                <ArrowUpRight className="h-3 w-3" />
              </a>
            </div>
            <span className="font-mono-num text-[11px]" style={{ color: "var(--text-muted)" }}>
              Zero-Storage Keys · SSRF &amp; Prompt Guard · WebMCP 1.0
            </span>
          </div>
        </footer>
      </div>

      {/* Settings Popup Dialog (Appearance Light/Dark + BYOK Config) */}
      {settingsOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="SquadPilot Settings"
          onClick={() => setSettingsOpen(false)}
        >
          <div
            className="theme-card max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between border-b pb-3" style={{ borderColor: "var(--border-card)" }}>
              <div className="flex items-center gap-2">
                <Settings className="h-4 w-4" style={{ color: "var(--accent-teal)" }} />
                <h2 className="font-editorial text-lg font-bold">Settings</h2>
              </div>
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                aria-label="Close Settings"
                className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full transition"
                style={{
                  backgroundColor: "var(--bg-subcard)",
                  color: "var(--text-secondary)",
                  border: "1px solid var(--border-card)",
                }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-4">
              {uiMode === "expert" && (
                <div className="theme-subcard rounded-xl p-3.5">
                  <span
                    className="font-mono-num text-[10px] font-bold uppercase tracking-wider"
                    style={{ color: "var(--text-muted)" }}
                  >
                    Dual-Control Mode (Right Panel)
                  </span>
                  <div className="mt-2 grid grid-cols-2 gap-2 font-mono-num text-xs font-bold">
                    <button
                      type="button"
                      onClick={() => {
                        setExternalFeedOpen(false);
                        setControlTab("byok");
                      }}
                      className="flex cursor-pointer items-center justify-center gap-1.5 rounded-xl py-2.5 transition"
                      style={
                        controlTab === "byok" && !externalFeedOpen
                          ? {
                              backgroundColor: "var(--accent-primary)",
                              color: "var(--accent-primary-text)",
                            }
                          : {
                              backgroundColor: "var(--bg-card)",
                              color: "var(--text-secondary)",
                              border: "1px solid var(--border-card)",
                            }
                      }
                    >
                      <Bot className="h-3.5 w-3.5" />
                      BYOK AI Agent
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setExternalFeedOpen(true);
                        setControlTab("external");
                      }}
                      className="flex cursor-pointer items-center justify-center gap-1.5 rounded-xl py-2.5 transition"
                      style={
                        controlTab === "external" || externalFeedOpen
                          ? {
                              backgroundColor: "var(--accent-primary)",
                              color: "var(--accent-primary-text)",
                            }
                          : {
                              backgroundColor: "var(--bg-card)",
                              color: "var(--text-secondary)",
                              border: "1px solid var(--border-card)",
                            }
                      }
                    >
                      <Terminal className="h-3.5 w-3.5" />
                      External Agents
                    </button>
                  </div>
                </div>
              )}

              {/* Theme Selector (Light vs Dark with Web Icons, No Emojis) */}
              <div className="theme-subcard rounded-xl p-3.5">
                <span
                  className="font-mono-num text-[10px] font-bold uppercase tracking-wider"
                  style={{ color: "var(--text-muted)" }}
                >
                  Appearance
                </span>
                <div className="mt-2 grid grid-cols-2 gap-2 font-mono-num text-xs font-bold">
                  <button
                    type="button"
                    onClick={() => applyTheme(false)}
                    className="flex cursor-pointer items-center justify-center gap-2 rounded-xl py-2.5 transition"
                    style={
                      !darkMode
                        ? {
                            backgroundColor: "var(--accent-primary)",
                            color: "var(--accent-primary-text)",
                          }
                        : {
                            backgroundColor: "var(--bg-card)",
                            color: "var(--text-secondary)",
                            border: "1px solid var(--border-card)",
                          }
                    }
                  >
                    <Sun className="h-4 w-4" />
                    Light Mode
                  </button>
                  <button
                    type="button"
                    onClick={() => applyTheme(true)}
                    className="flex cursor-pointer items-center justify-center gap-2 rounded-xl py-2.5 transition"
                    style={
                      darkMode
                        ? {
                            backgroundColor: "var(--accent-primary)",
                            color: "var(--accent-primary-text)",
                          }
                        : {
                            backgroundColor: "var(--bg-card)",
                            color: "var(--text-secondary)",
                            border: "1px solid var(--border-card)",
                          }
                    }
                  >
                    <Moon className="h-4 w-4" />
                    Dark Mode
                  </button>
                </div>
              </div>

              {/* BYOK AI Provider & Key Configuration */}
              <div className="theme-subcard space-y-3 rounded-xl p-3.5 text-xs">
                <div className="flex items-center justify-between">
                  <span
                    className="font-mono-num text-[10px] font-bold uppercase tracking-wider"
                    style={{ color: "var(--text-muted)" }}
                  >
                    AI Assistant (BYOK)
                  </span>
                  <span className="font-mono-num text-[10px]" style={{ color: "var(--accent-teal)" }}>
                    Stored in browser memory only
                  </span>
                </div>

                <div className={uiMode === "expert" ? "grid grid-cols-2 gap-2" : ""}>
                  <label className="block">
                    <span
                      className="font-mono-num text-[10px] uppercase"
                      style={{ color: "var(--text-muted)" }}
                    >
                      Provider
                    </span>
                    <select
                      value={provider}
                      disabled={agentRunning}
                      onChange={(e) => {
                        const p = e.target.value as ByokProvider;
                        setProvider(p);
                        setModelName(
                          p === "gemini"
                            ? "gemini-3.5-flash-lite"
                            : p === "openrouter"
                              ? "google/gemini-2.5-flash"
                              : "gpt-4o-mini"
                        );
                      }}
                      className="mt-1 w-full rounded-lg px-2.5 py-2 font-mono-num text-xs"
                      style={{
                        backgroundColor: "var(--bg-input)",
                        color: "var(--text-primary)",
                        border: "1px solid var(--border-input)",
                      }}
                    >
                      <option value="gemini">Google Gemini API</option>
                      <option value="openrouter">OpenRouter</option>
                      {uiMode === "expert" && (
                        <option value="openai-compatible">OpenAI-Compatible</option>
                      )}
                    </select>
                  </label>

                  {uiMode === "expert" && (
                    <label className="block">
                      <span
                        className="font-mono-num text-[10px] uppercase"
                        style={{ color: "var(--text-muted)" }}
                      >
                        Model ID
                      </span>
                      <input
                        type="text"
                        value={modelName}
                        disabled={agentRunning}
                        onChange={(e) => setModelName(e.target.value)}
                        className="mt-1 w-full rounded-lg px-2.5 py-2 font-mono-num text-xs"
                        style={{
                          backgroundColor: "var(--bg-input)",
                          color: "var(--text-primary)",
                          border: "1px solid var(--border-input)",
                        }}
                      />
                    </label>
                  )}
                </div>

                {uiMode === "expert" && provider === "openai-compatible" && (
                  <label className="block">
                    <span
                      className="font-mono-num text-[10px] uppercase"
                      style={{ color: "var(--text-muted)" }}
                    >
                      Base URL
                    </span>
                    <input
                      type="text"
                      value={customBaseUrl}
                      disabled={agentRunning}
                      onChange={(e) => setCustomBaseUrl(e.target.value)}
                      className="mt-1 w-full rounded-lg px-2.5 py-2 font-mono-num text-xs"
                      style={{
                        backgroundColor: "var(--bg-input)",
                        color: "var(--text-primary)",
                        border: "1px solid var(--border-input)",
                      }}
                    />
                  </label>
                )}

                <label className="block">
                  <span
                    className="flex items-center gap-1 font-mono-num text-[10px] uppercase"
                    style={{ color: "var(--text-muted)" }}
                  >
                    <KeyRound className="h-3 w-3" style={{ color: "var(--accent-ochre)" }} />
                    {uiMode === "standard" ? "Your AI Key" : "BYOK API Key"}
                  </span>
                  <input
                    type="password"
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder={
                      provider === "gemini"
                        ? "Paste your free Gemini API key..."
                        : "Paste OpenRouter / OpenAI key..."
                    }
                    className="mt-1 w-full rounded-lg px-3 py-2 font-mono-num text-xs"
                    style={{
                      backgroundColor: "var(--bg-input)",
                      color: "var(--text-primary)",
                      border: "1px solid var(--border-input)",
                    }}
                  />
                </label>
              </div>

              {/* Privacy & Security Controls */}
              <div className="theme-subcard space-y-2.5 rounded-xl p-3.5 text-xs">
                <div className="flex items-center justify-between">
                  <span
                    className="font-mono-num text-[10px] font-bold uppercase tracking-wider"
                    style={{ color: "var(--text-muted)" }}
                  >
                    Security &amp; Privacy
                  </span>
                  <span className="font-mono-num text-[10px]" style={{ color: "var(--accent-teal)" }}>
                    HTTPS-only · Redacted errors
                  </span>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold" style={{ color: "var(--text-primary)" }}>
                      Privacy Shield (Mask USD &amp; Wallet)
                    </div>
                    <div className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                      Hide exact dollar amounts &amp; wallet characters during remote screen-share.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => applyPrivacyMode(!privacyMode)}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3 py-1.5 font-mono-num text-[11px] font-bold transition"
                    style={
                      privacyMode
                        ? {
                            backgroundColor: "var(--accent-primary)",
                            color: "var(--accent-primary-text)",
                          }
                        : {
                            backgroundColor: "var(--bg-card)",
                            color: "var(--text-secondary)",
                            border: "1px solid var(--border-card)",
                          }
                    }
                  >
                    {privacyMode ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    {privacyMode ? "Hidden" : "Visible"}
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2.5" style={{ borderColor: "var(--border-card)" }}>
                  <span className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                    Clear BYOK key, chat log, traces &amp; saved preferences.
                  </span>
                  <button
                    type="button"
                    onClick={wipeSessionData}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1.5 font-mono-num text-[11px] font-bold transition"
                    style={{
                      backgroundColor: "var(--accent-danger-bg)",
                      color: "var(--accent-danger)",
                      border: "1px solid var(--border-card)",
                    }}
                  >
                    <Trash2 className="h-3 w-3" />
                    {sessionWiped ? "Wiped!" : "Wipe Session"}
                  </button>
                </div>

                {/* Enterprise MCP Secret Handshake Lock */}
                <div className="space-y-2 border-t pt-2.5" style={{ borderColor: "var(--border-card)" }}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold" style={{ color: "var(--text-primary)" }}>
                      MCP Access Gate (Deployment Lock)
                    </span>
                    <span
                      className="rounded-full px-2 py-0.5 font-mono-num text-[10px] font-bold uppercase"
                      style={{
                        backgroundColor:
                          mcpAccessMode === "enterprise-restricted"
                            ? "var(--accent-danger-bg)"
                            : "var(--accent-pill-bg)",
                        color:
                          mcpAccessMode === "enterprise-restricted"
                            ? "var(--accent-danger)"
                            : "var(--accent-teal)",
                      }}
                    >
                      {mcpAccessMode === "enterprise-restricted"
                        ? mcpSyncBlocked
                          ? "Locked · Auth Needed"
                          : "Enterprise Locked"
                        : "Public Demo"}
                    </span>
                  </div>
                  <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                    {mcpEnvEnforced
                      ? "Enforced by server MCP_SECRET_KEY. Enter your org Secret Handshake Key below to unlock this browser session."
                      : "Require a Secret Handshake Key before any external agent can access /api/mcp or treasury APIs."}
                  </p>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="password"
                      value={mcpHandshakeKey}
                      onChange={(e) => {
                        setMcpHandshakeKey(e.target.value);
                        setMcpAccessErr(null);
                      }}
                      placeholder="Secret Handshake Key (blank auto-generates)..."
                      className="flex-1 rounded-lg px-2.5 py-1.5 font-mono-num text-xs"
                      style={{
                        backgroundColor: "var(--bg-input)",
                        color: "var(--text-primary)",
                        border: "1px solid var(--border-input)",
                      }}
                    />
                    {mcpHandshakeKey && (
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard.writeText(mcpHandshakeKey);
                          setCopiedHandshake(true);
                          setTimeout(() => setCopiedHandshake(false), 1600);
                        }}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1.5 font-mono-num text-[11px] font-bold"
                        style={{
                          backgroundColor: "var(--bg-card)",
                          color: "var(--text-primary)",
                          border: "1px solid var(--border-input)",
                        }}
                      >
                        <Copy className="h-3 w-3" />
                        {copiedHandshake ? "Copied" : "Copy"}
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {!mcpEnvEnforced && mcpAccessMode === "public-demo" && (
                      <button
                        type="button"
                        onClick={() => void handleToggleMcpLock(true)}
                        className="cursor-pointer rounded-lg px-3 py-1.5 font-mono-num text-[11px] font-bold transition"
                        style={{
                          backgroundColor: "var(--accent-primary)",
                          color: "var(--accent-primary-text)",
                        }}
                      >
                        Enable Secret Handshake Lock
                      </button>
                    )}
                    {mcpAccessMode === "enterprise-restricted" && (
                      <>
                        <button
                          type="button"
                          onClick={() => void refreshMcpAccessStatus()}
                          className="cursor-pointer rounded-lg px-3 py-1.5 font-mono-num text-[11px] font-bold transition"
                          style={{
                            backgroundColor: "var(--accent-primary)",
                            color: "var(--accent-primary-text)",
                          }}
                        >
                          Verify Session Key
                        </button>
                        {!mcpEnvEnforced && (
                          <button
                            type="button"
                            onClick={() => void handleToggleMcpLock(false)}
                            className="cursor-pointer rounded-lg px-3 py-1.5 font-mono-num text-[11px] font-bold transition"
                            style={{
                              backgroundColor: "var(--bg-card)",
                              color: "var(--text-secondary)",
                              border: "1px solid var(--border-card)",
                            }}
                          >
                            Return to Public Demo
                          </button>
                        )}
                      </>
                    )}
                  </div>
                  {mcpAccessErr && (
                    <div className="text-[11px] font-medium" style={{ color: "var(--accent-danger)" }}>
                      {mcpAccessErr}
                    </div>
                  )}
                  {mcpAccessMsg && (
                    <div className="text-[11px] font-medium" style={{ color: "var(--accent-teal)" }}>
                      {mcpAccessMsg}
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="cursor-pointer rounded-xl px-5 py-2 font-mono-num text-xs font-extrabold uppercase transition"
                style={{
                  backgroundColor: "var(--accent-primary)",
                  color: "var(--accent-primary-text)",
                }}
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
