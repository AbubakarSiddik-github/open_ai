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

export interface HighValueSecondPromptRecord {
  confirmationId: string;
  cartHash: string;
  /** 1-based user message count for the turn that triggered the second-confirmation prompt. */
  promptedOnUserMessageCount: number;
  /** Persisted assistant message ID that delivered the second-confirmation prompt. */
  assistantMessageId: string;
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
  /** True only after the assistant message delivering the 2nd-confirmation prompt (> ₹2,000) is persisted. */
  highValueSecondPromptSent: boolean;
  /** Binding metadata tying the delivered 2nd-confirmation prompt to a specific preview, cart hash, and turn. */
  highValueSecondPrompt?: HighValueSecondPromptRecord | null;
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
