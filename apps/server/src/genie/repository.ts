import type pg from 'pg';
import crypto from 'node:crypto';
import { getPool } from '../db/pool.js';
import type {
  GenieConversationRecord,
  GenieMessageRecord,
  PendingPreviewState,
  ToolTraceEntry,
} from './types.js';

export interface GenieRepository {
  listConversations(userId: string): Promise<GenieConversationRecord[]>;
  getConversation(userId: string, conversationId: string): Promise<GenieConversationRecord | null>;
  createConversation(userId: string, title?: string): Promise<GenieConversationRecord>;
  updatePendingPreview(
    userId: string,
    conversationId: string,
    preview: PendingPreviewState | null
  ): Promise<void>;
  /** Clear pendingPreview across all conversations for a user (used when cart changes via REST). */
  clearPendingPreviewsForUser(userId: string): Promise<void>;
  updateConversationTitle(userId: string, conversationId: string, title: string): Promise<void>;
  listMessages(conversationId: string): Promise<GenieMessageRecord[]>;
  appendMessage(input: {
    conversationId: string;
    role: 'user' | 'assistant';
    content: string;
    toolTraces?: ToolTraceEntry[];
  }): Promise<GenieMessageRecord>;
  /**
   * Atomically persist an assistant message and update the conversation's pendingPreview
   * in a single transaction (so high-value confirmation flags are never committed without
   * the delivered assistant prompt message).
   */
  appendAssistantMessageWithPreview(input: {
    userId: string;
    conversationId: string;
    messageId?: string;
    content: string;
    toolTraces?: ToolTraceEntry[];
    pendingPreview: PendingPreviewState | null;
  }): Promise<GenieMessageRecord>;
}

interface ConversationRow {
  id: string;
  user_id: string;
  title: string;
  pending_preview_json: PendingPreviewState | null;
  created_at: Date | string;
  updated_at: Date | string;
}

interface MessageRow {
  id: string;
  conversation_id: string;
  role: 'user' | 'assistant';
  content: string;
  tool_traces_json: ToolTraceEntry[] | null;
  created_at: Date | string;
}

