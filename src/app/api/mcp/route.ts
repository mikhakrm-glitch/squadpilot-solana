import { NextResponse } from "next/server";
import {
  authorizeMcpRequest,
  executeServerMcpTool,
  getMcpAccessStatus,
  getServerSyncPayload,
  recordServerMcpLifecycleEvent,
} from "@/lib/mcp/serverState";
import { checkRateLimit, extractClientIp, redactSecrets } from "@/lib/security/guard";
import { SQUADPILOT_TOOL_SPECS } from "@/lib/webmcp/tools";

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  if (searchParams.get("sync") === "1") {
    const rl = checkRateLimit(`mcp-sync:${extractClientIp(request)}`, 80, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: `Rate limit exceeded. Retry in ${rl.retryAfterSec}s.` },
        { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
      );
    }
    const auth = authorizeMcpRequest(request, undefined, { recordBlockEvent: false });
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }
    return NextResponse.json(getServerSyncPayload());
  }

  const access = getMcpAccessStatus();
  if (access.locked) {
    return NextResponse.json({
      protocol: "model-context-protocol",
      transport: "http-jsonrpc",
      accessMode: access.mode,
      authRequired: true,
      acceptedHeaders: ["Authorization: Bearer <MCP_SECRET_KEY>", "x-squadpilot-handshake"],
      server: { name: "squadpilot-mcp", version: "0.1.0" },
    });
  }

  return NextResponse.json({
    protocol: "model-context-protocol",
    transport: "http-jsonrpc",
    accessMode: access.mode,
    authRequired: false,
    server: { name: "squadpilot-mcp", version: "0.1.0" },
    toolsCount: SQUADPILOT_TOOL_SPECS.length,
    tools: SQUADPILOT_TOOL_SPECS.map((t) => t.name),
    claudeCodeCmd: "claude mcp add --transport http squadpilot http://localhost:3000/api/mcp",
  });
}

const MAX_MCP_BODY_BYTES = 64 * 1024;

export async function POST(request: Request) {
  const rl = checkRateLimit(`mcp:${extractClientIp(request)}`, 60, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32029, message: `Rate limit exceeded. Retry in ${rl.retryAfterSec}s.` },
      },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
    );
  }

  let body: JsonRpcRequest;
  try {
    const rawText = await request.text();
    if (rawText.length > MAX_MCP_BODY_BYTES) {
      return NextResponse.json(
        { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Payload too large." } },
        { status: 413 }
      );
    }
    const parsed = JSON.parse(rawText) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return NextResponse.json(
        {
          jsonrpc: "2.0",
          id: null,
          error: { code: -32600, message: "Invalid JSON-RPC request object (batches unsupported)." },
        },
        { status: 400 }
      );
    }
    body = parsed as JsonRpcRequest;
  } catch {
    return NextResponse.json(
      { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } },
      { status: 400 }
    );
  }

  const auth = authorizeMcpRequest(request, body.params, { recordBlockEvent: true });
  if (!auth.ok) {
    return NextResponse.json(
      {
        jsonrpc: "2.0",
        id: body.id ?? null,
        error: { code: -32001, message: auth.error },
      },
      { status: auth.status }
    );
  }

  const id = body.id ?? null;
  const method = body.method || "";

  if (method === "initialize") {
    recordServerMcpLifecycleEvent("initialize", "External MCP client initialized session");
    return NextResponse.json({
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: "2025-03-26",
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "squadpilot-mcp", version: "0.1.0" },
      },
    });
  }

  if (method === "notifications/initialized") {
    if (id === null || id === undefined) {
      return new NextResponse(null, { status: 202 });
    }
    return NextResponse.json({ jsonrpc: "2.0", id, result: {} });
  }

  if (method === "ping") {
    return NextResponse.json({ jsonrpc: "2.0", id, result: {} });
  }

  if (method === "tools/list") {
    recordServerMcpLifecycleEvent(
      "tools/list",
      `Listed ${SQUADPILOT_TOOL_SPECS.length} WebMCP treasury tools`
    );
    return NextResponse.json({
      jsonrpc: "2.0",
      id,
      result: {
        tools: SQUADPILOT_TOOL_SPECS.map((t) => ({
          name: t.name,
          description: t.description,
          inputSchema: t.inputSchema,
          annotations: t.readOnlyHint !== undefined ? { readOnlyHint: t.readOnlyHint } : undefined,
        })),
      },
    });
  }

  if (method === "tools/call") {
    const params = body.params || {};
    const name = typeof params.name === "string" ? params.name : "";
    const args =
      params.arguments && typeof params.arguments === "object"
        ? (params.arguments as Record<string, unknown>)
        : {};

    const res = await executeServerMcpTool(name, args);
    if (!res.ok) {
      return NextResponse.json({
        jsonrpc: "2.0",
        id,
        result: {
          isError: true,
          content: [{ type: "text", text: redactSecrets(res.error) }],
        },
      });
    }

    return NextResponse.json({
      jsonrpc: "2.0",
      id,
      result: {
        isError: false,
        content: [{ type: "text", text: JSON.stringify(res.data, null, 2) }],
      },
    });
  }

  return NextResponse.json(
    {
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    },
    { status: 404 }
  );
}
