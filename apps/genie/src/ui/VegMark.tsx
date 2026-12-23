export interface VegMarkProps {
  type: 'veg' | 'egg' | 'nonveg';
  size?: 'sm' | 'md';
  className?: string;
}

/**
 * Standard Indian FSSAI square dietary mark:
 * - veg: green square with green circle
 * - egg: amber square with amber circle
 * - nonveg: red square with red triangle
 */
export function VegMark({ type, size = 'md', className = '' }: VegMarkProps) {
  const outer = size === 'sm' ? 'h-3.5 w-3.5 rounded-[3px]' : 'h-4 w-4 rounded-[3px]';
  const label =
    type === 'veg' ? 'Vegetarian' : type === 'egg' ? 'Contains egg' : 'Non-vegetarian';

  if (type === 'nonveg') {
    return (
      <span
        role="img"
        aria-label={label}
        title={label}
        className={`${outer} border-[1.5px] border-danger bg-white inline-flex items-center justify-center shrink-0 ${className}`}
      >
        <svg viewBox="0 0 10 10" className="h-2.5 w-2.5 fill-danger" aria-hidden="true">
          <polygon points="5,1.5 9,8.5 1,8.5" />
        </svg>
      </span>
    );
  }

  const borderColor = type === 'egg' ? 'border-[#D97706]' : 'border-veg';
  const dotColor = type === 'egg' ? 'bg-[#D97706]' : 'bg-veg';

  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={`${outer} border-[1.5px] ${borderColor} bg-white inline-flex items-center justify-center shrink-0 ${className}`}
    >
      <span className={`${size === 'sm' ? 'h-1.5 w-1.5' : 'h-2 w-2'} rounded-full ${dotColor}`} />
    </span>
  );
}
