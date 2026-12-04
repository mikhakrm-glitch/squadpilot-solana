import type { CoinGeckoMode } from "../types";

interface CacheEntry<T> {
  expiresAt: number;
  value: T;
}

const TTL_MS = 45_000;
const cache = new Map<string, CacheEntry<unknown>>();

function getCached<T>(key: string): T | null {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    cache.delete(key);
    return null;
  }
  return hit.value as T;
}

function setCached<T>(key: string, value: T): T {
  cache.set(key, { value, expiresAt: Date.now() + TTL_MS });
  return value;
}

export function getCoinGeckoConfig(): {
  baseUrl: string;
  headers: Record<string, string>;
  mode: CoinGeckoMode;
} {
  const apiKey = (process.env.COINGECKO_API_KEY || "").trim();
  const tier = (process.env.COINGECKO_API_TIER || "pro").trim().toLowerCase();

  if (apiKey && tier === "pro") {
    return {
      baseUrl: "https://pro-api.coingecko.com/api/v3/onchain",
      headers: {
        Accept: "application/json",
        "x-cg-pro-api-key": apiKey,
        "User-Agent": "SquadPilot-Solana-Hackathon/1.0",
      },
      mode: "coingecko-pro",
    };
  }
  if (apiKey && tier === "demo") {
    return {
      baseUrl: "https://api.coingecko.com/api/v3/onchain",
      headers: {
        Accept: "application/json",
        "x-cg-demo-api-key": apiKey,
        "User-Agent": "SquadPilot-Solana-Hackathon/1.0",
      },
      mode: "coingecko-demo",
    };
  }
  return {
    baseUrl: "https://api.geckoterminal.com/api/v2",
    headers: {
      Accept: "application/json",
      "User-Agent": "SquadPilot-Solana-Hackathon/1.0",
    },
    mode: "geckoterminal-public",
  };
}

async function fetchCgJson<T>(path: string): Promise<{ data: T; mode: CoinGeckoMode }> {
  const cfg = getCoinGeckoConfig();
  const cacheKey = `${cfg.mode}:${path}`;
  const cached = getCached<{ data: T; mode: CoinGeckoMode }>(cacheKey);
  if (cached) return cached;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch(`${cfg.baseUrl}${path}`, {
      headers: cfg.headers,
      signal: controller.signal,
    });
    if (!res.ok && cfg.mode !== "geckoterminal-public") {
      const fb = await fetch(`https://api.geckoterminal.com/api/v2${path}`, {
        headers: { Accept: "application/json", "User-Agent": "SquadPilot-Solana-Hackathon/1.0" },
      });
      if (!fb.ok) throw new Error(`CoinGecko Onchain HTTP ${fb.status}`);
      const json = (await fb.json()) as T;
      return setCached(cacheKey, { data: json, mode: "geckoterminal-public" });
    }
    if (!res.ok) throw new Error(`CoinGecko Onchain HTTP ${res.status}`);
    const json = (await res.json()) as T;
    return setCached(cacheKey, { data: json, mode: cfg.mode });
  } finally {
    clearTimeout(timer);
  }
}

export interface TokenMarketQuote {
  mint: string;
  symbol: string;
  name: string;
  priceUsd: number;
  reserveUsd: number | null;
}

/**
 * Batch-prices up to 30 Solana SPL mints in a single CoinGecko Onchain API request
 * via `/networks/solana/tokens/multi/{addresses}`.
 */
export async function fetchSolanaTokensMulti(mints: string[]): Promise<{
  quotes: Map<string, TokenMarketQuote>;
  mode: CoinGeckoMode;
}> {
  const quotes = new Map<string, TokenMarketQuote>();
  const unique = Array.from(new Set(mints)).slice(0, 30);
  if (unique.length === 0) {
    return { quotes, mode: getCoinGeckoConfig().mode };
  }

  const encoded = unique.map((m) => encodeURIComponent(m)).join(",");
  const { data, mode } = await fetchCgJson<{
    data?: Array<{
      attributes?: {
        address?: string;
        symbol?: string;
        name?: string;
        price_usd?: string | null;
        total_reserve_in_usd?: string | null;
      };
    }>;
  }>(`/networks/solana/tokens/multi/${encoded}`);

  for (const item of data?.data || []) {
    const a = item.attributes;
    if (!a?.address) continue;
    const priceUsd = parseFloat(a.price_usd || "0") || 0;
    const reserveUsd = a.total_reserve_in_usd ? parseFloat(a.total_reserve_in_usd) || null : null;
    quotes.set(a.address, {
      mint: a.address,
      symbol: (a.symbol || a.address.slice(0, 4)).toUpperCase(),
      name: a.name || a.symbol || "Solana Token",
      priceUsd,
      reserveUsd,
    });
  }

  return { quotes, mode };
}

export interface TopPoolInfo {
  poolAddress: string;
  dex: string;
  reserveUsd: number;
}

export async function fetchTopPoolForMint(mint: string): Promise<TopPoolInfo | null> {
  try {
    const { data } = await fetchCgJson<{
      data?: Array<{
        attributes?: { address?: string; reserve_in_usd?: string | null };
        relationships?: { dex?: { data?: { id?: string } } };
      }>;
    }>(`/networks/solana/tokens/${encodeURIComponent(mint)}/pools?page=1`);

    let best: TopPoolInfo | null = null;
    for (const item of data?.data || []) {
      const addr = item.attributes?.address;
      const tvl = parseFloat(item.attributes?.reserve_in_usd || "0") || 0;
      const dexRaw = item.relationships?.dex?.data?.id || "solana-dex";
      if (addr && (!best || tvl > best.reserveUsd)) {
        best = {
          poolAddress: addr,
          dex: dexRaw.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()),
          reserveUsd: tvl,
        };
      }
    }
    return best;
  } catch {
    return null;
  }
}

export interface TokenSecurityInfo {
  top10HolderPct: number | null;
  mintAuthorityActive: boolean | null;
  freezeAuthorityActive: boolean | null;
}

export async function fetchTokenSecurityInfo(mint: string): Promise<TokenSecurityInfo | null> {
  try {
    const { data } = await fetchCgJson<{
      data?: {
        attributes?: {
          mint_authority?: string | null;
          freeze_authority?: string | null;
          holders?: { distribution_percentage?: { top_10?: string | number | null } };
        };
      };
    }>(`/networks/solana/tokens/${encodeURIComponent(mint)}/info`);

    const attr = data?.data?.attributes;
    if (!attr) return null;
    const top10Raw = attr.holders?.distribution_percentage?.top_10;
    const top10Parsed = top10Raw !== undefined && top10Raw !== null ? parseFloat(String(top10Raw)) : NaN;
    return {
      top10HolderPct: Number.isFinite(top10Parsed) ? Math.round(top10Parsed * 100) / 100 : null,
      mintAuthorityActive:
        attr.mint_authority === "yes" ? true : attr.mint_authority === "no" ? false : null,
      freezeAuthorityActive:
        attr.freeze_authority === "yes" ? true : attr.freeze_authority === "no" ? false : null,
    };
  } catch {
    return null;
  }
}
