// Tabel harga acuan (Rupiah). SEMUA ANGKA DI BAWAH ADALAH PLACEHOLDER kasar,
// bukan data harga resmi. Ganti dengan harga satuan daerahmu (HSPK/survei toko/tukang).
// AI hanya memilih item dan volume; angka rupiah selalu berasal dari tabel ini.
const HARGA = {
  retak_rambut: { item: 'Plamir dan cat ulang dinding retak rambut', satuan: 'm2', min: 45000, max: 90000, volDefault: 3 },
  retak_struktural: { item: 'Perbaikan retak struktural (injeksi/perkuatan), perlu insinyur', satuan: 'titik', min: 1500000, max: 6000000, volDefault: 1 },
  jamur_lembap: { item: 'Perbaikan sumber lembap dan cat anti-jamur', satuan: 'm2', min: 80000, max: 200000, volDefault: 5 },
  rembes_rembesan: { item: 'Perbaikan kebocoran/rembesan dinding', satuan: 'm2', min: 150000, max: 400000, volDefault: 3 },
  selokan_tersumbat: { item: 'Pengerukan dan perbaikan selokan', satuan: 'm', min: 30000, max: 120000, volDefault: 10 },
  genangan: { item: 'Perbaikan drainase lokal / peninggian lantai halaman', satuan: 'm2', min: 100000, max: 350000, volDefault: 5 },
  tanah_retak_urukan: { item: 'Pemadatan/perkuatan tanah, wajib survei geoteknik', satuan: 'paket', min: 5000000, max: 30000000, volDefault: 1 },
  tanah_amblas: { item: 'Perbaikan tanah amblas dan pondasi, wajib survei geoteknik', satuan: 'paket', min: 5000000, max: 40000000, volDefault: 1 },
  air_keruh: { item: 'Filter/bak sedimentasi dan uji laboratorium air', satuan: 'paket', min: 1500000, max: 7000000, volDefault: 1 },
  air_berwarna: { item: 'Pengolahan air dan uji laboratorium', satuan: 'paket', min: 1500000, max: 7000000, volDefault: 1 },
};
const FAKTOR = { ringan: 0.6, sedang: 1, berat: 1.5 };

function estimateCost(findings) {
  const items = [];
  let min = 0;
  let max = 0;
  for (const f of findings) {
    const h = HARGA[f.jenis];
    if (!h) continue;
    if (typeof f.keyakinan === 'number' && f.keyakinan < 0.4) continue;
    const faktor = FAKTOR[f.keparahan] ?? 1;
    const vol =
      h.satuan === 'm2' && Number.isFinite(f.estimasi_luas_m2) && f.estimasi_luas_m2 > 0
        ? Math.min(f.estimasi_luas_m2, 200)
        : h.volDefault;
    const lo = Math.round(h.min * vol * faktor);
    const hi = Math.round(h.max * vol * faktor);
    min += lo;
    max += hi;
    items.push({ jenis: f.jenis, item: h.item, volume: vol, satuan: h.satuan, min: lo, max: hi });
  }
  if (!items.length) return null;
  return {
    items,
    total_min: min,
    total_max: max,
    catatan:
      'Estimasi kasar berdasarkan tabel harga acuan, bukan RAB. Minta penawaran tukang/kontraktor setempat.',
  };
}

module.exports = { estimateCost, HARGA };
