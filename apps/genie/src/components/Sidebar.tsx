import { MessageSquare, Plus } from 'lucide-react';
import type { GenieConversation } from '../types';
import { Button, Skeleton } from '../ui';

interface SidebarProps {
  conversations: GenieConversation[];
  activeConvId: string | null;
  loading?: boolean;
  onSelectConversation: (id: string) => void;
  onNewChat: () => void;
}

type DateGroup = 'Today' | 'Yesterday' | 'Earlier';

function classifyDateGroup(iso: string): DateGroup {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Earlier';

  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfYesterday = startOfToday - 24 * 60 * 60 * 1000;
  const t = date.getTime();

  if (t >= startOfToday) return 'Today';
  if (t >= startOfYesterday) return 'Yesterday';
  return 'Earlier';
}

function groupConversations(
  conversations: GenieConversation[]
): Array<{ label: DateGroup; items: GenieConversation[] }> {
  const buckets: Record<DateGroup, GenieConversation[]> = {
    Today: [],
    Yesterday: [],
    Earlier: [],
  };

  for (const conv of conversations) {
    const stamp = conv.updatedAt || conv.createdAt;
    buckets[classifyDateGroup(stamp)].push(conv);
  }

  return (['Today', 'Yesterday', 'Earlier'] as DateGroup[])
    .map((label) => ({ label, items: buckets[label] }))
    .filter((g) => g.items.length > 0);
}

export function Sidebar({
  conversations,
  activeConvId,
  loading = false,
  onSelectConversation,
  onNewChat,
}: SidebarProps) {
  const groups = groupConversations(conversations);

  return (
    <div className="flex flex-col h-full bg-surface">
      <div className="p-3.5 border-b border-border shrink-0">
        <Button variant="primary" size="md" fullWidth onClick={onNewChat}>
          <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>New order</span>
        </Button>
      </div>

      <nav
        aria-label="Order conversations"
        className="flex-1 overflow-y-auto px-2.5 py-3 space-y-4"
      >
        {loading ? (
          <div className="space-y-3 px-1" aria-label="Loading order history">
            <Skeleton variant="line" className="w-16 h-3" />
            <Skeleton variant="line" className="w-full h-9 rounded-input" />
            <Skeleton variant="line" className="w-11/12 h-9 rounded-input" />
            <Skeleton variant="line" className="w-20 h-3 mt-4" />
            <Skeleton variant="line" className="w-full h-9 rounded-input" />
          </div>
        ) : groups.length === 0 ? (
          <div className="px-3 py-8 text-center space-y-2">
            <span className="h-10 w-10 rounded-card bg-canvas border border-border inline-flex items-center justify-center text-muted">
              <MessageSquare className="h-4 w-4" aria-hidden="true" />
            </span>
            <p className="text-xs font-medium text-muted">Your order chats will appear here.</p>
          </div>
        ) : (
          groups.map((group) => (
            <section key={group.label} aria-label={group.label} className="space-y-1">
              <h3 className="px-2.5 pb-1 text-xs font-semibold text-muted">{group.label}</h3>
              {group.items.map((c) => {
                const active = c.id === activeConvId;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => onSelectConversation(c.id)}
                    aria-current={active ? 'page' : undefined}
                    className={`w-full min-h-[44px] sm:min-h-[38px] text-left px-3 py-2 rounded-input text-sm flex items-center gap-2 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 ${
                      active
                        ? 'bg-brand-50 text-brand-800 font-semibold border border-brand-200'
                        : 'text-ink hover:bg-canvas border border-transparent'
                    }`}
                  >
                    <MessageSquare
                      className={`h-3.5 w-3.5 shrink-0 ${
                        active ? 'text-brand-700' : 'text-muted'
                      }`}
                      aria-hidden="true"
                    />
                    <span className="truncate">{c.title}</span>
                  </button>
                );
              })}
            </section>
          ))
        )}
      </nav>
    </div>
  );
}
