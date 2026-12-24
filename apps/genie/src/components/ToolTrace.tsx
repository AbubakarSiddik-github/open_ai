import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  Info,
  ShieldAlert,
} from 'lucide-react';
import { useState } from 'react';
import type { ToolTraceEntry } from '../types';

interface ToolTraceProps {
  traces: ToolTraceEntry[];
  activeTool?: { toolName: string; args: Record<string, unknown> } | null;
}

const GUARDRAIL_LABELS: Record<string, string> = {
  ALLERGEN_CONFLICT: 'Allergen blocked',
  ALLERGEN_DATA_UNKNOWN: 'Allergen data missing',
  DIET_CONFLICT: 'Diet rule blocked',
  RESTAURANT_CLOSED: 'Restaurant closed',
  HIGH_VALUE_NOT_CONFIRMED: 'Large order needs confirmation',
  HIGH_VALUE_SECOND_CONFIRMATION_REQUIRED: 'Second confirmation required',
  DIFFERENT_RESTAURANT: 'Different restaurant in cart',
  DUPLICATE_FAILED_CALL: 'Repeat blocked',
  EMPTY_CART: 'Cart is empty',
  CONFIRMATION_REQUIRED: 'Preview required first',
  CONFIRMATION_INVALID: 'Invalid confirmation',
  CONFIRMATION_EXPIRED: 'Confirmation expired',
  CONFIRMATION_USED: 'Confirmation already used',
  CART_CHANGED: 'Cart changed',
  CART_CHANGED_SINCE_PREVIEW: 'Cart changed since preview',
  PREVIEW_REQUIRED: 'Preview required first',
  USER_CONFIRMATION_REQUIRED: 'Needs your confirmation',
  DISH_RESTAURANT_MISMATCH: 'Dish not on this menu',
  NOT_FOUND: 'Item not found',
  CANNOT_CANCEL: 'Cannot cancel order',
  INVALID_INPUT: 'Invalid input',
  INTERNAL_ERROR: 'Something went wrong',
};

export function getGuardrailLabel(code?: string): string | null {
  if (!code) return null;
  return GUARDRAIL_LABELS[code] ?? code;
}

export function isKnownErrorCode(code?: string): boolean {
  return Boolean(code && Object.prototype.hasOwnProperty.call(GUARDRAIL_LABELS, code));
}

const SAFETY_BLOCK_CODES = new Set([
  'ALLERGEN_CONFLICT',
  'ALLERGEN_DATA_UNKNOWN',
  'DIET_CONFLICT',
  'RESTAURANT_CLOSED',
  'HIGH_VALUE_NOT_CONFIRMED',
  'DUPLICATE_FAILED_CALL',
]);

export function isBlockedStep(trace: ToolTraceEntry): boolean {
  if (trace.errorCode) {
    return SAFETY_BLOCK_CODES.has(trace.errorCode);
  }
  return Boolean(trace.blockedByGate);
}

function getActiveStepLabel(toolName: string): string {
  switch (toolName) {
    case 'search_restaurants':
      return 'Searching restaurants...';
    case 'get_menu':
      return 'Checking menu...';
    case 'view_cart':
      return 'Checking cart...';
    case 'add_to_cart':
      return 'Adding to cart...';
    case 'update_cart_item':
      return 'Updating cart...';
    case 'clear_cart':
      return 'Clearing cart...';
    case 'preview_order':
      return 'Previewing order...';
    case 'place_order':
      return 'Placing order...';
    case 'track_order':
      return 'Checking order status...';
    case 'cancel_order':
      return 'Cancelling order...';
    default:
      return `Running ${toolName.replace(/_/g, ' ')}...`;
  }
}

function getStepChipLabel(trace: ToolTraceEntry): string {
  if (trace.isError) {
    if (trace.errorCode === 'ALLERGEN_CONFLICT' || trace.errorCode === 'DIET_CONFLICT') {
      return 'Blocked 1 unsafe dish';
    }
    const label = getGuardrailLabel(trace.errorCode);
    if (label) return label;
    return `Step failed`;
  }

  switch (trace.toolName) {
    case 'search_restaurants': {
      const m = trace.summary.match(/\b(\d+)\s+restaurant/i);
      return m ? `Searched ${m[1]} restaurants` : 'Searched restaurants';
    }
    case 'get_menu':
      return 'Checked menu';
    case 'view_cart':
      return 'Checked cart';
    case 'add_to_cart':
      return 'Added to cart';
    case 'update_cart_item':
      return 'Updated cart';
    case 'clear_cart':
      return 'Cleared cart';
    case 'preview_order':
      return 'Previewed order';
    case 'place_order':
      return 'Placed order';
    case 'track_order':
      return 'Checked order status';
    case 'cancel_order':
      return 'Cancelled order';
    default: {
      const clean = trace.toolName.replace(/_/g, ' ');
      return clean.charAt(0).toUpperCase() + clean.slice(1);
    }
  }
}

