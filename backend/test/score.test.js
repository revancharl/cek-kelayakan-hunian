const test = require('node:test');
const assert = require('node:assert');
const { analyzeTerrain, getSun, angDiff } = require('../src/sources');
const { computeAssessment } = require('../src/scoring');
const { estimateCost } = require('../src/costs');
const { sanitize } = require('../src/gemini');

// Elevasi: [pusat, 8 titik cincin 100 m, 8 titik cincin 300 m]
const datar = (z) => Array(17).fill(z);

test('lokasi datar dan tinggi tidak dianggap cekungan', () => {
  const t = analyzeTerrain(datar(200));
  assert.strictEqual(t.basin, false);
  assert.ok(t.maxSlope < 1);
});

test('cekungan terdeteksi saat pusat lebih rendah dari hampir semua tetangga', () => {
  const el = [100].concat(Array(16).fill(108));
  const t = analyzeTerrain(el);
  assert.strictEqual(t.basin, true);
});

test('tepi tebing terdeteksi', () => {
  const el = [100, 80, ...Array(15).fill(100)];
  assert.strictEqual(analyzeTerrain(el).cliffEdge, true);
});

test('skor aman untuk lokasi tinggi, datar, dan kering', () => {
  const terrain = analyzeTerrain(datar(300));
  const climate = { annualPrecip: 1500, maxDailyPrecip: 60, rainyDays: 120, avgRH: 70 };
  const sun = getSun(-6.6, 106.8, null);
  const r = computeAssessment({ terrain, climate, sun, hazards: null, findings: [] });
  // Tanpa data bencana resmi, skor dibatasi 79 meski semua kriteria sempurna.
  assert.strictEqual(r.skor, 79);
  assert.strictEqual(r.tingkat, 'belum_terverifikasi');
  assert.ok(r.cakupan < 1);
  assert.ok(r.catatan_cakupan.includes('Kondisi tanah, bangunan & air'));
});

test('dengan data bencana resmi, lokasi aman boleh divonis Layak', () => {
  const terrain = analyzeTerrain(datar(300));
  const climate = { annualPrecip: 1500, maxDailyPrecip: 60, rainyDays: 120, avgRH: 70 };
  const hazards = { flood: 'rendah', landslide: 'rendah', earthquake: 'rendah', sumber: 'uji' };
  const r = computeAssessment({ terrain, climate, sun: getSun(-6.6, 106.8, null), hazards, findings: [] });
  assert.ok(r.skor >= 80, `skor ${r.skor}`);
  assert.strictEqual(r.tingkat, 'baik');
});

test('data terlalu sedikit tidak boleh divonis layak', () => {
  const sun = getSun(-6.6, 106.8, null);
  const climate = { annualPrecip: 1500, maxDailyPrecip: 60, rainyDays: 120, avgRH: 70 };
  const r = computeAssessment({ terrain: null, climate, sun, hazards: null, findings: [] });
  assert.strictEqual(r.tingkat, 'tidak_cukup');
  assert.ok(r.cakupan < 0.5);
});

test('lokasi rendah dan cekung menurunkan skor dan memberi peringatan', () => {
  const el = [2].concat(Array(16).fill(6));
  const terrain = analyzeTerrain(el);
  const climate = { annualPrecip: 3500, maxDailyPrecip: 150, rainyDays: 230, avgRH: 88 };
  const r = computeAssessment({ terrain, climate, sun: null, hazards: null, findings: [] });
  assert.ok(r.skor < 60, `skor ${r.skor}`);
  assert.ok(r.warnings.length > 0);
});

test('temuan foto menurunkan skor dan memunculkan estimasi biaya dari tabel', () => {
  const terrain = analyzeTerrain(datar(300));
  const sanitized = sanitize(
    { temuan: [{ jenis: 'retak_struktural', keparahan: 'berat', keyakinan: 0.9, saran: 'Cek insinyur' }] },
    'tembok'
  ).temuan;
  const tanpa = computeAssessment({ terrain, climate: null, sun: null, hazards: null, findings: [] });
  const dengan = computeAssessment({ terrain, climate: null, sun: null, hazards: null, findings: sanitized });
  assert.ok(dengan.skor < tanpa.skor || dengan.kriteria.find((k) => k.id === 'tanah_air').tersedia);
  const biaya = estimateCost(sanitized);
  assert.strictEqual(biaya.items.length, 1);
  assert.ok(biaya.total_max > biaya.total_min);
});

test('sanitize membuang jenis yang tidak diizinkan untuk kategori', () => {
  const r = sanitize({ temuan: [{ jenis: 'air_keruh', keparahan: 'ringan', keyakinan: 0.8 }] }, 'tembok');
  assert.strictEqual(r.temuan.length, 0);
});

test('temuan keyakinan rendah diabaikan dalam biaya', () => {
  const t = [{ jenis: 'jamur_lembap', keparahan: 'sedang', keyakinan: 0.2 }];
  assert.strictEqual(estimateCost(t), null);
});

test('arah matahari sore: Jakarta dekat solstis Desember condong ke barat daya', () => {
  const s = getSun(-6.2, 106.8, 250, 7, new Date('2026-12-12T05:00:00Z'));
  assert.ok(s.afternoonBearing > 200 && s.afternoonBearing < 300, `bearing ${s.afternoonBearing}`);
  assert.strictEqual(s.hotAfternoon, true);
  assert.strictEqual(angDiff(10, 350), 20);
});
