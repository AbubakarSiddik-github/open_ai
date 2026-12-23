import crypto from 'node:crypto';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createMCPClient } from '@ai-sdk/mcp';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { stepCountIs, streamText, type LanguageModel, type ModelMessage, type ToolSet } from 'ai';
import { env } from '../config/env.js';
import type { GuardrailEventLogger } from '../guardrails/logger.js';
import { computeCartHash } from '../lib/pricing.js';
import type { CommerceService } from '../services/commerceService.js';
import type { AuthUser, CartView } from '../types/domain.js';
import {
  buildPendingPreviewFromToolOutput,
  evaluatePlaceOrderGate,
} from './confirmationGate.js';
import {
  canonicalArgsKey,
  toUserFriendlyGenieError,
} from './errors.js';
import { buildGenieSystemPrompt } from './prompts.js';
import type { GenieRepository } from './repository.js';
import type { PendingPreviewState, ToolTraceEntry } from './types.js';

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export type GenieStreamEvent =
  | { type: 'meta'; conversationId: string; model: string }
  | { type: 'token'; text: string }
  | {
      type: 'tool_start';
      id: string;
      toolName: string;
      args: Record<string, unknown>;
      startedAt: string;
    }
  | { type: 'tool_result'; trace: ToolTraceEntry }
  | { type: 'cart'; cart: CartView }
  | { type: 'preview'; preview: PendingPreviewState | null }
  | {
      type: 'done';
      conversationId: string;
      messageId: string;
      content: string;
      toolTraces: ToolTraceEntry[];
      pendingPreview: PendingPreviewState | null;
      usage?: TokenUsage;
    }
  | { type: 'error'; message: string };

export interface RunGenieTurnParams {
  user: AuthUser;
  bearerToken: string;
  conversationId: string;
  userMessage: string;
  mcpUrl?: string;
  modelOverride?: LanguageModel;
  modelNameOverride?: string;
  maxSteps?: number;
  genieRepo: GenieRepository;
  commerceService: CommerceService;
  guardrailLogger?: GuardrailEventLogger;
  onEvent: (event: GenieStreamEvent) => void;
}

function summarizeToolOutput(raw: unknown): {
  summary: string;
  isError: boolean;
  errorCode?: string;
  structured?: Record<string, unknown>;
} {
  if (!raw || typeof raw !== 'object') {
    return { summary: String(raw ?? 'ok'), isError: false };
  }

  const obj = raw as Record<string, unknown>;
  const isError = Boolean(obj.isError);
  const structured =
    obj.structuredContent && typeof obj.structuredContent === 'object'
      ? (obj.structuredContent as Record<string, unknown>)
      : undefined;

  let text = '';
  if (Array.isArray(obj.content)) {
    const firstText = obj.content.find(
      (c): c is { type: string; text: string } =>
        typeof c === 'object' &&
        c !== null &&
        (c as { type?: string }).type === 'text' &&
        typeof (c as { text?: unknown }).text === 'string'
    );
    text = firstText?.text ?? '';
  } else if (typeof obj.message === 'string') {
    text = obj.message;
  }

  if (isError) {
    let errorCode = typeof obj.code === 'string' ? obj.code : undefined;
    let summary = text || 'Tool call failed.';
    try {
      const parsed = JSON.parse(text) as { code?: string; message?: string };
      if (parsed.code) errorCode = parsed.code;
      if (parsed.message) summary = parsed.message;
    } catch {
      // plain text error
    }
    return { summary: summary.slice(0, 280), isError: true, errorCode, structured };
  }

  const summary = text ? text.slice(0, 280) : 'Completed successfully.';
  return { summary, isError: false, structured };
}

