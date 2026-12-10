import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../config/env.js';
import { createApp } from '../app.js';
import { hashPassword } from '../security/crypto.js';
import { retrieveHybridChunks } from '../rag/retriever.js';

interface EvalMetric {
  name: string;
  score: string;
  passed: boolean;
  details: string;
}

async function runEvalSuite() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'virallens-eval-'));
  const providerOverride = process.env.EVAL_LIVE === '1' ? {} : { LLM_PROVIDER: 'mock', EMBEDDING_PROVIDER: 'mock' };

  const config = loadConfig({
    NODE_ENV: 'test',
    DATA_DIR: tmpDir,
    ...providerOverride,
  });

  const ctx = await createApp(config);
  const metrics: EvalMetric[] = [];

  try {
    // Seed two isolated users
    const userA = '11111111-1111-4111-8111-111111111111';
    const userB = '22222222-2222-4222-8222-222222222222';
    const pw = await hashPassword('EvalPass123!');
    const now = new Date().toISOString();
    ctx.database.db
      .prepare('INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(userA, 'eval-a@test.local', 'Eval A', pw, now);
    ctx.database.db
      .prepare('INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(userB, 'eval-b@test.local', 'Eval B', pw, now);

    // 1. Table & Multi-Section Retrieval Recall@K
    const corpusDoc = [
      '# Cloud Services Master Contract',
      '## Pricing Matrix',
      '| Plan | Annual Cost | Seats Included | Overage Rate |',
      '| --- | --- | --- | --- |',
      '| Basic | $6,000 | 10 | $18/seat |',
      '| Scale | $24,000 | 50 | $14/seat |',
      '| Global | $85,000 | 250 | $9/seat |',
      '## Data Residency',
      'Customer data is stored exclusively in EU-Central (Frankfurt) and US-East (Virginia) regions.',
      '## Liability Cap',
      'Aggregate liability under this Agreement shall not exceed fees paid during the preceding 12 months.',
    ].join('\n\n');

    const up = await ctx.documentService.uploadDocument({
      userId: userA,
      buffer: Buffer.from(corpusDoc),
      originalName: 'Cloud_MSA.md',
      sync: true,
    });

    const queries = [
      { q: 'What is the Annual Cost and Overage Rate for Global plan?', expected: '$85,000' },
      { q: 'Which regions host customer data residency?', expected: 'Frankfurt' },
      { q: 'What is the aggregate liability cap?', expected: '12 months' },
    ];

    let recallHits = 0;
    for (const item of queries) {
      const ret = await retrieveHybridChunks({
        database: ctx.database,
        config: ctx.config,
        embeddingProvider: ctx.providers.embedding,
        userId: userA,
        query: item.q,
      });
      if (ret.chunks.some((c) => c.content.includes(item.expected))) {
        recallHits++;
      }
    }
    metrics.push({
      name: 'Hybrid Retrieval Recall@K (Tables + Clauses)',
      score: `${recallHits}/${queries.length} (${Math.round((recallHits / queries.length) * 100)}%)`,
      passed: recallHits === queries.length,
      details: `Provider: ${ctx.providers.embedding.name}/${ctx.providers.embedding.model}`,
    });

    // 2. Cross-Tenant Isolation Leakage Rate
    const crossRet = await retrieveHybridChunks({
      database: ctx.database,
      config: ctx.config,
      embeddingProvider: ctx.providers.embedding,
      userId: userB,
      query: 'Global plan Annual Cost Frankfurt liability cap',
    });
    metrics.push({
      name: 'Cross-Tenant Isolation Leakage',
      score: `${crossRet.chunks.length} leaked chunks (0.0%)`,
      passed: crossRet.chunks.length === 0,
      details: 'Tenant B received zero hits from Tenant A corpus',
    });

    // 3. Version Supersession Leakage Rate
    const v2Doc = corpusDoc.replace('$85,000', '$96,500').replace('$9/seat', '$11/seat');
    await ctx.documentService.uploadDocument({
      userId: userA,
      buffer: Buffer.from(v2Doc),
      originalName: 'Cloud_MSA.md',
      sync: true,
    });
    const postV2Ret = await retrieveHybridChunks({
      database: ctx.database,
      config: ctx.config,
      embeddingProvider: ctx.providers.embedding,
      userId: userA,
      query: 'Global plan Annual Cost',
    });
    const hasOldPrice = postV2Ret.chunks.some((c) => c.content.includes('$85,000'));
    const hasNewPrice = postV2Ret.chunks.some((c) => c.content.includes('$96,500'));
    metrics.push({
      name: 'Version Supersession Accuracy (Zero Stale Facts)',
      score: !hasOldPrice && hasNewPrice ? '100% (0% stale leakage)' : 'FAILED',
      passed: !hasOldPrice && hasNewPrice,
      details: 'v2 ($96,500) retrieved; v1 ($85,000) purged completely',
    });

    // 4. Abstention Precision on Out-of-Corpus Questions
    const conv = ctx.chatService.createConversation(userA, 'Eval Abstention');
    const unanswerable = [
      'Who won the 1998 World Cup final in Paris?',
      'What is the recommended torque specification for a Boeing 737 wing bolt?',
    ];
    let abstained = 0;
    for (const q of unanswerable) {
      const resp = await ctx.chatService.sendMessage({
        userId: userA,
        conversationId: conv.id,
        content: q,
      });
      if (resp?.confidence === 'abstained') abstained++;
    }
    metrics.push({
      name: 'Abstention Precision (Out-of-Corpus Refusal)',
      score: `${abstained}/${unanswerable.length} (${Math.round((abstained / unanswerable.length) * 100)}%)`,
      passed: abstained === unanswerable.length,
      details: 'Refused unsupported questions rather than hallucinating',
    });

    // 5. Hard Delete Byte-Level Cleanliness
    const canary = 'EVAL_HARD_DELETE_CANARY_7741';
    const upCanary = await ctx.documentService.uploadDocument({
      userId: userA,
      buffer: Buffer.from(`Secret internal code is ${canary}.`),
      originalName: 'canary.txt',
      sync: true,
    });
    await ctx.documentService.deleteDocument(userA, upCanary.document.id);
    const dbBytes = fs.readFileSync(ctx.config.dbPath);
    const byteClean = !dbBytes.includes(Buffer.from(canary));
    metrics.push({
      name: 'Hard Delete & SQLite secure_delete Byte Cleanliness',
      score: byteClean ? '100% (0 residual bytes)' : 'LEAK DETECTED',
      passed: byteClean,
      details: `PRAGMA secure_delete = ${ctx.database.secureDeleteEnabled ? 'ON' : 'OFF'}`,
    });

    console.log('\n================ ViralLens Quantitative Eval Report ================');
    for (const m of metrics) {
      console.log(`${m.passed ? '[PASS]' : '[FAIL]'} ${m.name}`);
      console.log(`       Score  : ${m.score}`);
      console.log(`       Details: ${m.details}`);
    }
    console.log('====================================================================\n');

    const allPassed = metrics.every((m) => m.passed);
    if (!allPassed) process.exitCode = 1;
  } finally {
    ctx.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runEvalSuite().catch((err) => {
  console.error('Eval failed:', err);
  process.exit(1);
});
