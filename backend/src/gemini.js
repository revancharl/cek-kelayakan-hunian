
const JENIS_PER_KATEGORI = {
  tembok: [
    'retak_rambut',
    'retak_struktural',
    'jamur_lembap',
    'rembes_rembesan',
    'tidak_ada_masalah',
  ],
  lantai: [
    'lantai_retak',
    'lantai_ambles',
    'lantai_terangkat',
    'genangan',
    'tidak_ada_masalah',
  ],
  atap: [
    'genteng_rusak',
    'atap_bocor',
    'rangka_atap_rusak',
    'tidak_ada_masalah',
  ],
  plafon: [
    'plafon_bercak_air',
    'plafon_jamur',
    'plafon_melendut',
    'plafon_rusak',
    'tidak_ada_masalah',
  ],
  pondasi: [
    'pondasi_retak',
    'pondasi_ambles',
    'pondasi_terekspos',
    'tidak_ada_masalah',
  ],
  selokan: [
    'selokan_tersumbat',
    'genangan',
    'saluran_rusak',
    'tidak_ada_masalah',
  ],
  tanah: [
    'tanah_retak_urukan',
    'tanah_amblas',
    'erosi_tanah',
    'genangan',
    'tidak_ada_masalah',
  ],
  air: [
    'air_keruh',
    'air_berwarna',
    'endapan_air',
    'partikel_air',
    'lapisan_permukaan_air',
    'tidak_ada_masalah',
  ],
};

const KEPARAHAN = ['ringan', 'sedang', 'berat'];
const MIME_OK = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
]);

const MAX_BYTES = 3 * 1024 * 1024;
const MAX_ATTEMPTS = 3;
const REQUEST_TIMEOUT_MS = 30000;

const KONTEKS = {
  tembok: {
    nama: 'dinding atau tembok bangunan',
    fokus: 'retak rambut, retak diagonal/lebar, rembesan, cat menggelembung, dan jamur/lembap yang tampak',
  },
  lantai: {
    nama: 'lantai dalam atau sekitar rumah',
    fokus: 'retak, ubin terangkat/pecah, penurunan permukaan, kemiringan tidak wajar yang terlihat, dan genangan',
  },
  atap: {
    nama: 'atap rumah dari sudut yang terlihat',
    fokus: 'genteng hilang/pecah/bergeser, lubang, kerusakan penutup atap, atau bagian rangka yang benar-benar terlihat rusak',
  },
  plafon: {
    nama: 'plafon atau langit-langit rumah',
    fokus: 'bercak air, jamur, retak, papan rusak, dan bagian yang melendut',
  },
  pondasi: {
    nama: 'pondasi atau bagian dasar struktur yang terlihat',
    fokus: 'retak, pergeseran, penurunan, pengelupasan, atau pondasi yang terekspos',
  },
  selokan: {
    nama: 'selokan atau saluran drainase sekitar rumah',
    fokus: 'sampah yang menghambat aliran, sedimentasi, kerusakan saluran, dan genangan',
  },
  tanah: {
    nama: 'tanah, halaman, atau lereng sekitar rumah',
    fokus: 'retakan tanah, amblesan, erosi, bekas aliran air, dan genangan',
  },
  air: {
    nama: 'sampel air dalam wadah bening atau aliran air yang terlihat',
    fokus: 'kekeruhan, warna tidak lazim, endapan, partikel yang terlihat, atau lapisan permukaan',
  },
};

