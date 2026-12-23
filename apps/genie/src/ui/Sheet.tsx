import { X } from 'lucide-react';
import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { IconButton } from './IconButton';
import { useBodyScrollLock } from './useBodyScrollLock';

export interface SheetProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  side?: 'bottom' | 'left' | 'right';
  children: ReactNode;
  className?: string;
}

export function Sheet({
  open,
  onClose,
  title,
  side = 'bottom',
  children,
  className = '',
}: SheetProps) {
  useBodyScrollLock(open);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open || typeof document === 'undefined') return null;

  const containerAlign =
    side === 'left'
      ? 'items-stretch justify-start'
      : side === 'right'
        ? 'items-stretch justify-end'
        : 'items-end justify-center md:items-stretch md:justify-end';

  const panelShape =
    side === 'left'
      ? 'h-full w-[280px] max-w-[85vw] rounded-r-sheet'
      : side === 'right'
        ? 'h-full w-[380px] max-w-[92vw] rounded-l-sheet'
        : 'w-full max-h-[86dvh] rounded-t-sheet md:h-full md:max-h-none md:w-[380px] md:rounded-t-none md:rounded-l-sheet';

  return createPortal(
    <div
      className={`fixed inset-0 z-[60] flex ${containerAlign} bg-ink/40 backdrop-blur-[2px] transition-opacity duration-200`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label={title ?? 'Sheet'}
    >
      <div
        className={`bg-surface shadow-lg flex flex-col overflow-hidden ${panelShape} ${className}`}
      >
        {side === 'bottom' && (
          <div className="md:hidden pt-2.5 pb-1 flex justify-center shrink-0" aria-hidden="true">
            <span className="h-1.5 w-10 rounded-pill bg-border" />
          </div>
        )}
        {title && (
          <div className="px-4 py-3 border-b border-border flex items-center justify-between gap-2 shrink-0">
            <h2 className="text-base font-bold text-ink">{title}</h2>
            <IconButton aria-label={`Close ${title}`} onClick={onClose} size="sm">
              <X className="h-4 w-4" />
            </IconButton>
          </div>
        )}
        <div className="flex-1 overflow-y-auto safe-pb">{children}</div>
      </div>
    </div>,
    document.body
  );
}
