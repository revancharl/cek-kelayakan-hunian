const test = require('node:test');
const assert = require('node:assert/strict');

const {
  runProvider,
  isProviderAvailable,
} = require('../src/vision');

test('cooldown Gemini A tidak memblokir Gemini B', async () => {
  const geminiA = {
    id: 'gemini:test-model-a',
    name: 'gemini',
    model: 'test-model-a',
    run: async () => {
      throw Object.assign(new Error('Rate limit'), {
        status: 429,
      });
    },
  };

  const geminiB = {
    id: 'gemini:test-model-b',
    name: 'gemini',
    model: 'test-model-b',
    run: async () => {},
  };

  await runProvider(geminiA, { kategori: 'rumah' });

  assert.equal(isProviderAvailable(geminiA), false);
  assert.equal(isProviderAvailable(geminiB), true);
});

test('cooldown Gemini tidak memblokir Groq', async () => {
  const gemini = {
    id: 'gemini:test-isolation',
    name: 'gemini',
    model: 'test-model',
    run: async () => {
      throw Object.assign(new Error('Rate limit'), {
        status: 429,
      });
    },
  };

  const groq = {
    id: 'groq:test-isolation',
    name: 'groq',
    model: 'test-model',
    run: async () => {},
  };

  await runProvider(gemini, { kategori: 'rumah' });

  assert.equal(isProviderAvailable(gemini), false);
  assert.equal(isProviderAvailable(groq), true);
});

test('provider kembali tersedia setelah cooldown berakhir', async () => {
  const originalNow = Date.now;
  let fakeNow = 1000000;

  Date.now = () => fakeNow;

  try {
    const provider = {
      id: 'gemini:test-expiry',
      name: 'gemini',
      model: 'test-model',
      run: async () => {
        throw Object.assign(new Error('Rate limit'), {
          status: 429,
        });
      },
    };

    await runProvider(provider, { kategori: 'rumah' });

    assert.equal(isProviderAvailable(provider), false);

    fakeNow += 61000;

    assert.equal(isProviderAvailable(provider), true);
  } finally {
    Date.now = originalNow;
  }
});
