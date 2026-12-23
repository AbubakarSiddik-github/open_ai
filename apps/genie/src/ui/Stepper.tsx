import { Minus, Plus, Trash2 } from 'lucide-react';

export interface StepperProps {
  value: number;
  onChange: (next: number) => void;
  min?: number;
  max?: number;
  itemName?: string;
  disabled?: boolean;
}

export function Stepper({
  value,
  onChange,
  min = 0,
  max = 50,
  itemName = 'item',
  disabled = false,
}: StepperProps) {
  const isRemove = value <= 1 && min === 0;

  return (
    <div
      className="inline-flex items-center rounded-input border border-border bg-surface shadow-sm overflow-hidden"
      role="group"
      aria-label={`Quantity for ${itemName}`}
    >
      <button
        type="button"
        disabled={disabled || value <= min}
        onClick={() => onChange(value - 1)}
        aria-label={isRemove ? `Remove ${itemName}` : `Decrease quantity of ${itemName}`}
        className="min-h-[44px] min-w-[44px] sm:min-h-[32px] sm:min-w-[32px] inline-flex items-center justify-center text-ink hover:bg-brand-50 transition disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-600"
      >
        {isRemove ? (
          <Trash2 className="h-3.5 w-3.5 text-danger" aria-hidden="true" />
        ) : (
          <Minus className="h-3.5 w-3.5" aria-hidden="true" />
        )}
      </button>
      <span
        className="min-w-[28px] text-center text-sm font-bold text-ink tabular-nums select-none"
        aria-live="polite"
      >
        {value}
      </span>
      <button
        type="button"
        disabled={disabled || value >= max}
        onClick={() => onChange(value + 1)}
        aria-label={`Increase quantity of ${itemName}`}
        className="min-h-[44px] min-w-[44px] sm:min-h-[32px] sm:min-w-[32px] inline-flex items-center justify-center text-brand-700 hover:bg-brand-50 transition disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-600"
      >
        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}
