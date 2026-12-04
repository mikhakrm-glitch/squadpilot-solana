import {
  fetchSolanaTokensMulti,
  fetchTokenSecurityInfo,
  fetchTopPoolForMint,
} from "../coingecko/client";
import { sanitizeUntrustedText } from "../security/guard";
import {
  PYUSD_MINT,
  scanSolanaWalletLive,
  SOL_MINT,
  USDC_MINT,
  USDT_MINT,
} from "../solana/walletScanner";
import type { DataCitation, TreasuryHolding, TreasuryPolicyConfig } from "../types";
import {
  buildSnapshotFromHoldings,
  buildTreasurySnapshot,
  DEMO_DAO_PRESETS,
} from "./engine";

const BASE58_ADDR = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const STABLECOIN_MINTS = new Set([USDC_MINT, USDT_MINT, PYUSD_MINT]);

export async function scanAndBuildLiveSnapshot(
  walletInput: string,
  policies: TreasuryPolicyConfig
) {
  const raw = walletInput.trim();
  if (raw.toLowerCase() === "defi-dao") {
    return buildTreasurySnapshot(DEMO_DAO_PRESETS[0].walletAddress, policies);
  }
  if (raw.toLowerCase() === "infra-multisig") {
    return buildTreasurySnapshot(DEMO_DAO_PRESETS[1].walletAddress, policies);
  }
  if (DEMO_DAO_PRESETS.some((p) => p.walletAddress === raw)) {
    return buildTreasurySnapshot(raw, policies);
  }

  if (!BASE58_ADDR.test(raw)) {
    throw new Error(
      "Invalid Solana wallet address. Provide a Base58 address (32-44 chars), 'defi-dao', or 'infra-multisig'."
    );
  }

  const fetchedAtIso = new Date().toISOString();
  const scan = await scanSolanaWalletLive(raw);
  const citations: DataCitation[] = [
    {
      provider: "Solana Mainnet RPC",
      endpoint: `${scan.rpcEndpointUsed} (getBalance + getTokenAccountsByOwner)`,
      fetchedAtIso,
      detail: `Scanned ${scan.balances.length} non-zero SPL/native balances in ${scan.rpcLatencyMs}ms`,
    },
  ];

  const mints = scan.balances.map((b) => b.mint);
  const { quotes, mode } = await fetchSolanaTokensMulti(mints);

  citations.push({
    provider: "CoinGecko Onchain API",
    endpoint: `/networks/solana/tokens/multi/${Math.min(mints.length, 30)}_mints`,
    fetchedAtIso,
    detail: `Mode: ${mode} · Priced ${quotes.size} Solana tokens`,
  });

  const prelim = scan.balances
    .map((b) => {
      const q = quotes.get(b.mint);
      const isStable = STABLECOIN_MINTS.has(b.mint);
      const priceUsd = q?.priceUsd ?? (isStable ? 1.0 : 0);
      return {
        ...b,
        symbol: q?.symbol || (b.isNativeSol ? "SOL" : b.mint.slice(0, 4)),
        priceUsd,
        estValueUsd: b.balanceUi * priceUsd,
        reserveHintUsd: q?.reserveUsd ?? (isStable ? 50_000_000 : 100_000),
        isStable,
      };
    })
    .filter((h) => h.estValueUsd >= 0.5 || h.isNativeSol)
    .sort((a, b) => b.estValueUsd - a.estValueUsd)
    .slice(0, 10);

  const nonStableTop = prelim.filter((h) => !h.isStable && h.mint !== SOL_MINT).slice(0, 4);
  const poolAndSecMap = new Map<
    string,
    {
      poolTvlUsd: number;
      poolAddress?: string;
      dex?: string;
      top10HolderPct?: number | null;
      mintAuth?: boolean | null;
      freezeAuth?: boolean | null;
    }
  >();

  await Promise.all(
    nonStableTop.map(async (h) => {
      const [topPool, sec] = await Promise.all([
        fetchTopPoolForMint(h.mint),
        fetchTokenSecurityInfo(h.mint),
      ]);
      poolAndSecMap.set(h.mint, {
        poolTvlUsd: topPool?.reserveUsd ?? h.reserveHintUsd,
        poolAddress: topPool?.poolAddress,
        dex: topPool?.dex,
        top10HolderPct: sec?.top10HolderPct ?? null,
        mintAuth: sec?.mintAuthorityActive ?? null,
        freezeAuth: sec?.freezeAuthorityActive ?? null,
      });
    })
  );

  if (nonStableTop.length > 0) {
    citations.push({
      provider: "CoinGecko Onchain API",
      endpoint: `/networks/solana/tokens/{mint}/pools & /info`,
      fetchedAtIso,
      detail: `Audited pool depth & Top-10 holder % for ${nonStableTop.map((x) => x.symbol).join(", ")}`,
    });
  }

  const holdingsInput: Array<Omit<TreasuryHolding, "valueUsd" | "sharePct" | "exitImpactPct">> =
    prelim.map((h) => {
      const extra = poolAndSecMap.get(h.mint);
      const poolTvlUsd =
        h.isStable
          ? 50_000_000
          : h.mint === SOL_MINT
            ? Math.max(h.reserveHintUsd, 25_000_000)
            : (extra?.poolTvlUsd ?? h.reserveHintUsd);

      return {
        symbol: sanitizeUntrustedText(h.symbol, 20) || "UNKNOWN",
        mint: h.mint,
        balanceUi: Math.round(h.balanceUi * 10_000) / 10_000,
        priceUsd: h.priceUsd,
        isStablecoin: h.isStable,
        poolTvlUsd: Math.round(poolTvlUsd),
        topPoolAddress: extra?.poolAddress ?? null,
        topPoolDex: extra?.dex ? sanitizeUntrustedText(extra.dex, 24) : null,
        top10HolderPct: extra?.top10HolderPct ?? null,
        mintAuthorityActive: extra?.mintAuth ?? null,
        freezeAuthorityActive: extra?.freezeAuth ?? null,
      };
    });

  return buildSnapshotFromHoldings(
    raw,
    `Live Solana Vault (${raw.slice(0, 4)}...${raw.slice(-4)})`,
    holdingsInput,
    policies,
    {
      dataMode: "live-solana-coingecko",
      dataSourceMode: mode,
      rpcLatencyMs: scan.rpcLatencyMs,
      citations,
    }
  );
}
