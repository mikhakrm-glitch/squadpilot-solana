import { assertNonCustodialToolSpec } from "../security/nonCustodial";
import type {
  ToolCallerOrigin,
  WebMcpJsonSchema,
  WebMcpRegisteredTool,
  WebMcpTraceEntry,
} from "../types";

export interface ModelContextToolDescriptor {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: { readOnlyHint?: boolean };
  execute: (args: Record<string, unknown>) => Promise<unknown>;
}

export interface ModelContextLike {
  registerTool?: (tool: ModelContextToolDescriptor) => void;
  unregisterTool?: (name: string) => void;
  provideContext?: (context: { tools: ModelContextToolDescriptor[] }) => void;
  clearContext?: () => void;
}

export interface WindowSquadPilotWebMcpBridge {
  spec: "webmcp/1.0";
  mode: "native" | "polyfill";
  listTools: () => Array<{
    name: string;
    description: string;
    readOnlyHint?: boolean;
    inputSchema: Record<string, unknown>;
  }>;
  callTool: (name: string, args?: Record<string, unknown>) => Promise<unknown>;
}

declare global {
  interface Document {
    modelContext?: ModelContextLike;
  }
  interface Navigator {
    modelContext?: ModelContextLike;
  }
  interface Window {
    __SQUADPILOT_WEBMCP__?: WindowSquadPilotWebMcpBridge;
  }
}

export function validateToolArgs(
  schema: WebMcpJsonSchema,
  args: unknown
): { ok: true; cleanArgs: Record<string, unknown> } | { ok: false; error: string } {
  if (args !== undefined && args !== null && (typeof args !== "object" || Array.isArray(args))) {
    return { ok: false, error: "Tool arguments must be a JSON object." };
  }
  const cleanArgs: Record<string, unknown> = { ...((args as Record<string, unknown>) || {}) };
  for (const reqKey of schema.required || []) {
    const v = cleanArgs[reqKey];
    if (v === undefined || v === null || (typeof v === "string" && v.trim() === "")) {
      return { ok: false, error: `Missing required parameter: ${reqKey}` };
    }
  }

  for (const [key, prop] of Object.entries(schema.properties)) {
    const val = cleanArgs[key];
    if (val === undefined || val === null) continue;

    if (prop.type === "number") {
      if (typeof val === "boolean" || (typeof val === "string" && val.trim() === "")) {
        return { ok: false, error: `Parameter '${key}' must be a valid number.` };
      }
      const num = typeof val === "number" ? val : Number(val);
      if (!Number.isFinite(num)) {
        return { ok: false, error: `Parameter '${key}' must be a valid number.` };
      }
      if (prop.minimum !== undefined && num < prop.minimum) {
        return { ok: false, error: `Parameter '${key}' must be >= ${prop.minimum}.` };
      }
      if (prop.maximum !== undefined && num > prop.maximum) {
        return { ok: false, error: `Parameter '${key}' must be <= ${prop.maximum}.` };
      }
      cleanArgs[key] = num;
    } else if (prop.type === "string") {
      if (typeof val === "object") {
        return { ok: false, error: `Parameter '${key}' must be a string.` };
      }
      const str = String(val);
      if (prop.enum && !prop.enum.includes(str)) {
        return {
          ok: false,
          error: `Parameter '${key}' must be one of: ${prop.enum.join(", ")}.`,
        };
      }
      cleanArgs[key] = str;
    }
  }

  return { ok: true, cleanArgs };
}

export class WebMcpToolBus {
  private tools = new Map<string, WebMcpRegisteredTool>();
  private bindingTargets: Array<{ target: string; ctx: ModelContextLike }> = [];
  private installedPolyfillOnNav = false;
  private installedPolyfillOnDoc = false;

