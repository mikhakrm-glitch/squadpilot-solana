/**
 * Client- & server-safe Non-Custodial Guardrails & Display Masking helpers.
 * Zero Node.js built-ins so browser components never bundle server crypto modules.
 */

const FORBIDDEN_CUSTODIAL_TOOL_RE =
  /(withdraw|transfer|send_sol|send_token|send_spl|drain|sign_tx|broadcast|execute_swap|swap_execute|approve_delegate|private_key|seed_phrase)/i;

const FORBIDDEN_CUSTODIAL_PARAM_RE =
  /^(recipient|destination|toAddress|privateKey|secretKey|seedPhrase|mnemonic)$/i;

export function assertNonCustodialToolSpec(
  toolName: string,
  propertyNames: string[] = []
): { ok: true } | { ok: false; error: string } {
  if (FORBIDDEN_CUSTODIAL_TOOL_RE.test(toolName)) {
    return {
      ok: false,
      error: `Blocked custodial tool '${toolName}': SquadPilot strictly forbids fund transfers, withdrawals, or private key operations.`,
    };
  }
  for (const prop of propertyNames) {
    if (FORBIDDEN_CUSTODIAL_PARAM_RE.test(prop)) {
      return {
        ok: false,
        error: `Blocked custodial parameter '${prop}' on '${toolName}': external destination/key inputs are forbidden.`,
      };
    }
  }
  return { ok: true };
}

export function maskWalletAddress(address: string): string {
  const trimmed = (address || "").trim();
  if (trimmed.length <= 10) return "••••";
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

export function maskUsdInText(text: string): string {
  return text.replace(/\$[0-9][0-9,]*(?:\.[0-9]+)?/g, "$••••••");
}
