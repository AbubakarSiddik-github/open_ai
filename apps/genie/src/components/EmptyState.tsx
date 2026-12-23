import { Flame, Languages, Leaf, ShieldCheck, Sparkles, Wrench } from 'lucide-react';
import { BrandMark } from '../ui';

interface EmptyStateProps {
  firstName: string;
  onSelectPrompt: (prompt: string) => void;
}

const SUGGESTIONS = [
  {
    label: 'Spicy and budget',
    prompt:
      "Order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I'm vegetarian",
    icon: Flame,
    iconBg: 'bg-orange-100 text-brand-800',
  },
  {
    label: 'Hinglish',
    prompt: 'Kuch spicy do 300 ke andar, peanut allergy hai, main vegetarian hoon',
    icon: Languages,
    iconBg: 'bg-amber-100 text-amber-900',
  },
  {
    label: 'Jain',
    prompt: 'Halka jain lunch chahiye',
    icon: Leaf,
    iconBg: 'bg-emerald-100 text-[#065F46]',
  },
  {
    label: 'Surprise me',
    prompt: 'Something nice',
    icon: Sparkles,
    iconBg: 'bg-rose-100 text-rose-800',
  },
] as const;

function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour >= 5 && hour < 12) return 'Good morning';
  if (hour >= 12 && hour < 17) return 'Good afternoon';
  if (hour >= 17 && hour < 22) return 'Good evening';
  return 'Late-night cravings';
}

export function EmptyState({ firstName, onSelectPrompt }: EmptyStateProps) {
  const greeting = getGreeting();

  return (
    <div className="max-w-chat mx-auto px-0.5 pt-2 sm:pt-6 pb-2 sm:pb-3 flex flex-col items-center text-center space-y-3.5 sm:space-y-5">
      <div className="space-y-1.5 sm:space-y-2.5">
        <div className="hidden sm:flex justify-center">
          <BrandMark size="lg" iconOnly />
        </div>
        <div className="space-y-0.5 sm:space-y-1">
          <p className="text-xs sm:text-sm font-medium text-muted">
            {greeting}, {firstName}
          </p>
          <h1 className="text-[24px] sm:text-3xl font-bold tracking-[-0.02em] leading-tight text-ink">
            What are you craving?
          </h1>
        </div>
        <p className="inline-flex items-center justify-center gap-1.5 text-[13px] sm:text-sm text-ink font-medium">
          <ShieldCheck className="h-4 w-4 text-[#065F46] shrink-0" aria-hidden="true" />
          <span>I never add anything you&apos;re allergic to</span>
        </p>
      </div>

      <div className="w-full grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-3 text-left">
        {SUGGESTIONS.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.label}
              type="button"
              title={item.prompt}
              onClick={() => onSelectPrompt(item.prompt)}
              className="group min-h-[44px] w-full rounded-card bg-surface border border-border hover:border-brand-200 hover:bg-brand-50/40 p-3 sm:p-4 shadow-sm transition text-left flex items-center sm:items-start gap-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700"
            >
              <span
                className={`h-9 w-9 sm:h-10 sm:w-10 rounded-[11px] sm:rounded-[12px] inline-flex items-center justify-center shrink-0 ${item.iconBg}`}
                aria-hidden="true"
              >
                <Icon className="h-4 w-4 sm:h-5 sm:w-5" />
              </span>
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="text-sm font-bold text-ink group-hover:text-brand-800 transition-colors leading-snug">
                  {item.label}
                </p>
                <p className="text-xs text-muted leading-snug truncate sm:whitespace-normal sm:line-clamp-2">
                  {item.prompt}
                </p>
              </div>
            </button>
          );
        })}
      </div>

      <span className="inline-flex items-center gap-1.5 rounded-pill bg-surface border border-border px-3 py-1 text-xs font-medium text-muted">
        <Wrench className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>Powered by MCP tools</span>
      </span>
    </div>
  );
}
