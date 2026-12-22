import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Menu,
  MessageSquarePlus,
  Mic,
  MicOff,
  Send,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  User,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useVoice } from './hooks/useVoice';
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
import { CartPanel } from './components/CartPanel';
import { ProfileModal } from './components/ProfileModal';
import { ToolTrace } from './components/ToolTrace';
import type {
  CartView,
  GenieConversation,
  GenieMessage,
  OrderView,
  PendingPreview,
  ToolTraceEntry,
  UserProfile,
} from './types';

const STARTER_PROMPTS = [
  "Order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I'm vegetarian",
  'Kuch spicy do 300 ke andar, peanut allergy hai, main vegetarian hoon',
  'Halka jain lunch chahiye',
  'Something nice',
];

export default function App() {
  const [booting, setBooting] = useState(true);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [showProfile, setShowProfile] = useState(false);

  const [conversations, setConversations] = useState<GenieConversation[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<GenieMessage[]>([]);
  const [pendingPreview, setPendingPreview] = useState<PendingPreview | null>(null);
  const [cart, setCart] = useState<CartView | null>(null);
  const [orders, setOrders] = useState<OrderView[]>([]);

  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [activeTool, setActiveTool] = useState<{
    toolName: string;
    args: Record<string, unknown>;
  } | null>(null);
  const [chatError, setChatError] = useState('');

  const [showMobileCart, setShowMobileCart] = useState(false);
  const [showMobileSidebar, setShowMobileSidebar] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement>(null);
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
    } else {
      setActiveConvId(null);
      setMessages([]);
      setPendingPreview(null);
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

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, activeTool]);

  const handleSelectConversation = async (id: string) => {
    setActiveConvId(id);
    setChatError('');
    setShowMobileSidebar(false);
    const loaded = await loadConversation(id);
    setMessages(loaded.messages);
    setPendingPreview(loaded.conversation.pendingPreview);
  };

  const handleNewChat = async () => {
    setChatError('');
    setShowMobileSidebar(false);
    const created = await createConversation();
    setConversations((prev) => [created.conversation, ...prev]);
    setActiveConvId(created.conversation.id);
    setMessages([]);
    setPendingPreview(null);
  };

  const sendMessage = async (rawText: string) => {
    const text = rawText.trim();
    if (!text || sending) return;

    voice.stopSpeaking();
    setChatError('');
    setInput('');
    setSending(true);
    setActiveTool(null);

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
          } else if (event.type === 'done') {
            setActiveTool(null);
            setPendingPreview(event.pendingPreview);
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
            // Keep existing cart & pendingPreview state intact; never show raw provider details
            setChatError(event.message);
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? {
                      ...m,
                      content: m.content || event.message,
                      streaming: false,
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
      setChatError(msg);
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantMsgId
            ? { ...m, content: m.content || `Error: ${msg}`, streaming: false }
            : m
        )
      );
    } finally {
      setSending(false);
      setActiveTool(null);
      activeStreamRef.current = null;
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void sendMessage(input);
  };
  sendMessageRef.current = sendMessage;

  const handleUpdateQty = async (dishId: string, qty: number) => {
    const updated = await updateCartItemQty(dishId, qty);
    setCart(updated);
    // Any cart edit invalidates the old preview client-side as well (server also enforces!)
    setPendingPreview(null);
  };

  const handleClearCart = async () => {
    const updated = await clearCart();
    setCart(updated);
    setPendingPreview(null);
  };

  const handleCancelOrder = async (orderId: string) => {
    const updated = await cancelOrder(orderId);
    setOrders((prev) => prev.map((o) => (o.id === orderId ? updated : o)));
  };

  if (booting) {
    return (
      <div className="h-screen flex items-center justify-center bg-stone-50 text-stone-500 text-sm">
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

  return (
    <div className="h-screen flex flex-col bg-stone-50 overflow-hidden">
      {/* Top Bar */}
      <header className="h-14 shrink-0 bg-white border-b border-stone-200 px-3 sm:px-4 flex items-center justify-between gap-2 z-20">
        <div className="flex items-center gap-2 min-w-0">
          <button
            onClick={() => setShowMobileSidebar((s) => !s)}
            className="md:hidden p-2 rounded-lg hover:bg-stone-100 text-stone-600"
          >
            <Menu className="h-5 w-5" />
          </button>
          <div className="h-8 w-8 rounded-lg bg-orange-600 text-white flex items-center justify-center shrink-0">
            <Sparkles className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <h1 className="font-bold text-sm text-stone-900 leading-tight">Twiggy Genie</h1>
            <p className="text-[11px] text-stone-500 truncate">
              {user.city} • <span className="capitalize">{user.diet}</span>
              {user.allergens.length > 0 ? ` • No ${user.allergens.join(', ')}` : ''} • ₹
              {user.defaultBudget} budget
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={() => setShowProfile(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-stone-200 bg-stone-50 hover:bg-stone-100 text-xs font-medium text-stone-700"
          >
            <ShieldCheck className="h-3.5 w-3.5 text-orange-600" />
            <span className="hidden sm:inline">{user.name}</span>
          </button>

          <button
            onClick={() => setShowMobileCart(true)}
            className="lg:hidden relative inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-orange-600 text-white text-xs font-semibold"
          >
            <ShoppingBag className="h-3.5 w-3.5" />
            <span>{cart?.itemCount ?? 0}</span>
          </button>
        </div>
      </header>

      {/* Main 3-column responsive layout */}
      <div className="flex-1 flex min-h-0 relative">
        {/* Conversations Sidebar */}
        <aside
          className={`${
            showMobileSidebar ? 'fixed inset-y-14 left-0 z-30 shadow-xl' : 'hidden'
          } md:flex md:static w-60 shrink-0 bg-white border-r border-stone-200 flex-col`}
        >
          <div className="p-3 border-b border-stone-100">
            <button
              onClick={() => void handleNewChat()}
              className="w-full py-2 px-3 rounded-xl bg-orange-50 hover:bg-orange-100 text-orange-700 text-xs font-semibold flex items-center justify-center gap-1.5 transition"
            >
              <MessageSquarePlus className="h-4 w-4" />
              New order chat
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-2 space-y-1">
            {conversations.map((c) => (
              <button
                key={c.id}
                onClick={() => void handleSelectConversation(c.id)}
                className={`w-full text-left px-3 py-2 rounded-lg text-xs truncate transition ${
                  c.id === activeConvId
                    ? 'bg-stone-100 font-semibold text-stone-900'
                    : 'text-stone-600 hover:bg-stone-50'
                }`}
              >
                {c.title}
              </button>
            ))}
          </div>
        </aside>

        {/* Streaming Chat Column */}
        <main className="flex-1 flex flex-col min-w-0">
          <div className="flex-1 overflow-y-auto px-4 py-5 space-y-4">
            {messages.length === 0 ? (
              <div className="max-w-xl mx-auto pt-10 text-center space-y-5">
                <div className="h-12 w-12 rounded-2xl bg-orange-100 text-orange-600 flex items-center justify-center mx-auto">
                  <Bot className="h-6 w-6" />
                </div>
                <div>
                  <h2 className="text-xl font-bold text-stone-900">
                    What are we eating in {user.city}?
                  </h2>
                  <p className="text-sm text-stone-500 mt-1">
                    I use Twiggy&apos;s MCP tools with code-enforced diet, allergen &amp; confirmation
                    guardrails.
                  </p>
                </div>
                <div className="grid sm:grid-cols-2 gap-2 text-left">
                  {STARTER_PROMPTS.map((p) => (
                    <button
                      key={p}
                      onClick={() => void sendMessage(p)}
                      className="p-3 rounded-xl bg-white border border-stone-200 hover:border-orange-300 hover:bg-orange-50/40 text-xs text-stone-700 transition"
                    >
                      {p}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="max-w-2xl mx-auto space-y-4">
                {messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`flex gap-3 ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                  >
                    {msg.role === 'assistant' && (
                      <div className="h-7 w-7 rounded-lg bg-orange-600 text-white flex items-center justify-center shrink-0 mt-0.5">
                        <Bot className="h-4 w-4" />
                      </div>
                    )}
                    <div
                      className={`max-w-[85%] min-w-0 ${
                        msg.role === 'user' ? 'order-first' : ''
                      }`}
                    >
                      {msg.role === 'assistant' && (
                        <ToolTrace
                          traces={msg.toolTraces}
                          activeTool={msg.streaming ? activeTool : null}
                        />
                      )}
                      <div
                        className={`rounded-2xl px-4 py-2.5 text-sm whitespace-pre-wrap leading-relaxed ${
                          msg.role === 'user'
                            ? 'bg-orange-600 text-white rounded-tr-sm'
                            : 'bg-white border border-stone-200 text-stone-800 rounded-tl-sm shadow-sm'
                        }`}
                      >
                        {msg.content || (msg.streaming ? '...' : '')}
                        {msg.streaming && (
                          <span className="inline-block w-1.5 h-4 bg-orange-500 ml-1 align-middle animate-pulse" />
                        )}
                      </div>
                    </div>
                    {msg.role === 'user' && (
                      <div className="h-7 w-7 rounded-lg bg-stone-200 text-stone-600 flex items-center justify-center shrink-0 mt-0.5">
                        <User className="h-4 w-4" />
                      </div>
                    )}
                  </div>
                ))}

                {/* Inline Order Preview Card when awaiting confirmation */}
                {pendingPreview && !sending && (
                  <div className="ml-10 rounded-2xl border border-emerald-200 bg-emerald-50/80 p-4 space-y-2.5 max-w-md">
                    <div className="flex items-center gap-2 text-emerald-900 font-semibold text-sm">
                      <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                      <span>
                        {pendingPreview.requiresHighValueConfirmation &&
                        pendingPreview.highValueSecondPromptSent
                          ? 'Second confirmation required (> ₹2,000)'
                          : `Confirm order from ${pendingPreview.restaurantName}`}
                      </span>
                    </div>
                    <ul className="text-xs text-stone-700 space-y-1">
                      {pendingPreview.items.map((item) => (
                        <li key={item.dishId} className="flex justify-between">
                          <span>
                            {item.quantity}× {item.name}
                          </span>
                          <span>₹{item.lineTotal}</span>
                        </li>
                      ))}
                    </ul>
                    <div className="text-xs font-bold text-stone-900 flex justify-between pt-2 border-t border-emerald-200">
                      <span>Total • ETA {pendingPreview.etaMinutes}m</span>
                      <span>₹{pendingPreview.totalAmount}</span>
                    </div>
                    {pendingPreview.warnings.length > 0 && (
                      <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2 flex gap-1.5">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                        <span>{pendingPreview.warnings.join(' ')}</span>
                      </div>
                    )}
                    <div className="flex gap-2 pt-1">
                      <button
                        onClick={() => void sendMessage('yes')}
                        className="flex-1 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                      >
                        Yes, place order
                      </button>
                      <button
                        onClick={() => void sendMessage('wait')}
                        className="px-4 py-2 rounded-xl bg-white border border-stone-300 text-stone-700 text-xs font-medium hover:bg-stone-50"
                      >
                        Not yet
                      </button>
                    </div>
                  </div>
                )}

                {chatError && (
                  <div className="max-w-md ml-10 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs px-3 py-2">
                    {chatError}
                  </div>
                )}
                <div ref={messagesEndRef} />
              </div>
            )}
          </div>

          {/* Input Composer */}
          <form
            onSubmit={handleSubmit}
            className="shrink-0 border-t border-stone-200 bg-white p-3 sm:p-4 space-y-2"
          >
            {voice.listening && (
              <div className="max-w-2xl mx-auto flex items-center gap-2 text-xs text-orange-700 bg-orange-50 border border-orange-200 rounded-xl px-3 py-1.5">
                <span className="h-2 w-2 rounded-full bg-red-500 animate-pulse" />
                <span className="font-medium">Listening ({voice.voiceLang}):</span>
                <span className="truncate italic">
                  {voice.interimTranscript || 'Speak now, tap mic again to send...'}
                </span>
              </div>
            )}
            {voice.voiceError && (
              <div className="max-w-2xl mx-auto text-xs text-red-600 px-1">{voice.voiceError}</div>
            )}

            <div className="max-w-2xl mx-auto flex items-center gap-2">
              {voice.recognitionSupported && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      voice.setVoiceLang(voice.voiceLang === 'en-IN' ? 'hi-IN' : 'en-IN')
                    }
                    title="Switch voice recognition language (en-IN / hi-IN)"
                    className="px-2 py-2.5 rounded-xl border border-stone-200 bg-stone-50 hover:bg-stone-100 text-[11px] font-semibold text-stone-700 shrink-0"
                  >
                    {voice.voiceLang === 'en-IN' ? 'EN' : 'HI'}
                  </button>
                  <button
                    type="button"
                    disabled={sending}
                    onClick={voice.toggleListening}
                    title={voice.listening ? 'Stop & send voice message' : 'Start voice input'}
                    className={`p-2.5 rounded-xl border transition shrink-0 disabled:opacity-50 ${
                      voice.listening
                        ? 'bg-red-600 text-white border-red-600 animate-pulse'
                        : 'bg-stone-50 text-stone-700 border-stone-200 hover:bg-stone-100'
                    }`}
                  >
                    {voice.listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                  </button>
                </>
              )}

              <input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder='Ask Genie in English or Hinglish... e.g. "kuch spicy do 300 ke andar"'
                disabled={sending}
                className="flex-1 rounded-xl border border-stone-300 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-orange-500 disabled:bg-stone-100 min-w-0"
              />

              {voice.synthesisSupported && (
                <button
                  type="button"
                  onClick={voice.toggleSpeakReplies}
                  title={
                    voice.speakReplies
                      ? 'Mute spoken replies'
                      : 'Read Genie replies aloud (skips tool traces & JSON)'
                  }
                  className={`p-2.5 rounded-xl border transition shrink-0 ${
                    voice.speakReplies
                      ? 'bg-orange-50 text-orange-700 border-orange-300'
                      : 'bg-stone-50 text-stone-500 border-stone-200 hover:bg-stone-100'
                  }`}
                >
                  {voice.speakReplies ? (
                    <Volume2 className="h-4 w-4" />
                  ) : (
                    <VolumeX className="h-4 w-4" />
                  )}
                </button>
              )}

              <button
                type="submit"
                disabled={sending || !input.trim()}
                className="px-4 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-sm font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 shrink-0"
              >
                <Send className="h-4 w-4" />
                <span className="hidden sm:inline">Send</span>
              </button>
            </div>

            {!voice.recognitionSupported && (
              <p className="max-w-2xl mx-auto text-[11px] text-stone-400 px-1">
                Voice input is unavailable in this browser (requires Web Speech API in Chrome, Edge, or Safari).
              </p>
            )}
          </form>
        </main>

        {/* Live Cart & Orders Panel (desktop always visible, mobile drawer) */}
        <div
          className={`${
            showMobileCart ? 'fixed inset-0 z-40 flex justify-end bg-black/40' : 'hidden'
          } lg:block lg:static lg:bg-transparent lg:w-80 xl:w-96 shrink-0`}
        >
          <div className="w-80 max-w-full xl:w-96 h-full">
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
          </div>
        </div>
      </div>

      {showProfile && (
        <ProfileModal
          user={user}
          onClose={() => setShowProfile(false)}
          onSaved={(u) => setUser(u)}
          onLogout={() => {
            void logout();
            setUser(null);
            setShowProfile(false);
          }}
        />
      )}
    </div>
  );
}