  registerAll(
    tools: WebMcpRegisteredTool[],
    onTrace: (entry: WebMcpTraceEntry) => void
  ): { boundTargets: string[]; nativeSupported: boolean; mode: "native" | "polyfill" } {
    this.tools.clear();
    for (const t of tools) {
      const guard = assertNonCustodialToolSpec(
        t.name,
        Object.keys(t.inputSchema?.properties || {})
      );
      if (!guard.ok) {
        throw new Error(guard.error);
      }
      this.tools.set(t.name, t);
    }

    const descriptors: ModelContextToolDescriptor[] = tools.map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: t.inputSchema as unknown as Record<string, unknown>,
      annotations: t.readOnlyHint !== undefined ? { readOnlyHint: t.readOnlyHint } : undefined,
      execute: async (rawArgs: Record<string, unknown>) =>
        this.invoke(t.name, rawArgs, "external-webmcp", onTrace),
    }));

    this.bindingTargets = [];
    const boundTargets: string[] = [];
    const hasNativeDoc = typeof document !== "undefined" && Boolean(document.modelContext);
    const hasNativeNav = typeof navigator !== "undefined" && Boolean(navigator.modelContext);
    const nativeSupported = hasNativeDoc || hasNativeNav;

    // Install spec-compliant polyfill on navigator.modelContext & document.modelContext if browser lacks native WebMCP
    if (typeof window !== "undefined") {
      const polyfillCtx: ModelContextLike = {
        provideContext: () => undefined,
        registerTool: () => undefined,
        unregisterTool: () => undefined,
        clearContext: () => undefined,
      };
      if (typeof document !== "undefined" && !document.modelContext) {
        try {
          Object.defineProperty(document, "modelContext", {
            value: polyfillCtx,
            configurable: true,
            writable: true,
          });
          this.installedPolyfillOnDoc = true;
        } catch {
          // ignore read-only document
        }
      }
      if (typeof navigator !== "undefined" && !navigator.modelContext) {
        try {
          Object.defineProperty(navigator, "modelContext", {
            value: polyfillCtx,
            configurable: true,
            writable: true,
          });
          this.installedPolyfillOnNav = true;
        } catch {
          // ignore read-only navigator
        }
      }

      window.__SQUADPILOT_WEBMCP__ = {
        spec: "webmcp/1.0",
        mode: nativeSupported ? "native" : "polyfill",
        listTools: () =>
          this.listTools().map((t) => ({
            name: t.name,
            description: t.description,
            readOnlyHint: t.readOnlyHint,
            inputSchema: t.inputSchema as unknown as Record<string, unknown>,
          })),
        callTool: (name: string, args: Record<string, unknown> = {}) =>
          this.invoke(name, args, "external-webmcp", onTrace),
      };
    }

    if (typeof document !== "undefined" && document.modelContext) {
      this.bindingTargets.push({ target: "document.modelContext", ctx: document.modelContext });
    }
    if (
      typeof navigator !== "undefined" &&
      navigator.modelContext &&
      navigator.modelContext !== (typeof document !== "undefined" ? document.modelContext : undefined)
    ) {
      this.bindingTargets.push({ target: "navigator.modelContext", ctx: navigator.modelContext });
    }

    for (const entry of this.bindingTargets) {
      try {
        if (typeof entry.ctx.provideContext === "function") {
          entry.ctx.provideContext({ tools: descriptors });
          boundTargets.push(entry.target);
        } else if (typeof entry.ctx.registerTool === "function") {
          for (const d of descriptors) {
            if (typeof entry.ctx.unregisterTool === "function") {
              try {
                entry.ctx.unregisterTool(d.name);
              } catch {
                // ignore if not previously registered
              }
            }
            entry.ctx.registerTool(d);
          }
          boundTargets.push(entry.target);
        }
      } catch {
        // Ignore browser-specific experimental WebMCP errors cleanly
      }
    }

    return {
      boundTargets,
      nativeSupported,
      mode: nativeSupported ? "native" : "polyfill",
    };
  }

  unregisterAll(): void {
    for (const entry of this.bindingTargets) {
      try {
        if (typeof entry.ctx.clearContext === "function") {
          entry.ctx.clearContext();
        } else if (typeof entry.ctx.unregisterTool === "function") {
          for (const name of this.tools.keys()) {
            entry.ctx.unregisterTool(name);
          }
        }
      } catch {
        // noop
      }
    }
    if (typeof window !== "undefined") {
      delete window.__SQUADPILOT_WEBMCP__;
      if (this.installedPolyfillOnDoc && typeof document !== "undefined") {
        try {
          delete (document as { modelContext?: ModelContextLike }).modelContext;
        } catch {
          // noop
        }
      }
      if (this.installedPolyfillOnNav && typeof navigator !== "undefined") {
        try {
          delete (navigator as { modelContext?: ModelContextLike }).modelContext;
        } catch {
          // noop
        }
      }
    }
    this.installedPolyfillOnDoc = false;
    this.installedPolyfillOnNav = false;
    this.bindingTargets = [];
    this.tools.clear();
  }

  listTools(): WebMcpRegisteredTool[] {
    return Array.from(this.tools.values());
  }

  async invoke(
    name: string,
    rawArgs: Record<string, unknown>,
    origin: ToolCallerOrigin,
    onTrace: (entry: WebMcpTraceEntry) => void
  ): Promise<unknown> {
    const start = typeof performance !== "undefined" ? performance.now() : Date.now();
    const custodialCheck = assertNonCustodialToolSpec(name, Object.keys(rawArgs || {}));
    if (!custodialCheck.ok) {
      const errOut = { ok: false, error: custodialCheck.error };
      onTrace({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        timestampIso: new Date().toISOString(),
        toolName: name,
        origin,
        args: rawArgs || {},
        ok: false,
        durationMs: 0,
        resultPreview: custodialCheck.error,
      });
      return errOut;
    }
    const tool = this.tools.get(name);
    if (!tool) {
      const errOut = { ok: false, error: `Unknown WebMCP tool: ${name}` };
      onTrace({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        timestampIso: new Date().toISOString(),
        toolName: name,
        origin,
        args: rawArgs || {},
        ok: false,
        durationMs: 0,
        resultPreview: errOut.error,
      });
      return errOut;
    }

    const validated = validateToolArgs(tool.inputSchema, rawArgs || {});
    if (!validated.ok) {
      const errOut = { ok: false, error: validated.error };
      onTrace({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        timestampIso: new Date().toISOString(),
        toolName: name,
        origin,
        args: rawArgs || {},
        ok: false,
        durationMs: 0,
        resultPreview: validated.error,
      });
      return errOut;
    }

    try {
      const result = await tool.execute(validated.cleanArgs, origin);
      const end = typeof performance !== "undefined" ? performance.now() : Date.now();
      const preview = JSON.stringify(result);
      onTrace({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        timestampIso: new Date().toISOString(),
        toolName: name,
        origin,
        args: validated.cleanArgs,
        ok: true,
        durationMs: Math.max(1, Math.round(end - start)),
        resultPreview: preview.length > 220 ? `${preview.slice(0, 217)}...` : preview,
      });
      return result;
    } catch (err) {
      const end = typeof performance !== "undefined" ? performance.now() : Date.now();
      const msg = err instanceof Error ? err.message : "Tool execution failed";
      onTrace({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        timestampIso: new Date().toISOString(),
        toolName: name,
        origin,
        args: validated.cleanArgs,
        ok: false,
        durationMs: Math.max(1, Math.round(end - start)),
        resultPreview: msg,
      });
      return { ok: false, error: msg };
    }
  }
}
