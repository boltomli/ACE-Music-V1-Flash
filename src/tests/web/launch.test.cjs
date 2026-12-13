// Run the settings form against the launch and service replies it edits.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.resolve(__dirname, '../../web/app.js'), 'utf8');
const settings = source.slice(source.indexOf('const LAUNCH_SWITCHES='), source.indexOf('function runtimeFacts()'));

function context() {
  const fields = new Map();
  return vm.createContext({
    document: {
      querySelector: () => ({ value: 'manual' }),
      querySelectorAll: () => [],
    },
    $(key) {
      if (!fields.has(key)) fields.set(key, { value: '', addEventListener() {} });
      return fields.get(key);
    },
  });
}

test('manual edits preserve hidden choices without saving environment overrides', () => {
  const page = context();
  page.launch = {
    recommended: { runtime: 'vllm', low_vram: false },
    applied: { low_vram: true },
    saved: { mode: 'manual', with_drafter: false, compile_audio: true, kv_cache_memory_bytes: 2 ** 30 },
  };
  vm.runInContext(settings + '\nlaunchPlan=launch; fillLaunch(savedChoices(launch));', page);
  page.$('launch-loop-depth').value = '2';
  const save = () => vm.runInContext('launchChoices()', page);
  assert.equal(save().with_drafter, false);
  assert.equal(save().compile_audio, true);
  assert.equal(save().low_vram, false);
  assert.equal(save().kv_cache_memory_bytes, 2 ** 30);
  page.$('launch-kv_cache_mib').value = '';
  assert.equal('kv_cache_memory_bytes' in save(), false);
  page.document.querySelector = () => ({ value: 'auto' });
  assert.deepEqual(Object.keys(save()).sort(), ['loop_depth', 'mode']);
});

test('CLI vLLM budgets take precedence and warn only when the value changed', () => {
  const page = context();
  vm.runInContext(settings, page);
  const launch = {
    saved: { mode: 'manual', gpu_memory_utilization: 0.5, kv_cache_memory_bytes: 2 ** 30 },
    applied: {},
  };
  const actual = page.appliedChoices(launch, {
    'gpu-memory-utilization': '0.50',
    'kv-cache-memory-bytes': String(2 ** 29),
  });
  assert.equal(actual.kv_cache_memory_bytes, 2 ** 29);
  assert.deepEqual(Array.from(page.overriddenChoices(launch, actual)), ['kv_cache_memory_bytes']);
});
