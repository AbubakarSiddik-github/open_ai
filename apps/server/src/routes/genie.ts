import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { runGenieTurn } from '../genie/agent.js';
import { toUserFriendlyGenieError } from '../genie/errors.js';
import type { GenieRepository } from '../genie/repository.js';
import type { GuardrailEventLogger } from '../guardrails/logger.js';
import { AppError } from '../lib/errors.js';
import type { CommerceService } from '../services/commerceService.js';

const createConvSchema = z
  .object({
    title: z.string().trim().min(1).max(80).optional(),
  })
  .optional();

const chatSchema = z.object({
  conversationId: z.string().uuid().optional(),
  message: z.string().trim().min(1, 'Message cannot be empty.').max(2000),
});

export interface GenieRouterDeps {
  genieRepo: GenieRepository;
  commerceService: CommerceService;
  guardrailLogger?: GuardrailEventLogger;
  requireAuth: RequestHandler;
  getMcpUrl?: () => string;
}

export function createGenieRouter(deps: GenieRouterDeps): Router {
  const router = Router();
  router.use(deps.requireAuth);

  router.get('/conversations', async (req, res, next) => {
    try {
      const conversations = await deps.genieRepo.listConversations(req.user!.id);
      res.json({ conversations });
    } catch (err) {
      next(err);
    }
  });

  router.post('/conversations', async (req, res, next) => {
    try {
      const parsed = createConvSchema.safeParse(req.body);
      const conversation = await deps.genieRepo.createConversation(
        req.user!.id,
        parsed.success ? parsed.data?.title : undefined
      );
      res.status(201).json({ conversation, messages: [] });
    } catch (err) {
      next(err);
    }
  });

  router.get('/conversations/:id', async (req, res, next) => {
    try {
      const conversation = await deps.genieRepo.getConversation(req.user!.id, req.params.id);
      if (!conversation) {
        throw new AppError(404, 'conversation_not_found', 'Conversation not found.');
      }
      const messages = await deps.genieRepo.listMessages(conversation.id);
      res.json({ conversation, messages });
    } catch (err) {
      next(err);
    }
  });

  // SSE streaming chat endpoint backed by our own /mcp server via Vercel AI SDK MCP client
  router.post('/chat', async (req, res, next) => {
    try {
      const parsed = chatSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(
          400,
          'invalid_chat_request',
          'Please provide a non-empty message.',
          parsed.error.flatten().fieldErrors
        );
      }

      let conversationId = parsed.data.conversationId;
      if (conversationId) {
        const existing = await deps.genieRepo.getConversation(req.user!.id, conversationId);
        if (!existing) {
          throw new AppError(404, 'conversation_not_found', 'Conversation not found.');
        }
      } else {
        const created = await deps.genieRepo.createConversation(
          req.user!.id,
          parsed.data.message.slice(0, 60)
        );
        conversationId = created.id;
      }

      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();

      const writeEvent = (event: unknown): void => {
        if (!res.writableEnded) {
          res.write(`data: ${JSON.stringify(event)}\n\n`);
        }
      };

      let emittedError = false;
      try {
        await runGenieTurn({
          user: req.user!,
          bearerToken: req.bearerToken!,
          conversationId,
          userMessage: parsed.data.message,
          mcpUrl: deps.getMcpUrl?.(),
          genieRepo: deps.genieRepo,
          commerceService: deps.commerceService,
          guardrailLogger: deps.guardrailLogger,
          onEvent: (event) => {
            if (event.type === 'error') emittedError = true;
            writeEvent(event);
          },
        });
      } catch (err) {
        if (!emittedError) {
          writeEvent({
            type: 'error',
            message: toUserFriendlyGenieError(err),
          });
        } else {
          // Details already logged by toUserFriendlyGenieError inside agent.ts
          console.error('[genie chat aborted after error event]', err instanceof Error ? err.message : err);
        }
      } finally {
        if (!res.writableEnded) res.end();
      }
    } catch (err) {
      next(err);
    }
  });

  return router;
}
