import { UtensilsCrossed } from 'lucide-react';

export interface BrandMarkProps {
  size?: 'sm' | 'md' | 'lg';
  tone?: 'light' | 'dark';
  showPill?: boolean;
  iconOnly?: boolean;
  className?: string;
}

const ICON_BOX: Record<NonNullable<BrandMarkProps['size']>, string> = {
  sm: 'h-7 w-7 rounded-[10px]',
  md: 'h-8 w-8 rounded-[11px]',
  lg: 'h-10 w-10 rounded-[13px]',
};

const ICON_SIZE: Record<NonNullable<BrandMarkProps['size']>, string> = {
  sm: 'h-3.5 w-3.5',
  md: 'h-4 w-4',
  lg: 'h-5 w-5',
};

const WORD_SIZE: Record<NonNullable<BrandMarkProps['size']>, string> = {
  sm: 'text-sm tracking-normal',
  md: 'text-base tracking-normal',
  lg: 'text-xl tracking-[-0.015em]',
};

export function BrandMark({
  size = 'md',
  tone = 'light',
  showPill = true,
  iconOnly = false,
  className = '',
}: BrandMarkProps) {
  const iconBoxTone =
    tone === 'dark'
      ? 'bg-white/20 text-white'
      : 'bg-brand-600 text-white shadow-sm';

  const wordTone = tone === 'dark' ? 'text-white' : 'text-ink';
  const pillTone =
    tone === 'dark'
      ? 'bg-white/20 text-white border border-white/25'
      : 'bg-brand-100 text-brand-700 border border-brand-200';

  return (
    <span className={`inline-flex items-center gap-2 select-none ${className}`}>
      <span
        className={`${ICON_BOX[size]} ${iconBoxTone} inline-flex items-center justify-center shrink-0`}
        aria-hidden="true"
      >
        <UtensilsCrossed className={ICON_SIZE[size]} strokeWidth={2.25} />
      </span>
      {!iconOnly && (
        <span className="inline-flex items-center gap-1.5 leading-none">
          <span className={`${WORD_SIZE[size]} font-bold ${wordTone}`}>
            Twiggy
          </span>
          {showPill && (
            <span
              className={`px-1.5 py-0.5 rounded-pill text-[10px] font-bold uppercase tracking-wider leading-none ${pillTone}`}
            >
              Genie
            </span>
          )}
        </span>
      )}
    </span>
  );
}