function buildPrompt(kategori) {
  const jenis = JENIS_PER_KATEGORI[kategori].join(', ');
  const konteks = KONTEKS[kategori];

  return `Kamu membantu pemeriksaan awal visual hunian di Indonesia.
Objek pada foto diminta sebagai: ${konteks.nama}.

Periksa secara aktif dan sistematis tanda visual berikut:
${konteks.fokus}.

Jangan hanya menjawab aman karena foto tidak sempurna.
Bila ada indikasi visual yang masuk akal tetapi belum pasti,
laporkan sebagai keparahan ringan atau sedang dengan keyakinan
yang sesuai dan jelaskan keterbatasannya.
Jangan mengarang ciri yang tidak tampak.

Jenis temuan yang diizinkan hanya:
${jenis}.

Gunakan "tidak_ada_masalah" hanya jika objek sesuai kategori,
cukup terlihat, dan tidak tampak indikasi masalah.

Jika foto terlalu gelap, buram, terlalu jauh, atau bukan objek
kategori ini, jangan menyatakan aman.
Kembalikan temuan kosong dan jelaskan kebutuhan foto ulang.

Keparahan:
- ringan = indikasi lokal/kosmetik
- sedang = kerusakan nyata yang perlu diperiksa/diperbaiki
- berat = indikasi serius yang memerlukan pembatasan penggunaan
  atau pemeriksaan ahli segera

Jangan menyimpulkan integritas struktur hanya dari satu foto.

Keyakinan adalah keyakinan terhadap keberadaan tanda visual,
bukan kepastian diagnosis teknik.
Gunakan angka 0 sampai 1 secara jujur.

Saran harus spesifik terhadap temuan dan berbahasa Indonesia.

Untuk retak struktural, pondasi ambles, tanah amblas/erosi,
atap/rangka berisiko, sarankan pemeriksaan tenaga ahli.

Untuk air, foto tidak dapat mengukur bakteri, virus, logam berat,
atau zat terlarut. Sarankan uji laboratorium bila digunakan
untuk konsumsi.

"estimasi_luas_m2" hanya angka jika dapat diperkirakan secara
masuk akal dari foto dengan objek pembanding; selain itu null.

Jawab HANYA JSON dengan struktur persis:
{
  "temuan": [
    {
      "jenis": "...",
      "keparahan": "ringan|sedang|berat",
      "keyakinan": 0.0,
      "saran": "...",
      "estimasi_luas_m2": null
    }
  ],
  "catatan": "..."
}

Jika perlu foto ulang, gunakan temuan kosong dan jelaskan
apa yang perlu diperbaiki dari foto.`;
}