export function buildGracefulFallbackMessage(opts: {
  hitStepCap: boolean;
  emptySearchCount: number;
  closestRestaurants: Array<{ id: string; name: string; cuisine: string; etaMinutes: number }>;
}): string {
  const unique = new Map<string, { id: string; name: string; cuisine: string; etaMinutes: number }>();
  for (const r of opts.closestRestaurants) {
    if (!unique.has(r.id)) unique.set(r.id, r);
  }
  const suggestions = [...unique.values()].slice(0, 3);

  if (suggestions.length > 0) {
    const list = suggestions
      .map((r) => `**${r.name}** (${r.cuisine}, ~${r.etaMinutes} min)`)
      .join(', ');
    if (opts.emptySearchCount >= 2) {
      return `I couldn't find an exact match after checking a couple of searches. Closest open options near you include ${list}. Would you like me to look at the menu for one of these instead?`;
    }
    return `I reached my search limit before finalizing your cart. Closest open options I found include ${list}. Would you like me to pick a safe option from one of these?`;
  }

  if (opts.emptySearchCount >= 2) {
    return "I searched twice and couldn't find an exact match in your city for those filters. Would you like to try a different dish or cuisine?";
  }
  if (opts.hitStepCap) {
    return "I couldn't complete that request within the step limit without guessing. Could you share a slightly broader dish or cuisine preference so I can find a safe match?";
  }
  return 'Done! Let me know what you would like to do next.';
}

function buildRefusalResult(code: string, message: string, hint: string) {
  return {
    isError: true,
    content: [{ type: 'text' as const, text: JSON.stringify({ code, message, hint }) }],
  };
}

function resolveDefaultModel(): { model: LanguageModel; modelName: string } {
  const modelName = env.genieModel;
  if (!env.geminiApiKey) {
    throw new Error('GEMINI_API_KEY is not configured in .env.');
  }
  const google = createGoogleGenerativeAI({ apiKey: env.geminiApiKey });
  return { model: google(modelName), modelName };
}

