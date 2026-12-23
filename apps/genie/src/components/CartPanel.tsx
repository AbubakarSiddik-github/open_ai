import {
  AlertTriangle,
  ArrowUpRight,
  Clock,
  Package,
  ShieldCheck,
  ShoppingBag,
  Trash2,
  X,
} from 'lucide-react';
import { useState } from 'react';
import type { CartView, OrderView, PendingPreview } from '../types';
import { Badge, Button, Dialog, FoodTile, Skeleton, Stepper, VegMark } from '../ui';
import { OrderTracker } from './OrderTracker';

interface CartPanelProps {
  cart: CartView | null;
  preview: PendingPreview | null;
  orders: OrderView[];
  userBudget: number;
  onUpdateQty: (dishId: string, qty: number) => Promise<void>;
  onClearCart: () => Promise<void>;
  onQuickConfirm: (text: string) => void;
  onCancelOrder: (orderId: string) => Promise<void>;
  onScrollToConfirm?: () => void;
  cartError?: string;
  activeTab?: 'cart' | 'orders';
  onTabChange?: (tab: 'cart' | 'orders') => void;
  selectedOrderId?: string | null;
  onSelectOrder?: (orderId: string | null) => void;
  loading?: boolean;
  busy?: boolean;
  onCloseMobile?: () => void;
}