function sanitize(raw, kategori) {
  const allowed = new Set(JENIS_PER_KATEGORI[kategori]);
  const temuan = [];

  for (const t of Array.isArray(raw?.temuan) ? raw.temuan : []) {
    if (!allowed.has(t?.jenis)) continue;

    const keparahan = KEPARAHAN.includes(t.keparahan)
      ? t.keparahan
      : 'sedang';

    const parsedConfidence = Number(t.keyakinan);

    const keyakinan = Number.isFinite(parsedConfidence)
      ? Math.max(0, Math.min(1, parsedConfidence))
      : 0.5;

    const parsedArea =
      t.estimasi_luas_m2 === null
        ? NaN
        : Number(t.estimasi_luas_m2);

    temuan.push({
      jenis: t.jenis,
      keparahan,
      keyakinan,
      saran: String(t.saran || '').slice(0, 300),
      estimasi_luas_m2:
        Number.isFinite(parsedArea) && parsedArea > 0
          ? parsedArea
          : null,
      kategori,
    });
  }

  const issues = temuan.filter(
    (t) => t.jenis !== 'tidak_ada_masalah',
  );

  let status;

  if (
    issues.some(
      (t) => t.keparahan === 'berat' && t.keyakinan >= 0.6,
    )
  ) {
    status = 'bahaya';
  } else if (issues.length > 0) {
    status = 'perhatian';
  } else if (
    temuan.some((t) => t.jenis === 'tidak_ada_masalah')
  ) {
    status = 'aman';
  } else {
    status = 'perlu_foto_ulang';
  }

  return {
    temuan,
    status,
    catatan: String(raw?.catatan || '').slice(0, 300),
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getRetryDelay(body, attempt) {
  const details = body?.error?.details || [];

  const retryInfo = details.find(
    (item) =>
      item['@type']?.includes('RetryInfo'),
  );

  const retryText = retryInfo?.retryDelay;

  if (typeof retryText === 'string') {
    const seconds = Number.parseFloat(retryText);

    if (Number.isFinite(seconds)) {
      return Math.min(
        30000,
        Math.max(1000, seconds * 1000),
      );
    }
  }

  return Math.min(10000, 2000 * (2 ** attempt));
}

function isQuotaExceeded(message) {
  return /quota|billing|limit:\s*0|exceeded your current quota/i.test(
    String(message || ''),
  );
}

async function analyzePhotoWithGemini({
  imageBase64,
  mimeType,
  kategori,
}) {
  if (!JENIS_PER_KATEGORI[kategori]) {
    throw Object.assign(
      new Error('Kategori pemeriksaan tidak valid.'),
      { status: 400 },
    );
  }

  if (!MIME_OK.has(mimeType)) {
    throw Object.assign(
      new Error('Format gambar harus jpeg/png/webp.'),
      { status: 400 },
    );
  }

  if (
    typeof imageBase64 !== 'string' ||
    imageBase64.length === 0 ||
    imageBase64.length * 0.75 > MAX_BYTES
  ) {
    throw Object.assign(
      new Error('Gambar kosong atau lebih dari 3 MB.'),
      { status: 400 },
    );
  }

  const key = process.env.GEMINI_API_KEY;

  if (!key) {
    throw Object.assign(
      new Error(
        'Fitur analisis foto belum dikonfigurasi. Admin perlu mengisi GEMINI_API_KEY di Environment Variables Vercel.',
      ),
      { status: 503 },
    );
  }

  const model =
    process.env.GEMINI_MODEL || 'gemini-3.8-flash';

  const url =
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

  const requestBody = JSON.stringify({
    contents: [
      {
        parts: [
          { text: buildPrompt(kategori) },
          {
            inline_data: {
              mime_type: mimeType,
              data: imageBase64,
            },
          },
        ],
      },
    ],
    generationConfig: {
      responseMimeType: 'application/json',
      temperature: 0.25,
    },
  });

  let response;
  let responseBody;

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const controller = new AbortController();

    const timeout = setTimeout(
      () => controller.abort(),
      REQUEST_TIMEOUT_MS,
    );

    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': key,
        },
        body: requestBody,
        signal: controller.signal,
      });
    } catch (error) {
      if (error.name === 'AbortError') {
        throw Object.assign(
          new Error(
            'Permintaan analisis Gemini melewati batas waktu. Coba kembali.',
          ),
          { status: 504 },
        );
      }

      throw Object.assign(
        new Error('Tidak dapat menghubungi layanan Gemini. Periksa koneksi backend.'),
        { status: 502 },
      );
    } finally {
      clearTimeout(timeout);
    }

    if (response.ok) {
      responseBody = await response.json();
      break;
    }

    try {
      responseBody = await response.json();
    } catch (_) {
      responseBody = {};
    }

    const detail =
      responseBody?.error?.message || '';

    console.error('Gemini request failed:', {
      status: response.status,
      model,
      attempt: attempt + 1,
      detail: detail.slice(0, 300),
    });

    if (response.status === 429 && isQuotaExceeded(detail)) {
      throw Object.assign(
        new Error(
          'Kuota Gemini API habis atau batas penggunaan tercapai. Periksa kuota dan billing Google AI Studio.',
        ),
        { status: 429 },
      );
    }

    const retryable =
      response.status === 429 ||
      response.status === 503;

    if (!retryable) {
      throw Object.assign(
        new Error(
          `Gemini API error ${response.status}: ${
            detail.slice(0, 250) ||
            'Tidak ada detail dari Google.'
          }`,
        ),
        { status: 502 },
      );
    }

    if (attempt === MAX_ATTEMPTS - 1) {
      throw Object.assign(
        new Error(
          'Gemini sedang membatasi permintaan. Silakan tunggu beberapa saat lalu coba kembali.',
        ),
        { status: 503 },
      );
    }

    const delay = getRetryDelay(responseBody, attempt);

    console.log(
      `Gemini retry ${attempt + 1}/${MAX_ATTEMPTS - 1} setelah ${delay}ms`,
    );

    await sleep(delay);
  }

  const output =
    responseBody?.candidates?.[0]?.content?.parts?.[0]?.text;

  if (!output) {
    throw Object.assign(
      new Error(
        'Gemini tidak mengembalikan hasil analisis. Foto belum dapat dinilai.',
      ),
      { status: 502 },
    );
  }

  let parsed;

  try {
    parsed = JSON.parse(output);
  } catch (_) {
    throw Object.assign(
      new Error(
        'Format jawaban Gemini tidak valid. Foto belum dapat dinilai.',
      ),
      { status: 502 },
    );
  }

  return sanitize(parsed, kategori);
}