export async function runGenieTurn(params: RunGenieTurnParams): Promise<void> {
  const {
    user,
    bearerToken,
    conversationId,
    userMessage,
    genieRepo,
    commerceService,
    guardrailLogger,
    onEvent,
  } = params;

  const conversation = await genieRepo.getConversation(user.id, conversationId);
  if (!conversation) {
    throw new Error('Conversation not found.');
  }

  const priorMessages = await genieRepo.listMessages(conversationId);
  await genieRepo.appendMessage({
    conversationId,
    role: 'user',
    content: userMessage,
  });

  if (priorMessages.length === 0 && conversation.title === 'New order chat') {
    await genieRepo.updateConversationTitle(
      user.id,
      conversationId,
      userMessage.trim().slice(0, 60) || 'Order chat'
    );
  }

  const { model, modelName } = params.modelOverride
    ? { model: params.modelOverride, modelName: params.modelNameOverride ?? 'mock-model' }
    : resolveDefaultModel();

  onEvent({ type: 'meta', conversationId, model: modelName });

  let pendingPreview: PendingPreviewState | null = conversation.pendingPreview;
  // Deferred until the assistant message delivering the > ₹2,000 second-confirmation prompt finishes & persists atomically.
  let deferredHighValuePrompt: { confirmationId: string; cartHash: string } | null = null;
  const toolTraces: ToolTraceEntry[] = [];
  const totalUserMsgCount = priorMessages.filter((m) => m.role === 'user').length + 1;
  const maxSteps = params.maxSteps ?? 8;
  let emptySearchCount = 0;
  const closestRestaurants: Array<{ id: string; name: string; cuisine: string; etaMinutes: number }> = [];
  const failedToolCallKeys = new Set<string>();
  const initialCart = await commerceService.viewCart(user);
  let lastKnownCartHash = initialCart.restaurant
    ? computeCartHash(initialCart.restaurant.id, initialCart.items)
    : 'empty';

  // Connect to our OWN /mcp endpoint over Streamable HTTP using the logged-in user's bearer token
  const mcpUrl = params.mcpUrl ?? env.mcpLoopbackUrl;
  const transport = new StreamableHTTPClientTransport(new URL(mcpUrl), {
    requestInit: {
      headers: { Authorization: `Bearer ${bearerToken}` },
    },
  });

  const mcpClient = await createMCPClient({
    transport,
    protocolVersionDiscovery: false,
  });

  let assistantText = '';

  try {
    const rawTools = await mcpClient.tools();
    const wrappedTools: ToolSet = {};

    for (const [toolName, baseTool] of Object.entries(rawTools)) {
      const origExecute = (
        baseTool as unknown as {
          execute?: (args: unknown, opts: unknown) => PromiseLike<unknown> | unknown;
        }
      ).execute;
      if (typeof origExecute !== 'function') {
        wrappedTools[toolName] = baseTool;
        continue;
      }

      wrappedTools[toolName] = {
        ...baseTool,
        execute: async (rawArgs: unknown, execOptions: unknown) => {
          const traceId = `tc_${crypto.randomBytes(4).toString('hex')}`;
          const argsObj =
            rawArgs && typeof rawArgs === 'object' ? (rawArgs as Record<string, unknown>) : {};
          const startedAt = new Date().toISOString();
          const t0 = Date.now();

          onEvent({
            type: 'tool_start',
            id: traceId,
            toolName,
            args: argsObj,
            startedAt,
          });

          try {
            // CODE-LEVEL DUPLICATE-FAILURE GUARD: never retry an identical failed tool call in the same turn
            const callKey = canonicalArgsKey(toolName, argsObj);
            if (failedToolCallKeys.has(callKey)) {
              const dupMessage = `Skipped duplicate failed call to ${toolName} with identical arguments. Explain the problem clearly to the user instead of retrying.`;
              const dupRefusal = buildRefusalResult(
                'DUPLICATE_FAILED_CALL',
                dupMessage,
                'Do not repeat a failed tool call with the same arguments. Ask the user one clarifying question or explain the conflict.'
              );
              const trace: ToolTraceEntry = {
                id: traceId,
                toolName,
                args: argsObj,
                summary: dupMessage,
                durationMs: Date.now() - t0,
                isError: true,
                errorCode: 'DUPLICATE_FAILED_CALL',
                blockedByGate: true,
                startedAt,
              };
              toolTraces.push(trace);
              onEvent({ type: 'tool_result', trace });
              return dupRefusal;
            }

            // CODE-LEVEL GATE: place_order cannot run without preview + unchanged cart + affirmative (+ 2nd confirm > ₹2,000)
            let effectiveArgs: Record<string, unknown> = argsObj;
            if (toolName === 'place_order') {
              const gate = await evaluatePlaceOrderGate({
                user,
                commerceService,
                pendingPreview,
                latestUserMessage: userMessage,
                requestedConfirmationId:
                  typeof argsObj.confirmationId === 'string'
                    ? argsObj.confirmationId
                    : undefined,
                requestedAcknowledgeHighValue: Boolean(argsObj.acknowledgeHighValue),
                currentUserMessageCount: totalUserMsgCount,
              });

              if (gate.pendingHighValuePrompt) {
                // Keep in memory ONLY — do NOT persist highValueSecondPromptSent until assistant turn completes!
                deferredHighValuePrompt = gate.pendingHighValuePrompt;
              } else if (
                gate.updatedPreview !== undefined &&
                gate.updatedPreview !== pendingPreview
              ) {
                pendingPreview = gate.updatedPreview;
                await genieRepo.updatePendingPreview(user.id, conversationId, pendingPreview);
                onEvent({ type: 'preview', preview: pendingPreview });
              }

              if (!gate.allowed) {
                const refusal = buildRefusalResult(
                  gate.code ?? 'PLACE_ORDER_BLOCKED',
                  gate.message ?? 'Order placement was blocked by the confirmation gate.',
                  gate.hint ?? 'Show preview_order and wait for user confirmation.'
                );
                await guardrailLogger?.log({
                  userId: user.id,
                  tool: 'genie:place_order',
                  code: gate.code ?? 'PLACE_ORDER_BLOCKED',
                  message: gate.message,
                });
                const durationMs = Date.now() - t0;
                const trace: ToolTraceEntry = {
                  id: traceId,
                  toolName,
                  args: argsObj,
                  summary: gate.message ?? 'Blocked by confirmation gate.',
                  durationMs,
                  isError: true,
                  errorCode: gate.code,
                  blockedByGate: true,
                  startedAt,
                };
                toolTraces.push(trace);
                onEvent({ type: 'tool_result', trace });
                return refusal;
              }

              effectiveArgs = {
                confirmationId: pendingPreview!.confirmationId,
                ...(gate.acknowledgeHighValue ? { acknowledgeHighValue: true } : {}),
              };
            }

            const result = await origExecute(effectiveArgs, execOptions);
            const durationMs = Date.now() - t0;
            const parsed = summarizeToolOutput(result);

            if (parsed.isError) {
              failedToolCallKeys.add(callKey);
            }

            const trace: ToolTraceEntry = {
              id: traceId,
              toolName,
              args: effectiveArgs,
              summary: parsed.summary,
              durationMs,
              isError: parsed.isError,
              errorCode: parsed.errorCode,
              startedAt,
            };
            toolTraces.push(trace);
            onEvent({ type: 'tool_result', trace });

            // Track search emptiness & closest alternatives for graceful fallback
            if (!parsed.isError && toolName === 'search_restaurants' && parsed.structured) {
              const count = Number(parsed.structured.count ?? 0);
              if (count === 0) {
                emptySearchCount += 1;
              } else if (Array.isArray(parsed.structured.restaurants)) {
                for (const item of parsed.structured.restaurants as Array<Record<string, unknown>>) {
                  if (item.isOpen && item.safeForUser !== false) {
                    const data = item.data as { name?: string; cuisine?: string } | undefined;
                    closestRestaurants.push({
                      id: String(item.id ?? ''),
                      name: String(data?.name ?? item.id ?? 'Restaurant'),
                      cuisine: String(data?.cuisine ?? ''),
                      etaMinutes: Number(item.etaMinutes ?? 0),
                    });
                  }
                }
              }
            }

            // Keep live cart panel & pendingPreview state synchronized after mutations
            if (!parsed.isError) {
              if (toolName === 'add_to_cart') {
                // Any cart mutation (add/set/remove/clear) invalidates prior preview AND resets failed-call cache
                failedToolCallKeys.clear();
                deferredHighValuePrompt = null;
                pendingPreview = null;
                await genieRepo.updatePendingPreview(user.id, conversationId, null);
                onEvent({ type: 'preview', preview: null });
                const updatedCart = await commerceService.viewCart(user);
                lastKnownCartHash = updatedCart.restaurant
                  ? computeCartHash(updatedCart.restaurant.id, updatedCart.items)
                  : 'empty';
                onEvent({ type: 'cart', cart: updatedCart });
              } else if (toolName === 'view_cart') {
                const updatedCart = await commerceService.viewCart(user);
                const newHash = updatedCart.restaurant
                  ? computeCartHash(updatedCart.restaurant.id, updatedCart.items)
                  : 'empty';
                if (newHash !== lastKnownCartHash) {
                  // Cart changed externally (e.g. cleared/edited via UI panel) -> allow retrying previously blocked calls
                  failedToolCallKeys.clear();
                  lastKnownCartHash = newHash;
                }
                onEvent({ type: 'cart', cart: updatedCart });
              } else if (toolName === 'preview_order' && parsed.structured) {
                deferredHighValuePrompt = null;
                const liveCart = await commerceService.viewCart(user);
                if (liveCart.restaurant) {
                  const cartHash = computeCartHash(liveCart.restaurant.id, liveCart.items);
                  pendingPreview = buildPendingPreviewFromToolOutput(
                    parsed.structured,
                    cartHash,
                    totalUserMsgCount
                  );
                  await genieRepo.updatePendingPreview(user.id, conversationId, pendingPreview);
                  onEvent({ type: 'preview', preview: pendingPreview });
                }
                onEvent({ type: 'cart', cart: liveCart });
              } else if (toolName === 'place_order') {
                deferredHighValuePrompt = null;
                pendingPreview = null;
                await genieRepo.updatePendingPreview(user.id, conversationId, null);
                onEvent({ type: 'preview', preview: null });
                const updatedCart = await commerceService.viewCart(user);
                onEvent({ type: 'cart', cart: updatedCart });
              }
            }

            return result;
          } catch (err) {
            failedToolCallKeys.add(canonicalArgsKey(toolName, argsObj));
            const durationMs = Date.now() - t0;
            const msg = err instanceof Error ? err.message : 'Tool execution error.';
            const trace: ToolTraceEntry = {
              id: traceId,
              toolName,
              args: argsObj,
              summary: msg.slice(0, 280),
              durationMs,
              isError: true,
              errorCode: 'TOOL_EXCEPTION',
              startedAt,
            };
            toolTraces.push(trace);
            onEvent({ type: 'tool_result', trace });
            return buildRefusalResult('TOOL_EXCEPTION', msg, 'Please try another option.');
          }
        },
      } as ToolSet[string];
    }

    const historyMessages: ModelMessage[] = [
      ...priorMessages.slice(-16).map((m) => ({
        role: m.role,
        content: m.content,
      })),
      { role: 'user', content: userMessage },
    ];

    const system = buildGenieSystemPrompt(user, pendingPreview);

    const streamResult = streamText({
      model,
      system,
      messages: historyMessages,
      tools: wrappedTools,
      stopWhen: stepCountIs(maxSteps),
    });

    let streamError: string | null = null;
    for await (const part of streamResult.fullStream) {
      if (part.type === 'text-delta') {
        const chunk = (part as { text?: string; textDelta?: string }).text ??
          (part as { textDelta?: string }).textDelta ??
          '';
        if (chunk) {
          assistantText += chunk;
          onEvent({ type: 'token', text: chunk });
        }
      } else if (part.type === 'error') {
        const errVal = (part as { error?: unknown }).error;
        streamError =
          errVal instanceof Error
            ? errVal.message
            : typeof errVal === 'string'
              ? errVal
              : 'Model stream error.';
      }
    }

    // Never treat an interrupted stream delivering a high-value 2nd-confirmation prompt as delivered!
    if (streamError && (!assistantText.trim() || deferredHighValuePrompt)) {
      const friendly = toUserFriendlyGenieError(streamError);
      onEvent({ type: 'error', message: friendly });
      throw new Error(streamError);
    }

    if (!assistantText.trim()) {
      const hitStepCap = toolTraces.length >= maxSteps;
      const fallback = buildGracefulFallbackMessage({
        hitStepCap,
        emptySearchCount,
        closestRestaurants,
      });
      assistantText = fallback;
      onEvent({ type: 'token', text: fallback });
    }

    const pendingHvPrompt = deferredHighValuePrompt as {
      confirmationId: string;
      cartHash: string;
    } | null;

    const shouldCommitHighValuePrompt =
      pendingHvPrompt !== null &&
      pendingPreview !== null &&
      pendingPreview.requiresHighValueConfirmation &&
      pendingPreview.confirmationId === pendingHvPrompt.confirmationId &&
      pendingPreview.cartHash === pendingHvPrompt.cartHash;

    let saved;
    if (shouldCommitHighValuePrompt && pendingPreview && pendingHvPrompt) {
      const assistantMessageId = crypto.randomUUID();
      const committedPreview: PendingPreviewState = {
        ...pendingPreview,
        highValueSecondPromptSent: true,
        highValueSecondPrompt: {
          confirmationId: pendingHvPrompt.confirmationId,
          cartHash: pendingHvPrompt.cartHash,
          promptedOnUserMessageCount: totalUserMsgCount,
          assistantMessageId,
        },
      };
      saved = await genieRepo.appendAssistantMessageWithPreview({
        userId: user.id,
        conversationId,
        messageId: assistantMessageId,
        content: assistantText,
        toolTraces,
        pendingPreview: committedPreview,
      });
      pendingPreview = committedPreview;
      onEvent({ type: 'preview', preview: pendingPreview });
    } else {
      saved = await genieRepo.appendMessage({
        conversationId,
        role: 'assistant',
        content: assistantText,
        toolTraces,
      });
    }

    let usage: TokenUsage | undefined;
    try {
      const rawUsage = (await streamResult.totalUsage) ?? (await streamResult.usage);
      if (rawUsage) {
        const inputTokens = Number(rawUsage.inputTokens ?? 0);
        const outputTokens = Number(rawUsage.outputTokens ?? 0);
        usage = {
          inputTokens,
          outputTokens,
          totalTokens: Number(rawUsage.totalTokens ?? inputTokens + outputTokens),
        };
      }
    } catch {
      // Usage reporting is best-effort
    }

    onEvent({
      type: 'done',
      conversationId,
      messageId: saved.id,
      content: saved.content,
      toolTraces,
      pendingPreview,
      usage,
    });
  } finally {
    await mcpClient.close().catch(() => undefined);
  }
}
