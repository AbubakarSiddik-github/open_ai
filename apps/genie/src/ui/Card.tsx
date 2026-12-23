import type { HTMLAttributes, ReactNode } from 'react';

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  elevation?: 'none' | 'sm' | 'md';
  padding?: 'none' | 'sm' | 'md' | 'lg';
  tone?: 'surface' | 'canvas' | 'brand' | 'danger' | 'success';
  children: ReactNode;
}

const ELEVATION: Record<NonNullable<CardProps['elevation']>, string> = {
  none: '',
  sm: 'shadow-sm',
  md: 'shadow-md',
};

const PADDING: Record<NonNullable<CardProps['padding']>, string> = {
  none: '',
  sm: 'p-3',
  md: 'p-4',
  lg: 'p-6',
};

const TONE: Record<NonNullable<CardProps['tone']>, string> = {
  surface: 'bg-surface border border-border',
  canvas: 'bg-canvas border border-border',
  brand: 'bg-brand-50 border border-brand-200',
  danger: 'bg-red-50/90 border border-red-200',
  success: 'bg-emerald-50/90 border border-emerald-200',
};

export function Card({
  elevation = 'sm',
  padding = 'md',
  tone = 'surface',
  className = '',
  children,
  ...rest
}: CardProps) {
  return (
    <div
      className={`rounded-card ${TONE[tone]} ${ELEVATION[elevation]} ${PADDING[padding]} ${className}`}
      {...rest}
    >
      {children}
    </div>
  );
}
