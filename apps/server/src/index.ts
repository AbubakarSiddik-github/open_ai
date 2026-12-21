import { createServerContext } from './app.js';
import { env } from './config/env.js';
import { closePool } from './db/pool.js';

const { app, simulator } = createServerContext();

const server = app.listen(env.port, async () => {
  console.log(`Twiggy server listening on http://localhost:${env.port}`);
  if (env.databaseUrl) {
    try {
      const resumed = await simulator.resumeActiveOrders();
      if (resumed > 0) {
        console.log(`Resumed order simulator for ${resumed} active order(s).`);
      }
    } catch (err) {
      console.error('Failed resuming active orders on startup:', err);
    }
  }
});

async function shutdown(signal: string): Promise<void> {
  console.log(`Received ${signal}, shutting down...`);
  simulator.stopAll();
  server.close(async () => {
    await closePool();
    process.exit(0);
  });
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
