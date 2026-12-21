import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { generateText, stepCountIs, tool } from 'ai';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const envPath = path.resolve(__dirname, '../.env');
for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim();
}

async function main() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error('Missing GEMINI_API_KEY');
  const google = createGoogleGenerativeAI({ apiKey });
  const modelId = process.env.GENIE_MODEL || process.env.LLM_MODEL || 'gemini-2.5-flash';

  const start = Date.now();
  const res = await generateText({
    model: google(modelId),
    prompt: 'Call the get_weather tool for Bengaluru and summarize the result in one sentence.',
    tools: {
      get_weather: tool({
        description: 'Get the current weather for a city',
        inputSchema: z.object({ city: z.string() }),
        execute: async ({ city }) => ({ city, tempC: 24, condition: 'Breezy' }),
      }),
    },
    stopWhen: stepCountIs(3),
    abortSignal: AbortSignal.timeout(25_000),
  });

  console.log('Model:', modelId);
  console.log('LatencyMs:', Date.now() - start);
  console.log('Steps:', res.steps.length);
  console.log(
    'Tool calls:',
    JSON.stringify(
      res.steps.flatMap((s) => s.toolCalls.map((tc) => ({ name: tc.toolName, input: tc.input })))
    )
  );
  console.log('Text:', res.text);
  console.log('Usage:', JSON.stringify(res.usage));
}

main().catch((err) => {
  console.error('Gemini test failed:', err?.message || err);
  if (err?.statusCode) console.error('statusCode:', err.statusCode);
  if (err?.responseBody) console.error('responseBody:', err.responseBody);
  process.exit(1);
});
