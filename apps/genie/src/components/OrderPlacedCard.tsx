import { Check, CheckCircle2, Clock, Copy, MapPin } from 'lucide-react';
import { useState } from 'react';
import type { OrderView } from '../types';
import { Button, Chip } from '../ui';

interface OrderPlacedCardProps {
  order: OrderView;
  onTrackOrder: (orderId: string) => void;
}

export function OrderPlacedCard({ order, onTrackOrder }: OrderPlacedCardProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(order.id);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard API unavailable
    }
  };

  return (
    <section
      data-testid="order-placed-card"
      aria-label={`Order ${order.id} placed`}
      className="sm:ml-10 rounded-card border border-emerald-200 bg-surface shadow-md overflow-hidden max-w-md"
    >
      <div className="bg-emerald-50 border-b border-emerald-200 px-4 py-4 flex items-center gap-3">
        <span className="h-11 w-11 rounded-full bg-success-fill text-white inline-flex items-center justify-center shrink-0 shadow-sm animate-[bounce_0.8s_ease-out_1]">
          <CheckCircle2 className="h-6 w-6" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-bold text-[#065F46] leading-snug">Order placed!</h3>
          <p className="text-xs text-[#065F46]/90 truncate mt-0.5">
            {order.restaurantName} · <span className="tabular-nums font-semibold">₹{order.totalAmount}</span>
          </p>
        </div>
      </div>

      <div className="p-4 space-y-3.5">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleCopy()}
            aria-label={`Copy order ID ${order.id}`}
            className="min-h-[44px] sm:min-h-[34px] inline-flex items-center gap-1.5 rounded-pill bg-canvas border border-border hover:border-brand-200 hover:bg-brand-50 px-3 py-1.5 text-xs font-mono font-bold text-ink transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700"
          >
            <span>{order.id}</span>
            {copied ? (
              <Check className="h-3.5 w-3.5 text-success-fill shrink-0" aria-hidden="true" />
            ) : (
              <Copy className="h-3.5 w-3.5 text-muted shrink-0" aria-hidden="true" />
            )}
            {copied && <span className="font-sans font-semibold text-[#065F46]">Copied</span>}
          </button>

          <Chip
            tone="brand"
            icon={<Clock className="h-3.5 w-3.5" aria-hidden="true" />}
            className="tabular-nums"
          >
            ETA {order.etaMinutes} min
          </Chip>
        </div>

        <p className="text-xs text-muted flex items-start gap-1.5 leading-snug">
          <MapPin className="h-3.5 w-3.5 shrink-0 mt-0.5 text-brand-700" aria-hidden="true" />
          <span className="min-w-0 break-words">{order.deliveryAddress}</span>
        </p>

        <Button
          type="button"
          variant="primary"
          size="md"
          fullWidth
          onClick={() => onTrackOrder(order.id)}
        >
          Track order
        </Button>
      </div>
    </section>
  );
}
