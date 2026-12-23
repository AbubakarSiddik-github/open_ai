export interface SkeletonProps {
  variant?: 'line' | 'card' | 'circle';
  className?: string;
}

export function Skeleton({ variant = 'line', className = '' }: SkeletonProps) {
  const base = 'animate-pulse bg-border/80';
  if (variant === 'circle') {
    return <span className={`${base} block h-10 w-10 rounded-pill ${className}`} aria-hidden="true" />;
  }
  if (variant === 'card') {
    return <div className={`${base} h-24 w-full rounded-card ${className}`} aria-hidden="true" />;
  }
  return <div className={`${base} h-3.5 w-full rounded-pill ${className}`} aria-hidden="true" />;
}
