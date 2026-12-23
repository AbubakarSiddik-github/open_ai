import {
  Check,
  ChevronRight,
  Clock,
  MapPin,
  Package,
  XCircle,
  ArrowLeft,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import type { OrderView } from '../types';
import { Badge, Button, Dialog, Skeleton } from '../ui';

const ORDER_STEPS: Array<{ status: OrderView['status']; label: string }> = [
  { status: 'PLACED', label: 'Placed' },
  { status: 'ACCEPTED', label: 'Accepted' },
  { status: 'PREPARING', label: 'Preparing' },
  { status: 'OUT_FOR_DELIVERY', label: 'Out for delivery' },
  { status: 'DELIVERED', label: 'Delivered' },
];

const ACTIVE_STATUSES = new Set<OrderView['status']>([
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
]);

function getStepIndex(status: OrderView['status']): number {
  const idx = ORDER_STEPS.findIndex((s) => s.status === status);
  return idx >= 0 ? idx : 0;
}

function getBadgeTone(
  status: OrderView['status']
): 'info' | 'indigo' | 'warning' | 'brand' | 'success' | 'neutral' {
  switch (status) {
    case 'PLACED':
      return 'info';
    case 'ACCEPTED':
      return 'indigo';
    case 'PREPARING':
      return 'warning';
    case 'OUT_FOR_DELIVERY':
      return 'brand';
    case 'DELIVERED':
      return 'success';
    case 'CANCELLED':
      return 'neutral';
  }
}

function formatEtaCountdown(order: OrderView, nowMs: number): string {
  if (order.status === 'DELIVERED') return 'Delivered';
  if (order.status === 'CANCELLED') return 'Cancelled';
  const placedMs = new Date(order.placedAt).getTime();
  if (Number.isNaN(placedMs)) return `ETA ${order.etaMinutes} min`;
  const targetMs = placedMs + order.etaMinutes * 60 * 1000;
  const remainingMin = Math.ceil((targetMs - nowMs) / 60000);
  if (remainingMin <= 0) return 'Arriving soon';
  return `~${remainingMin} min left`;
}

function formatTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function OrderStepper({ order }: { order: OrderView }) {
  if (order.status === 'CANCELLED') {
    return (
      <div className="rounded-input bg-canvas border border-border px-3 py-2 flex items-center gap-2 text-xs text-muted">
        <XCircle className="h-4 w-4 text-danger shrink-0" aria-hidden="true" />
        <span>This order was cancelled. No payment was captured.</span>
      </div>
    );
  }

  const currentIdx = getStepIndex(order.status);
  const progressPct = (currentIdx / (ORDER_STEPS.length - 1)) * 100;

  return (
    <div className="space-y-2.5" aria-label={`Order progress: ${order.status.replace(/_/g, ' ')}`}>
      {/* Progress bar */}
      <div className="h-1.5 w-full rounded-pill bg-border overflow-hidden">
        <div
          className={`h-full rounded-pill transition-all duration-500 ease-out ${
            order.status === 'DELIVERED' ? 'bg-success-fill' : 'bg-brand-700'
          }`}
          style={{ width: `${progressPct}%` }}
        />
      </div>

      {/* 5-step horizontal stepper */}
      <ol className="grid grid-cols-5 gap-1">
        {ORDER_STEPS.map((step, idx) => {
          const completed = idx < currentIdx || order.status === 'DELIVERED';
          const current = idx === currentIdx && order.status !== 'DELIVERED';

          return (
            <li key={step.status} className="flex flex-col items-center text-center gap-1 min-w-0">
              <span
                className={`h-5 w-5 rounded-full inline-flex items-center justify-center text-[10px] font-bold transition ${
                  completed
                    ? 'bg-success-fill text-white'
                    : current
                      ? 'bg-brand-700 text-white ring-4 ring-brand-100'
                      : 'bg-canvas border border-border text-muted'
                }`}
                aria-hidden="true"
              >
                {completed ? <Check className="h-3 w-3" /> : idx + 1}
              </span>
              <span
                className={`text-[10px] leading-tight break-words ${
                  current
                    ? 'font-bold text-brand-800'
                    : completed
                      ? 'font-semibold text-[#065F46]'
                      : 'text-muted'
                }`}
              >
                {step.label}
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

interface OrderTrackerProps {
  orders: OrderView[];
  selectedOrderId: string | null;
  loading?: boolean;
  onSelectOrder: (orderId: string | null) => void;
  onCancelOrder: (orderId: string) => Promise<void>;
}

export function OrderTracker({
  orders,
  selectedOrderId,
  loading = false,
  onSelectOrder,
  onCancelOrder,
}: OrderTrackerProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [cancelTarget, setCancelTarget] = useState<OrderView | null>(null);
  const [cancelling, setCancelling] = useState(false);

  // Refresh ETA countdown every 30s while mounted
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 30000);
    return () => window.clearInterval(id);
  }, []);

  const selectedOrder = selectedOrderId
    ? orders.find((o) => o.id === selectedOrderId) ?? null
    : null;

  const confirmCancel = async () => {
    if (!cancelTarget) return;
    setCancelling(true);
    try {
      await onCancelOrder(cancelTarget.id);
      setCancelTarget(null);
    } finally {
      setCancelling(false);
    }
  };

  if (loading) {
    return (
      <div className="p-4 space-y-3" aria-label="Loading orders">
        <Skeleton variant="card" className="h-32" />
        <Skeleton variant="card" className="h-28" />
      </div>
    );
  }

  if (orders.length === 0) {
    return (
      <div className="h-72 flex flex-col items-center justify-center text-center px-6 space-y-2.5">
        <span className="h-12 w-12 rounded-card bg-canvas border border-border inline-flex items-center justify-center text-muted">
          <Package className="h-5 w-5" aria-hidden="true" />
        </span>
        <p className="text-sm font-bold text-ink">No orders yet</p>
        <p className="text-xs text-muted max-w-[220px] leading-relaxed">
          Once you confirm an order with Genie, live status updates appear right here.
        </p>
      </div>
    );
  }

  // Order detail view
  if (selectedOrder) {
    const isActive = ACTIVE_STATUSES.has(selectedOrder.status);
    const canCancel = ['PLACED', 'ACCEPTED', 'PREPARING'].includes(selectedOrder.status);

    return (
      <div className="p-4 space-y-4" data-testid="order-detail-view">
        <button
          type="button"
          onClick={() => onSelectOrder(null)}
          className="min-h-[44px] sm:min-h-[34px] inline-flex items-center gap-1.5 text-xs font-semibold text-muted hover:text-ink transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 rounded"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>All orders</span>
        </button>

        <div
          className={`rounded-card border p-4 space-y-3.5 ${
            selectedOrder.status === 'DELIVERED'
              ? 'border-emerald-200 bg-emerald-50/40'
              : selectedOrder.status === 'CANCELLED'
                ? 'border-border bg-canvas/70'
                : 'border-border bg-surface shadow-sm'
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="font-mono text-xs font-bold text-ink truncate">{selectedOrder.id}</p>
              <h3 className="text-base font-bold text-ink mt-0.5 leading-snug">
                {selectedOrder.restaurantName}
              </h3>
            </div>
            <Badge tone={getBadgeTone(selectedOrder.status)} dot pulse={isActive}>
              {selectedOrder.status.replace(/_/g, ' ')}
            </Badge>
          </div>

          <div className="flex items-center gap-1.5 text-xs font-semibold text-brand-800">
            <Clock className="h-3.5 w-3.5 text-brand-700 shrink-0" aria-hidden="true" />
            <span className="tabular-nums">{formatEtaCountdown(selectedOrder, nowMs)}</span>
          </div>

          <OrderStepper order={selectedOrder} />

          <div className="pt-2 border-t border-border text-xs text-muted flex items-start gap-1.5">
            <MapPin className="h-3.5 w-3.5 shrink-0 mt-0.5 text-brand-700" aria-hidden="true" />
            <span className="leading-snug break-words">{selectedOrder.deliveryAddress}</span>
          </div>
        </div>

        {/* Itemized lines & bill totals */}
        <div className="rounded-card border border-border bg-surface p-4 space-y-3">
          <h4 className="text-xs font-bold uppercase tracking-wider text-muted">Items & bill</h4>
          <ul className="divide-y divide-border/70 text-xs">
            {selectedOrder.items.map((item) => (
              <li key={item.dishId} className="py-2 first:pt-0 last:pb-0 flex justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-semibold text-ink break-words">
                    {item.quantity}× {item.dishName}
                  </p>
                  <p className="text-muted tabular-nums">₹{item.unitPrice} each</p>
                </div>
                <span className="font-semibold text-ink tabular-nums shrink-0">
                  ₹{item.lineTotal}
                </span>
              </li>
            ))}
          </ul>

          <div className="pt-2.5 border-t border-border space-y-1.5 text-xs">
            <div className="flex justify-between text-muted">
              <span>Subtotal</span>
              <span className="tabular-nums text-ink">₹{selectedOrder.subtotal}</span>
            </div>
            <div className="flex justify-between text-muted">
              <span>Delivery fee</span>
              <span className="tabular-nums text-ink">
                {selectedOrder.deliveryFee === 0 ? 'FREE' : `₹${selectedOrder.deliveryFee}`}
              </span>
            </div>
            <div className="flex justify-between text-muted">
              <span>GST (5%)</span>
              <span className="tabular-nums text-ink">₹{selectedOrder.taxes}</span>
            </div>
            <div className="flex justify-between text-sm font-bold text-ink pt-2 border-t border-border">
              <span>Total</span>
              <span className="tabular-nums">₹{selectedOrder.totalAmount}</span>
            </div>
          </div>
        </div>

        {/* Status history timeline */}
        {selectedOrder.statusHistory?.length > 0 && (
          <div className="rounded-card border border-border bg-surface p-4 space-y-2.5">
            <h4 className="text-xs font-bold uppercase tracking-wider text-muted">Updates</h4>
            <ol className="space-y-2 text-xs">
              {selectedOrder.statusHistory.map((h, i) => (
                <li key={`${h.status}-${i}`} className="flex items-center justify-between gap-2">
                  <span className="font-medium text-ink">{h.status.replace(/_/g, ' ')}</span>
                  <span className="text-muted tabular-nums">{formatTime(h.at)}</span>
                </li>
              ))}
            </ol>
          </div>
        )}

        {canCancel && (
          <Button
            type="button"
            variant="danger"
            size="md"
            fullWidth
            onClick={() => setCancelTarget(selectedOrder)}
          >
            Cancel order
          </Button>
        )}

        <Dialog
          open={Boolean(cancelTarget)}
          onClose={() => !cancelling && setCancelTarget(null)}
          title="Cancel this order?"
          description={
            cancelTarget
              ? `${cancelTarget.id} from ${cancelTarget.restaurantName} will be cancelled.`
              : undefined
          }
        >
          <div className="flex justify-end gap-2">
            <Button
              variant="secondary"
              disabled={cancelling}
              onClick={() => setCancelTarget(null)}
            >
              Keep order
            </Button>
            <Button variant="danger" loading={cancelling} onClick={() => void confirmCancel()}>
              {cancelling ? 'Cancelling...' : 'Yes, cancel order'}
            </Button>
          </div>
        </Dialog>
      </div>
    );
  }

  // Orders list
  return (
    <div className="p-4 space-y-3" data-testid="orders-list">
      {orders.map((order) => {
        const isActive = ACTIVE_STATUSES.has(order.status);
        const isCancelled = order.status === 'CANCELLED';
        const isDelivered = order.status === 'DELIVERED';
        const canCancel = ['PLACED', 'ACCEPTED', 'PREPARING'].includes(order.status);

        return (
          <article
            key={order.id}
            className={`rounded-card border p-3.5 space-y-3 transition ${
              isDelivered
                ? 'border-emerald-200 bg-emerald-50/40'
                : isCancelled
                  ? 'border-border bg-canvas/80 opacity-85'
                  : 'border-border bg-surface shadow-sm'
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="font-mono text-xs font-bold text-ink truncate">{order.id}</p>
                <p className="text-sm font-bold text-ink truncate mt-0.5">{order.restaurantName}</p>
              </div>
              <Badge tone={getBadgeTone(order.status)} dot pulse={isActive}>
                {order.status.replace(/_/g, ' ')}
              </Badge>
            </div>

            <OrderStepper order={order} />

            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-bold text-ink tabular-nums">
                ₹{order.totalAmount}
                <span className="text-muted font-medium">
                  {' '}
                  · {formatEtaCountdown(order, nowMs)}
                </span>
              </span>
              <div className="flex items-center gap-2">
                {canCancel && (
                  <button
                    type="button"
                    onClick={() => setCancelTarget(order)}
                    className="min-h-[44px] sm:min-h-[30px] px-2 text-xs font-semibold text-danger-text hover:underline"
                  >
                    Cancel
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onSelectOrder(order.id)}
                  className="min-h-[44px] sm:min-h-[30px] inline-flex items-center gap-0.5 text-xs font-bold text-brand-700 hover:text-brand-800"
                >
                  <span>Details</span>
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          </article>
        );
      })}

      <Dialog
        open={Boolean(cancelTarget)}
        onClose={() => !cancelling && setCancelTarget(null)}
        title="Cancel this order?"
        description={
          cancelTarget
            ? `${cancelTarget.id} from ${cancelTarget.restaurantName} will be cancelled.`
            : undefined
        }
      >
        <div className="flex justify-end gap-2">
          <Button
            variant="secondary"
            disabled={cancelling}
            onClick={() => setCancelTarget(null)}
          >
            Keep order
          </Button>
          <Button variant="danger" loading={cancelling} onClick={() => void confirmCancel()}>
            {cancelling ? 'Cancelling...' : 'Yes, cancel order'}
          </Button>
        </div>
      </Dialog>
    </div>
  );
}
