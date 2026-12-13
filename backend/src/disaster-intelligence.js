'use strict';

const ARCGIS_ROOT = 'https://gis.bnpb.go.id/server/rest/services';
const BMKG_FEEDS = [
  {
    key: 'magnitude_5_plus',
    url: 'https://www.bmkg.go.id/publik/gempa/m5',
    description: 'BMKG feed of the latest M5.0+ earthquakes (up to 15 records).',
  },
  {
    key: 'felt',
    url: 'https://www.bmkg.go.id/publik/gempa/dirasakan',
    description: 'BMKG feed of the latest felt earthquakes (up to 15 records).',
  },
];

// These are official BNPB InaRISK ImageServer layers. The raw raster sample is
// intentionally returned without inventing low/medium/high thresholds.
const HAZARD_LAYERS = [
  {
    id: 'banjir',
    label: 'Bahaya banjir',
    service: 'inarisk/INDEKS_BAHAYA_BANJIR',
    resolutionM: 100,
  },
  {
    id: 'longsor',
    label: 'Bahaya tanah longsor',
    service: 'inarisk/INDEKS_BAHAYA_TANAHLONGSOR',
    resolutionM: 100,
  },
  {
    id: 'gempa',
    label: 'Bahaya gempabumi',
    service: 'inarisk/layer_bahaya_gempabumi',
    resolutionM: 100,
  },
  { id: 'tsunami', label: 'Bahaya tsunami', service: 'inarisk/layer_bahaya_tsunami' },
  { id: 'gunung_api', label: 'Bahaya letusan gunung api', service: 'inarisk/layer_bahaya_letusan_gunungapi' },
  { id: 'kekeringan', label: 'Bahaya kekeringan', service: 'inarisk/layer_bahaya_kekeringan' },
  { id: 'cuaca_ekstrem', label: 'Bahaya cuaca ekstrem', service: 'inarisk/layer_bahaya_cuaca_ekstrim' },
  { id: 'likuefaksi', label: 'Bahaya likuefaksi', service: 'inarisk/layer_bahaya_likuefaksi' },
  { id: 'karhutla', label: 'Bahaya kebakaran hutan dan lahan', service: 'inarisk/layer_bahaya_kebakaran_hutan_dan_lahan' },
];

const DIBI_WEEKLY_LAYER = `${ARCGIS_ROOT}/Kejadian_Bencana_Mingguan/FeatureServer/25/query`;
const DIBI_HISTORICAL_LAYER = `${ARCGIS_ROOT}/inarisk/DIBI_Hidromet_2015_2024/MapServer/1/query`;
const CACHE_TTL_MS = 5 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 9000;
const MAX_DIBI_RECORDS = 100;
const CACHE = new Map();