function RawCallBlock({ trace }: { trace: ToolTraceEntry }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  const rawJson = JSON.stringify(
    {
      tool: trace.toolName,
      args: trace.args,
      summary: trace.summary,
      isError: trace.isError,
      ...(trace.errorCode ? { errorCode: trace.errorCode } : {}),
      ...(trace.blockedByGate ? { blockedByGate: trace.blockedByGate } : {}),
      durationMs: trace.durationMs,
    },
    null,
    2
  );

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(rawJson);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard API unavailable
    }
  };

  return (
    <div className="mt-2 min-w-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="min-h-[36px] sm:min-h-[28px] inline-flex items-center gap-1.5 rounded-input border border-border bg-canvas hover:bg-brand-50 px-2.5 py-1 text-xs font-semibold text-muted hover:text-ink transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700"
      >
        <Code2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>Raw call</span>
        {open ? (
          <ChevronDown className="h-3 w-3 shrink-0" aria-hidden="true" />
        ) : (
          <ChevronRight className="h-3 w-3 shrink-0" aria-hidden="true" />
        )}
      </button>

      {open && (
        <div className="mt-2 rounded-input bg-ink text-canvas border border-border overflow-hidden max-w-full">
          <div className="flex items-center justify-between gap-2 px-3 py-1.5 border-b border-white/15">
            <span className="font-mono text-[11px] text-canvas/85 truncate">{trace.toolName}</span>
            <button
              type="button"
              onClick={() => void handleCopy()}
              aria-label={`Copy JSON for ${trace.toolName}`}
              className="min-h-[32px] sm:min-h-[26px] inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs font-semibold bg-white/15 hover:bg-white/25 text-white transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-200"
            >
              {copied ? (
                <>
                  <Check className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>Copy</span>
                </>
              )}
            </button>
          </div>
          <pre className="p-3 text-[11px] leading-relaxed font-mono overflow-x-auto max-w-full">
            {rawJson}
          </pre>
        </div>
      )}
    </div>
  );
}

