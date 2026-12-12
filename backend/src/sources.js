const SunCalc = require('suncalc');

async function getJson(url, ms = 8000) {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), ms);
  try {
    const r = await fetch(url, { signal: c.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status} dari ${new URL(url).host}`);
    return await r.json();
  } finally {
    clearTimeout(t);
  }
}

const toRad = (d) => (d * Math.PI) / 180;
const toDeg = (r) => (r * 180) / Math.PI;

function offsetPoint(lat, lon, meters, bearingDeg) {
  const b = toRad(bearingDeg);
  const dLat = (meters * Math.cos(b)) / 111320;
  const dLon = (meters * Math.sin(b)) / (111320 * Math.cos(toRad(lat)));
  return [lat + dLat, lon + dLon];
}

/**
 * Topografi dari DEM (Open-Meteo Elevation, resolusi ~90 m).
 * Sampel titik pusat + 2 cincin (100 m dan 300 m) x 8 arah.
 * Catatan: resolusi DEM kasar, jadi hasil ini indikasi, bukan hasil survei.
 */
async function getTerrain(lat, lon) {
  const pts = [[lat, lon]];
  const ring100 = [];
  const ring300 = [];
  for (let b = 0; b < 360; b += 45) {
    ring100.push(offsetPoint(lat, lon, 100, b));
    ring300.push(offsetPoint(lat, lon, 300, b));
  }
  const all = pts.concat(ring100, ring300);
  const lats = all.map((p) => p[0].toFixed(6)).join(',');
  const lons = all.map((p) => p[1].toFixed(6)).join(',');
  const j = await getJson(
    `https://api.open-meteo.com/v1/elevation?latitude=${lats}&longitude=${lons}`
  );
  const el = j.elevation;
  if (!Array.isArray(el) || el.length !== all.length) {
    throw new Error('Data elevasi tidak lengkap');
  }
  return analyzeTerrain(el);
}

// Dipisah supaya bisa diuji tanpa jaringan.
function analyzeTerrain(el) {
  const center = el[0];
  const r100 = el.slice(1, 9);
  const r300 = el.slice(9, 17);
  const ring = r100.concat(r300);
  const mean = ring.reduce((a, b) => a + b, 0) / ring.length;
  const maxSlope100 = Math.max(...r100.map((z) => toDeg(Math.atan(Math.abs(z - center) / 100))));
  const maxSlope300 = Math.max(...r300.map((z) => toDeg(Math.atan(Math.abs(z - center) / 300))));
  const maxSlope = Math.max(maxSlope100, maxSlope300);
  const relief300 = Math.max(...r300, center) - Math.min(...r300, center);
  const higherNeighbors = ring.filter((z) => z > center + 2).length;
  return {
    elevation: center,
    ringMean: mean,
    maxSlope,
    relief300,
    // Cekungan: lebih rendah dari rata-rata sekitar dan mayoritas tetangga lebih tinggi.
    basin: center < mean - 2 && higherNeighbors >= 10,
    // Tepi lereng curam: ada tetangga 100 m yang jauh lebih rendah.
    cliffEdge: r100.some((z) => center - z > 12),
  };
}

/**
 * Iklim 12 bulan terakhir dari Open-Meteo Archive (reanalysis).
 */
async function getClimate(lat, lon) {
  const end = new Date(Date.now() - 7 * 86400000);
  const start = new Date(end.getTime() - 365 * 86400000);
  const f = (d) => d.toISOString().slice(0, 10);
  const j = await getJson(
    `https://archive-api.open-meteo.com/v1/archive?latitude=${lat}&longitude=${lon}` +
      `&start_date=${f(start)}&end_date=${f(end)}` +
      `&daily=precipitation_sum,relative_humidity_2m_mean&timezone=auto`,
    12000
  );
  const p = (j.daily?.precipitation_sum || []).filter((v) => v != null);
  const h = (j.daily?.relative_humidity_2m_mean || []).filter((v) => v != null);
  if (!p.length) throw new Error('Data iklim kosong');
  return {
    annualPrecip: p.reduce((a, b) => a + b, 0),
    maxDailyPrecip: Math.max(...p),
    rainyDays: p.filter((v) => v >= 1).length,
    avgRH: h.length ? h.reduce((a, b) => a + b, 0) / h.length : null,
  };
}

const angDiff = (a, b) => {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
};

/**
 * Posisi matahari sore (15:00 dan 16:30 waktu lokal) hari ini.
 * facing = arah hadap fasad/jendela utama dalam derajat kompas (0 = utara), opsional.
 */
function getSun(lat, lon, facing, tzOffsetHours = 7, now = new Date()) {
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  const d = now.getUTCDate();
  const at = (h, min) => new Date(Date.UTC(y, m, d, h - tzOffsetHours, min));
  const pos = (date) => {
    const p = SunCalc.getPosition(date, lat, lon);
    // SunCalc: azimut dari selatan, positif ke barat -> konversi ke kompas dari utara.
    return { bearing: (toDeg(p.azimuth) + 180 + 360) % 360, altitude: toDeg(p.altitude) };
  };
  const s1 = pos(at(15, 0));
  const s2 = pos(at(16, 30));
  const times = SunCalc.getTimes(at(12, 0), lat, lon);
  const sunsetBearing = pos(times.sunset).bearing;
  let hotAfternoon = null;
  if (typeof facing === 'number') {
    hotAfternoon = [s1, s2].some((s) => s.altitude > 5 && angDiff(facing, s.bearing) < 70);
  }
  return {
    afternoonBearing: Math.round(s1.bearing),
    afternoonAltitude: Math.round(s1.altitude),
    sunsetBearing: Math.round(sunsetBearing),
    facing: typeof facing === 'number' ? facing : null,
    hotAfternoon,
  };
}

module.exports = { getTerrain, analyzeTerrain, getClimate, getSun, angDiff };
