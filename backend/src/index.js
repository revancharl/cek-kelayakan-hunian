const express = require('express');
const cors = require('cors');
const crypto = require('node:crypto');
const { getFirebaseServices } = require('./firebase-admin');
const { getTerrain, getClimate, getSun } = require('./sources');
const { getHazards } = require('./hazards');
const { computeAssessment } = require('./scoring');
const { estimateCost } = require('./costs');
const { analyzePhoto, sanitize, JENIS_PER_KATEGORI } = require('./gemini');
const { getDisasterIntelligence } = require('./disaster-intelligence');

const app = express();
app.disable('x-powered-by');
// Vercel sits behind a trusted proxy and provides the originating client IP.
app.set('trust proxy', 1);
app.use(cors());
app.use(express.json({ limit: '4.3mb' }));

const num = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null);

// Best-effort per-instance throttling. On serverless hosts this is not a
// globally shared quota; for a large public release use a persistent limiter.
const requestBuckets = new Map();
function rateLimit({ key, limit, windowMs }) {
  return (req, res, next) => {
    const forwarded = req.headers['x-forwarded-for'];
    const ip = (Array.isArray(forwarded) ? forwarded[0] : forwarded || req.ip || 'unknown')
      .toString()
      .split(',')[0]
      .trim();
    const bucketKey = `${key}:${ip}`;
    const now = Date.now();
    let bucket = requestBuckets.get(bucketKey);
    if (!bucket || now >= bucket.resetAt) {
      bucket = { count: 0, resetAt: now + windowMs };
    }
    bucket.count += 1;
    requestBuckets.set(bucketKey, bucket);

    if (requestBuckets.size > 2000) {
      for (const [storedKey, stored] of requestBuckets) {
        if (now >= stored.resetAt) requestBuckets.delete(storedKey);
      }
    }

    if (bucket.count > limit) {
      res.set('Retry-After', String(Math.max(1, Math.ceil((bucket.resetAt - now) / 1000))));
      return res.status(429).json({ error: 'Terlalu banyak permintaan. Tunggu sebentar lalu coba lagi.' });
    }
    return next();
  };
}

// Admin-only endpoint authentication. Never expose the secret to the app.
function requireAdminSecret(req, res, next) {
  const expected = process.env.SELF_SURVEY_ADMIN_SECRET;
  const provided = req.get('x-admin-secret') || '';

  if (!expected) {
    return res.status(503).json({ error: 'Admin endpoint belum dikonfigurasi.' });
  }

  const expectedBuffer = Buffer.from(expected);
  const providedBuffer = Buffer.from(provided);

  if (
    expectedBuffer.length !== providedBuffer.length ||
    !crypto.timingSafeEqual(expectedBuffer, providedBuffer)
  ) {
    return res.status(401).json({ error: 'Autentikasi admin gagal.' });
  }

  return next();
}
// Findings from the app are untrusted: allow only the known types and fields.
function cleanFindings(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const finding of list.slice(0, 40)) {
    if (!JENIS_PER_KATEGORI[finding?.kategori]) continue;
    out.push(...sanitize({ temuan: [finding] }, finding.kategori).temuan);
  }
  return out;
}

app.get('/', (_req, res) => {
  res.json({
    service: 'Self Survey API',
    status: 'ready',
    endpoints: ['GET /health', 'GET /app-version', 'POST /assess', 'GET /disaster-intelligence', 'POST /analyze-photo', 'POST /admin/fcm-test'],
  });
});

app.get('/health', (_req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({
    ok: true,
    service: 'Self Survey API',
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
  });
});

app.get('/app-version', (_req, res) => {
  delete require.cache[require.resolve('./app-version.json')];
  const info = require('./app-version.json');
  res.set('Cache-Control', 'public, max-age=60');
  res.json({
    version: String(info.version || ''),
    build: Number(info.build) || 0,
    notes: String(info.notes || ''),
    apkUrl: String(info.apkUrl || ''),
    force: info.force === true,
  });
});
app.post('/assess', rateLimit({ key: 'assess', limit: 30, windowMs: 60_000 }), async (req, res) => {
  const lat = num(req.body?.lat);
  const lon = num(req.body?.lon);
  if (lat == null || lon == null || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    return res.status(400).json({ error: 'Koordinat latitude/longitude tidak valid.' });
  }

  const facing = num(req.body?.facing);
  const findings = cleanFindings(req.body?.findings);
  const errors = [];
  const safe = async (name, fn) => {
    try {
      return await fn();
    } catch (error) {
      errors.push(`${name}: ${error.message}`);
      return null;
    }
  };

  const [terrain, climate, hazards] = await Promise.all([
    safe('topografi', () => getTerrain(lat, lon)),
    safe('iklim', () => getClimate(lat, lon)),
    safe('bencana', () => getHazards(lat, lon)),
  ]);
  const sun = getSun(lat, lon, facing);
  const result = computeAssessment({ terrain, climate, sun, hazards, findings });

  if (!result) {
    return res.status(502).json({ error: 'Sumber data penilaian tidak dapat diakses.', detail: errors });
  }

  return res.json({
    lokasi: { lat, lon },
    ...result,
    estimasi_biaya: estimateCost(findings),
    sumber_gagal: errors,
    disclaimer:
      'Hasil adalah penilaian awal berbasis data dan indikasi visual. Bukan pengganti survei geoteknik, pemeriksaan struktur, uji laboratorium air, data bencana resmi, atau pemeriksaan insinyur sebelum keputusan membeli/membangun.',
  });
});


