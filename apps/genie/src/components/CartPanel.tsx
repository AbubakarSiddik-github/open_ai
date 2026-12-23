import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Minus,
  Package,
  Plus,
  ShoppingBag,
  Trash2,
  X,
} from 'lucide-react';
import { useState } from 'react';
import type { CartView, OrderView, PendingPreview } from '../types';

interface CartPanelProps {
  cart: CartView | null;
  preview: PendingPreview | null;
  orders: OrderView[];
  userBudget: number;
  onUpdateQty: (dishId: string, qty: number) => Promise<void>;
  onClearCart: () => Promise<void>;
  onQuickConfirm: (text: string) => void;
  onCancelOrder: (orderId: string) => Promise<void>;
  busy?: boolean;
  onCloseMobile?: () => void;
}

const STATUS_BADGE: Record<OrderView['status'], string> = {
  PLACED: 'bg-blue-100 text-blue-800',
  ACCEPTED: 'bg-indigo-100 text-indigo-800',
  PREPARING: 'bg-amber-100 text-amber-800',
  OUT_FOR_DELIVERY: 'bg-orange-100 text-orange-800',
  DELIVERED: 'bg-emerald-100 text-emerald-800',
  CANCELLED: 'bg-stone-200 text-stone-600',
};

export function CartPanel({
  cart,
  preview,
  orders,
  userBudget,
  onUpdateQty,
  onClearCart,
  onQuickConfirm,
  onCancelOrder,
  busy,
  onCloseMobile,
}: CartPanelProps) {
  const [tab, setTab] = useState<'cart' | 'orders'>('cart');

  const items = cart?.items ?? [];

  return (
    <aside className="flex flex-col h-full bg-surface border-l border-border">
      <div className="px-4 py-3 border-b border-border flex items-center justify-between gap-2">
        <div className="flex bg-canvas border border-border p-0.5 rounded-input">
          <button
            type="button"
            onClick={() => setTab('cart')}
            className={`min-h-[38px] px-3 py-1.5 rounded-[9px] text-xs font-semibold flex items-center gap-1.5 transition ${
              tab === 'cart' ? 'bg-surface shadow-sm text-ink' : 'text-muted hover:text-ink'
            }`}
          >
            <ShoppingBag className="h-3.5 w-3.5" />
            Cart
            {cart && cart.itemCount > 0 && (
              <span className="bg-brand-700 text-white rounded-pill px-1.5 text-[10px]">
                {cart.itemCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setTab('orders')}
            className={`min-h-[38px] px-3 py-1.5 rounded-[9px] text-xs font-semibold flex items-center gap-1.5 transition ${
              tab === 'orders' ? 'bg-surface shadow-sm text-ink' : 'text-muted hover:text-ink'
            }`}
          >
            <Package className="h-3.5 w-3.5" />
            Orders ({orders.length})
          </button>
        </div>

        {onCloseMobile && (
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close cart panel"
            className="lg:hidden min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-input hover:bg-canvas text-muted hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {tab === 'cart' ? (
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {items.length === 0 ? (
            <div className="h-64 flex flex-col items-center justify-center text-center text-muted">
              <ShoppingBag className="h-10 w-10 mb-2 opacity-40" />
              <p className="text-sm font-semibold text-ink">Your cart is empty</p>
              <p className="text-xs mt-1 max-w-[200px]">
                Tell Genie what you are craving and items will appear live here.
              </p>
            </div>
          ) : (
            <>
              {cart?.restaurant && (
                <div className="rounded-xl bg-stone-50 border border-stone-200 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold text-sm text-stone-900">{cart.restaurant.name}</p>
                      <p className="text-xs text-stone-500">
                        {cart.restaurant.cuisine} • {cart.restaurant.city}
                      </p>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                        cart.restaurant.isOpen
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-red-100 text-red-700'
                      }`}
                    >
                      {cart.restaurant.isOpen ? 'OPEN' : 'CLOSED'}
                    </span>
                  </div>
                  {cart.etaMinutes !== null && (
                    <div className="mt-2 flex items-center gap-1.5 text-xs text-stone-600">
                      <Clock className="h-3.5 w-3.5 text-orange-600" />
                      <span>Est. delivery: {cart.etaMinutes} min</span>
                      <span className="text-stone-400">({cart.restaurant.distanceKm} km)</span>
                    </div>
                  )}
                </div>
              )}

              <div className="space-y-2.5">
                {items.map((item) => (
                  <div
                    key={item.id}
                    className="rounded-xl border border-stone-200 p-3 flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`inline-block h-2.5 w-2.5 rounded-full shrink-0 ${
                            item.vegType === 'veg'
                              ? 'bg-emerald-600'
                              : item.vegType === 'egg'
                                ? 'bg-amber-500'
                                : 'bg-red-600'
                          }`}
                          title={item.vegType}
                        />
                        <p className="text-sm font-medium text-stone-900 truncate">{item.name}</p>
                      </div>
                      <p className="text-xs text-stone-500 mt-0.5">
                        ₹{item.unitPrice} each • Spice {item.spiceLevel}/5
                        {item.jainFriendly ? ' • Jain' : ''}
                      </p>
                      <div className="mt-2 inline-flex items-center border border-stone-200 rounded-lg overflow-hidden">
                        <button
                          onClick={() => void onUpdateQty(item.dishId, item.quantity - 1)}
                          className="p-1.5 hover:bg-stone-100 text-stone-600"
                          title={item.quantity === 1 ? 'Remove item' : 'Decrease quantity'}
                        >
                          {item.quantity === 1 ? (
                            <Trash2 className="h-3.5 w-3.5 text-red-500" />
                          ) : (
                            <Minus className="h-3.5 w-3.5" />
                          )}
                        </button>
                        <span className="px-2.5 text-xs font-semibold">{item.quantity}</span>
                        <button
                          onClick={() => void onUpdateQty(item.dishId, item.quantity + 1)}
                          className="p-1.5 hover:bg-stone-100 text-stone-600"
                          title="Increase quantity"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    <p className="text-sm font-semibold text-stone-900 shrink-0">₹{item.lineTotal}</p>
                  </div>
                ))}
              </div>

              <div className="rounded-xl bg-stone-50 border border-stone-200 p-3 space-y-1.5 text-xs">
                <div className="flex justify-between text-stone-600">
                  <span>Subtotal</span>
                  <span>₹{cart?.subtotal ?? 0}</span>
                </div>
                <div className="flex justify-between text-stone-600">
                  <span>Delivery fee</span>
                  <span>{cart?.deliveryFee === 0 ? 'FREE' : `₹${cart?.deliveryFee ?? 0}`}</span>
                </div>
                <div className="flex justify-between text-stone-600">
                  <span>GST (5%)</span>
                  <span>₹{cart?.taxes ?? 0}</span>
                </div>
                <div className="flex justify-between text-sm font-bold text-stone-900 pt-1.5 border-t border-stone-200">
                  <span>Total</span>
                  <span>₹{cart?.totalAmount ?? 0}</span>
                </div>
              </div>

              {(cart?.requiresHighValueConfirm || (cart && cart.totalAmount > userBudget)) && (
                <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-900 flex gap-2">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 mt-0.5" />
                  <div>
                    {cart.requiresHighValueConfirm ? (
                      <p className="font-medium">
                        Over ₹2,000 — Genie will require a second explicit confirmation before placing.
                      </p>
                    ) : (
                      <p>
                        Total ₹{cart.totalAmount} is above your profile budget of ₹{userBudget}.
                      </p>
                    )}
                  </div>
                </div>
              )}

              {preview && (
                <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 space-y-2">
                  <div className="flex items-center gap-1.5 text-emerald-800 text-xs font-semibold">
                    <CheckCircle2 className="h-4 w-4" />
                    <span>
                      {preview.requiresHighValueConfirmation && preview.highValueSecondPromptSent
                        ? 'Final high-value confirmation needed'
                        : 'Order preview ready to confirm'}
                    </span>
                  </div>
                  <p className="text-[11px] text-emerald-700">
                    ID: <code className="font-mono">{preview.confirmationId.slice(0, 14)}...</code>
                    {' '}• Total ₹{preview.totalAmount} • ETA {preview.etaMinutes}m
                  </p>
                  <div className="flex gap-2">
                    <button
                      disabled={busy}
                      onClick={() => onQuickConfirm('yes')}
                      className="flex-1 py-1.5 rounded-lg bg-success-fill hover:bg-success-hover text-white text-xs font-semibold disabled:opacity-50"
                    >
                      {preview.requiresHighValueConfirmation && preview.highValueSecondPromptSent
                        ? 'Yes, confirm > ₹2,000'
                        : 'Yes, place order'}
                    </button>
                    <button
                      disabled={busy}
                      onClick={() => onQuickConfirm('wait')}
                      className="px-3 py-1.5 rounded-lg bg-white border border-stone-300 text-stone-700 text-xs font-medium hover:bg-stone-50"
                    >
                      Hold
                    </button>
                  </div>
                </div>
              )}

              <button
                onClick={() => void onClearCart()}
                className="w-full py-2 text-xs font-medium text-stone-500 hover:text-red-600 transition"
              >
                Clear cart
              </button>
            </>
          )}
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {orders.length === 0 ? (
            <div className="h-64 flex flex-col items-center justify-center text-center text-muted">
              <Package className="h-10 w-10 mb-2 opacity-40" />
              <p className="text-sm font-semibold text-ink">No orders yet</p>
              <p className="text-xs mt-1">Placed orders update live here.</p>
            </div>
          ) : (
            orders.map((order) => (
              <div key={order.id} className="rounded-xl border border-stone-200 p-3 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-mono text-xs font-bold text-stone-900">{order.id}</p>
                    <p className="text-xs text-stone-600">{order.restaurantName}</p>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                      STATUS_BADGE[order.status]
                    }`}
                  >
                    {order.status.replace(/_/g, ' ')}
                  </span>
                </div>
                <ul className="text-xs text-stone-600 space-y-0.5">
                  {order.items.map((item) => (
                    <li key={item.dishId} className="flex justify-between">
                      <span>
                        {item.quantity}× {item.dishName}
                      </span>
                      <span>₹{item.lineTotal}</span>
                    </li>
                  ))}
                </ul>
                <div className="flex items-center justify-between pt-2 border-t border-stone-100 text-xs">
                  <span className="font-semibold text-stone-900">
                    ₹{order.totalAmount} • ETA {order.etaMinutes}m
                  </span>
                  {['PLACED', 'ACCEPTED', 'PREPARING'].includes(order.status) && (
                    <button
                      onClick={() => void onCancelOrder(order.id)}
                      className="text-red-600 hover:underline font-medium"
                    >
                      Cancel
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </aside>
  );
}
