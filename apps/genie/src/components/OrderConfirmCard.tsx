import { AlertTriangle, CheckCircle2, Clock, ShieldAlert } from 'lucide-react';
import type { CartItem, PendingPreview } from '../types';
import { Badge, Button, Chip, FoodTile, VegMark } from '../ui';

interface OrderConfirmCardProps {
  preview: PendingPreview;
  cartItems?: CartItem[];
  cuisine?: string;
  stale?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function OrderConfirmCard({
  preview,
  cartItems = [],
  cuisine = '',
  stale = false,
  busy = false,
  onConfirm,
  onCancel,
}: OrderConfirmCardProps) {
  const isHighValueSecondStep =
    preview.requiresHighValueConfirmation && preview.highValueSecondPromptSent;
  const isHighValueFirstStep =
    preview.requiresHighValueConfirmation && !preview.highValueSecondPromptSent;

  const itemMetaById = new Map(cartItems.map((i) => [i.dishId, i]));

  return (
    <section
      id="order-confirm-card"
      data-testid="inline-preview-card"
      aria-label={
        isHighValueSecondStep
          ? 'Large order second confirmation'
          : `Order confirmation for ${preview.restaurantName}`
      }
      className={`sm:ml-10 rounded-card border shadow-md overflow-hidden max-w-lg transition scroll-mt-6 ${
        stale
          ? 'border-border bg-surface opacity-60'
          : isHighValueSecondStep
            ? 'border-amber-300 bg-surface'
            : 'border-emerald-200 bg-surface'
      }`}
    >
      {/* Card Header */}
      <div
        className={`px-4 py-3.5 border-b flex flex-wrap items-start justify-between gap-2.5 ${
          stale
            ? 'bg-canvas border-border'
            : isHighValueSecondStep
              ? 'bg-warning-bg border-amber-200'
              : 'bg-emerald-50 border-emerald-200'
        }`}
      >
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <FoodTile cuisine={cuisine} size="md" />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              {stale ? (
                <AlertTriangle className="h-4 w-4 text-warning shrink-0" aria-hidden="true" />
              ) : isHighValueSecondStep ? (
                <ShieldAlert className="h-4 w-4 text-warning shrink-0" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="h-4 w-4 text-success-fill shrink-0" aria-hidden="true" />
              )}
              <h3
                className={`text-sm font-bold leading-snug ${
                  stale
                    ? 'text-muted'
                    : isHighValueSecondStep
                      ? 'text-warning'
                      : 'text-[#065F46]'
                }`}
              >
                {isHighValueSecondStep
                  ? 'Large order — please confirm again'
                  : `Confirm order · ${preview.restaurantName}`}
              </h3>
            </div>
            <p className="text-xs text-muted mt-0.5 truncate">
              {isHighValueSecondStep
                ? `${preview.restaurantName} · Over ₹2,000 safety check`
                : 'Review every item and total before placing'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {stale ? (
            <Badge tone="warning">Out of date</Badge>
          ) : (
            <Chip
              tone="neutral"
              icon={<Clock className="h-3 w-3 text-brand-700" aria-hidden="true" />}
              className="tabular-nums"
            >
              {preview.etaMinutes} min
            </Chip>
          )}
        </div>
      </div>

      <div className="p-4 space-y-3.5">
        {/* High-value second confirmation explanation */}
        {isHighValueSecondStep && !stale && (
          <div
            role="note"
            className="rounded-input bg-warning-bg border border-amber-200 px-3 py-2.5 text-xs text-warning leading-relaxed"
          >
            <p className="font-bold">Second explicit confirmation required</p>
            <p className="mt-0.5">
              This order is <strong className="tabular-nums">₹{preview.totalAmount}</strong> (above
              ₹2,000). Confirm one more time below to send a separate confirmation message and place
              the order.
            </p>
          </div>
        )}

        {/* Itemized Lines with VegMark & FoodTile */}
        <ul className="divide-y divide-border/70" aria-label="Order items">
          {preview.items.map((item) => {
            const meta = itemMetaById.get(item.dishId);
            return (
              <li
                key={item.dishId}
                className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-3 min-w-0"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <FoodTile cuisine={cuisine} size="sm" />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <VegMark type={meta?.vegType ?? 'veg'} size="sm" />
                      <span className="text-sm font-semibold text-ink truncate">{item.name}</span>
                    </div>
                    <p className="text-xs text-muted tabular-nums mt-0.5">
                      {item.quantity} × ₹{item.unitPrice}
                    </p>
                  </div>
                </div>
                <span className="text-sm font-bold text-ink tabular-nums shrink-0">
                  ₹{item.lineTotal}
                </span>
              </li>
            );
          })}
        </ul>

        {/* Bill Breakdown */}
        <div className="rounded-input bg-canvas border border-border p-3 space-y-1.5 text-xs">
          <div className="flex justify-between text-muted">
            <span>Item subtotal</span>
            <span className="tabular-nums font-medium text-ink">₹{preview.subtotal}</span>
          </div>
          <div className="flex justify-between text-muted">
            <span>Delivery fee</span>
            <span className="tabular-nums font-medium text-ink">
              {preview.deliveryFee === 0 ? 'FREE' : `₹${preview.deliveryFee}`}
            </span>
          </div>
          <div className="flex justify-between text-muted">
            <span>GST (5%)</span>
            <span className="tabular-nums font-medium text-ink">₹{preview.taxes}</span>
          </div>
          <div className="flex justify-between items-center text-sm font-bold text-ink pt-2 border-t border-border">
            <span>To pay</span>
            <span className="tabular-nums">₹{preview.totalAmount}</span>
          </div>
        </div>

        {/* Budget / Warnings Chips */}
        {(preview.overBudget || isHighValueFirstStep || preview.warnings.length > 0) && (
          <div className="space-y-2">
            <div className="flex flex-wrap gap-1.5">
              {preview.overBudget && (
                <Chip
                  tone="warning"
                  icon={<AlertTriangle className="h-3 w-3" aria-hidden="true" />}
                >
                  Over your budget
                </Chip>
              )}
              {isHighValueFirstStep && (
                <Chip
                  tone="warning"
                  icon={<ShieldAlert className="h-3 w-3" aria-hidden="true" />}
                >
                  Large order (&gt; ₹2,000)
                </Chip>
              )}
            </div>
            {preview.warnings.length > 0 && (
              <p className="text-xs text-warning bg-warning-bg border border-amber-200 rounded-input px-3 py-2 leading-snug">
                {preview.warnings.join(' ')}
              </p>
            )}
          </div>
        )}

        {/* Action Buttons — sends exact same 'yes' / 'wait' messages */}
        <div className="flex flex-col sm:flex-row gap-2 pt-1">
          <Button
            type="button"
            variant="success"
            size="lg"
            fullWidth
            disabled={stale || busy}
            onClick={onConfirm}
            className="sm:flex-1 whitespace-nowrap"
          >
            {isHighValueSecondStep
              ? `Confirm & place · ₹${preview.totalAmount}`
              : `Place order · ₹${preview.totalAmount}`}
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="lg"
            disabled={stale || busy}
            onClick={onCancel}
            className="sm:w-auto whitespace-nowrap"
          >
            Not yet
          </Button>
        </div>
      </div>
    </section>
  );
}
