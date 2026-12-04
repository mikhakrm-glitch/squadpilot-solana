import { createHash, randomBytes, timingSafeEqual } from "crypto";

/**
 * Security & privacy primitives for SquadPilot:
 * - Constant-time Secret Handshake verification (`timingSafeEqual`)
 * - Strict HTTPS + SSRF protection for BYOK OpenAI-compatible endpoints
 * - API key & bearer secret redaction across logs and error payloads
 * - In-memory sliding-window rate limiter for API routes
 * - On-chain untrusted metadata sanitization
 * - Same-origin browser CSRF guard
 */

export function verifySecretConstantTime(provided: string, expected: string): boolean {
  if (!provided || !expected) return false;
  const hashA = createHash("sha256").update(provided, "utf8").digest();
  const hashB = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(hashA, hashB);
}

export function generateHandshakeKey(): string {
  return `sqp_hs_${randomBytes(18).toString("base64url")}`;
}

const PRIVATE_OR_LOCAL_HOST_PATTERNS: RegExp[] = [
  /^localhost$/i,
  /^127\./,
  /^0\.0\.0\.0$/,
  /^10\./,
  /^192\.168\./,
  /^169\.254\./, // Link-local & cloud metadata endpoints
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^\[?::1\]?$/i,
  /^\[?fe80:/i,
  /^\[?fc00:/i,
  /^\[?fd00:/i,
  /\.local$/i,
  /\.internal$/i,
  /\.localhost$/i,
];

export function validateSafeExternalHttpsUrl(
  rawUrl: string
): { ok: true; url: URL } | { ok: false; error: string } {
  const trimmed = (rawUrl || "").trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "Invalid URL format." };
  }

  if (parsed.protocol !== "https:") {
    return {
      ok: false,
      error: "Security policy requires https:// for custom AI endpoints.",
    };
  }

  if (parsed.username || parsed.password) {
    return {
      ok: false,
      error: "Embedded URL credentials are not permitted.",
    };
  }

  const host = parsed.hostname.toLowerCase();
  if (!host || PRIVATE_OR_LOCAL_HOST_PATTERNS.some((re) => re.test(host))) {
    return {
      ok: false,
      error: "Blocked private, loopback, or metadata network host (SSRF protection).",
    };
  }

  return { ok: true, url: parsed };
}

export function redactSecrets(input: string): string {
  if (!input) return "";
  return input
    .replace(/AIza[0-9A-Za-z\-_]{18,}/g, "[REDACTED_GEMINI_KEY]")
    .replace(/sk-[0-9A-Za-z\-_]{14,}/g, "[REDACTED_API_KEY]")
    .replace(/(Bearer\s+)[0-9A-Za-z\-_.=]{10,}/gi, "$1[REDACTED_TOKEN]")
    .replace(
      /(x-cg-(?:pro|demo)-api-key|api_key|apiKey|token)=([^&\s"']+)/gi,
      "$1=[REDACTED]"
    );
}

export function sanitizeUntrustedText(raw: string, maxLen = 64): string {
  if (typeof raw !== "string") return "";
  const cleaned = raw
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/[<>`]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, Math.max(1, maxLen - 3))}...`;
}

export function extractClientIp(request: Request): string {
  const cfIp = request.headers.get("cf-connecting-ip")?.trim();
  if (cfIp) return cfIp;
  const vercelIp = request.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim();
  if (vercelIp) return vercelIp;
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  const fwd = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return fwd || "local";
}

interface RateBucket {
  timestamps: number[];
}

const rateBuckets = new Map<string, RateBucket>();

export function checkRateLimit(
  bucketKey: string,
  maxRequests: number,
  windowMs: number
): { allowed: true } | { allowed: false; retryAfterSec: number } {
  const now = Date.now();
  const cutoff = now - windowMs;
  const entry = rateBuckets.get(bucketKey) ?? { timestamps: [] };
  entry.timestamps = entry.timestamps.filter((t) => t > cutoff);

  if (entry.timestamps.length >= maxRequests) {
    const oldest = entry.timestamps[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    rateBuckets.set(bucketKey, entry);
    return { allowed: false, retryAfterSec };
  }

  entry.timestamps.push(now);
  rateBuckets.set(bucketKey, entry);

  if (rateBuckets.size > 500) {
    const firstKey = rateBuckets.keys().next().value;
    if (firstKey) rateBuckets.delete(firstKey);
  }

  return { allowed: true };
}

export function isSameOriginBrowserRequest(request: Request): boolean {
  const host = request.headers.get("host");
  if (!host) return true;
  const origin = request.headers.get("origin");
  if (origin) {
    try {
      const originHost = new URL(origin).host;
      if (originHost !== host) return false;
    } catch {
      return false;
    }
  }
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite === "cross-site") {
    return false;
  }
  return true;
}

/**
 * Strict same-origin check for browser-only administrative actions (e.g. toggling
 * runtime MCP lock): requires an explicit matching Origin OR Sec-Fetch-Site=same-origin
 * so headerless non-browser clients cannot hijack /api/mcp/access.
 */
export function requireStrictBrowserSameOrigin(request: Request): boolean {
  if (!isSameOriginBrowserRequest(request)) return false;
  const host = request.headers.get("host");
  const origin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite && fetchSite !== "same-origin") return false;
  if (origin && host) {
    try {
      return new URL(origin).host === host;
    } catch {
      return false;
    }
  }
  return fetchSite === "same-origin";
}

export function maskWalletAddress(address: string): string {
  const trimmed = (address || "").trim();
  if (trimmed.length <= 10) return "••••";
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}
