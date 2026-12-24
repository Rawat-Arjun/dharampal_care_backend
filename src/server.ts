import { buildApp } from './app.js';
import { env } from './config/env.js';

const HOST = '0.0.0.0';

async function start(): Promise<void> {
  const app = buildApp();

  try {
    await app.listen({ host: HOST, port: env.port });
  } catch (error) {
    app.log.error(error, 'Failed to start server');
    process.exit(1);
  }
}

await start();
