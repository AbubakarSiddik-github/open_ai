export interface AvatarProps {
  name: string;
  size?: 'sm' | 'md' | 'lg';
  tone?: 'brand' | 'ink' | 'soft';
  className?: string;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'U';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

const SIZE: Record<NonNullable<AvatarProps['size']>, string> = {
  sm: 'h-8 w-8 text-xs',
  md: 'h-9 w-9 text-sm',
  lg: 'h-12 w-12 text-base',
};

const TONE: Record<NonNullable<AvatarProps['tone']>, string> = {
  brand: 'bg-brand-600 text-white',
  ink: 'bg-ink text-white',
  soft: 'bg-brand-100 text-brand-700',
};

export function Avatar({ name, size = 'md', tone = 'brand', className = '' }: AvatarProps) {
  return (
    <span
      className={`${SIZE[size]} ${TONE[tone]} inline-flex items-center justify-center rounded-pill font-bold select-none shrink-0 ${className}`}
      aria-hidden="true"
    >
      {getInitials(name)}
    </span>
  );
}
