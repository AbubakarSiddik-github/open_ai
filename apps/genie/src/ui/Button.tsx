import { Loader2 } from 'lucide-react';
import { forwardRef, type ButtonHTMLAttributes } from 'react';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'success';
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
  fullWidth?: boolean;
}

const VARIANT: Record<NonNullable<ButtonProps['variant']>, string> = {
  primary: 'bg-brand-700 text-white hover:bg-brand-800 active:bg-brand-800 shadow-sm',
  secondary: 'bg-surface text-ink border border-border hover:bg-canvas shadow-sm',
  ghost: 'bg-transparent text-muted hover:bg-brand-50 hover:text-ink',
  danger: 'bg-danger text-white hover:bg-red-700 shadow-sm',
  success: 'bg-success-fill text-white hover:bg-success-hover active:bg-success-hover shadow-sm',
};

const DISABLED_VARIANT: Record<NonNullable<ButtonProps['variant']>, string> = {
  primary: 'disabled:bg-brand-200 disabled:text-brand-800 disabled:cursor-not-allowed',
  secondary: 'disabled:opacity-50 disabled:cursor-not-allowed',
  ghost: 'disabled:opacity-50 disabled:cursor-not-allowed',
  danger: 'disabled:opacity-50 disabled:cursor-not-allowed',
  success: 'disabled:opacity-50 disabled:cursor-not-allowed',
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
  const isDisabled = Boolean(disabled) && !loading;

  return (
    <button
      ref={ref}
      type={type}
      disabled={isDisabled}
      aria-busy={loading || undefined}
      aria-disabled={loading || isDisabled || undefined}
      className={`inline-flex items-center justify-center font-semibold transition duration-200 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 focus-visible:ring-offset-2 ${
        VARIANT[variant]
      } ${loading ? 'pointer-events-none cursor-wait' : DISABLED_VARIANT[variant]} ${
        SIZE[size]
      } ${fullWidth ? 'w-full' : ''} ${className}`}
      {...rest}
    >
      {loading && <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden="true" />}
      {children}
    </button>
  );
});
