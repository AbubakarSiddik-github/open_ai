import { forwardRef, type ButtonHTMLAttributes } from 'react';

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  'aria-label': string;
  variant?: 'ghost' | 'secondary' | 'primary' | 'danger';
  size?: 'sm' | 'md' | 'lg';
}

const VARIANT: Record<NonNullable<IconButtonProps['variant']>, string> = {
  ghost: 'bg-transparent text-muted hover:bg-brand-50 hover:text-ink',
  secondary: 'bg-surface text-ink border border-border hover:bg-canvas shadow-sm',
  primary: 'bg-brand-700 text-white hover:bg-brand-800 shadow-sm',
  danger: 'bg-red-50 text-danger-text border border-red-200 hover:bg-red-100',
};

const SIZE: Record<NonNullable<IconButtonProps['size']>, string> = {
  sm: 'min-h-[44px] min-w-[44px] sm:min-h-[34px] sm:min-w-[34px] h-[34px] w-[34px] rounded-input',
  md: 'min-h-[44px] min-w-[44px] sm:min-h-[40px] sm:min-w-[40px] h-[40px] w-[40px] rounded-input',
  lg: 'h-[48px] w-[48px] rounded-input',
};

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { variant = 'ghost', size = 'md', type = 'button', className = '', children, ...rest },
  ref
) {
  return (
    <button
      ref={ref}
      type={type}
      className={`inline-flex items-center justify-center shrink-0 transition duration-200 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed ${VARIANT[variant]} ${SIZE[size]} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
});
