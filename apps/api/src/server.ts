import { loadConfig } from './config/env.js';
import { createApp } from './app.js';

async function main() {
  const config = loadConfig();
  const ctx = await createApp(config);

  const server = ctx.app.listen(config.port, () => {
    console.log(
      [
        `\n[ViralLens API] Listening on http://localhost:${config.port}`,
        `  LLM Provider      : ${ctx.providers.chat.name} (${ctx.providers.chat.model})`,
        `  Embedding Provider: ${ctx.providers.embedding.name} (${ctx.providers.embedding.model}, ${ctx.providers.embedding.dimensions}d)`,
        `  SQLite WAL Path   : ${config.dbPath}`,
        `  Secure Delete     : ${ctx.database.secureDeleteEnabled ? 'ON (zero-overwrite)' : 'OFF'}`,
        `  File Encryption   : AES-256-GCM per-document envelope DEK\n`,
      ].join('\n'),
    );
  });

  const shutdown = () => {
    server.close(() => {
      ctx.close();
      process.exit(0);
    });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[ViralLens API] Fatal startup error:', err);
  process.exit(1);
});