app.get('/disaster-intelligence', rateLimit({ key: 'disaster-intelligence', limit: 12, windowMs: 60_000 }), async (req, res) => {
  const lat = num(Number(req.query?.lat));
  const lon = num(Number(req.query?.lon));
  const radiusKm = req.query?.radiusKm == null ? 25 : num(Number(req.query.radiusKm));

  if (lat == null || lon == null || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    return res.status(400).json({ error: 'Query lat dan lon harus berupa koordinat yang valid.' });
  }
  if (radiusKm == null || radiusKm < 1 || radiusKm > 100) {
    return res.status(400).json({ error: 'radiusKm harus antara 1 dan 100.' });
  }

  try {
    const result = await getDisasterIntelligence({ lat, lon, radiusKm });
    res.set('Cache-Control', 'private, max-age=60');
    return res.json(result);
  } catch (error) {
    return res.status(error.status || 502).json({
      error: error.message || 'Analisis kebencanaan tidak dapat dilakukan.',
      sourceDiagnostics: error.sourceDiagnostics || undefined,
    });
  }
});


app.post('/analyze-photo', rateLimit({ key: 'photo', limit: 30, windowMs: 60_000 }), async (req, res) => {
  try {
    const { imageBase64, mimeType, kategori } = req.body || {};
    const result = await analyzePhoto({ imageBase64, mimeType, kategori });
    return res.json(result);
  } catch (error) {
    return res.status(error.status || 500).json({ error: error.message || 'Analisis foto gagal.' });
  }
});

app.post(
  '/admin/fcm-test',
  rateLimit({ key: 'admin-fcm-test', limit: 5, windowMs: 60_000 }),
  requireAdminSecret,
  async (req, res) => {
    const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    const body = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
    const severity = req.body?.severity;

    if (!token || token.length > 4096) {
      return res.status(400).json({ error: 'FCM token tidak valid.' });
    }

    if (!title || title.length > 120 || !body || body.length > 1000) {
      return res.status(400).json({ error: 'Judul atau isi notifikasi tidak valid.' });
    }

    const channels = {
      critical: 'self_survey_critical_alerts_v1',
      warning: 'self_survey_warning_alerts_v1',
      info: 'self_survey_public_info_v1',
    };

    if (!Object.hasOwn(channels, severity)) {
      return res.status(400).json({ error: 'Severity harus critical, warning, atau info.' });
    }

    try {
      const { messaging } = getFirebaseServices();
      const messageId = await messaging.send({
        token,
        notification: { title, body },
        data: { severity, title, body },
        android: {
          priority: severity === 'info' ? 'normal' : 'high',
          notification: {
            channelId: channels[severity],
          },
        },
      });

      return res.json({ ok: true, messageId, severity });
    } catch (_error) {
      return res.status(502).json({ error: 'Pengiriman FCM gagal. Periksa konfigurasi Firebase dan token perangkat.' });
    }
  },
);
app.use((req, res) => {
  res.status(404).json({ error: `Endpoint ${req.method} ${req.path} tidak ditemukan.` });
});

app.use((error, _req, res, _next) => {
  if (error?.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Ukuran permintaan terlalu besar. Kurangi ukuran foto.' });
  }
  if (error instanceof SyntaxError && error.status === 400) {
    return res.status(400).json({ error: 'Format JSON tidak valid.' });
  }
  return res.status(500).json({ error: 'Terjadi kesalahan internal pada server.' });
});

const port = process.env.PORT || 8080;
if (require.main === module) {
  app.listen(port, () => console.log(`Self Survey API berjalan di :${port}`));
}

module.exports = app;
