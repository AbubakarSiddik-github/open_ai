import {
  AlertCircle,
  ArrowDown,
  Menu,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  Wallet,
} from 'lucide-react';
import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import {
  cancelOrder,
  clearCart,
  createConversation,
  fetchCart,
  fetchOrders,
  fetchProfile,
  getStoredToken,
  listConversations,
  loadConversation,
  logout,
  streamGenieChat,
  subscribeOrderStream,
  updateCartItemQty,
} from './api';
import { AvatarMenu } from './components/AvatarMenu';
import { Composer } from './components/Composer';
import { EmptyState } from './components/EmptyState';
import { OrderConfirmCard } from './components/OrderConfirmCard';
import { OrderPlacedCard } from './components/OrderPlacedCard';
import { Sidebar } from './components/Sidebar';
import { ToolTrace, getGuardrailLabel, isBlockedStep } from './components/ToolTrace';

const AuthScreen = lazy(() =>
  import('./components/AuthScreen').then((m) => ({ default: m.AuthScreen }))
);
const ProfileModal = lazy(() =>
  import('./components/ProfileModal').then((m) => ({ default: m.ProfileModal }))
);
const CartPanel = lazy(() =>
  import('./components/CartPanel').then((m) => ({ default: m.CartPanel }))
);
import { useVoice } from './hooks/useVoice';
import type {
  CartView,
  GenieConversation,
  GenieMessage,
  OrderView,
  PendingPreview,
  ToolTraceEntry,
  UserProfile,
} from './types';
import { BrandMark, Button, Markdown, Sheet, ToastRegion, type ToastItem } from './ui';

function formatDietLabel(diet: UserProfile['diet']): string {
  if (diet === 'eggetarian') return 'Egg';
  if (diet === 'nonveg') return 'Non-veg';
  return diet.charAt(0).toUpperCase() + diet.slice(1);
}

