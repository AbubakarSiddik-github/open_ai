import type { ReactNode } from 'react';

export interface ChipProps {
  tone?: 'neutral' | 'brand' | 'success' | 'warning' | 'danger' | 'shield';
  icon?: ReactNode;
  active?: boolean;
  onClick?: () => void;
  children: ReactNode;
  className?: string;
}

const TONE: Record<NonNullable<ChipProps['tone']>, string> = {
  neutral: 'bg-surface text-ink border border-border',
  brand: 'bg-brand-50 text-brand-700 border border-brand-200',
  success: 'bg-emerald-50 text-[#065F46] border border-emerald-200',
  warning: 'bg-warning-bg text-warning border border-amber-200',
  danger: 'bg-red-50 text-danger-text border border-red-200',
  shield: 'bg-surface text-ink border border-border shadow-sm',
};

const ACTIVE_TONE: Record<NonNullable<ChipProps['tone']>, string> = {
  neutral: 'bg-ink text-white border border-ink',
  brand: 'bg-brand-700 text-white border border-brand-700',
  success: 'bg-success-fill text-white border border-success-fill',
  warning: 'bg-warning text-white border border-warning',
  danger: 'bg-danger text-white border border-danger',
  shield: 'bg-brand-700 text-white border border-brand-700',
};

export function Chip({
  tone = 'neutral',
  icon,
  active = false,
  onClick,
  children,
  className = '',
}: ChipProps) {
  const classes = `inline-flex items-center gap-1.5 rounded-pill px-3 py-1.5 text-xs font-semibold leading-none transition duration-150 ease-out whitespace-nowrap ${
    active ? ACTIVE_TONE[tone] : TONE[tone]
  } ${onClick ? 'cursor-pointer min-h-[44px] sm:min-h-[32px] hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-2' : ''} ${className}`;

  if (onClick) {
    return (
      <button type="button" onClick={onClick} aria-pressed={active} className={classes}>
        {icon}
        <span>{children}</span>
      </button>
    );
  }

  return (
    <span className={classes}>
      {icon}
      <span>{children}</span>
    </span>
  );
}
