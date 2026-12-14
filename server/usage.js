'use strict';
// Theo dõi số lần gọi API, token thực tế (nếu API trả về) và chi phí ước tính.
const path = require('path');
const { DATA_DIR } = require('./config');
const store = require('./store');

const file = () => path.join(DATA_DIR, 'logs', 'usage.json');
const empty = () => ({ totals: { calls: 0, cacheHits: 0, errors: 0, inputTokens: 0, outputTokens: 0, audioSeconds: 0, costUsd: 0 }, byModel: {}, events: [] });

function load() { store.ensureBase(); return store.readJson(file(), null) || empty(); }

function estimateCost(modelKey, inputTokens, outputTokens) {
  const p = store.getSettings().pricing[modelKey] || { inputPerM: 0, outputPerM: 0 };
  return (inputTokens * p.inputPerM + outputTokens * p.outputPerM) / 1e6;
}

function record(ev) {
  const u = load();
  const t = u.totals, m = (u.byModel[ev.model] ||= { calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 });
  if (ev.kind === 'call') {
    const cost = estimateCost(ev.modelKey, ev.inputTokens, ev.outputTokens);
    t.calls++; m.calls++;
    t.inputTokens += ev.inputTokens; m.inputTokens += ev.inputTokens;
    t.outputTokens += ev.outputTokens; m.outputTokens += ev.outputTokens;
    t.audioSeconds += ev.audioSeconds || 0; t.costUsd += cost; m.costUsd += cost;
    ev.costUsd = cost;
  } else if (ev.kind === 'cache') t.cacheHits++;
  else if (ev.kind === 'error') t.errors++;
  u.events.push({ at: new Date().toISOString(), ...ev });
  u.events = u.events.slice(-200);
  store.writeJson(file(), u);
}

module.exports = { load, record, estimateCost };
