import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { Router, type Request, type Response } from 'express';
import type { GuardrailEventLogger } from '../guardrails/logger.js';
import { extractBearerToken } from '../lib/tokens.js';
import type { AuthRepository } from '../repositories/authRepo.js';
import type { CommerceService } from '../services/commerceService.js';
import { createTwiggyMcpServer } from './server.js';

export function createMcpRouter(
  authRepo: AuthRepository,
  commerceService: CommerceService,
  guardrailLogger?: GuardrailEventLogger
): Router {
  const router = Router();

  const rejectUnauthorized = (res: Response, message: string): void => {
    res.setHeader(
      'WWW-Authenticate',
      'Bearer realm="twiggy-mcp", error="invalid_token"'
    );
    res.status(401).json({
      error: 'unauthorized',
      message,
    });
  };

  // Authenticate every /mcp request (POST, GET, DELETE) via Bearer token
  router.use(async (req: Request, res: Response, next) => {
    try {
      const token = extractBearerToken(req.headers.authorization);
      if (!token) {
        rejectUnauthorized(res, 'Missing Authorization: Bearer <token> header.');
        return;
      }
      const user = await authRepo.findUserByToken(token);
      if (!user) {
        rejectUnauthorized(res, 'Invalid or expired bearer token.');
        return;
      }
      req.user = user;
      req.bearerToken = token;
      next();
    } catch (err) {
      next(err);
    }
  });

  // Stateless Streamable HTTP transport: fresh McpServer + transport per POST request
  router.post('/', async (req: Request, res: Response) => {
    const server = createTwiggyMcpServer({
      user: req.user!,
      commerceService,
      guardrailLogger,
    });
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });

    res.on('close', () => {
      void transport.close();
      void server.close();
    });

    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (err) {
      console.error('[mcp transport error]', err);
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: '2.0',
          error: { code: -32603, message: 'Internal MCP server error' },
          id: null,
        });
      }
    }
  });

  // Stateless mode does not maintain server-initiated GET SSE streams or DELETE sessions
  const methodNotAllowed = (_req: Request, res: Response): void => {
    res.status(405).json({
      jsonrpc: '2.0',
      error: {
        code: -32000,
        message: 'Method not allowed. Twiggy MCP runs in stateless Streamable HTTP mode; use POST /mcp.',
      },
      id: null,
    });
  };

  router.get('/', methodNotAllowed);
  router.delete('/', methodNotAllowed);

  return router;
}
