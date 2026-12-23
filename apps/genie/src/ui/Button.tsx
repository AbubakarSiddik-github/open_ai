import { Loader2 } from 'lucide-react';
import { forwardRef, type ButtonHTMLAttributes } from 'react';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'success';
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
  fullWidth?: boolean;
}

const VARIANT: Record<NonNullable<ButtonProps['variant']>, string> = {
  primary:
    'bg-brand-700 text-white hover:bg-brand-800 active:bg-brand-800 shadow-sm disabled:bg-brand-200 disabled:text-brand-800/80',
  secondary:
    'bg-surface text-ink border border-border hover:bg-canvas shadow-sm disabled:opacity-50',
  ghost:
    'bg-transparent text-muted hover:bg-brand-50 hover:text-ink disabled:opacity-50',
  danger:
    'bg-danger text-white hover:bg-red-700 shadow-sm disabled:opacity-50',
  success:
    'bg-success-fill text-white hover:bg-success-hover active:bg-success-hover shadow-sm disabled:opacity-50',
};

const SIZE: Record<NonNullable<ButtonProps['size']>, string> = {
  sm: 'min-h-[44px] sm:min-h-[34px] px-3 text-xs tracking-normal rounded-input gap-1.5',
  md: 'min-h-[44px] sm:min-h-[40px] px-4 text-sm tracking-normal rounded-input gap-2',
  lg: 'min-h-[48px] px-5 text-base tracking-normal rounded-input gap-2',
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = 'primary',
    size = 'md',
    loading = false,
    fullWidth = false,
    disabled,
    className = '',
    children,
    type = 'button',
    ...rest
  },
  ref
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={`inline-flex items-center justify-center font-semibold transition duration-200 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-2 disabled:cursor-not-allowed ${
        VARIANT[variant]
      } ${SIZE[size]} ${fullWidth ? 'w-full' : ''} ${className}`}
      {...rest}
    >
      {loading && <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden="true" />}
      {children}
    </button>
  );
});
