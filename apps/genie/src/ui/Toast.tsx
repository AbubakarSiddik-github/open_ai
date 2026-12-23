import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { IconButton } from './IconButton';

export interface ToastItem {
  id: string;
  tone: 'info' | 'success' | 'warning' | 'danger';
  title: string;
  description?: string;
}

const STYLE: Record<ToastItem['tone'], { wrap: string; icon: typeof Info }> = {
  info: { wrap: 'bg-surface border-border text-ink', icon: Info },
  success: { wrap: 'bg-emerald-50 border-emerald-200 text-[#065F46]', icon: CheckCircle2 },
  warning: { wrap: 'bg-warning-bg border-amber-200 text-warning', icon: AlertTriangle },
  danger: { wrap: 'bg-red-50 border-red-200 text-danger-text', icon: XCircle },
};

export function Toast({
  item,
  onDismiss,
}: {
  item: ToastItem;
  onDismiss?: (id: string) => void;
}) {
  const cfg = STYLE[item.tone];
  const Icon = cfg.icon;
  return (
    <div
      role="status"
      aria-live="polite"
      className={`rounded-card border shadow-md px-3.5 py-2.5 flex items-start gap-2.5 ${cfg.wrap}`}
    >
      <Icon className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold leading-snug">{item.title}</p>
        {item.description && (
          <p className="text-xs opacity-90 mt-0.5 leading-snug">{item.description}</p>
        )}
      </div>
      {onDismiss && (
        <IconButton
          aria-label="Dismiss notification"
          size="sm"
          onClick={() => onDismiss(item.id)}
          className="-mr-1 -mt-1"
        >
          <X className="h-3.5 w-3.5" />
        </IconButton>
      )}
    </div>
  );
}

export function ToastRegion({
  items,
  onDismiss,
}: {
  items: ToastItem[];
  onDismiss: (id: string) => void;
}) {
  if (items.length === 0) return null;
  return (
    <div className="fixed bottom-4 right-4 z-[70] flex flex-col gap-2 w-[320px] max-w-[calc(100vw-2rem)] pointer-events-none">
      {items.map((item) => (
        <div key={item.id} className="pointer-events-auto">
          <Toast item={item} onDismiss={onDismiss} />
        </div>
      ))}
    </div>
  );
}
