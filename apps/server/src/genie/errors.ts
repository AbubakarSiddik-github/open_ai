export const GENIE_BUSY_MESSAGE = 'Genie is busy, please try again shortly.';

const TRANSIENT_OR_PROVIDER_PATTERN =
  /\b(429|500|502|503|504|quota|rate\s*limit|resource_exhausted|unavailable|overloaded|timeout|timed\s*out|econnreset|etimedout|ai_apicallerror|ai_retryerror|ai_streamprovidererror|failed\s+after\s+\d+\s+attempts)\b/i;

/**
 * Classifies whether an error is a provider/infrastructure error (429/503/quota/timeout)
 * rather than an agent logic failure.
 */
export function isInfraOrProviderError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  if (TRANSIENT_OR_PROVIDER_PATTERN.test(msg)) return true;
  if (typeof err === 'object' && err !== null) {
    const rec = err as Record<string, unknown>;
    if (rec.statusCode === 429 || rec.statusCode === 503 || rec.statusCode === 502 || rec.statusCode === 504) {
      return true;
    }
    if (typeof rec.name === 'string' && /RetryError|APICallError|StreamProviderError|Timeout/i.test(rec.name)) {
      return true;
    }
  }
  return false;
}

/**
 * Detects hard daily quota exhaustion (no point retrying for hours inside an eval loop).
 */
export function isDailyQuotaExhausted(err: unknown): boolean {
  let raw = err instanceof Error ? err.message : String(err ?? '');
  try {
    raw += ' ' + JSON.stringify(err);
  } catch {
    // ignore circular objects
  }
  return (
    /RequestsPerDay|per\s+day\s+limit\s+exceeded/i.test(raw) ||
    /retry\s+in\s+\d+h/i.test(raw)
  );
}

/**
 * Maps provider/quota/503/timeout/unexpected errors to a safe, friendly message.
 * Raw provider details are NEVER returned to clients; callers must log server-side only.
 */
export function toUserFriendlyGenieError(err: unknown): string {
  // Log full diagnostic server-side only
  console.error('[genie provider/server error]', err);
  return GENIE_BUSY_MESSAGE;
}

/**
 * Canonical JSON stringification (sorted object keys) for detecting identical failed tool calls.
 */
export function canonicalArgsKey(toolName: string, args: Record<string, unknown>): string {
  const sortValue = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(sortValue);
    if (v !== null && typeof v === 'object') {
      const sorted: Record<string, unknown> = {};
      for (const k of Object.keys(v as Record<string, unknown>).sort()) {
        sorted[k] = sortValue((v as Record<string, unknown>)[k]);
      }
      return sorted;
    }
    return v;
  };
  return `${toolName}:${JSON.stringify(sortValue(args))}`;
}