async function fetchJson(url, options = {}, timeoutMs = REQUEST_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    const body = await response.text();
    let data;
    try {
      data = JSON.parse(body);
    } catch (_) {
      throw new Error(`Non-JSON response from ${new URL(url).hostname} (HTTP ${response.status}).`);
    }
    if (!response.ok) {
      const detail = data?.error?.message || data?.error || `HTTP ${response.status}`;
      throw new Error(`${new URL(url).hostname}: ${String(detail).slice(0, 240)}`);
    }
    if (data?.error) {
      throw new Error(`${new URL(url).hostname}: ${String(data.error.message || 'ArcGIS service error').slice(0, 240)}`);
    }
    return data;
  } catch (error) {
    if (error?.name === 'AbortError') throw new Error(`Source timeout after ${timeoutMs} ms.`);
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function toFiniteNumber(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value !== 'string' || !value.trim()) return null;
  const parsed = Number(value.replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : null;
}

function parseHemisphereCoordinate(value, kind) {
  if (value == null) return null;
  const text = String(value).trim().toUpperCase();
  const match = text.match(/-?\d+(?:[.,]\d+)?/);
  if (!match) return null;
  const numeric = Number(match[0].replace(',', '.'));
  if (!Number.isFinite(numeric)) return null;
  if (kind === 'latitude' && /\bLS\b|S$/.test(text)) return -Math.abs(numeric);
  if (kind === 'latitude' && /\bLU\b|N$/.test(text)) return Math.abs(numeric);
  if (kind === 'longitude' && /\bBB\b|W$/.test(text)) return -Math.abs(numeric);
  if (kind === 'longitude' && /\bBT\b|E$/.test(text)) return Math.abs(numeric);
  return numeric;
}

function parseBmkgCoordinates(event) {
  const coordinates = event?.Coordinates ?? event?.coordinates;
  if (typeof coordinates === 'string') {
    const parts = coordinates.split(/[;,\s]+/).filter(Boolean);
    if (parts.length >= 2) {
      const lat = toFiniteNumber(parts[0]);
      const lon = toFiniteNumber(parts[1]);
      if (lat != null && lon != null && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
        return { lat, lon };
      }
    }
  }
  const lat = parseHemisphereCoordinate(event?.Lintang ?? event?.Latitude, 'latitude');
  const lon = parseHemisphereCoordinate(event?.Bujur ?? event?.Longitude, 'longitude');
  if (lat == null || lon == null || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { lat, lon };
}

function haversineKm(lat1, lon1, lat2, lon2) {
  const rad = (degrees) => (degrees * Math.PI) / 180;
  const dLat = rad(lat2 - lat1);
  const dLon = rad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371.0088 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function feedEvents(data) {
  const raw = data?.Infogempa?.gempa ?? data?.infogempa?.gempa ?? data?.gempa ?? data?.features ?? [];
  if (Array.isArray(raw)) return raw;
  return raw && typeof raw === 'object' ? [raw] : [];
}

function normalizeBmkgEvent(event, feedKey, center, radiusKm) {
  const point = parseBmkgCoordinates(event);
  if (!point) return null;
  const distanceKm = haversineKm(center.lat, center.lon, point.lat, point.lon);
  if (distanceKm > radiusKm) return null;

  const magnitude = toFiniteNumber(event?.Magnitude ?? event?.magnitude);
  const depthText = String(event?.Kedalaman ?? event?.depth ?? '').trim();
  const depthMatch = depthText.match(/\d+(?:[.,]\d+)?/);
  const depthKm = depthMatch ? toFiniteNumber(depthMatch[0]) : null;
  const dateTime = event?.DateTime ?? event?.datetime ?? null;

  return {
    source: 'BMKG',
    feed: feedKey,
    dateTime: typeof dateTime === 'string' ? dateTime : null,
    magnitude,
    depthKm,
    locationText: String(event?.Wilayah ?? event?.wilayah ?? '').slice(0, 240),
    latitude: point.lat,
    longitude: point.lon,
    distanceKm: Math.round(distanceKm * 10) / 10,
    tsunamiPotential: String(event?.Potensi ?? event?.potensi ?? '').slice(0, 120) || null,
    feltDescription: String(event?.Dirasakan ?? event?.dirasakan ?? '').slice(0, 300) || null,
  };
}

function normalizeDibiRecord(feature) {
  const attributes = feature?.attributes || {};
  const eventCount = toFiniteNumber(attributes.jumlah_kejadian);
  const timestamp = toFiniteNumber(attributes.dt);
  const dateTime = timestamp != null && timestamp > 0
    ? new Date(timestamp).toISOString()
    : null;

  const impacts = {};
  const impactFields = {
    meninggal: 'meninggal',
    hilang: 'hilang',
    lukaSakit: 'luka_sakit',
    mengungsi: 'mengungsi',
    rumahRusakBerat: 'rumah_rusak_berat',
    rumahRusakSedang: 'rumah_rusak_sedang',
    rumahRusakRingan: 'rumah_rusak_ringan',
    rumahTerendam: 'rumah_terendam',
  };
  for (const [outputKey, inputKey] of Object.entries(impactFields)) {
    const value = toFiniteNumber(attributes[inputKey]);
    if (value != null) impacts[outputKey] = value;
  }

  const record = {
    source: 'BNPB - Kejadian Bencana Mingguan',
    geographicScope: 'kabupaten',
    kabupaten: String(attributes.kabupaten || '').trim() || null,
    kategori: String(attributes.kategori_bencana || '').trim() || null,
    jumlahKejadian: eventCount,
    dateTime,
    tahun: toFiniteNumber(attributes.tahun),
    bulan: toFiniteNumber(attributes.bulan),
    minggu: toFiniteNumber(attributes.minggu),
    dampak: impacts,
  };
  return record.kategori || record.kabupaten || eventCount != null ? record : null;
}

function normalizeRasterSample(data, layer) {
  const raw = data?.value ?? data?.properties?.value ?? null;
  const numeric = toFiniteNumber(raw);
  if (numeric == null) return null;
  return {
    id: layer.id,
    label: layer.label,
    source: 'BNPB InaRISK',
    service: layer.service,
    rawValue: numeric,
    rawValueRange: '0–1 (nilai raster mentah; bukan kelas risiko)',
    resolutionMeters: layer.resolutionM ?? null,
    sampledAt: new Date().toISOString(),
    interpretation: 'unclassified_raw_raster_value',
  };
}

async function sampleHazardLayer(lat, lon, layer) {
  const url = `${ARCGIS_ROOT}/${layer.service}/ImageServer/identify`;
  const form = new URLSearchParams({
    geometry: JSON.stringify({
      x: lon,
      y: lat,
      spatialReference: { wkid: 4326 },
    }),
    geometryType: 'esriGeometryPoint',
    sr: '4326',
    returnGeometry: 'false',
    returnCatalogItems: 'false',
    f: 'json',
  });
  const data = await fetchJson(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
  });
  return normalizeRasterSample(data, layer);
}

async function getDistrictReports(lat, lon) {
  const form = new URLSearchParams({
    where: '1=1',
    geometry: JSON.stringify({
      x: lon,
      y: lat,
      spatialReference: { wkid: 4326 },
    }),
    geometryType: 'esriGeometryPoint',
    inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    outFields: [
      'dt', 'kabupaten', 'kategori_bencana', 'jumlah_kejadian',
      'meninggal', 'hilang', 'luka_sakit', 'mengungsi',
      'rumah_rusak_berat', 'rumah_rusak_sedang', 'rumah_rusak_ringan',
      'rumah_terendam', 'tahun', 'bulan', 'minggu',
    ].join(','),
    returnGeometry: 'false',
    orderByFields: 'dt DESC',
    resultRecordCount: String(MAX_DIBI_RECORDS),
    f: 'json',
  });
  const data = await fetchJson(DIBI_WEEKLY_LAYER, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
  });
  const records = (Array.isArray(data?.features) ? data.features : [])
    .map(normalizeDibiRecord)
    .filter(Boolean);
  return {
    source: 'BNPB - Kejadian Bencana Mingguan',
    geographicScope: 'kabupaten yang memuat titik koordinat',
    note: 'Data ini merupakan laporan mingguan tingkat kabupaten, bukan titik kejadian presisi dan bukan histori lengkap semua tahun.',
    recordCount: records.length,
    records,
  };
}


function normalizeHistoricalDibiAttributes(attributes) {
  if (!attributes || typeof attributes !== 'object') return null;
  const metricFields = ['Total_basa', 'Total_ba_1', 'Total_keri'];
  const rawMetrics = {};
  for (const field of metricFields) {
    const value = toFiniteNumber(attributes[field]);
    if (value != null) rawMetrics[field] = value;
  }
  if (!Object.keys(rawMetrics).length) return null;

  return {
    source: 'BNPB InaRISK - DIBI Hidrometeorologi 2015–2024',
    period: '2015–2024',
    geographicScope: 'agregat poligon kabupaten/kota yang memuat titik survei',
    administrativeArea: {
      province: String(attributes.NAMA_PROP || attributes.PROVINSI || '').trim() || null,
      district: String(attributes.NAMA_KAB || attributes.KABKOTA || attributes.kabupaten || '').trim() || null,
    },
    metrics: rawMetrics,
    metricFieldNames: Object.keys(rawMetrics),
    interpretation: 'raw_dataset_metrics',
    note: 'Nama kolom asli dipertahankan. Jangan mengubahnya menjadi jumlah kejadian per jenis sebelum definisi setiap kolom diverifikasi dari metadata BNPB.',
  };
}

async function getHistoricalDibiRegionalSummary(lat, lon) {
  const form = new URLSearchParams({
    where: '1=1',
    geometry: JSON.stringify({
      x: lon,
      y: lat,
      spatialReference: { wkid: 4326 },
    }),
    geometryType: 'esriGeometryPoint',
    inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    outFields: 'NAMA_PROP,NAMA_KAB,PROVINSI,KABKOTA,id_kab_bps,kabupaten,Total_basa,Total_ba_1,Total_keri',
    returnGeometry: 'false',
    resultRecordCount: '1',
    f: 'json',
  });
  const data = await fetchJson(DIBI_HISTORICAL_LAYER, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
  });
  return normalizeHistoricalDibiAttributes(data?.features?.[0]?.attributes);
}

