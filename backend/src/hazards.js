/**
 * Adaptor data bencana resmi (InaRISK/BNPB, PVMBG/Badan Geologi, BMKG).
 *
 * PENTING: belum ada endpoint yang dipastikan di sini. Cek dulu ketersediaan dan
 * syarat pemakaian layanan peta/API yang ingin dipakai, lalu isi HAZARD_API_URL
 * (proxy/adaptor milikmu) dan sesuaikan fungsi parse di bawah.
 *
 * Kontrak yang diharapkan dari HAZARD_API_URL:
 *   GET {HAZARD_API_URL}?lat=..&lon=..
 *   -> { "flood": "rendah|sedang|tinggi", "landslide": "...", "earthquake": "...", "sumber": "InaRISK" }
 *
 * Kalau tidak diset atau gagal, mengembalikan null dan skor memakai perkiraan
 * dari topografi + iklim (dilabeli "perkiraan" di hasil).
 */
const LEVELS = new Set(['rendah', 'sedang', 'tinggi']);

async function getHazards(lat, lon) {
  const base = process.env.HAZARD_API_URL;
  if (!base) return null;
  try {
    const c = new AbortController();
    const t = setTimeout(() => c.abort(), 8000);
    const r = await fetch(`${base}?lat=${lat}&lon=${lon}`, { signal: c.signal });
    clearTimeout(t);
    if (!r.ok) return null;
    const j = await r.json();
    const pick = (v) => (LEVELS.has(v) ? v : null);
    const out = {
      flood: pick(j.flood),
      landslide: pick(j.landslide),
      earthquake: pick(j.earthquake),
      sumber: typeof j.sumber === 'string' ? j.sumber : 'API bencana',
    };
    return out.flood || out.landslide || out.earthquake ? out : null;
  } catch {
    return null;
  }
}

module.exports = { getHazards };
