const express = require('express');
const cors = require('cors');
const { getTerrain, getClimate, getSun } = require('./sources');
const { getHazards } = require('./hazards');
const { computeAssessment } = require('./scoring');
const { estimateCost } = require('./costs');
const { analyzePhoto, sanitize, JENIS_PER_KATEGORI } = require('./gemini');

const app = express();
app.use(cors());
app.use(express.json({ limit: '10mb' }));

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

// Findings dari klien tidak dipercaya mentah: dilewatkan sanitize() per kategori.
function cleanFindings(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const f of list.slice(0, 40)) {
    if (!JENIS_PER_KATEGORI[f?.kategori]) continue;
    out.push(...sanitize({ temuan: [f] }, f.kategori).temuan);
  }
  return out;
}

app.get('/health', (_req, res) => res.json({ ok: true }));

app.post('/assess', async (req, res) => {
  const lat = num(req.body?.lat);
  const lon = num(req.body?.lon);
  if (lat == null || lon == null || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    return res.status(400).json({ error: 'lat/lon tidak valid' });
  }
  const facing = num(req.body?.facing);
  const findings = cleanFindings(req.body?.findings);

  // Tiap sumber boleh gagal sendiri-sendiri; skor memakai data yang ada.
  const errors = [];
  const safe = async (name, fn) => {
    try {
      return await fn();
    } catch (e) {
      errors.push(`${name}: ${e.message}`);
      return null;
    }
  };
  const [terrain, climate, hazards] = await Promise.all([
    safe('topografi', () => getTerrain(lat, lon)),
    safe('iklim', () => getClimate(lat, lon)),
    safe('bencana', () => getHazards(lat, lon)),
  ]);
  const sun = getSun(lat, lon, facing);
  const hasil = computeAssessment({ terrain, climate, sun, hazards, findings });
  if (!hasil) {
    return res.status(502).json({ error: 'Semua sumber data gagal', detail: errors });
  }
  res.json({
    lokasi: { lat, lon },
    ...hasil,
    estimasi_biaya: estimateCost(findings),
    sumber_gagal: errors,
    disclaimer:
      'Alat bantu penilaian awal. Bukan pengganti survei geoteknik, uji laboratorium air, atau pemeriksaan insinyur sebelum keputusan membeli/membangun.',
  });
});

app.post('/analyze-photo', async (req, res) => {
  try {
    const { imageBase64, mimeType, kategori } = req.body || {};
    res.json(await analyzePhoto({ imageBase64, mimeType, kategori }));
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message });
  }
});

const port = process.env.PORT || 8080;
if (require.main === module) {
  app.listen(port, () => console.log(`cek-hunian backend di :${port}`));
}
module.exports = app;
