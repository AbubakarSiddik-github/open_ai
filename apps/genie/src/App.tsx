import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  CheckCircle2,
  Menu,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  Wallet,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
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
import { AuthScreen } from './components/AuthScreen';
import { AvatarMenu } from './components/AvatarMenu';
import { CartPanel } from './components/CartPanel';
import { Composer } from './components/Composer';
import { EmptyState } from './components/EmptyState';
import { ProfileModal } from './components/ProfileModal';
import { Sidebar } from './components/Sidebar';
import { ToolTrace, getGuardrailLabel, isBlockedStep } from './components/ToolTrace';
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
import { BrandMark, Button, Markdown, Sheet } from './ui';

function formatDietLabel(diet: UserProfile['diet']): string {
  if (diet === 'eggetarian') return 'Egg';
  if (diet === 'nonveg') return 'Non-veg';
  return diet.charAt(0).toUpperCase() + diet.slice(1);
}

export default function App() {
  const [booting, setBooting] = useState(true);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [showProfile, setShowProfile] = useState(false);

  const [conversations, setConversations] = useState<GenieConversation[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<GenieMessage[]>([]);
  const [pendingPreview, setPendingPreview] = useState<PendingPreview | null>(null);
  const [previewStale, setPreviewStale] = useState(false);
  const [cart, setCart] = useState<CartView | null>(null);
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

  const chatScrollRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef(true);
  const activeStreamRef = useRef<AbortController | null>(null);
  const sendMessageRef = useRef<(text: string) => Promise<void>>(async () => {});

  const voice = useVoice((transcript) => {
    void sendMessageRef.current(transcript);
  });

  const hydrateUserData = async () => {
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
  };

  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      setBooting(false);
      return;
    }
    fetchProfile()
      .then(async (u) => {
        setUser(u);
        await hydrateUserData();
      })
      .catch(() => {
        void logout();
        setUser(null);
      })
      .finally(() => setBooting(false));
  }, []);

  // Subscribe to SSE live order updates for active orders
  useEffect(() => {
    if (!user) return;
    const activeOrders = orders.filter((o) =>
      ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY'].includes(o.status)
    );
    if (activeOrders.length === 0) return;

    const controller = new AbortController();
    for (const order of activeOrders) {
      void subscribeOrderStream(
        order.id,
        (updated) => {
          setOrders((prev) => prev.map((o) => (o.id === updated.id ? updated : o)));
        },
        controller.signal
      );
    }
    return () => controller.abort();
  }, [user, orders.map((o) => `${o.id}:${o.status}`).join(',')]);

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
    const loaded = await loadConversation(id);
    setMessages(loaded.messages);
    setPendingPreview(loaded.conversation.pendingPreview);
    setPreviewStale(false);
  };

  const handleNewChat = async () => {
    setShowMobileSidebar(false);
    stickToBottomRef.current = true;
    setShowJumpToLatest(false);
    const created = await createConversation();
    setConversations((prev) => [created.conversation, ...prev]);
    setActiveConvId(created.conversation.id);
    setMessages([]);
    setPendingPreview(null);
    setPreviewStale(false);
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
            setPendingPreview(event.preview);
            setPreviewStale(false);
          } else if (event.type === 'done') {
            setActiveTool(null);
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
            if (pendingPreview) setPreviewStale(true);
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
      if (pendingPreview) setPreviewStale(true);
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
    const updated = await updateCartItemQty(dishId, qty);
    setCart(updated);
    // Any cart edit invalidates the old preview client-side as well (server also enforces!)
    setPendingPreview(null);
    setPreviewStale(false);
  };

  const handleClearCart = async () => {
    const updated = await clearCart();
    setCart(updated);
    setPendingPreview(null);
    setPreviewStale(false);
  };

  const handleRetryLast = () => {
    if (sending) return;
    const lastUser = [...messages].reverse().find((m) => m.role === 'user');
    if (lastUser) void sendMessage(lastUser.content);
  };

  const handleCancelOrder = async (orderId: string) => {
    const updated = await cancelOrder(orderId);
    setOrders((prev) => prev.map((o) => (o.id === orderId ? updated : o)));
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
      <AuthScreen
        onAuthenticated={async (u) => {
          setUser(u);
          await hydrateUserData();
        }}
      />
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
            onSelectConversation={(id) => void handleSelectConversation(id)}
            onNewChat={() => void handleNewChat()}
          />
        </aside>

        {/* Independent Scrolling Chat Column + Sticky Composer */}
        <main className="relative flex-1 flex flex-col min-w-0 min-h-0 bg-canvas">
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
                      </div>
                    </div>
                  );
                })}

                {/* Inline Order Preview Card (dimmed + "Out of date" if stale after error) */}
                {pendingPreview && !sending && (
                  <div
                    data-testid="inline-preview-card"
                    className={`sm:ml-10 rounded-card border p-4 space-y-2.5 max-w-md shadow-sm transition ${
                      previewStale
                        ? 'border-border bg-surface opacity-60'
                        : 'border-emerald-200 bg-emerald-50/90'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div
                        className={`flex items-center gap-2 font-semibold text-sm ${
                          previewStale ? 'text-muted' : 'text-[#065F46]'
                        }`}
                      >
                        {previewStale ? (
                          <AlertTriangle className="h-4 w-4 text-warning shrink-0" aria-hidden="true" />
                        ) : (
                          <CheckCircle2
                            className="h-4 w-4 text-success-fill shrink-0"
                            aria-hidden="true"
                          />
                        )}
                        <span>
                          {pendingPreview.requiresHighValueConfirmation &&
                          pendingPreview.highValueSecondPromptSent
                            ? 'Second confirmation required (> ₹2,000)'
                            : `Confirm order from ${pendingPreview.restaurantName}`}
                        </span>
                      </div>
                      {previewStale && (
                        <span className="inline-flex items-center rounded-pill bg-warning-bg border border-amber-200 px-2.5 py-0.5 text-xs font-semibold text-warning whitespace-nowrap">
                          Out of date
                        </span>
                      )}
                    </div>
                    <ul className="text-xs text-ink space-y-1">
                      {pendingPreview.items.map((item) => (
                        <li key={item.dishId} className="flex justify-between gap-2">
                          <span className="min-w-0 break-words">
                            {item.quantity}× {item.name}
                          </span>
                          <span className="tabular-nums shrink-0">₹{item.lineTotal}</span>
                        </li>
                      ))}
                    </ul>
                    <div className="text-xs font-bold text-ink flex justify-between pt-2 border-t border-border/70">
                      <span>Total · ETA {pendingPreview.etaMinutes}m</span>
                      <span className="tabular-nums">₹{pendingPreview.totalAmount}</span>
                    </div>
                    {pendingPreview.warnings.length > 0 && (
                      <div className="text-xs text-warning bg-warning-bg border border-amber-200 rounded-input p-2 flex gap-1.5">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                        <span>{pendingPreview.warnings.join(' ')}</span>
                      </div>
                    )}
                    <div className="flex gap-2 pt-1">
                      <button
                        type="button"
                        disabled={previewStale}
                        onClick={() => void sendMessage('yes')}
                        className="flex-1 min-h-[44px] sm:min-h-[38px] rounded-input bg-success-fill hover:bg-success-hover text-white text-xs font-semibold transition disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        Yes, place order
                      </button>
                      <button
                        type="button"
                        disabled={previewStale}
                        onClick={() => void sendMessage('wait')}
                        className="min-h-[44px] sm:min-h-[38px] px-4 rounded-input bg-surface border border-border text-ink text-xs font-semibold hover:bg-canvas transition disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        Not yet
                      </button>
                    </div>
                  </div>
                )}

                <div ref={messagesEndRef} />
              </div>
            )}
          </div>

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
          <CartPanel
            cart={cart}
            preview={pendingPreview}
            orders={orders}
            userBudget={user.defaultBudget}
            onUpdateQty={handleUpdateQty}
            onClearCart={handleClearCart}
            onQuickConfirm={(text) => void sendMessage(text)}
            onCancelOrder={handleCancelOrder}
            busy={sending}
          />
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
          onSelectConversation={(id) => void handleSelectConversation(id)}
          onNewChat={() => void handleNewChat()}
        />
      </Sheet>

      {/* Mobile / Tablet Cart Drawer */}
      <Sheet
        open={showMobileCart}
        onClose={() => setShowMobileCart(false)}
        side="right"
      >
        <CartPanel
          cart={cart}
          preview={pendingPreview}
          orders={orders}
          userBudget={user.defaultBudget}
          onUpdateQty={handleUpdateQty}
          onClearCart={handleClearCart}
          onQuickConfirm={(text) => void sendMessage(text)}
          onCancelOrder={handleCancelOrder}
          busy={sending}
          onCloseMobile={() => setShowMobileCart(false)}
        />
      </Sheet>

      {showProfile && (
        <ProfileModal
          user={user}
          onClose={() => setShowProfile(false)}
          onSaved={(u) => setUser(u)}
          onLogout={handleLogout}
        />
      )}
    </div>
  );
}