export default function App() {
  const [booting, setBooting] = useState(true);
  const [hydrating, setHydrating] = useState(false);
  const [hydrateError, setHydrateError] = useState('');
  const [user, setUser] = useState<UserProfile | null>(null);
  const [showProfile, setShowProfile] = useState(false);

  const [conversations, setConversations] = useState<GenieConversation[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<GenieMessage[]>([]);
  const [pendingPreview, setPendingPreview] = useState<PendingPreview | null>(null);
  const [previewStale, setPreviewStale] = useState(false);
  const [cart, setCart] = useState<CartView | null>(null);
  const [cartError, setCartError] = useState('');
  const [orders, setOrders] = useState<OrderView[]>([]);

  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [activeTool, setActiveTool] = useState<{
    toolName: string;
    args: Record<string, unknown>;
  } | null>(null);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);

  const [showMobileCart, setShowMobileCart] = useState(false);
  const [showMobileSidebar, setShowMobileSidebar] = useState(false);
  const [panelTab, setPanelTab] = useState<'cart' | 'orders'>('cart');
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const chatScrollRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef(true);
  const prevOrderStatusRef = useRef<Map<string, OrderView['status']>>(new Map());
  const latestPreviewRef = useRef<PendingPreview | null>(null);
  latestPreviewRef.current = pendingPreview;
  const activeStreamRef = useRef<AbortController | null>(null);
  const sendMessageRef = useRef<(text: string) => Promise<void>>(async () => {});

  const pushToast = useCallback((item: Omit<ToastItem, 'id'>) => {
    const id = `toast_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-2), { ...item, id }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const voice = useVoice((transcript) => {
    void sendMessageRef.current(transcript);
  });

  const hydrateUserData = async () => {
    setHydrating(true);
    setHydrateError('');
    try {
      const [convList, cartData, orderList] = await Promise.all([
        listConversations(),
        fetchCart(),
        fetchOrders(),
      ]);
      setConversations(convList);
      setCart(cartData);
      setOrders(orderList);

      if (convList.length > 0) {
        const first = convList[0];
        setActiveConvId(first.id);
        const loaded = await loadConversation(first.id);
        setMessages(loaded.messages);
        setPendingPreview(loaded.conversation.pendingPreview);
        setPreviewStale(false);
      } else {
        setActiveConvId(null);
        setMessages([]);
        setPendingPreview(null);
        setPreviewStale(false);
      }
    } catch (err) {
      setHydrateError(
        err instanceof Error ? err.message : 'Unable to load your data right now.'
      );
    } finally {
      setHydrating(false);
    }
  };

  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      setBooting(false);
      return;
    }
    fetchProfile()
      .then((u) => {
        setUser(u);
        setBooting(false);
        void hydrateUserData();
      })
      .catch(() => {
        void logout();
        setUser(null);
        setBooting(false);
      });
  }, []);

  // Subscribe to SSE live order updates for active orders + emit Toast on status change
  useEffect(() => {
    if (!user) return;
    for (const o of orders) {
      if (!prevOrderStatusRef.current.has(o.id)) {
        prevOrderStatusRef.current.set(o.id, o.status);
      }
    }
    const activeOrders = orders.filter((o) =>
      ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY'].includes(o.status)
    );
    if (activeOrders.length === 0) return;

    const controller = new AbortController();
    for (const order of activeOrders) {
      void subscribeOrderStream(
        order.id,
        (updated) => {
          const prevStatus = prevOrderStatusRef.current.get(updated.id);
          prevOrderStatusRef.current.set(updated.id, updated.status);
          if (prevStatus && prevStatus !== updated.status) {
            const label = updated.status.replace(/_/g, ' ').toLowerCase();
            pushToast({
              tone:
                updated.status === 'DELIVERED'
                  ? 'success'
                  : updated.status === 'CANCELLED'
                    ? 'danger'
                    : 'info',
              title: `${updated.id}: ${label.charAt(0).toUpperCase() + label.slice(1)}`,
              description: `${updated.restaurantName} · ETA ${updated.etaMinutes} min`,
            });
          }
          setOrders((prev) => prev.map((o) => (o.id === updated.id ? updated : o)));
        },
        controller.signal
      );
    }
    return () => controller.abort();
  }, [user, orders.map((o) => `${o.id}:${o.status}`).join(','), pushToast]);

  const handleChatScroll = useCallback(() => {
    const el = chatScrollRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distance < 80;
    stickToBottomRef.current = nearBottom;
    setShowJumpToLatest(!nearBottom && messages.length > 0);
  }, [messages.length]);

  const jumpToLatest = useCallback(() => {
    stickToBottomRef.current = true;
    setShowJumpToLatest(false);
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, []);

  useEffect(() => {
    if (messages.length === 0) {
      setShowJumpToLatest(false);
      stickToBottomRef.current = true;
      return;
    }
    if (stickToBottomRef.current) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, activeTool]);

  const handleSelectConversation = async (id: string) => {
    setActiveConvId(id);
    setShowMobileSidebar(false);
    stickToBottomRef.current = true;
    setShowJumpToLatest(false);
    try {
      const loaded = await loadConversation(id);
      setMessages(loaded.messages);
      setPendingPreview(loaded.conversation.pendingPreview);
      setPreviewStale(false);
    } catch (err) {
      pushToast({
        tone: 'danger',
        title: 'Could not open chat',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    }
  };

  const handleNewChat = async () => {
    setShowMobileSidebar(false);
    stickToBottomRef.current = true;
    setShowJumpToLatest(false);
    try {
      const created = await createConversation();
      setConversations((prev) => [created.conversation, ...prev]);
      setActiveConvId(created.conversation.id);
      setMessages([]);
      setPendingPreview(null);
      setPreviewStale(false);
    } catch (err) {
      pushToast({
        tone: 'danger',
        title: 'Could not start a new chat',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    }
  };

  const sendMessage = async (rawText: string) => {
    const text = rawText.trim();
    if (!text || sending) return;

    voice.stopSpeaking();
    setInput('');
    setSending(true);
    setActiveTool(null);
    stickToBottomRef.current = true;
    setShowJumpToLatest(false);

    const userMsgId = `local_u_${Date.now()}`;
    const assistantMsgId = `local_a_${Date.now()}`;
    const now = new Date().toISOString();

    setMessages((prev) => [
      ...prev,
      { id: userMsgId, role: 'user', content: text, toolTraces: [], createdAt: now },
      {
        id: assistantMsgId,
        role: 'assistant',
        content: '',
        toolTraces: [],
        createdAt: now,
        streaming: true,
      },
    ]);

    const controller = new AbortController();
    activeStreamRef.current = controller;
    let currentConvId = activeConvId ?? undefined;

    try {
      await streamGenieChat(
        { conversationId: currentConvId, message: text },
        (event) => {
          if (event.type === 'meta') {
            currentConvId = event.conversationId;
            setActiveConvId(event.conversationId);
          } else if (event.type === 'token') {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId ? { ...m, content: m.content + event.text } : m
              )
            );
          } else if (event.type === 'tool_start') {
            setActiveTool({ toolName: event.toolName, args: event.args });
          } else if (event.type === 'tool_result') {
            setActiveTool(null);
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? { ...m, toolTraces: [...m.toolTraces, event.trace as ToolTraceEntry] }
                  : m
              )
            );
            if (event.trace.toolName === 'place_order' && !event.trace.isError) {
              void fetchOrders().then(setOrders);
            }
          } else if (event.type === 'cart') {
            setCart(event.cart);
          } else if (event.type === 'preview') {
            latestPreviewRef.current = event.preview;
            setPendingPreview(event.preview);
            setPreviewStale(false);
          } else if (event.type === 'done') {
            setActiveTool(null);
            latestPreviewRef.current = event.pendingPreview;
            setPendingPreview(event.pendingPreview);
            setPreviewStale(false);
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? {
                      ...m,
                      id: event.messageId,
                      content: event.content,
                      toolTraces: event.toolTraces,
                      streaming: false,
                    }
                  : m
              )
            );
            void listConversations().then(setConversations);
            void fetchCart().then(setCart);
            void fetchOrders().then(setOrders);
            voice.speak(event.content);
          } else if (event.type === 'error') {
            setActiveTool(null);
            // Keep existing cart & preview state intact, mark preview stale; single inline error
            if (latestPreviewRef.current) setPreviewStale(true);
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? {
                      ...m,
                      streaming: false,
                      errorMessage: event.message,
                    }
                  : m
              )
            );
          }
        },
        controller.signal
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to send message.';
      if (latestPreviewRef.current) setPreviewStale(true);
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantMsgId
            ? { ...m, streaming: false, errorMessage: msg }
            : m
        )
      );
    } finally {
      setSending(false);
      setActiveTool(null);
      activeStreamRef.current = null;
    }
  };

  sendMessageRef.current = sendMessage;

  const handleUpdateQty = async (dishId: string, qty: number) => {
    setCartError('');
    const prevCart = cart;
    const prevPreview = pendingPreview;

    // Optimistic update
    if (prevCart) {
      const nextItems =
        qty <= 0
          ? prevCart.items.filter((i) => i.dishId !== dishId)
          : prevCart.items.map((i) =>
              i.dishId === dishId ? { ...i, quantity: qty, lineTotal: i.unitPrice * qty } : i
            );
      const subtotal = nextItems.reduce((s, i) => s + i.lineTotal, 0);
      const deliveryFee = subtotal === 0 || subtotal >= 499 ? 0 : 30;
      const taxes = Math.round(subtotal * 0.05);
      const totalAmount = subtotal + deliveryFee + taxes;
      setCart({
        ...prevCart,
        items: nextItems,
        itemCount: nextItems.reduce((s, i) => s + i.quantity, 0),
        subtotal,
        deliveryFee,
        taxes,
        totalAmount,
        requiresHighValueConfirm: totalAmount > 2000,
        exceedsUserBudget: user ? totalAmount > user.defaultBudget : false,
      });
    }
    setPendingPreview(null);
    setPreviewStale(false);

    try {
      const updated = await updateCartItemQty(dishId, qty);
      setCart(updated);
    } catch (err) {
      // Roll back optimistic state on error
      setCart(prevCart);
      setPendingPreview(prevPreview);
      setCartError(err instanceof Error ? err.message : 'Could not update quantity. Please try again.');
    }
  };

  const handleClearCart = async () => {
    setCartError('');
    try {
      const updated = await clearCart();
      setCart(updated);
      setPendingPreview(null);
      setPreviewStale(false);
    } catch (err) {
      setCartError(err instanceof Error ? err.message : 'Could not clear cart.');
    }
  };

  const handleScrollToConfirm = () => {
    document
      .getElementById('order-confirm-card')
      ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const handleRetryLast = () => {
    if (sending) return;
    const lastUser = [...messages].reverse().find((m) => m.role === 'user');
    if (lastUser) void sendMessage(lastUser.content);
  };

  const handleCancelOrder = async (orderId: string) => {
    try {
      const updated = await cancelOrder(orderId);
      prevOrderStatusRef.current.set(updated.id, updated.status);
      setOrders((prev) => prev.map((o) => (o.id === orderId ? updated : o)));
      pushToast({
        tone: 'warning',
        title: `Order ${updated.id} cancelled`,
        description: updated.restaurantName,
      });
    } catch (err) {
      pushToast({
        tone: 'danger',
        title: 'Could not cancel order',
        description: err instanceof Error ? err.message : 'Order may already be out for delivery.',
      });
    }
  };

  const handleTrackOrder = (orderId: string) => {
    setPanelTab('orders');
    setSelectedOrderId(orderId);
    if (window.innerWidth < 1100) {
      setShowMobileCart(true);
    }
  };

  const handleLogout = () => {
    void logout();
    setUser(null);
    setShowProfile(false);
  };

  if (booting) {
    return (
      <div className="h-[100dvh] flex items-center justify-center bg-canvas text-muted text-sm font-medium">
        Loading Twiggy Genie...
      </div>
    );
  }

  if (!user) {
    return (
      <Suspense
        fallback={
          <div className="h-[100dvh] flex items-center justify-center bg-canvas text-muted text-sm font-medium">
            Loading Twiggy Genie...
          </div>
        }
      >
        <AuthScreen
          onAuthenticated={(u) => {
            setUser(u);
            void hydrateUserData();
          }}
        />
      </Suspense>
    );
  }

  const firstName = user.name.trim().split(/\s+/)[0] || 'there';

  return (
    <div className="h-[100dvh] flex flex-col bg-canvas text-ink overflow-hidden">
      {/* Sticky Top Header — 1 row on lg+ (1100px+), 2 rows below 1100px */}
      <header className="sticky top-0 z-20 shrink-0 bg-surface border-b border-border pt-[env(safe-area-inset-top)]">
        <div className="px-3 sm:px-4 h-14 flex items-center justify-between gap-2 lg:gap-4">
          <div className="flex items-center gap-2 lg:gap-3 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setShowMobileSidebar(true)}
              aria-label="Open chats"
              className="md:hidden min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-input text-ink hover:bg-canvas transition shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700"
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>
            <span className="hidden sm:inline-flex shrink-0">
              <BrandMark size="md" />
            </span>
            <span className="inline-flex sm:hidden shrink-0">
              <BrandMark size="sm" />
            </span>

            {/* Desktop (>=1100px) inline divider + non-wrapping safety shield pills */}
            <span className="hidden lg:block h-6 w-px bg-border shrink-0" aria-hidden="true" />
            <div className="hidden lg:flex relative min-w-0 flex-1 items-center">
              <button
                type="button"
                onClick={() => setShowProfile(true)}
                aria-label="Edit safety shield: diet, allergens, and budget"
                className="min-h-[36px] py-1 flex items-center gap-2 flex-nowrap overflow-x-auto no-scrollbar pr-6 text-left rounded-input focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700"
              >
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-muted whitespace-nowrap shrink-0">
                  <ShieldCheck className="h-3.5 w-3.5 text-brand-700" aria-hidden="true" />
                  <span>Safety:</span>
                </span>
                <span className="inline-flex items-center rounded-pill bg-canvas border border-border px-2.5 py-1 text-xs font-semibold text-ink whitespace-nowrap shrink-0">
                  {formatDietLabel(user.diet)}
                </span>
                {user.allergens.slice(0, 3).map((allergen) => (
                  <span
                    key={allergen}
                    className="inline-flex items-center gap-1 rounded-pill bg-red-50 border border-red-200 px-2.5 py-1 text-xs font-semibold text-danger-text whitespace-nowrap shrink-0 capitalize"
                  >
                    <ShieldAlert className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <span>No {allergen.replace('_', ' ')}</span>
                  </span>
                ))}
                {user.allergens.length > 3 && (
                  <span className="inline-flex items-center rounded-pill bg-red-50 border border-red-200 px-2 py-1 text-xs font-semibold text-danger-text whitespace-nowrap shrink-0 tabular-nums">
                    +{user.allergens.length - 3}
                  </span>
                )}
                <span className="inline-flex items-center gap-1 rounded-pill bg-brand-50 border border-brand-200 px-2.5 py-1 text-xs font-semibold text-brand-800 whitespace-nowrap shrink-0 tabular-nums">
                  <Wallet className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>₹{user.defaultBudget}</span>
                </span>
                <span className="inline-flex items-center rounded-pill bg-canvas border border-border px-2.5 py-1 text-xs font-medium text-muted whitespace-nowrap shrink-0">
                  {user.city}
                </span>
              </button>
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 right-0 w-6 bg-gradient-to-l from-surface to-transparent"
              />
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowMobileCart(true)}
              aria-label={`Open cart (${cart?.itemCount ?? 0} items)`}
              className={`lg:hidden min-h-[44px] px-3 rounded-input text-xs font-bold inline-flex items-center gap-1.5 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 focus-visible:ring-offset-1 ${
                (cart?.itemCount ?? 0) > 0
                  ? 'bg-brand-700 hover:bg-brand-800 text-white shadow-sm'
                  : 'bg-surface border border-border text-ink hover:bg-canvas'
              }`}
            >
              <ShoppingBag className="h-4 w-4" aria-hidden="true" />
              {(cart?.itemCount ?? 0) > 0 ? (
                <span className="tabular-nums">{cart?.itemCount}</span>
              ) : (
                <span className="tabular-nums text-muted font-semibold">0</span>
              )}
            </button>

            <AvatarMenu
              user={user}
              onOpenProfile={() => setShowProfile(true)}
              onLogout={handleLogout}
            />
          </div>
        </div>

        {/* Below 1100px: second row Safety shield strip with right-edge fade mask */}
        <div className="lg:hidden relative border-t border-border/70 bg-canvas/70">
          <button
            type="button"
            onClick={() => setShowProfile(true)}
            aria-label="Edit safety shield: diet, allergens, and budget"
            className="w-full min-h-[44px] px-3 sm:px-4 pr-10 py-1.5 flex items-center gap-2 flex-nowrap overflow-x-auto no-scrollbar text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-700"
          >
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-muted whitespace-nowrap shrink-0">
              <ShieldCheck className="h-3.5 w-3.5 text-brand-700" aria-hidden="true" />
              <span className="hidden sm:inline">Safety shield:</span>
            </span>

            <span className="inline-flex items-center gap-1.5 rounded-pill bg-surface border border-border px-2.5 py-1 text-xs font-semibold text-ink whitespace-nowrap shrink-0">
              {formatDietLabel(user.diet)}
            </span>

            {user.allergens.map((allergen) => (
              <span
                key={allergen}
                className="inline-flex items-center gap-1 rounded-pill bg-red-50 border border-red-200 px-2.5 py-1 text-xs font-semibold text-danger-text whitespace-nowrap shrink-0 capitalize"
              >
                <ShieldAlert className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>No {allergen.replace('_', ' ')}</span>
              </span>
            ))}

            <span className="inline-flex items-center gap-1 rounded-pill bg-brand-50 border border-brand-200 px-2.5 py-1 text-xs font-semibold text-brand-800 whitespace-nowrap shrink-0 tabular-nums">
              <Wallet className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span>₹{user.defaultBudget} budget</span>
            </span>

            <span className="inline-flex items-center rounded-pill bg-surface border border-border px-2.5 py-1 text-xs font-medium text-muted whitespace-nowrap shrink-0">
              {user.city}
            </span>
          </button>
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 right-0 w-10 bg-gradient-to-l from-canvas via-canvas/70 to-transparent"
          />
        </div>
      </header>

      {/* Main 3-column responsive layout */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Desktop Sidebar (280px on lg+, 256px on md/1024px) */}
        <aside className="hidden md:flex md:w-[256px] lg:w-sidebar shrink-0 border-r border-border flex-col min-h-0">
          <Sidebar
            conversations={conversations}
            activeConvId={activeConvId}
            loading={hydrating}
            onSelectConversation={(id) => void handleSelectConversation(id)}
            onNewChat={() => void handleNewChat()}
          />
        </aside>

        {/* Independent Scrolling Chat Column + Sticky Composer */}
        <main className="relative flex-1 flex flex-col min-w-0 min-h-0 bg-canvas">
          {hydrateError && (
            <div
              role="alert"
              className="mx-3 sm:mx-5 mt-3 rounded-card bg-red-50 border border-red-200 px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs font-medium text-danger-text"
            >
              <span>{hydrateError}</span>
              <Button variant="secondary" size="sm" onClick={() => void hydrateUserData()}>
                Retry
              </Button>
            </div>
          )}
          <div
            ref={chatScrollRef}
            onScroll={handleChatScroll}
            data-testid="chat-scroll-area"
            className="flex-1 overflow-y-auto overflow-x-hidden px-3 sm:px-5 py-4 space-y-5"
          >
            {messages.length === 0 ? (
              <EmptyState firstName={firstName} onSelectPrompt={(p) => void sendMessage(p)} />
            ) : (
              <div className="max-w-chat mx-auto space-y-5 min-w-0">
                {messages.map((msg, idx) => {
                  const isFirstAssistantOfTurn =
                    msg.role === 'assistant' &&
                    (idx === 0 || messages[idx - 1].role !== 'assistant');
                  const blockedTraces =
                    msg.role === 'assistant' ? msg.toolTraces.filter(isBlockedStep) : [];
                  const blockedLabels = Array.from(
                    new Set(
                      blockedTraces
                        .map((t) => getGuardrailLabel(t.errorCode))
                        .filter((x): x is string => Boolean(x))
                    )
                  );
                  const placeTrace =
                    msg.role === 'assistant'
                      ? msg.toolTraces.find((t) => t.toolName === 'place_order' && !t.isError)
                      : undefined;
                  const matchedOrder = placeTrace
                    ? orders.find(
                        (o) => placeTrace.summary.includes(o.id) || msg.content.includes(o.id)
                      )
                    : undefined;
                  const isLastMessage = idx === messages.length - 1;

                  if (msg.role === 'user') {
                    return (
                      <div key={msg.id} className="flex justify-end min-w-0">
                        <div className="max-w-[85%] sm:max-w-[75%] rounded-[20px] rounded-tr-[6px] bg-brand-700 text-white px-4 py-2.5 text-[15px] sm:text-base leading-[1.5] shadow-sm break-words [overflow-wrap:anywhere] whitespace-pre-wrap">
                          {msg.content}
                        </div>
                      </div>
                    );
                  }

                  return (
                    <div key={msg.id} className="flex gap-3 items-start min-w-0">
                      <div className="w-7 shrink-0 mt-0.5">
                        {isFirstAssistantOfTurn && <BrandMark size="sm" iconOnly />}
                      </div>

                      <div className="flex-1 min-w-0 space-y-2">
                        <ToolTrace
                          traces={msg.toolTraces}
                          activeTool={msg.streaming ? activeTool : null}
                        />

                        {/* Blocked-for-your-safety callout above assistant text */}
                        {blockedTraces.length > 0 && (
                          <div
                            role="status"
                            className="rounded-card bg-red-50 border border-red-200 px-3.5 py-2.5 flex items-start gap-2.5 text-danger-text max-w-full"
                          >
                            <ShieldAlert
                              className="h-4 w-4 shrink-0 mt-0.5 text-danger"
                              aria-hidden="true"
                            />
                            <div className="min-w-0 text-xs leading-snug space-y-0.5">
                              <p className="font-bold">Blocked for your safety</p>
                              {blockedLabels.length > 0 && (
                                <p className="font-medium">{blockedLabels.join(' · ')}</p>
                              )}
                            </div>
                          </div>
                        )}

                        {/* No-bubble sanitized Markdown at 16px / 1.6 */}
                        {(msg.content || msg.streaming) && (
                          <div
                            aria-live={msg.streaming ? 'polite' : undefined}
                            className="min-w-0 max-w-full"
                          >
                            {msg.content ? (
                              <Markdown content={msg.content} />
                            ) : (
                              msg.streaming && !activeTool && (
                                <p className="text-base text-muted">Thinking...</p>
                              )
                            )}
                            {msg.streaming && (
                              <span
                                aria-hidden="true"
                                className="inline-block w-1.5 h-4 bg-brand-700 ml-1 align-middle animate-pulse rounded-sm"
                              />
                            )}
                          </div>
                        )}

                        {/* Single inline error with Retry button (resends last user message only when clicked) */}
                        {msg.errorMessage && (
                          <div
                            role="alert"
                            className="rounded-card bg-red-50 border border-red-200 px-3.5 py-3 flex flex-wrap items-center justify-between gap-3 text-danger-text max-w-full"
                          >
                            <div className="flex items-start gap-2 min-w-0 flex-1">
                              <AlertCircle
                                className="h-4 w-4 shrink-0 mt-0.5 text-danger"
                                aria-hidden="true"
                              />
                              <p className="text-sm font-medium leading-snug break-words [overflow-wrap:anywhere]">
                                {msg.errorMessage}
                              </p>
                            </div>
                            {isLastMessage && (
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                disabled={sending}
                                onClick={handleRetryLast}
                                className="shrink-0"
                              >
                                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Retry</span>
                              </Button>
                            )}
                          </div>
                        )}

                        {/* Order Placed success card in chat */}
                        {matchedOrder && (
                          <OrderPlacedCard
                            order={matchedOrder}
                            onTrackOrder={handleTrackOrder}
                          />
                        )}
                      </div>
                    </div>
                  );
                })}

                {/* Single Order Confirmation Card in chat */}
                {pendingPreview && !sending && (
                  <OrderConfirmCard
                    preview={pendingPreview}
                    cartItems={cart?.items}
                    cuisine={cart?.restaurant?.cuisine}
                    stale={previewStale}
                    busy={sending}
                    onConfirm={() => void sendMessage('yes')}
                    onCancel={() => void sendMessage('wait')}
                  />
                )}

                <div ref={messagesEndRef} />
              </div>
            )}
          </div>

          {/* Mobile floating cart bar above the composer */}
          {cart && cart.itemCount > 0 && (
            <div className="lg:hidden px-3 pt-2 bg-canvas">
              <button
                type="button"
                data-testid="mobile-cart-bar"
                onClick={() => setShowMobileCart(true)}
                className="w-full min-h-[48px] rounded-input bg-brand-700 hover:bg-brand-800 text-white px-4 py-2.5 shadow-md flex items-center justify-between gap-3 text-sm font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 focus-visible:ring-offset-1"
              >
                <span className="inline-flex items-center gap-2 tabular-nums">
                  <ShoppingBag className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>
                    {cart.itemCount} item{cart.itemCount === 1 ? '' : 's'} · ₹{cart.totalAmount}
                  </span>
                </span>
                <span className="text-xs font-bold whitespace-nowrap">View cart →</span>
              </button>
            </div>
          )}

          {/* Floating Jump-to-Latest Button */}
          {showJumpToLatest && (
            <button
              type="button"
              onClick={jumpToLatest}
              className="absolute bottom-[136px] sm:bottom-[108px] left-1/2 -translate-x-1/2 z-10 min-h-[44px] sm:min-h-[36px] inline-flex items-center gap-1.5 rounded-pill bg-surface border border-border px-4 py-1.5 text-xs font-bold text-ink shadow-md hover:bg-brand-50 hover:border-brand-200 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700"
            >
              <ArrowDown className="h-3.5 w-3.5 text-brand-700" aria-hidden="true" />
              <span>Jump to latest</span>
            </button>
          )}

          {/* Sticky Bottom Composer */}
          <Composer
            value={input}
            onChange={setInput}
            onSend={() => void sendMessage(input)}
            disabled={sending}
            voice={voice}
          />
        </main>

        {/* Desktop Cart Panel */}
        <div className="hidden lg:block lg:w-[340px] xl:w-cart shrink-0 min-h-0">
          <Suspense fallback={<div className="h-full bg-surface border-l border-border" />}>
            <CartPanel
              cart={cart}
              preview={pendingPreview}
              orders={orders}
              userBudget={user.defaultBudget}
              onUpdateQty={handleUpdateQty}
              onClearCart={handleClearCart}
              onQuickConfirm={(text) => void sendMessage(text)}
              onCancelOrder={handleCancelOrder}
              onScrollToConfirm={handleScrollToConfirm}
              cartError={cartError}
              activeTab={panelTab}
              onTabChange={setPanelTab}
              selectedOrderId={selectedOrderId}
              onSelectOrder={setSelectedOrderId}
              loading={hydrating}
              busy={sending}
            />
          </Suspense>
        </div>
      </div>

      {/* Mobile Sidebar Drawer (focus trap + Esc + scrim + close button) */}
      <Sheet
        open={showMobileSidebar}
        onClose={() => setShowMobileSidebar(false)}
        title="Chats"
        side="left"
      >
        <Sidebar
          conversations={conversations}
          activeConvId={activeConvId}
          loading={hydrating}
          onSelectConversation={(id) => void handleSelectConversation(id)}
          onNewChat={() => void handleNewChat()}
        />
      </Sheet>

      {/* Mobile / Tablet Cart Drawer (bottom Sheet with drag handle) */}
      <Sheet
        open={showMobileCart}
        onClose={() => setShowMobileCart(false)}
        side="bottom"
      >
        <Suspense fallback={<div className="p-6 text-sm text-muted">Loading cart...</div>}>
          <CartPanel
            cart={cart}
            preview={pendingPreview}
            orders={orders}
            userBudget={user.defaultBudget}
            onUpdateQty={handleUpdateQty}
            onClearCart={handleClearCart}
            onQuickConfirm={(text) => void sendMessage(text)}
            onCancelOrder={handleCancelOrder}
            onScrollToConfirm={handleScrollToConfirm}
            cartError={cartError}
            activeTab={panelTab}
            onTabChange={setPanelTab}
            selectedOrderId={selectedOrderId}
            onSelectOrder={setSelectedOrderId}
            loading={hydrating}
            busy={sending}
            onCloseMobile={() => setShowMobileCart(false)}
          />
        </Suspense>
      </Sheet>

      <ToastRegion items={toasts} onDismiss={dismissToast} />

      {showProfile && (
        <Suspense fallback={null}>
          <ProfileModal
            user={user}
            onClose={() => setShowProfile(false)}
            onSaved={(u) => {
              setUser(u);
              pushToast({
                tone: 'success',
                title: 'Profile saved',
                description: `${u.diet.toUpperCase()} · ₹${u.defaultBudget} budget · ${u.city}`,
              });
            }}
            onLogout={handleLogout}
          />
        </Suspense>
      )}
    </div>
  );
}
