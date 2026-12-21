export interface ToolTraceEntry {
  id: string;
  toolName: string;
  args: Record<string, unknown>;
  summary: string;
  durationMs: number;
  isError: boolean;
  errorCode?: string;
  blockedByGate?: boolean;
  startedAt: string;
}

export interface PendingPreviewState {
  confirmationId: string;
  expiresAt: string;
  restaurantId: string;
  restaurantName: string;
  cartHash: string;
  totalAmount: number;
  subtotal: number;
  deliveryFee: number;
  taxes: number;
  etaMinutes: number;
  overBudget: boolean;
  requiresHighValueConfirmation: boolean;
  warnings: string[];
  items: Array<{
    dishId: string;
    name: string;
    quantity: number;
    unitPrice: number;
    lineTotal: number;
  }>;
  /** Number of affirmative confirmation turns received AFTER preview_order ran. */
  previewedAtMessageCount: number;
  /** True once we have explicitly asked the user for a SECOND confirmation (> ₹2,000). */
  highValueSecondPromptSent: boolean;
}

export interface GenieConversationRecord {
  id: string;
  userId: string;
  title: string;
  pendingPreview: PendingPreviewState | null;
  createdAt: string;
  updatedAt: string;
}

export interface GenieMessageRecord {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant';
  content: string;
  toolTraces: ToolTraceEntry[];
  createdAt: string;
}