function mapConversation(row: ConversationRow): GenieConversationRecord {
  return {
    id: row.id,
    userId: row.user_id,
    title: row.title,
    pendingPreview: row.pending_preview_json ?? null,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

function mapMessage(row: MessageRow): GenieMessageRecord {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    role: row.role,
    content: row.content,
    toolTraces: Array.isArray(row.tool_traces_json) ? row.tool_traces_json : [],
    createdAt: new Date(row.created_at).toISOString(),
  };
}

export class PostgresGenieRepository implements GenieRepository {
  private readonly poolGetter: () => pg.Pool;

  constructor(poolGetter: () => pg.Pool = getPool) {
    this.poolGetter = poolGetter;
  }

  async listConversations(userId: string): Promise<GenieConversationRecord[]> {
    const res = await this.poolGetter().query<ConversationRow>(
      `SELECT id, user_id, title, pending_preview_json, created_at, updated_at
       FROM genie_conversations
       WHERE user_id = $1
       ORDER BY updated_at DESC
       LIMIT 30`,
      [userId]
    );
    return res.rows.map(mapConversation);
  }

  async getConversation(
    userId: string,
    conversationId: string
  ): Promise<GenieConversationRecord | null> {
    const res = await this.poolGetter().query<ConversationRow>(
      `SELECT id, user_id, title, pending_preview_json, created_at, updated_at
       FROM genie_conversations
       WHERE id = $1 AND user_id = $2`,
      [conversationId, userId]
    );
    return res.rows[0] ? mapConversation(res.rows[0]) : null;
  }

  async createConversation(
    userId: string,
    title = 'New order chat'
  ): Promise<GenieConversationRecord> {
    const res = await this.poolGetter().query<ConversationRow>(
      `INSERT INTO genie_conversations (user_id, title)
       VALUES ($1, $2)
       RETURNING id, user_id, title, pending_preview_json, created_at, updated_at`,
      [userId, title.slice(0, 80)]
    );
    return mapConversation(res.rows[0]);
  }

  async updatePendingPreview(
    userId: string,
    conversationId: string,
    preview: PendingPreviewState | null
  ): Promise<void> {
    await this.poolGetter().query(
      `UPDATE genie_conversations
       SET pending_preview_json = $3::jsonb, updated_at = now()
       WHERE id = $1 AND user_id = $2`,
      [conversationId, userId, preview ? JSON.stringify(preview) : null]
    );
  }

  async clearPendingPreviewsForUser(userId: string): Promise<void> {
    await this.poolGetter().query(
      `UPDATE genie_conversations
       SET pending_preview_json = NULL, updated_at = now()
       WHERE user_id = $1 AND pending_preview_json IS NOT NULL`,
      [userId]
    );
  }

  async updateConversationTitle(
    userId: string,
    conversationId: string,
    title: string
  ): Promise<void> {
    await this.poolGetter().query(
      `UPDATE genie_conversations
       SET title = $3, updated_at = now()
       WHERE id = $1 AND user_id = $2`,
      [conversationId, userId, title.slice(0, 80)]
    );
  }

  async listMessages(conversationId: string): Promise<GenieMessageRecord[]> {
    const res = await this.poolGetter().query<MessageRow>(
      `SELECT id, conversation_id, role, content, tool_traces_json, created_at
       FROM genie_messages
       WHERE conversation_id = $1
       ORDER BY created_at ASC`,
      [conversationId]
    );
    return res.rows.map(mapMessage);
  }

  async appendMessage(input: {
    conversationId: string;
    role: 'user' | 'assistant';
    content: string;
    toolTraces?: ToolTraceEntry[];
  }): Promise<GenieMessageRecord> {
    const pool = this.poolGetter();
    const res = await pool.query<MessageRow>(
      `INSERT INTO genie_messages (conversation_id, role, content, tool_traces_json)
       VALUES ($1, $2, $3, $4::jsonb)
       RETURNING id, conversation_id, role, content, tool_traces_json, created_at`,
      [
        input.conversationId,
        input.role,
        input.content,
        JSON.stringify(input.toolTraces ?? []),
      ]
    );
    await pool.query(
      `UPDATE genie_conversations SET updated_at = now() WHERE id = $1`,
      [input.conversationId]
    );
    return mapMessage(res.rows[0]);
  }

  async appendAssistantMessageWithPreview(input: {
    userId: string;
    conversationId: string;
    messageId?: string;
    content: string;
    toolTraces?: ToolTraceEntry[];
    pendingPreview: PendingPreviewState | null;
  }): Promise<GenieMessageRecord> {
    const client = await this.poolGetter().connect();
    try {
      await client.query('BEGIN');
      const msgId = input.messageId ?? crypto.randomUUID();
      const res = await client.query<MessageRow>(
        `INSERT INTO genie_messages (id, conversation_id, role, content, tool_traces_json)
         VALUES ($1, $2, 'assistant', $3, $4::jsonb)
         RETURNING id, conversation_id, role, content, tool_traces_json, created_at`,
        [
          msgId,
          input.conversationId,
          input.content,
          JSON.stringify(input.toolTraces ?? []),
        ]
      );
      const upd = await client.query(
        `UPDATE genie_conversations
         SET pending_preview_json = $3::jsonb, updated_at = now()
         WHERE id = $1 AND user_id = $2`,
        [
          input.conversationId,
          input.userId,
          input.pendingPreview ? JSON.stringify(input.pendingPreview) : null,
        ]
      );
      if (upd.rowCount !== 1) {
        throw new Error('Conversation not found when committing assistant turn.');
      }
      await client.query('COMMIT');
      return mapMessage(res.rows[0]);
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }
}

export interface InMemoryConversationSnapshot {
  conversation: GenieConversationRecord;
  messages: GenieMessageRecord[];
}

export class InMemoryGenieRepository implements GenieRepository {
  private readonly conversations = new Map<string, GenieConversationRecord>();
  private readonly messages = new Map<string, GenieMessageRecord[]>();

  async listConversations(userId: string): Promise<GenieConversationRecord[]> {
    return [...this.conversations.values()]
      .filter((c) => c.userId === userId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async getConversation(
    userId: string,
    conversationId: string
  ): Promise<GenieConversationRecord | null> {
    const c = this.conversations.get(conversationId);
    return c && c.userId === userId ? structuredClone(c) : null;
  }

  async createConversation(
    userId: string,
    title = 'New order chat'
  ): Promise<GenieConversationRecord> {
    const now = new Date().toISOString();
    const conv: GenieConversationRecord = {
      id: crypto.randomUUID(),
      userId,
      title: title.slice(0, 80),
      pendingPreview: null,
      createdAt: now,
      updatedAt: now,
    };
    this.conversations.set(conv.id, conv);
    this.messages.set(conv.id, []);
    return { ...conv };
  }

  async updatePendingPreview(
    userId: string,
    conversationId: string,
    preview: PendingPreviewState | null
  ): Promise<void> {
    const c = this.conversations.get(conversationId);
    if (!c || c.userId !== userId) return;
    c.pendingPreview = preview ? structuredClone(preview) : null;
    c.updatedAt = new Date().toISOString();
  }

  async clearPendingPreviewsForUser(userId: string): Promise<void> {
    const now = new Date().toISOString();
    for (const c of this.conversations.values()) {
      if (c.userId === userId && c.pendingPreview !== null) {
        c.pendingPreview = null;
        c.updatedAt = now;
      }
    }
  }

  async updateConversationTitle(
    userId: string,
    conversationId: string,
    title: string
  ): Promise<void> {
    const c = this.conversations.get(conversationId);
    if (!c || c.userId !== userId) return;
    c.title = title.slice(0, 80);
    c.updatedAt = new Date().toISOString();
  }

  async listMessages(conversationId: string): Promise<GenieMessageRecord[]> {
    return [...(this.messages.get(conversationId) ?? [])];
  }

  async appendMessage(input: {
    conversationId: string;
    role: 'user' | 'assistant';
    content: string;
    toolTraces?: ToolTraceEntry[];
  }): Promise<GenieMessageRecord> {
    const msg: GenieMessageRecord = {
      id: crypto.randomUUID(),
      conversationId: input.conversationId,
      role: input.role,
      content: input.content,
      toolTraces: input.toolTraces ?? [],
      createdAt: new Date().toISOString(),
    };
    const list = this.messages.get(input.conversationId) ?? [];
    list.push(msg);
    this.messages.set(input.conversationId, list);
    const c = this.conversations.get(input.conversationId);
    if (c) c.updatedAt = new Date().toISOString();
    return structuredClone(msg);
  }

  async appendAssistantMessageWithPreview(input: {
    userId: string;
    conversationId: string;
    messageId?: string;
    content: string;
    toolTraces?: ToolTraceEntry[];
    pendingPreview: PendingPreviewState | null;
  }): Promise<GenieMessageRecord> {
    const c = this.conversations.get(input.conversationId);
    if (!c || c.userId !== input.userId) {
      throw new Error('Conversation not found when committing assistant turn.');
    }
    const msg: GenieMessageRecord = {
      id: input.messageId ?? crypto.randomUUID(),
      conversationId: input.conversationId,
      role: 'assistant',
      content: input.content,
      toolTraces: structuredClone(input.toolTraces ?? []),
      createdAt: new Date().toISOString(),
    };
    const list = this.messages.get(input.conversationId) ?? [];
    list.push(msg);
    this.messages.set(input.conversationId, list);
    c.pendingPreview = input.pendingPreview ? structuredClone(input.pendingPreview) : null;
    c.updatedAt = new Date().toISOString();
    return structuredClone(msg);
  }

  snapshotConversation(
    userId: string,
    conversationId: string
  ): InMemoryConversationSnapshot {
    const c = this.conversations.get(conversationId);
    if (!c || c.userId !== userId) {
      throw new Error('Conversation not found for snapshot.');
    }
    return {
      conversation: structuredClone(c),
      messages: structuredClone(this.messages.get(conversationId) ?? []),
    };
  }

  restoreConversationSnapshot(snapshot: InMemoryConversationSnapshot): void {
    this.conversations.set(snapshot.conversation.id, structuredClone(snapshot.conversation));
    this.messages.set(snapshot.conversation.id, structuredClone(snapshot.messages));
  }
}