export function CartPanel({
  cart,
  preview,
  orders,
  userBudget,
  onUpdateQty,
  onClearCart,
  onCancelOrder,
  onScrollToConfirm,
  cartError,
  activeTab,
  onTabChange,
  selectedOrderId: controlledOrderId,
  onSelectOrder: controlledOnSelectOrder,
  loading = false,
  busy,
  onCloseMobile,
}: CartPanelProps) {
  const [localTab, setLocalTab] = useState<'cart' | 'orders'>('cart');
  const [localOrderId, setLocalOrderId] = useState<string | null>(null);
  const [clearDialogOpen, setClearDialogOpen] = useState(false);
  const [clearing, setClearing] = useState(false);

  const tab = activeTab ?? localTab;
  const setTab = (next: 'cart' | 'orders') => {
    setLocalTab(next);
    onTabChange?.(next);
  };

  const selectedOrderId = controlledOrderId !== undefined ? controlledOrderId : localOrderId;
  const setSelectedOrderId = (id: string | null) => {
    setLocalOrderId(id);
    controlledOnSelectOrder?.(id);
  };

  const items = cart?.items ?? [];

  const handleConfirmClear = async () => {
    setClearing(true);
    try {
      await onClearCart();
      setClearDialogOpen(false);
    } finally {
      setClearing(false);
    }
  };

  const handleJumpToConfirm = () => {
    onCloseMobile?.();
    if (onScrollToConfirm) {
      window.setTimeout(() => onScrollToConfirm(), 60);
    } else {
      document.getElementById('order-confirm-card')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  return (
    <aside className="flex flex-col h-full bg-surface border-l border-border">
      {/* Segmented Tab Header */}
      <div className="px-4 py-3 border-b border-border flex items-center justify-between gap-2 shrink-0">
        <div
          role="tablist"
          aria-label="Cart and orders"
          className="flex bg-canvas border border-border p-0.5 rounded-input"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'cart'}
            onClick={() => setTab('cart')}
            className={`min-h-[44px] sm:min-h-[36px] px-3 py-1.5 rounded-[9px] text-xs font-semibold flex items-center gap-1.5 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 ${
              tab === 'cart' ? 'bg-surface shadow-sm text-ink' : 'text-muted hover:text-ink'
            }`}
          >
            <ShoppingBag className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Cart</span>
            {cart && cart.itemCount > 0 && (
              <span className="bg-brand-700 text-white rounded-pill px-1.5 py-0.5 text-[10px] leading-none tabular-nums">
                {cart.itemCount}
              </span>
            )}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'orders'}
            onClick={() => setTab('orders')}
            className={`min-h-[44px] sm:min-h-[36px] px-3 py-1.5 rounded-[9px] text-xs font-semibold flex items-center gap-1.5 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 ${
              tab === 'orders' ? 'bg-surface shadow-sm text-ink' : 'text-muted hover:text-ink'
            }`}
          >
            <Package className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Orders ({orders.length})</span>
          </button>
        </div>

        {onCloseMobile && (
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close cart panel"
            className="lg:hidden min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-input hover:bg-canvas text-muted hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </div>

      {tab === 'cart' ? (
        <div className="flex-1 flex flex-col min-h-0">
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {cartError && (
              <div
                data-testid="cart-error"
                role="alert"
                className="rounded-input bg-red-50 border border-red-200 px-3 py-2 text-xs font-medium text-danger-text"
              >
                {cartError}
              </div>
            )}

            {loading ? (
              <div className="space-y-3" aria-label="Loading cart">
                <Skeleton variant="card" className="h-24" />
                <Skeleton variant="card" className="h-24" />
                <Skeleton variant="card" className="h-20" />
              </div>
            ) : items.length === 0 ? (
              <div className="h-64 flex flex-col items-center justify-center text-center text-muted space-y-2">
                <span className="h-12 w-12 rounded-card bg-canvas border border-border inline-flex items-center justify-center">
                  <ShoppingBag className="h-5 w-5 opacity-60" aria-hidden="true" />
                </span>
                <p className="text-sm font-bold text-ink">Your cart is empty</p>
                <p className="text-xs max-w-[210px] leading-relaxed">
                  Tell Genie what you are craving and safe dishes will appear live here.
                </p>
              </div>
            ) : (
              <>
                {/* Restaurant Header */}
                {cart?.restaurant && (
                  <div className="rounded-card bg-canvas border border-border p-3.5 space-y-2.5">
                    <div className="flex items-start gap-3">
                      <FoodTile cuisine={cart.restaurant.cuisine} size="md" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-2">
                          <p className="font-bold text-sm text-ink leading-snug truncate">
                            {cart.restaurant.name}
                          </p>
                          <Badge
                            tone={cart.restaurant.isOpen ? 'success' : 'danger'}
                            dot
                          >
                            {cart.restaurant.isOpen ? 'OPEN' : 'CLOSED'}
                          </Badge>
                        </div>
                        <p className="text-xs text-muted mt-0.5 truncate">
                          {cart.restaurant.cuisine} · {cart.restaurant.city}
                        </p>
                      </div>
                    </div>
                    {cart.etaMinutes !== null && (
                      <div className="flex items-center gap-1.5 text-xs font-medium text-ink pt-2 border-t border-border/70">
                        <Clock className="h-3.5 w-3.5 text-brand-700 shrink-0" aria-hidden="true" />
                        <span className="tabular-nums">Est. delivery: {cart.etaMinutes} min</span>
                        <span className="text-muted tabular-nums">
                          ({cart.restaurant.distanceKm} km)
                        </span>
                      </div>
                    )}
                  </div>
                )}

                {/* Read-only Awaiting Confirmation status (NO duplicate Yes button!) */}
                {preview && (
                  <div
                    role="status"
                    className="rounded-card bg-emerald-50 border border-emerald-200 p-3 space-y-2"
                  >
                    <div className="flex items-center gap-2 text-[#065F46] text-xs font-bold">
                      <ShieldCheck className="h-4 w-4 shrink-0 text-success-fill" aria-hidden="true" />
                      <span>Awaiting your confirmation</span>
                    </div>
                    <p className="text-xs text-[#065F46]/90 leading-snug">
                      Review and confirm directly on the order card in chat.
                    </p>
                    <button
                      type="button"
                      onClick={handleJumpToConfirm}
                      className="min-h-[44px] sm:min-h-[32px] inline-flex items-center gap-1 text-xs font-bold text-brand-700 hover:text-brand-800 underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 rounded"
                    >
                      <span>View confirmation card</span>
                      <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                )}

                {/* Item List with VegMark, FoodTile & Stepper */}
                <div className="space-y-2.5">
                  {items.map((item) => (
                    <div
                      key={item.id}
                      className="rounded-card border border-border bg-surface p-3 space-y-2.5 shadow-sm"
                    >
                      <div className="flex items-start gap-2.5">
                        <FoodTile cuisine={cart?.restaurant?.cuisine ?? ''} size="sm" />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <VegMark type={item.vegType} size="sm" />
                            <p className="text-sm font-semibold text-ink truncate">{item.name}</p>
                          </div>
                          <p className="text-xs text-muted mt-0.5 tabular-nums">
                            ₹{item.unitPrice} each · Spice {item.spiceLevel}/5
                            {item.jainFriendly ? ' · Jain' : ''}
                          </p>
                        </div>
                        <p className="text-sm font-bold text-ink tabular-nums shrink-0">
                          ₹{item.lineTotal}
                        </p>
                      </div>

                      <div className="flex items-center justify-end">
                        <Stepper
                          value={item.quantity}
                          onChange={(next) => void onUpdateQty(item.dishId, next)}
                          itemName={item.name}
                          disabled={busy}
                        />
                      </div>
                    </div>
                  ))}
                </div>

                {/* Bill Breakdown Card */}
                <div className="rounded-card bg-canvas border border-border p-3.5 space-y-1.5 text-xs">
                  <div className="flex justify-between text-muted">
                    <span>Subtotal</span>
                    <span className="tabular-nums text-ink font-medium">
                      ₹{cart?.subtotal ?? 0}
                    </span>
                  </div>
                  <div className="flex justify-between text-muted">
                    <span>Delivery fee</span>
                    <span className="tabular-nums text-ink font-medium">
                      {cart?.deliveryFee === 0 ? 'FREE' : `₹${cart?.deliveryFee ?? 0}`}
                    </span>
                  </div>
                  <div className="flex justify-between text-muted">
                    <span>GST (5%)</span>
                    <span className="tabular-nums text-ink font-medium">₹{cart?.taxes ?? 0}</span>
                  </div>
                  <div className="flex justify-between text-sm font-bold text-ink pt-2 border-t border-border">
                    <span>Total</span>
                    <span className="tabular-nums">₹{cart?.totalAmount ?? 0}</span>
                  </div>
                </div>

                {/* Budget / High-Value Warning */}
                {(cart?.requiresHighValueConfirm || (cart && cart.totalAmount > userBudget)) && (
                  <div className="rounded-card bg-warning-bg border border-amber-200 p-3 text-xs text-warning flex gap-2">
                    <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <div className="leading-snug">
                      {cart.requiresHighValueConfirm ? (
                        <p className="font-semibold">
                          Over ₹2,000 — requires a second explicit confirmation before placing.
                        </p>
                      ) : (
                        <p>
                          Total <strong className="tabular-nums">₹{cart.totalAmount}</strong> is
                          above your ₹{userBudget} budget.
                        </p>
                      )}
                    </div>
                  </div>
                )}

                {/* Clear cart (opens confirmation Dialog) */}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setClearDialogOpen(true)}
                  className="w-full min-h-[44px] sm:min-h-[34px] inline-flex items-center justify-center gap-1.5 rounded-input text-xs font-semibold text-muted hover:text-danger-text hover:bg-red-50 transition disabled:opacity-50"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Clear cart</span>
                </button>
              </>
            )}
          </div>

          {/* Sticky Bottom Checkout Summary */}
          {items.length > 0 && cart && (
            <div className="shrink-0 border-t border-border bg-surface px-4 py-3 space-y-2 shadow-[0_-4px_12px_rgba(31,26,23,0.04)]">
              <div className="flex items-center justify-between gap-2 text-sm">
                <span className="text-muted text-xs font-medium tabular-nums">
                  {cart.itemCount} item{cart.itemCount === 1 ? '' : 's'}
                  {cart.etaMinutes !== null ? ` · ${cart.etaMinutes} min` : ''}
                </span>
                <span className="font-bold text-ink tabular-nums">₹{cart.totalAmount}</span>
              </div>
              {preview ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="md"
                  fullWidth
                  onClick={handleJumpToConfirm}
                >
                  <span>Awaiting your confirmation</span>
                  <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                </Button>
              ) : (
                <p className="text-xs text-center text-muted bg-canvas border border-border rounded-input py-2 px-3">
                  Say &ldquo;preview order&rdquo; in chat when ready to confirm.
                </p>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto">
          <OrderTracker
            orders={orders}
            selectedOrderId={selectedOrderId}
            loading={loading}
            onSelectOrder={setSelectedOrderId}
            onCancelOrder={onCancelOrder}
          />
        </div>
      )}

      {/* Confirm Clear Cart Dialog */}
      <Dialog
        open={clearDialogOpen}
        onClose={() => !clearing && setClearDialogOpen(false)}
        title="Clear your cart?"
        description={
          cart?.restaurant
            ? `This removes all ${cart.itemCount} item${cart.itemCount === 1 ? '' : 's'} from ${cart.restaurant.name}.`
            : 'This removes all items from your cart.'
        }
      >
        <div className="flex justify-end gap-2">
          <Button
            variant="secondary"
            disabled={clearing}
            onClick={() => setClearDialogOpen(false)}
          >
            Keep items
          </Button>
          <Button variant="danger" loading={clearing} onClick={() => void handleConfirmClear()}>
            {clearing ? 'Clearing...' : 'Clear cart'}
          </Button>
        </div>
      </Dialog>
    </aside>
  );
}