export function ToolTrace({ traces, activeTool }: ToolTraceProps) {
  const [open, setOpen] = useState(false);

  if (traces.length === 0 && !activeTool) return null;

  const hasSafetyBlock = traces.some((t) => isBlockedStep(t));
  const hasNonSafetyError = traces.some((t) => t.isError && !isBlockedStep(t));

  return (
    <div className="mb-3 min-w-0 max-w-full">
      {/* Live streaming step label with shimmer — never "0 tool calls" */}
      {activeTool && (
        <div
          role="status"
          aria-live="polite"
          className="mb-2 inline-flex items-center gap-2 rounded-pill bg-brand-50 border border-brand-200 px-3 py-1.5 text-xs font-semibold text-brand-800 max-w-full"
        >
          <span
            className="h-2 w-2 rounded-full bg-brand-700 animate-pulse shrink-0"
            aria-hidden="true"
          />
          <span className="truncate animate-pulse">{getActiveStepLabel(activeTool.toolName)}</span>
        </div>
      )}

      {/* Collapsed one-line summary row — only rendered once at least 1 step finished */}
      {traces.length > 0 && (
        <div className="space-y-2 min-w-0 max-w-full">
          <div className="flex items-center gap-2 flex-wrap max-w-full pb-0.5">
            <button
              type="button"
              onClick={() => setOpen((o) => !o)}
              aria-expanded={open}
              className={`min-h-[44px] sm:min-h-[32px] inline-flex items-center gap-1.5 rounded-pill px-3 py-1 text-xs font-semibold border transition shrink-0 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 ${
                hasSafetyBlock
                  ? 'bg-red-50 text-danger-text border-red-200 hover:bg-red-100/70'
                  : hasNonSafetyError
                    ? 'bg-warning-bg text-amber-800 border-amber-300 hover:bg-amber-200/70'
                    : 'bg-surface text-ink border-border hover:bg-canvas'
              }`}
            >
              {open ? (
                <ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              )}
              <span>Genie&apos;s steps</span>
            </button>

            {traces.map((t) => {
              const safetyBlocked = isBlockedStep(t);
              const nonSafetyErr = t.isError && !safetyBlocked;
              const unknownCode = t.isError && Boolean(t.errorCode) && !isKnownErrorCode(t.errorCode);
              const chipLabel = getStepChipLabel(t);
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setOpen(true)}
                  title={unknownCode ? t.errorCode : undefined}
                  className={`min-h-[44px] sm:min-h-[30px] max-w-full inline-flex items-center gap-1.5 rounded-pill px-2.5 py-1 text-xs font-medium border transition shrink-0 ${
                    safetyBlocked
                      ? 'bg-red-50 border-red-200 text-danger-text'
                      : nonSafetyErr
                        ? 'bg-warning-bg border-amber-300 text-amber-800'
                        : 'bg-canvas border-border text-muted hover:text-ink'
                  }`}
                >
                  {safetyBlocked ? (
                    <ShieldAlert className="h-3 w-3 shrink-0" aria-hidden="true" />
                  ) : nonSafetyErr ? (
                    <Info className="h-3 w-3 shrink-0" aria-hidden="true" />
                  ) : (
                    <CheckCircle2 className="h-3 w-3 text-success-fill shrink-0" aria-hidden="true" />
                  )}
                  <span className={unknownCode ? 'truncate max-w-[160px]' : 'whitespace-nowrap'}>
                    {chipLabel}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Expanded vertical timeline */}
          {open && (
            <div className="rounded-card border border-border bg-surface p-3.5 sm:p-4 shadow-sm max-w-full overflow-hidden">
              <ol className="space-y-4">
                {traces.map((t, idx) => {
                  const isLast = idx === traces.length - 1 && !activeTool;
                  const blocked = isBlockedStep(t);
                  const guardrailLabel = getGuardrailLabel(t.errorCode);
                  const isErr = t.isError || blocked;

                  return (
                    <li key={t.id} className="relative flex gap-3 min-w-0">
                      {/* Vertical connector line */}
                      {!isLast && (
                        <span
                          aria-hidden="true"
                          className="absolute left-[11px] top-7 bottom-[-16px] w-px bg-border"
                        />
                      )}

                      {/* Status icon */}
                      <span
                        className={`relative z-10 h-6 w-6 rounded-full inline-flex items-center justify-center shrink-0 mt-0.5 ${
                          blocked
                            ? 'bg-red-50 text-danger border border-red-200'
                            : t.isError
                              ? 'bg-warning-bg text-amber-800 border border-amber-300'
                              : 'bg-emerald-50 text-success-fill border border-emerald-200'
                        }`}
                        aria-hidden="true"
                      >
                        {blocked ? (
                          <ShieldAlert className="h-3.5 w-3.5" />
                        ) : t.isError ? (
                          <Info className="h-3.5 w-3.5" />
                        ) : (
                          <CheckCircle2 className="h-3.5 w-3.5" />
                        )}
                      </span>

                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                          <div className="flex flex-wrap items-center gap-2 min-w-0">
                            <span className="text-sm font-semibold text-ink">
                              {getStepChipLabel(t)}
                            </span>
                            <code className="font-mono text-[11px] text-muted bg-canvas border border-border rounded px-1.5 py-0.5">
                              {t.toolName}
                            </code>
                          </div>
                          <span className="text-xs text-muted tabular-nums whitespace-nowrap">
                            {t.durationMs}ms
                          </span>
                        </div>

                        {isErr ? (
                          <div
                            className={`rounded-input border px-3 py-2 text-xs space-y-1 break-words [overflow-wrap:anywhere] ${
                              blocked
                                ? 'bg-red-50 border-red-200 text-danger-text'
                                : 'bg-warning-bg border-amber-300 text-amber-800'
                            }`}
                          >
                            {guardrailLabel && (
                              <p
                                className="font-bold flex items-center gap-1.5 min-w-0"
                                title={!isKnownErrorCode(t.errorCode) ? t.errorCode : undefined}
                              >
                                {blocked ? (
                                  <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                ) : (
                                  <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                )}
                                <span className={!isKnownErrorCode(t.errorCode) ? 'truncate max-w-[200px]' : ''}>
                                  {guardrailLabel}
                                </span>
                              </p>
                            )}
                            <p className="leading-snug">{t.summary}</p>
                          </div>
                        ) : (
                          <p className="text-xs text-muted leading-relaxed break-words [overflow-wrap:anywhere]">
                            {t.summary}
                          </p>
                        )}

                        <RawCallBlock trace={t} />
                      </div>
                    </li>
                  );
                })}

                {activeTool && (
                  <li className="relative flex gap-3 min-w-0">
                    <span
                      className="h-6 w-6 rounded-full bg-brand-50 text-brand-700 border border-brand-200 inline-flex items-center justify-center shrink-0 mt-0.5 animate-pulse"
                      aria-hidden="true"
                    >
                      <span className="h-2 w-2 rounded-full bg-brand-700" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-brand-800 animate-pulse">
                        {getActiveStepLabel(activeTool.toolName)}
                      </p>
                      <code className="font-mono text-[11px] text-muted">{activeTool.toolName}</code>
                    </div>
                  </li>
                )}
              </ol>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