const crypto = require('crypto');

const PHOTO_CACHE = new Map();
const PHOTO_CACHE_LIMIT = 100;
const GEMINI_MAX_CONCURRENT = 2;
const GEMINI_COOLDOWN_MS = 5 * 60 * 1000;

let geminiInFlight = 0;
let geminiCooldownUntil = 0;

function localFallback(reason) {
  return {
    temuan: [],
    status: 'analisis_ai_tidak_tersedia',
    mode: 'fallback_lokal',
    ai_tersedia: false,
    catatan:
      'Analisis AI belum berhasil dilakukan. Tidak ada diagnosis visual yang dibuat. ' +
      'Hasil ini bukan penilaian bahwa hunian aman. ' + reason,
  };
}

async function analyzePhoto(input) {
  const { imageBase64, mimeType, kategori } = input || {};

  if (!JENIS_PER_KATEGORI[kategori]) {
    throw Object.assign(new Error('Kategori pemeriksaan tidak valid.'), {
      status: 400,
    });
  }

  if (typeof imageBase64 !== 'string' || !imageBase64) {
    throw Object.assign(new Error('Gambar kosong.'), { status: 400 });
  }

  if (!MIME_OK.has(mimeType)) {
    throw Object.assign(
      new Error('Format gambar harus jpeg/png/webp.'),
      { status: 400 }
    );
  }

  if (imageBase64.length * 0.75 > MAX_BYTES) {
    throw Object.assign(
      new Error('Gambar kosong atau lebih dari 3 MB.'),
      { status: 400 }
    );
  }

  const hash = crypto
    .createHash('sha256')
    .update(kategori)
    .update(mimeType || '')
    .update(imageBase64)
    .digest('hex');

  const cached = PHOTO_CACHE.get(hash);

  if (cached && cached.expiresAt > Date.now()) {
    return {
      ...cached.result,
      mode: 'cache',
      ai_tersedia: true,
      catatan: (cached.result.catatan || '') +
        ' Hasil menggunakan cache analisis sebelumnya.',
    };
  }

  if (cached) PHOTO_CACHE.delete(hash);

  if (Date.now() < geminiCooldownUntil) {
    return localFallback(
      'Layanan Gemini sedang dalam masa jeda setelah pembatasan kuota. Coba lagi beberapa menit kemudian.'
    );
  }

  if (geminiInFlight >= GEMINI_MAX_CONCURRENT) {
    return localFallback(
      'Kapasitas permintaan AI sedang penuh. Silakan coba kembali.'
    );
  }

  geminiInFlight++;

  try {
    const result = await analyzePhotoWithGemini(input);

    PHOTO_CACHE.set(hash, {
      result,
      expiresAt: Date.now() + 10 * 60 * 1000,
    });

    while (PHOTO_CACHE.size > PHOTO_CACHE_LIMIT) {
      const oldestKey = PHOTO_CACHE.keys().next().value;
      PHOTO_CACHE.delete(oldestKey);
    }

    return {
      ...result,
      mode: 'gemini',
      ai_tersedia: true,
    };
  } catch (error) {
    const quotaError =
      error.status === 429 ||
      /quota|billing|exceeded your current quota/i.test(error.message || '');

    if (quotaError) {
      geminiCooldownUntil = Date.now() + GEMINI_COOLDOWN_MS;

      return localFallback(
        'Kuota Gemini sedang tidak tersedia. Sistem akan mencoba kembali setelah masa jeda.'
      );
    }

    if (error.status === 503 || error.status === 502 || error.status === 504) {
      return localFallback(
        'Layanan AI sedang mengalami gangguan atau tidak merespons.'
      );
    }

    throw error;
  } finally {
    geminiInFlight = Math.max(0, geminiInFlight - 1);
  }
}

module.exports = {
  analyzePhoto,
  sanitize,
  JENIS_PER_KATEGORI,
  buildPrompt,
};