async function getRecentBmkgEarthquakes(lat, lon, radiusKm) {
  const responses = await Promise.allSettled(
    BMKG_FEEDS.map((feed) => fetchJson(feed.url)),
  );
  const availableFeeds = [];
  const deduped = new Map();
  let inspectedRecords = 0;

  responses.forEach((response, index) => {
    if (response.status !== 'fulfilled') return;
    const feed = BMKG_FEEDS[index];
    const events = feedEvents(response.value);
    inspectedRecords += events.length;
    availableFeeds.push({ id: feed.key, description: feed.description, recordsReceived: events.length });
    for (const event of events) {
      const normalized = normalizeBmkgEvent(event, feed.key, { lat, lon }, radiusKm);
      if (!normalized) continue;
      const key = [normalized.dateTime, normalized.latitude, normalized.longitude, normalized.magnitude].join('|');
      if (!deduped.has(key)) deduped.set(key, normalized);
    }
  });

  const events = [...deduped.values()].sort((a, b) => {
    return String(b.dateTime || '').localeCompare(String(a.dateTime || ''));
  });
  if (!availableFeeds.length) return null;

  return {
    source: 'BMKG Data Terbuka',
    radiusKm,
    geographicScope: 'radius koordinat episenter terhadap titik survei',
    inspectedFeedRecords: inspectedRecords,
    feeds: availableFeeds,
    matchingEvents: events.length,
    events,
    limitation: 'Feed berisi daftar gempa terbaru/dirasakan yang dibatasi BMKG; hasil kosong bukan bukti bahwa tidak pernah ada gempa di wilayah ini.',
  };
}

