const {
  buildPrompt,
  sanitize,
  JENIS_PER_KATEGORI,
} = require('./gemini');

const TIMEOUT_MS = 30000;
const PROVIDER_COOLDOWN = new Map();

const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
const MAX_OUTPUT_TOKENS = 1400;

const SEVERITY = {
  ringan: 1,
  sedang: 2,
  berat: 3,
};

function parseModels(value, fallback) {
  return String(value || fallback)
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function extractText(content) {
  if (typeof content === 'string') return content;

  if (Array.isArray(content)) {
    return content
      .map((item) => {
        if (typeof item === 'string') return item;
        return item?.text || '';
      })
      .join('\n');
  }

  return '';
}

function parseJson(raw) {
  let text = extractText(raw).trim();

  text = text
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();

  try {
    return JSON.parse(text);
  } catch (_) {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');

    if (start < 0 || end <= start) {
      throw Object.assign(
        new Error('Respons AI bukan JSON valid.'),
        { status: 502 },
      );
    }

    return JSON.parse(text.slice(start, end + 1));
  }
}

async function requestJson(provider, url, headers, body) {
  const controller = new AbortController();

  const timeout = setTimeout(
    () => controller.abort(),
    TIMEOUT_MS,
  );

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...headers,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    const raw = await response.text();

    let data;

    try {
      data = JSON.parse(raw);
    } catch (_) {
      data = {};
    }

    if (!response.ok) {
      const detail =
        data?.error?.message ||
        data?.error ||
        data?.message ||
        raw.slice(0, 300) ||
        `HTTP ${response.status}`;

      const error = new Error(
        `${provider}: ${String(detail).slice(0, 300)}`,
      );

      error.status = response.status;
      error.retryAfter = response.headers.get('retry-after');

      throw error;
    }

    return data;
  } catch (error) {
    if (error.name === 'AbortError') {
      throw Object.assign(
        new Error(`${provider}: request timeout`),
        { status: 504 },
      );
    }

    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

function dataUri(mimeType, imageBase64) {
  return `data:${mimeType};base64,${imageBase64}`;
}

// ============================================================
// PROVIDER 1: GOOGLE GEMINI
// ============================================================

async function callGemini(config, input) {
  const url =
    `https://generativelanguage.googleapis.com/v1beta/models/` +
    `${config.model}:generateContent`;

  const response = await requestJson(
    config.name,
    url,
    {
      'x-goog-api-key': config.key,
    },
    {
      contents: [{
        parts: [
          { text: input.prompt },
          {
            inline_data: {
              mime_type: input.mimeType,
              data: input.imageBase64,
            },
          },
        ],
      }],
      generationConfig: {
        responseMimeType: 'application/json',
        temperature: 0.2,
        maxOutputTokens: MAX_OUTPUT_TOKENS,
      },
    },
  );

  const text =
    response?.candidates?.[0]?.content?.parts?.[0]?.text;

  if (!text) {
    throw Object.assign(
      new Error('Gemini mengembalikan respons kosong.'),
      { status: 502 },
    );
  }

  return {
    text,
    model: config.model,
  };
}

// ============================================================
// OPENAI-COMPATIBLE PROVIDERS
// ============================================================

async function callCompatible(config, input) {
  const body = {
    model: config.model,
    temperature: 0.2,
    max_tokens: MAX_OUTPUT_TOKENS,
    response_format: {
      type: 'json_object',
    },
    messages: [
      {
        role: 'user',
        content: [
          {
            type: 'text',
            text: input.prompt,
          },
          {
            type: 'image_url',
            image_url: {
              url: dataUri(
                input.mimeType,
                input.imageBase64,
              ),
            },
          },
        ],
      },
    ],
  };

  const response = await requestJson(
    config.name,
    config.url,
    config.headers,
    body,
  );

  const choice = response?.choices?.[0];

  const text = extractText(
    choice?.message?.content,
  );

  if (!text) {
    throw Object.assign(
      new Error(`${config.name}: respons kosong.`),
      { status: 502 },
    );
  }

  return {
    text,
    model: response.model || config.model,
  };
}

// ============================================================
// PROVIDER 2: GROQ FREE TIER
// ============================================================

async function callGroq(config, input) {
  return callCompatible(config, input);
}

// ============================================================
// PROVIDER 3: CLOUDFLARE WORKERS AI
// ============================================================

async function callCloudflare(config, input) {
  return callCompatible(config, input);
}

// ============================================================
// PROVIDER 4: OPENROUTER FREE
// ============================================================

async function callOpenRouter(config, input) {
  return callCompatible(config, input);
}

// ============================================================
// REGISTER PROVIDERS
// ============================================================

function buildProviders() {
  const providers = [];

  // Gemini
  const geminiKey = process.env.GEMINI_API_KEY;

  if (geminiKey) {
    const models = parseModels(
      process.env.GEMINI_MODELS || process.env.GEMINI_MODEL,
      'gemini-3.8-flash',
    );

    for (const model of models) {
      providers.push({
        id: 'gemini:' + model,
        name: 'gemini',
        model,
        key: geminiKey,
        run: (input) =>
          callGemini(
            { name: 'gemini', model, key: geminiKey },
            input,
          ),
      });
    }
  }

  // Groq
  // Gunakan akun Groq Free, bukan Developer Tier.
  const groqKey = process.env.GROQ_API_KEY;

  if (groqKey) {
    const model = 'qwen/qwen3.8-27b';

    providers.push({
      id: 'groq:' + model,
      name: 'groq',
      model,
      run: (input) =>
        callGroq({
          id: 'groq:' + model,
          name: 'groq',
          model,
          url: 'https://api.groq.com/openai/v1/chat/completions',
          headers: {
            Authorization: `Bearer ${groqKey}`,
          },
        }, input),
    });
  }

  // Cloudflare Workers AI
  // Gunakan Workers Free agar penggunaan melampaui alokasi
  // harian ditolak dan tidak beralih menjadi tagihan.
  const cfAccount = process.env.CLOUDFLARE_ACCOUNT_ID;
  const cfToken = process.env.CLOUDFLARE_API_TOKEN;

  if (cfAccount && cfToken) {
    const model = '@cf/google/gemma-4-26b-a4b-it';

    providers.push({
      id: 'cloudflare:' + model,
      name: 'cloudflare',
      model,
      run: (input) =>
        callCloudflare({
          id: 'cloudflare:' + model,
          name: 'cloudflare',
          model,
          url:
            `https://api.cloudflare.com/client/v4/accounts/` +
            `${cfAccount}/ai/v1/chat/completions`,
          headers: {
            Authorization: `Bearer ${cfToken}`,
          },
        }, input),
    });
  }

  // OpenRouter
  // Hanya menerima model free router atau model dengan
  // suffix :free. Model berbayar ditolak.
  const openRouterKey = process.env.OPENROUTER_API_KEY;

  if (openRouterKey) {
    const requestedModel =
      process.env.OPENROUTER_MODEL || 'openrouter/free';

    const isFreeModel =
      requestedModel === 'openrouter/free' ||
      requestedModel.endsWith(':free');

    if (!isFreeModel) {
      throw Object.assign(
        new Error(
          'OpenRouter hanya boleh menggunakan openrouter/free atau model :free.',
        ),
        { status: 500 },
      );
    }

    providers.push({
      id: 'openrouter:' + requestedModel,
      name: 'openrouter',
      model: requestedModel,
      run: (input) =>
        callOpenRouter({
          id: 'openrouter:' + requestedModel,
          name: 'openrouter',
          model: requestedModel,
          url: 'https://openrouter.ai/api/v1/chat/completions',
          headers: {
            Authorization: `Bearer ${openRouterKey}`,
            'HTTP-Referer': 'https://cek-hunian-api.vercel.app',
            'X-Title': 'Self Survey',
          },
        }, input),
    });
  }

  return providers;
}

// ============================================================
// PROVIDER COOLDOWN
// ============================================================

function cooldownDuration(error) {
  const status = Number(error?.status || 0);

  if (status === 429) {
    const seconds = Number(error.retryAfter);

    if (Number.isFinite(seconds) && seconds > 0) {
      return Math.min(seconds * 1000, 60 * 60 * 1000);
    }

    return 60 * 1000;
  }

  if (status === 401 || status === 403 || status === 404) {
    return 10 * 60 * 1000;
  }

  if (status === 402) {
    return 24 * 60 * 60 * 1000;
  }

  return 30 * 1000;
}

function isProviderAvailable(provider) {
  return (
    (PROVIDER_COOLDOWN.get(provider.id || provider.name) || 0) <= Date.now()
  );
}

// ============================================================
// RUN ONE MODEL
// ============================================================

async function runProvider(provider, input) {
  try {
    const response = await provider.run(input);

    const parsed = parseJson(response.text);
    const normalized = sanitize(parsed, input.kategori);

    return {
      success: true,
      provider: provider.name,
      model: response.model || provider.model,
      result: normalized,
    };
  } catch (error) {
    const cooldown = cooldownDuration(error);

    PROVIDER_COOLDOWN.set(
      provider.id || provider.name,
      Date.now() + cooldown,
    );

    console.error('AI provider failed:', {
      provider: provider.name,
      model: provider.model,
      status: error.status || 0,
      cooldownMs: cooldown,
      message: String(error.message || '').slice(0, 200),
    });

    return {
      success: false,
      provider: provider.name,
      model: provider.model,
      status: error.status || 0,
      reason: error.name === 'AbortError'
        ? 'timeout'
        : 'unavailable',
    };
  }
}

// ============================================================
// MERGE RESULTS FROM MULTIPLE MODELS
// ============================================================

function mergeFindings(results) {
  const groups = new Map();

  for (const response of results) {
    for (const finding of response.result.temuan || []) {
      if (finding.jenis === 'tidak_ada_masalah') {
        continue;
      }

      const key = finding.jenis;

      if (!groups.has(key)) {
        groups.set(key, []);
      }

      groups.get(key).push({
        ...finding,
        provider: response.provider,
        model: response.model,
      });
    }
  }

  const merged = [];

  for (const [jenis, items] of groups.entries()) {
    const severities = items
      .map((item) => item.keparahan)
      .sort((a, b) => SEVERITY[a] - SEVERITY[b]);

    // Gunakan median tingkat keparahan agar satu model
    // yang berbeda sendiri tidak otomatis menentukan hasil.
    const medianIndex = Math.floor(severities.length / 2);
    const keparahan = severities[medianIndex];

    const confidence =
      items.reduce(
        (sum, item) => sum + item.keyakinan,
        0,
      ) / items.length;

    const areas = items
      .map((item) => item.estimasi_luas_m2)
      .filter((value) =>
        Number.isFinite(value) && value > 0,
      )
      .sort((a, b) => a - b);

    const estimasiArea = areas.length
      ? areas[Math.floor(areas.length / 2)]
      : null;

    const suggestions = [
      ...new Set(
        items
          .map((item) => item.saran)
          .filter(Boolean),
      ),
    ];

    merged.push({
      jenis,
      kategori: items[0].kategori,
      keparahan,
      keyakinan: Math.round(confidence * 100) / 100,
      estimasi_luas_m2: estimasiArea,
      saran: suggestions.join(' ').slice(0, 600),
      dukungan_model: items.length,
      total_model_berhasil: results.length,
      model_pendukung: items.map((item) => ({
        provider: item.provider,
        model: item.model,
      })),
      ada_perbedaan_penilaian:
        severities.length > 1 &&
        severities.some((value) => value !== severities[0]),
    });
  }

  return merged;
}

// ============================================================
// FINAL STATUS
// ============================================================

function calculateStatus(findings, results) {
  if (findings.some(
    (item) =>
      item.keparahan === 'berat' &&
      item.keyakinan >= 0.6,
  )) {
    return 'bahaya';
  }

  if (findings.length > 0) {
    return 'perhatian';
  }

  const allAgreeSafe =
    results.length > 0 &&
    results.every((response) =>
      response.result.status === 'aman' &&
      response.result.temuan.some(
        (item) => item.jenis === 'tidak_ada_masalah',
      ),
    );

  return allAgreeSafe ? 'aman' : 'perlu_foto_ulang';
}

// ============================================================
// MAIN MULTI-AI ORCHESTRATOR
// ============================================================

async function analyzeWithFallback(input) {
  const { imageBase64, mimeType, kategori } = input || {};

  if (!JENIS_PER_KATEGORI[kategori]) {
    throw Object.assign(
      new Error('Kategori pemeriksaan tidak valid.'),
      { status: 400 },
    );
  }

  if (
    typeof imageBase64 !== 'string' ||
    !imageBase64 ||
    imageBase64.length * 0.75 > MAX_IMAGE_BYTES
  ) {
    throw Object.assign(
      new Error('Foto kosong atau lebih dari 3 MB.'),
      { status: 400 },
    );
  }

  if (!['image/jpeg', 'image/png', 'image/webp'].includes(mimeType)) {
    throw Object.assign(
      new Error('Format foto tidak didukung.'),
      { status: 400 },
    );
  }

  const configured = buildProviders();

  if (configured.length === 0) {
    throw Object.assign(
      new Error('Belum ada provider AI yang dikonfigurasi.'),
      { status: 503 },
    );
  }

  const available = configured.filter(isProviderAvailable);

  if (available.length === 0) {
    throw Object.assign(
      new Error(
        'Semua provider AI sedang dalam masa cooldown. Coba lagi nanti.',
      ),
      { status: 503 },
    );
  }

  const payload = {
    ...input,
    prompt: buildPrompt(kategori),
  };

  // Semua provider aktif memeriksa foto yang sama secara paralel.
  const responses = await Promise.all(
    available.map((provider) =>
      runProvider(provider, payload),
    ),
  );

  const successful = responses.filter(
    (response) => response.success,
  );

  if (successful.length === 0) {
    throw Object.assign(
      new Error('Semua provider AI gagal menganalisis foto.'),
      { status: 503 },
    );
  }

  const findings = mergeFindings(successful);

  const status = calculateStatus(findings, successful);

  const notes = successful
    .map((response) => response.result.catatan)
    .filter(Boolean);

  const failedProviders = responses
    .filter((response) => !response.success);

  return {
    temuan: findings,
    status,
    mode: successful.length > 1
      ? 'multi_ai'
      : 'single_ai_fallback',

    ai_tersedia: true,

    jumlah_model_dikonfigurasi: configured.length,
    jumlah_model_digunakan: successful.length,

    analisis_ai: [
      ...successful.map((response) => ({
        provider: response.provider,
        model: response.model,
        status: 'berhasil',
        jumlah_temuan: response.result.temuan.filter(
          (item) => item.jenis !== 'tidak_ada_masalah',
        ).length,
      })),

      ...failedProviders.map((response) => ({
        provider: response.provider,
        model: response.model,
        status: 'gagal_atau_limit',
      })),
    ],

    catatan: [
      ...new Set(notes),
      failedProviders.length
        ? `${failedProviders.length} provider tidak berhasil digunakan.`
        : '',
      successful.length === 1
        ? 'Hasil hanya diperoleh dari satu model AI. Pemeriksaan silang belum lengkap.'
        : `Hasil menggabungkan ${successful.length} model AI independen.`,
    ].filter(Boolean).join(' ').slice(0, 1500),
  };
}

module.exports = {
  analyzeWithFallback,
  buildProviders,
  mergeFindings,
  calculateStatus,

  // Internal exports untuk pengujian otomatis.
  runProvider,
  isProviderAvailable,
};
