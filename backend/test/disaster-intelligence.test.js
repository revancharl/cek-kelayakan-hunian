'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  haversineKm,
  parseBmkgCoordinates,
  normalizeBmkgEvent,
  normalizeDibiRecord,
  normalizeRasterSample,
  normalizeHistoricalDibiAttributes,
  feedEvents,
} = require('../src/disaster-intelligence');

test('haversine bernilai nol untuk titik yang sama', () => {
  assert.equal(haversineKm(-6.2, 106.8, -6.2, 106.8), 0);
});

test('haversine menghitung jarak satu derajat lintang secara realistis', () => {
  const distance = haversineKm(0, 0, 1, 0);
  assert.ok(distance > 111 && distance < 112, `distance ${distance}`);
});

test('koordinat BMKG dengan LS dan BT dikonversi ke tanda yang benar', () => {
  const point = parseBmkgCoordinates({ Lintang: '6.20 LS', Bujur: '106.80 BT' });
  assert.deepEqual(point, { lat: -6.2, lon: 106.8 });
});

test('koordinat BMKG dari field Coordinates dibaca sebagai lintang,bujur', () => {
  const point = parseBmkgCoordinates({ Coordinates: '-6.2,106.8' });
  assert.deepEqual(point, { lat: -6.2, lon: 106.8 });
});

test('normalisasi gempa menyimpan jarak dari titik survei', () => {
  const event = normalizeBmkgEvent({
    Coordinates: '-6.2,106.8',
    Magnitude: '5.1',
    Kedalaman: '10 km',
    Wilayah: 'Bogor',
    DateTime: '2026-12-13T05:00:00Z',
  }, 'magnitude_5_plus', { lat: -6.2, lon: 106.8 }, 25);
  assert.ok(event);
  assert.equal(event.distanceKm, 0);
  assert.equal(event.magnitude, 5.1);
});

test('normalisasi laporan BNPB mempertahankan cakupan kabupaten dan dampak', () => {
  const record = normalizeDibiRecord({
    attributes: {
      kabupaten: 'Kabupaten Contoh',
      kategori_bencana: 'Banjir',
      jumlah_kejadian: 2,
      tahun: 2026,
      bulan: 12,
      minggu: 50,
      meninggal: 0,
      rumah_terendam: 14,
    },
  });
  assert.equal(record.geographicScope, 'kabupaten');
  assert.equal(record.jumlahKejadian, 2);
  assert.equal(record.dampak.meninggal, 0);
  assert.equal(record.dampak.rumahTerendam, 14);
});

test('normalisasi raster mengembalikan nilai mentah tanpa klasifikasi buatan', () => {
  const result = normalizeRasterSample({ value: '0.72' }, {
    id: 'banjir', label: 'Bahaya banjir', service: 'inarisk/INDEKS_BAHAYA_BANJIR', resolutionM: 100,
  });
  assert.equal(result.rawValue, 0.72);
  assert.equal(result.interpretation, 'unclassified_raw_raster_value');
  assert.equal(normalizeRasterSample({ value: 'NoData' }, { id: 'x', label: 'x', service: 'x' }), null);
});

test('normalisasi DIBI hidrometeorologi mempertahankan nama metrik asli', () => {
  const result = normalizeHistoricalDibiAttributes({
    NAMA_PROP: 'Jawa Barat',
    NAMA_KAB: 'Bogor',
    Total_basa: 12,
    Total_ba_1: 3,
    Total_keri: 1,
  });
  assert.equal(result.administrativeArea.district, 'Bogor');
  assert.deepEqual(result.metrics, { Total_basa: 12, Total_ba_1: 3, Total_keri: 1 });
  assert.equal(result.interpretation, 'raw_dataset_metrics');
  assert.equal(normalizeHistoricalDibiAttributes({ NAMA_KAB: 'Tanpa metrik' }), null);
});

test('feed BMKG menerima daftar maupun satu kejadian', () => {
  assert.equal(feedEvents({ Infogempa: { gempa: [{ Magnitude: '5.0' }] } }).length, 1);
  assert.equal(feedEvents({ Infogempa: { gempa: { Magnitude: '5.0' } } }).length, 1);
});
