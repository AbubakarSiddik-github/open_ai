import type {
  CartView,
  DietType,
  GenieConversation,
  GenieMessage,
  OrderView,
  StreamEvent,
  UserProfile,
} from './types';

const API_BASE = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/+$/, '') ?? '';
const TOKEN_KEY = 'twiggy_genie_token';

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

async function apiFetch<T>(
  path: string,
  options: RequestInit = {},
  token?: string | null
): Promise<T> {
  const authToken = token !== undefined ? token : getStoredToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string> | undefined) ?? {}),
  };
  if (authToken) headers.Authorization = `Bearer ${authToken}`;

  const res = await fetch(`${API_BASE}${path}`, { ...options, headers });
  const data = (await res.json().catch(() => ({}))) as { message?: string; error?: string };
  if (!res.ok) {
    throw new ApiError(
      data.message ?? data.error ?? `Request failed (${res.status})`,
      res.status,
      data.error
    );
  }
  return data as T;
}

export async function signup(payload: {
  email: string;
  password: string;
  name: string;
  city: string;
  address?: string;
  diet: DietType;
  allergens: string[];
  defaultBudget: number;
}): Promise<{ token: string; user: UserProfile }> {
  return apiFetch('/api/auth/signup', { method: 'POST', body: JSON.stringify(payload) }, null);
}

export async function login(payload: {
  email: string;
  password: string;
}): Promise<{ token: string; user: UserProfile }> {
  return apiFetch('/api/auth/login', { method: 'POST', body: JSON.stringify(payload) }, null);
}

export async function logout(): Promise<void> {
  await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => undefined);
  setStoredToken(null);
}

export async function fetchProfile(): Promise<UserProfile> {
  const res = await apiFetch<{ user: UserProfile }>('/api/profile');
  return res.user;
}

export async function updateProfile(patch: Partial<{
  name: string;
  city: string;
  address: string;
  diet: DietType;
  allergens: string[];
  defaultBudget: number;
}>): Promise<UserProfile> {
  const res = await apiFetch<{ user: UserProfile }>('/api/profile', {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
  return res.user;
}

export async function fetchCart(): Promise<CartView> {
  const res = await apiFetch<{ cart: CartView }>('/api/cart');
  return res.cart;
}

export async function updateCartItemQty(dishId: string, quantity: number): Promise<CartView> {
  const res = await apiFetch<{ cart: CartView }>(`/api/cart/items/${encodeURIComponent(dishId)}`, {
    method: 'PATCH',
    body: JSON.stringify({ quantity }),
  });
  return res.cart;
}

export async function clearCart(): Promise<CartView> {
  const res = await apiFetch<{ cart: CartView }>('/api/cart', { method: 'DELETE' });
  return res.cart;
}

export async function fetchOrders(): Promise<OrderView[]> {
  const res = await apiFetch<{ orders: OrderView[] }>('/api/orders');
  return res.orders;
}

export async function cancelOrder(orderId: string): Promise<OrderView> {
  const res = await apiFetch<{ order: OrderView }>(
    `/api/orders/${encodeURIComponent(orderId)}/cancel`,
    { method: 'POST', body: JSON.stringify({}) }
  );
  return res.order;
}

export async function listConversations(): Promise<GenieConversation[]> {
  const res = await apiFetch<{ conversations: GenieConversation[] }>('/api/genie/conversations');
  return res.conversations;
}

export async function createConversation(): Promise<{
  conversation: GenieConversation;
  messages: GenieMessage[];
}> {
  return apiFetch('/api/genie/conversations', { method: 'POST', body: JSON.stringify({}) });
}

export async function loadConversation(id: string): Promise<{
  conversation: GenieConversation;
  messages: GenieMessage[];
}> {
  return apiFetch(`/api/genie/conversations/${encodeURIComponent(id)}`);
}

export async function streamGenieChat(
  params: { conversationId?: string; message: string },
  onEvent: (event: StreamEvent) => void,
  signal?: AbortSignal
): Promise<void> {
  const token = getStoredToken();
  const res = await fetch(`${API_BASE}/api/genie/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(params),
    signal,
  });

  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(body.message ?? `Chat failed (${res.status})`);
  }

  if (!res.body) throw new Error('Empty streaming response.');

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const chunks = buffer.split('\n\n');
    buffer = chunks.pop() ?? '';

    for (const chunk of chunks) {
      const lines = chunk.split('\n');
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const raw = line.slice(5).trim();
        if (!raw) continue;
        try {
          onEvent(JSON.parse(raw) as StreamEvent);
        } catch {
          // ignore malformed event chunk
        }
      }
    }
  }
}

export async function subscribeOrderStream(
  orderId: string,
  onOrder: (order: OrderView) => void,
  signal: AbortSignal
): Promise<void> {
  const token = getStoredToken();
  const res = await fetch(`${API_BASE}/api/orders/${encodeURIComponent(orderId)}/stream`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    signal,
  });
  if (!res.ok || !res.body) return;

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const chunks = buffer.split('\n\n');
    buffer = chunks.pop() ?? '';
    for (const chunk of chunks) {
      for (const line of chunk.split('\n')) {
        if (!line.startsWith('data:')) continue;
        try {
          onOrder(JSON.parse(line.slice(5).trim()) as OrderView);
        } catch {
          // ignore heartbeat / parse errors
        }
      }
    }
  }
}
