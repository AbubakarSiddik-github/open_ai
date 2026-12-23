import {
  ChefHat,
  Coffee,
  Cookie,
  Fish,
  Flame,
  IceCreamBowl,
  Pizza,
  Salad,
  Soup,
  UtensilsCrossed,
  type LucideIcon,
} from 'lucide-react';

export interface FoodTileProps {
  cuisine?: string;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const CUISINE_STYLES: Array<{
  match: RegExp;
  bg: string;
  iconColor: string;
  icon: LucideIcon;
}> = [
  { match: /south/i, bg: 'from-amber-100 to-orange-200', iconColor: 'text-orange-800', icon: Coffee },
  { match: /north|mughlai|punjabi|tandoor/i, bg: 'from-orange-100 to-red-200', iconColor: 'text-red-700', icon: Flame },
  { match: /biryani|hyderabadi/i, bg: 'from-yellow-100 to-amber-200', iconColor: 'text-amber-800', icon: ChefHat },
  { match: /chinese|asian|noodle|thai/i, bg: 'from-rose-100 to-orange-100', iconColor: 'text-rose-700', icon: Soup },
  { match: /street|chaat|snack/i, bg: 'from-lime-100 to-amber-200', iconColor: 'text-amber-800', icon: Cookie },
  { match: /dessert|sweet|bakery|ice/i, bg: 'from-pink-100 to-rose-200', iconColor: 'text-pink-700', icon: IceCreamBowl },
  { match: /italian|pizza|continental/i, bg: 'from-red-100 to-orange-200', iconColor: 'text-red-700', icon: Pizza },
  { match: /salad|healthy|jain/i, bg: 'from-emerald-100 to-teal-100', iconColor: 'text-emerald-800', icon: Salad },
  { match: /sea|fish|coastal/i, bg: 'from-sky-100 to-cyan-200', iconColor: 'text-sky-800', icon: Fish },
];

const SIZE_BOX: Record<NonNullable<FoodTileProps['size']>, string> = {
  sm: 'h-10 w-10 rounded-[12px]',
  md: 'h-12 w-12 rounded-[14px]',
  lg: 'h-16 w-16 rounded-card',
};

const SIZE_ICON: Record<NonNullable<FoodTileProps['size']>, string> = {
  sm: 'h-4 w-4',
  md: 'h-5 w-5',
  lg: 'h-7 w-7',
};

export function FoodTile({ cuisine = '', size = 'md', className = '' }: FoodTileProps) {
  const matched = CUISINE_STYLES.find((s) => s.match.test(cuisine));
  const bg = matched?.bg ?? 'from-brand-100 to-orange-200';
  const iconColor = matched?.iconColor ?? 'text-brand-700';
  const Icon = matched?.icon ?? UtensilsCrossed;

  return (
    <span
      className={`${SIZE_BOX[size]} bg-gradient-to-br ${bg} ${iconColor} inline-flex items-center justify-center shrink-0 shadow-sm border border-white/60 ${className}`}
      aria-hidden="true"
    >
      <Icon className={SIZE_ICON[size]} strokeWidth={2} />
    </span>
  );
}
