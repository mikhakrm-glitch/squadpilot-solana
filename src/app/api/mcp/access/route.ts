import { NextResponse } from "next/server";
import {
  authorizeMcpRequest,
  configureRuntimeMcpAccess,
  getMcpAccessStatus,
} from "@/lib/mcp/serverState";
import {
  checkRateLimit,
  extractClientIp,
  requireStrictBrowserSameOrigin,
} from "@/lib/security/guard";

export async function GET(request: Request) {
  const rl = checkRateLimit(`mcp-access-get:${extractClientIp(request)}`, 20, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: `Rate limit exceeded. Retry in ${rl.retryAfterSec}s.` },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
    );
  }

  const status = getMcpAccessStatus();
  const auth = authorizeMcpRequest(request, undefined, { recordBlockEvent: false });
  if (!auth.ok && auth.status === 429) {
    return NextResponse.json({ error: auth.error }, { status: 429 });
  }
  return NextResponse.json({
    ...status,
    callerAuthorized: auth.ok,
  });
}

export async function POST(request: Request) {
  if (!requireStrictBrowserSameOrigin(request)) {
    return NextResponse.json(
      { error: "Strict same-origin browser context required for MCP access control." },
      { status: 403 }
    );
  }

  const rl = checkRateLimit(`mcp-access:${extractClientIp(request)}`, 15, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: `Rate limit exceeded. Retry in ${rl.retryAfterSec}s.` },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
    );
  }

  let body: { enable?: boolean; currentKey?: string; newKey?: string };
  try {
    body = (await request.json()) as {
      enable?: boolean;
      currentKey?: string;
      newKey?: string;
    };
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const res = configureRuntimeMcpAccess({
    enable: Boolean(body.enable),
    currentKey: body.currentKey,
    newKey: body.newKey,
  });

  if (!res.ok) {
    return NextResponse.json({ error: res.error }, { status: res.statusCode });
  }

  return NextResponse.json({
    ok: true,
    status: res.status,
    handshakeKey: res.handshakeKey,
  });
}
