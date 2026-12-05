import { buildApp } from './app.js';
import { config } from './config.js';
import { migrate, pool } from './db.js';
import { runStartHooks } from './hooks.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function migrateWithRetry(): Promise<void> {
  for (let i = 1; ; i++) {
    try {
      await migrate();
      return;
    } catch (err) {
      if (i >= 15) throw err;
      await sleep(1000);
    }
  }
}

async function main(): Promise<void> {
  await migrateWithRetry();
  const app = await buildApp();
  await app.listen({ port: config.port, host: '0.0.0.0' });
  await runStartHooks();
  const stop = async () => {
    await app.close();
    await pool.end().catch(() => {});
    process.exit(0);
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
