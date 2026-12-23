import type { ReactNode } from 'react';

export interface BadgeProps {
  tone?: 'neutral' | 'brand' | 'info' | 'indigo' | 'warning' | 'success' | 'danger' | 'dark';
  dot?: boolean;
  pulse?: boolean;
  children: ReactNode;
  className?: string;
}

const TONE: Record<NonNullable<BadgeProps['tone']>, string> = {
  neutral: 'bg-stone-100 text-muted',
  brand: 'bg-brand-100 text-brand-700',
  info: 'bg-blue-50 text-blue-800',
  indigo: 'bg-indigo-50 text-indigo-800',
  warning: 'bg-warning-bg text-warning',
  success: 'bg-emerald-50 text-[#065F46]',
  danger: 'bg-red-50 text-danger-text',
  dark: 'bg-ink text-white',
};

const DOT: Record<NonNullable<BadgeProps['tone']>, string> = {
  neutral: 'bg-muted',
  brand: 'bg-brand-600',
  info: 'bg-blue-600',
  indigo: 'bg-indigo-600',
  warning: 'bg-warning',
  success: 'bg-success',
  danger: 'bg-danger',
  dark: 'bg-white',
};

export function Badge({
  tone = 'neutral',
  dot = false,
  pulse = false,
  children,
  className = '',
}: BadgeProps) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-pill px-2.5 py-1 text-[11px] font-semibold leading-none whitespace-nowrap ${TONE[tone]} ${className}`}
    >
      {dot && (
        <span
          className={`h-1.5 w-1.5 rounded-full shrink-0 ${DOT[tone]} ${pulse ? 'animate-pulse' : ''}`}
          aria-hidden="true"
        />
      )}
      <span>{children}</span>
    </span>
  );
}
