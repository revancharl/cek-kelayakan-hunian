// Tabel berikut adalah placeholder kasar, bukan harga resmi atau RAB.
// Gunakan HSPK/SSH daerah atau survei harga tukang/toko setempat sebelum dipakai.
// Jenis baru yang belum mempunyai acuan harga akan ditandai, bukan diberi angka rekaan.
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
  const unpriced = [];
  let min = 0;
  let max = 0;
  for (const finding of findings) {
    if (finding.jenis === 'tidak_ada_masalah') continue;
    if (typeof finding.keyakinan === 'number' && finding.keyakinan < 0.4) continue;
    const price = HARGA[finding.jenis];
    if (!price) {
      unpriced.push({ jenis: finding.jenis, kategori: finding.kategori });
      continue;
    }
    const factor = FAKTOR[finding.keparahan] ?? 1;
    const volume = price.satuan === 'm2' && Number.isFinite(finding.estimasi_luas_m2) && finding.estimasi_luas_m2 > 0
      ? Math.min(finding.estimasi_luas_m2, 200)
      : price.volDefault;
    const low = Math.round(price.min * volume * factor);
    const high = Math.round(price.max * volume * factor);
    min += low;
    max += high;
    items.push({ jenis: finding.jenis, item: price.item, volume, satuan: price.satuan, min: low, max: high });
  }
  if (!items.length && !unpriced.length) return null;
  return {
    items,
    total_min: items.length ? min : null,
    total_max: items.length ? max : null,
    unpriced,
    catatan: unpriced.length
      ? 'Sebagian temuan belum memiliki acuan harga. Angka yang tersedia hanyalah placeholder kasar, bukan harga resmi atau RAB; minta penawaran setempat.'
      : 'Angka merupakan placeholder kasar, bukan harga resmi atau RAB. Minta penawaran tukang/kontraktor setempat.',
  };
}

module.exports = { estimateCost, HARGA };
