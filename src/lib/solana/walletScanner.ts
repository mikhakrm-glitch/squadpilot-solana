export const SOL_MINT = "So11111111111111111111111111111111111111112";
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const USDT_MINT = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
export const PYUSD_MINT = "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo";

const SPL_TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKEN_2022_PROGRAM = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

const RPC_ENDPOINTS = [
  () => (process.env.SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com").trim(),
  () => "https://rpc.ankr.com/solana",
];

export interface ScannedRawBalance {
  mint: string;
  balanceUi: number;
  isNativeSol: boolean;
  program: "native" | "spl-token" | "token-2022";
}

export interface WalletScanResult {
  walletAddress: string;
  balances: ScannedRawBalance[];
  rpcLatencyMs: number;
  rpcEndpointUsed: string;
}

const scanCache = new Map<string, { expiresAt: number; value: WalletScanResult }>();
const CACHE_TTL_MS = 45_000;

async function rpcCall<T>(rpcUrl: string, method: string, params: unknown[]): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5500);
  try {
    const res = await fetch(rpcUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const json = (await res.json()) as { result?: T; error?: { message: string } };
    if (json.error) {
      throw new Error(json.error.message);
    }
    return json.result as T;
  } finally {
    clearTimeout(timer);
  }
}

interface ParsedTokenAccountItem {
  account?: {
    data?: {
      parsed?: {
        info?: {
          mint?: string;
          tokenAmount?: {
            uiAmount?: number | null;
            uiAmountString?: string;
          };
        };
      };
    };
  };
}

/**
 * Scans any live Solana Mainnet Base58 wallet or Squads Vault for:
 * - Native SOL balance (`getBalance`)
 * - All SPL Token & Token-2022 accounts (`getTokenAccountsByOwner`)
 */
export async function scanSolanaWalletLive(walletAddress: string): Promise<WalletScanResult> {
  const cached = scanCache.get(walletAddress);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.value;
  }

  const start = Date.now();
  let lastError = "Solana RPC unavailable";

  for (const getUrl of RPC_ENDPOINTS) {
    const rpcUrl = getUrl();
    try {
      const [balRes, splRes, t22Res] = await Promise.all([
        rpcCall<{ value?: number }>(rpcUrl, "getBalance", [walletAddress]),
        rpcCall<{ value?: ParsedTokenAccountItem[] }>(rpcUrl, "getTokenAccountsByOwner", [
          walletAddress,
          { programId: SPL_TOKEN_PROGRAM },
          { encoding: "jsonParsed" },
        ]),
        rpcCall<{ value?: ParsedTokenAccountItem[] }>(rpcUrl, "getTokenAccountsByOwner", [
          walletAddress,
          { programId: TOKEN_2022_PROGRAM },
          { encoding: "jsonParsed" },
        ]).catch(() => ({ value: [] })),
      ]);

      const agg = new Map<string, ScannedRawBalance>();
      const solUi = (balRes?.value ?? 0) / 1_000_000_000;
      if (solUi > 0) {
        agg.set(SOL_MINT, {
          mint: SOL_MINT,
          balanceUi: solUi,
          isNativeSol: true,
          program: "native",
        });
      }

      const ingestList = (
        items: ParsedTokenAccountItem[] | undefined,
        program: "spl-token" | "token-2022"
      ) => {
        for (const item of items || []) {
          const info = item.account?.data?.parsed?.info;
          const mint = info?.mint;
          const amt =
            info?.tokenAmount?.uiAmount ??
            (info?.tokenAmount?.uiAmountString ? parseFloat(info.tokenAmount.uiAmountString) : 0);
          if (!mint || !Number.isFinite(amt) || amt <= 0) continue;

          const existing = agg.get(mint);
          if (existing) {
            existing.balanceUi += amt;
          } else {
            agg.set(mint, {
              mint,
              balanceUi: amt,
              isNativeSol: false,
              program,
            });
          }
        }
      };

      ingestList(splRes?.value, "spl-token");
      ingestList(t22Res?.value, "token-2022");

      const result: WalletScanResult = {
        walletAddress,
        balances: Array.from(agg.values()),
        rpcLatencyMs: Date.now() - start,
        rpcEndpointUsed: rpcUrl.replace(/^https?:\/\//, "").split("/")[0],
      };
      scanCache.set(walletAddress, { expiresAt: Date.now() + CACHE_TTL_MS, value: result });
      return result;
    } catch (err) {
      lastError = err instanceof Error ? err.message : "RPC error";
    }
  }

  throw new Error(`Failed to scan Solana wallet on Mainnet RPC: ${lastError}`);
}
