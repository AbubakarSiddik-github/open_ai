import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, ShieldAlert, Wrench } from 'lucide-react';
import { useState } from 'react';
import type { ToolTraceEntry } from '../types';

interface ToolTraceProps {
  traces: ToolTraceEntry[];
  activeTool?: { toolName: string; args: Record<string, unknown> } | null;
}

export function ToolTrace({ traces, activeTool }: ToolTraceProps) {
  const [open, setOpen] = useState(false);

  if (traces.length === 0 && !activeTool) return null;

  const errorCount = traces.filter((t) => t.isError).length;

  return (
    <div className="mb-2">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border transition ${
          errorCount > 0
            ? 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
            : 'bg-stone-100 text-stone-600 border-stone-200 hover:bg-stone-200/70'
        }`}
      >
        {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
        <Wrench className="h-3 w-3" />
        <span>
          {traces.length} tool call{traces.length === 1 ? '' : 's'}
          {errorCount > 0 ? ` (${errorCount} blocked/error)` : ''}
        </span>
        {activeTool && (
          <span className="ml-1 inline-flex items-center gap-1 text-orange-600 animate-pulse">
            • running {activeTool.toolName}...
          </span>
        )}
      </button>

      {open && (
        <div className="mt-2 space-y-2 rounded-xl border border-stone-200 bg-stone-50 p-2.5 text-xs">
          {traces.map((t) => (
            <div
              key={t.id}
              className={`rounded-lg border p-2.5 bg-white ${
                t.isError ? 'border-red-200' : 'border-stone-200'
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-1">
                <div className="flex items-center gap-1.5 font-mono font-semibold text-stone-800">
                  {t.isError ? (
                    t.blockedByGate ? (
                      <ShieldAlert className="h-3.5 w-3.5 text-red-600" />
                    ) : (
                      <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
                    )
                  ) : (
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                  )}
                  <span>{t.toolName}</span>
                  {t.errorCode && (
                    <span className="px-1.5 py-0.5 rounded bg-red-100 text-red-700 text-[10px] font-sans font-semibold">
                      {t.errorCode}
                    </span>
                  )}
                </div>
                <span className="text-[11px] text-stone-400">{t.durationMs}ms</span>
              </div>

              {Object.keys(t.args).length > 0 && (
                <pre className="text-[11px] bg-stone-100 rounded px-2 py-1 text-stone-600 overflow-x-auto mb-1.5">
                  {JSON.stringify(t.args)}
                </pre>
              )}

              <p className={t.isError ? 'text-red-700' : 'text-stone-600'}>{t.summary}</p>
            </div>
          ))}

          {activeTool && (
            <div className="rounded-lg border border-orange-200 bg-orange-50 p-2 text-orange-800 animate-pulse font-mono">
              Running {activeTool.toolName}({JSON.stringify(activeTool.args)})...
            </div>
          )}
        </div>
      )}
    </div>
  );
}