function cacheKey(lat, lon, radiusKm) {
  return `${lat.toFixed(4)}:${lon.toFixed(4)}:${radiusKm}`;
}

async function getDisasterIntelligence({ lat, lon, radiusKm = 25 } = {}) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    throw Object.assign(new Error('Koordinat latitude/longitude tidak valid.'), { status: 400 });
  }
  if (!Number.isFinite(radiusKm) || radiusKm < 1 || radiusKm > 100) {
    throw Object.assign(new Error('Radius harus antara 1 dan 100 km.'), { status: 400 });
  }

  const key = cacheKey(lat, lon, radiusKm);
  const cached = CACHE.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return { ...cached.value, cache: true };
  }
  if (cached) CACHE.delete(key);

  const [rasterResults, historicalDibiResult, districtResult, earthquakeResult] = await Promise.all([
    Promise.allSettled(HAZARD_LAYERS.map((layer) => sampleHazardLayer(lat, lon, layer))),
    getHistoricalDibiRegionalSummary(lat, lon).then((value) => ({ status: 'fulfilled', value })).catch((reason) => ({ status: 'rejected', reason })),
    getDistrictReports(lat, lon).then((value) => ({ status: 'fulfilled', value })).catch((reason) => ({ status: 'rejected', reason })),
    getRecentBmkgEarthquakes(lat, lon, radiusKm).then((value) => ({ status: 'fulfilled', value })).catch((reason) => ({ status: 'rejected', reason })),
  ]);

  const hazardIndexes = rasterResults
    .filter((result) => result.status === 'fulfilled' && result.value)
    .map((result) => result.value);
  const dibiHistoricalAggregate = historicalDibiResult.status === 'fulfilled'
    ? historicalDibiResult.value
    : null;
  const regionalHistory = districtResult.status === 'fulfilled' && districtResult.value?.recordCount
    ? districtResult.value
    : null;
  const recentEarthquakes = earthquakeResult.status === 'fulfilled'
    ? earthquakeResult.value
    : null;
  const sourceDiagnostics = [
    ...HAZARD_LAYERS.map((layer, index) => ({
      source: layer.service,
      status: rasterResults[index].status === 'fulfilled' && rasterResults[index].value ? 'available' : 'unavailable',
    })),
    { source: 'BNPB InaRISK - DIBI Hidrometeorologi 2015-2024', status: dibiHistoricalAggregate ? 'available' : 'unavailable' },
    { source: 'BNPB - Kejadian Bencana Mingguan', status: regionalHistory ? 'available' : 'unavailable' },
    { source: 'BMKG Data Terbuka', status: recentEarthquakes ? 'available' : 'unavailable' },
  ];

  if (!hazardIndexes.length && !dibiHistoricalAggregate && !regionalHistory && !recentEarthquakes) {
    throw Object.assign(new Error('Sumber data kebencanaan tidak dapat diakses untuk saat ini.'), {
      status: 503,
      sourceDiagnostics,
    });
  }

  const result = {
    location: { lat, lon },
    radiusKm,
    generatedAt: new Date().toISOString(),
    hazardIndexes,
    dibiHistoricalAggregate,
    regionalHistory,
    recentEarthquakes,
    sourceDiagnostics,
    attribution: [
      'BNPB InaRISK / GIS BNPB',
      'BNPB Kejadian Bencana Mingguan',
      'BMKG Data Terbuka',
    ],
    cache: false,
  };
  CACHE.set(key, { value: result, expiresAt: Date.now() + CACHE_TTL_MS });
  while (CACHE.size > 250) CACHE.delete(CACHE.keys().next().value);
  return result;
}

module.exports = {
  getDisasterIntelligence,
  haversineKm,
  parseBmkgCoordinates,
  normalizeBmkgEvent,
  normalizeDibiRecord,
  normalizeRasterSample,
  normalizeHistoricalDibiAttributes,
  feedEvents,
};
