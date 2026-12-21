import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Load root .env if present (works whether started from repo root or apps/server)
dotenv.config({ path: path.resolve(__dirname, '../../../../.env') });
dotenv.config();

function parsePositiveInt(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

const port = parsePositiveInt(process.env.PORT, 3001);

export const env = {
  port,
  nodeEnv: process.env.NODE_ENV ?? 'development',
  corsOrigin: process.env.CORS_ORIGIN ?? 'http://localhost:5173',
  databaseUrl: process.env.DATABASE_URL ?? '',
  databaseSsl: process.env.DATABASE_SSL !== 'false',
  tokenTtlHours: parsePositiveInt(process.env.TOKEN_TTL_HOURS, 72),
  evalTokenTtlHours: parsePositiveInt(process.env.EVAL_TOKEN_TTL_HOURS, 24),
  confirmationTtlMinutes: parsePositiveInt(process.env.CONFIRMATION_TTL_MINUTES, 10),
  orderStepSeconds: parsePositiveInt(process.env.ORDER_STEP_SECONDS, 12),
  geminiApiKey: process.env.GEMINI_API_KEY ?? '',
  groqApiKey: process.env.GROQ_API_KEY ?? '',
  genieModel:
    process.env.GENIE_MODEL ||
    (process.env.LLM_MODEL && process.env.LLM_MODEL !== 'gemini-2.5-flash'
      ? process.env.LLM_MODEL
      : 'gemini-3.5-flash-lite'),
  mcpLoopbackUrl: process.env.MCP_LOOPBACK_URL || `http://127.0.0.1:${port}/mcp`,
} as const;
