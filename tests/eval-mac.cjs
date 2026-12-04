// Exercise the configured real local model with two synthetic questions that use the model workflow.
require('./register.cjs');
const { randomUUID } = require('node:crypto');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { getModelStatus } = require('../src/server/ai/provider.ts');
const { analyzeFiles } = require('../src/server/analysis/workflow.ts');
const { parseDelimited } = require('../src/server/ingestion/tabular.ts');
const { normalizeText } = require('../src/server/analysis/values.ts');

async function main() {
  const temp = mkdtempSync(path.join(tmpdir(), 'dadyar-mac-eval-'));
  require('@next/env').loadEnvConfig(process.cwd(), true);
  Object.assign(process.env, {
    DATA_DIR: temp, AI_PROVIDER: 'ollama', OLLAMA_BASE_URL: 'http://127.0.0.1:11434',
    OLLAMA_MODEL: process.env.OLLAMA_MODEL || 'qwen2.5vl:7b', OLLAMA_NUM_CTX: process.env.OLLAMA_NUM_CTX || '8192', AI_MAX_STEPS: process.env.AI_MAX_STEPS || '6',
  });
  try {
    const model = await getModelStatus();
    if (!model.available) throw new Error(model.message);
    const sales = {
      ...parseDelimited('وضعیت,مبلغ\nتأیید,۱۱\nلغو,۹۰\nتأیید,۲۶', ',', []),
      id: randomUUID(), name: 'سفارش‌های آزمایشی.csv', uploadedAt: '2026-01-01',
    };
    const guide = {
      kind: 'document', id: randomUUID(), name: 'راهنمای آزمایشی.txt', uploadedAt: '2026-01-01',
      text: 'تحویل عادی حداکثر هشت روز طول می‌کشد. مهلت تحویل سفارش فوری طبق این راهنما ۲۳ ساعت است.',
    };
    const cases = [
      { question:'فقط برای ردیف‌های دارای وضعیت «تأیید»، جمع مبلغ چقدر است؟', file:sales,
        expected:'۳۷', tool:['query'], matches:answer => /(?:^|[^\d])37(?:$|[^\d])/u.test(answer) },
      { question:'مهلت تحویل سفارش فوری طبق راهنما چقدر است؟ عدد و واحد را بنویس.', file:guide,
        expected:'۲۳ ساعت', tool:['search_documents','read_document'], matches:answer => /(?:^|[^\d])23\s*ساعت/u.test(answer) },
    ];
    for (const item of cases) {
      const start = performance.now();
      const result = await analyzeFiles(item.question, [item.file]);
      const evidence = result.result.evidence;
      const ok = result.usedModel && result.result.status === 'answered' && item.matches(normalizeText(result.answer))
        && evidence.some(e => item.tool.includes(e.tool) && e.citations.some(c => c.sourceId === item.file.id) && result.answer.includes('[' + e.id + ']'));
      console.log('\n' + item.question + '\nانتظار: ' + item.expected + '\nپاسخ: ' + result.answer);
      console.log((ok ? 'قبول' : 'نیازمند بررسی') + ' · ' + ((performance.now()-start)/1000).toFixed(1) + ' ثانیه · ' + result.result.steps + ' فراخوانی مدل');
      if (!ok) process.exitCode = 1;
    }
  } finally { rmSync(temp, {recursive:true, force:true}); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
