// Mapping jenis temuan foto -> kriteria yang terpengaruh.
const JENIS_KE_KRITERIA = {
  jamur_lembap: 'iklim',
  rembes_rembesan: 'iklim',
  retak_rambut: 'tanah_air',
  retak_struktural: 'tanah_air',
  tanah_retak_urukan: 'tanah_air',
  tanah_amblas: 'tanah_air',
  air_keruh: 'tanah_air',
  air_berwarna: 'tanah_air',
  selokan_tersumbat: 'bencana',
  genangan: 'bencana',
};

const BOBOT = { topografi: 25, bencana: 30, iklim: 20, tanah_air: 15, tata_ruang: 10 };
const LABEL = {
  topografi: 'Topografi & ketinggian',
  bencana: 'Kerawanan bencana',
  iklim: 'Iklim mikro',
  tanah_air: 'Kualitas tanah & air',
  tata_ruang: 'Tata ruang sekitar',
};
const PENALTI_KEPARAHAN = { ringan: 8, sedang: 18, berat: 30 };
const BATAS_RISIKO_TINGGI = 55;
const BATAS_TANPA_VERIFIKASI = 79; // maksimal skor bila data bencana resmi belum ada
const BATAS_CAKUPAN = 0.5; // minimal 50% bobot penilaian harus punya data

const clamp = (v) => Math.max(0, Math.min(100, Math.round(v)));

function verdict(skor) {
  if (skor >= 80) return { label: 'Layak', tingkat: 'baik' };
  if (skor >= 60) return { label: 'Cukup layak, perlu perhatian', tingkat: 'cukup' };
  if (skor >= 40) return { label: 'Berisiko', tingkat: 'berisiko' };
  return { label: 'Tidak disarankan tanpa kajian lanjut', tingkat: 'bahaya' };
}

function penaltiFoto(findings, kriteria) {
  let p = 0;
  const warnings = [];
  for (const f of findings) {
    if (JENIS_KE_KRITERIA[f.jenis] !== kriteria) continue;
    if (typeof f.keyakinan === 'number' && f.keyakinan < 0.4) continue;
    p += PENALTI_KEPARAHAN[f.keparahan] ?? 0;
    warnings.push(`Foto: ${f.jenis.replace(/_/g, ' ')} (${f.keparahan}). ${f.saran || ''}`.trim());
  }
  return { p, warnings };
}

function scoreTopografi(t) {
  if (!t) return null;
  let s = 100;
  const notes = [`Elevasi ±${Math.round(t.elevation)} m, lereng maks ±${t.maxSlope.toFixed(1)}°`];
  const warnings = [];
  if (t.basin) {
    s -= 30;
    warnings.push('Lokasi berada di cekungan dibanding sekitarnya, air cenderung menggenang.');
  }
  if (t.elevation < 5) {
    s -= 25;
    warnings.push('Elevasi sangat rendah (<5 m), rentan genangan dan rob jika dekat pesisir.');
  } else if (t.elevation < 15) {
    s -= 10;
  }
  if (t.maxSlope >= 20) {
    s -= 30;
    warnings.push('Lereng sekitar sangat curam, perlu kajian kestabilan lereng.');
  } else if (t.maxSlope >= 10) {
    s -= 15;
  } else if (t.maxSlope >= 5) {
    s -= 5;
  }
  if (t.cliffEdge) {
    s -= 15;
    warnings.push('Ada penurunan tajam di dekat lokasi (indikasi tepi tebing/lereng).');
  }
  return { score: clamp(s), notes, warnings, sumber: 'DEM Open-Meteo (~90 m), indikasi' };
}

function riskFromPoints(pts) {
  return pts >= 4 ? 'tinggi' : pts >= 2 ? 'sedang' : 'rendah';
}
const PENALTI_LEVEL = { rendah: 0, sedang: 15, tinggi: 35 };

function scoreBencana(t, c, h, findings) {
  if (!t && !h) return null;
  const notes = [];
  const warnings = [];
  let banjir;
  let longsor;
  let gempa = null;
  let sumber;

  if (h) {
    banjir = h.flood;
    longsor = h.landslide;
    gempa = h.earthquake;
    sumber = h.sumber;
  }
  if (!banjir && t) {
    let pts = 0;
    if (t.elevation < 10) pts += 2;
    else if (t.elevation < 25) pts += 1;
    if (t.basin) pts += 1;
    if (t.relief300 < 6) pts += 1;
    if (c && c.maxDailyPrecip > 100) pts += 1;
    banjir = riskFromPoints(pts);
    sumber = 'perkiraan topografi + hujan';
  }
  if (!longsor && t) {
    let pts = 0;
    if (t.maxSlope >= 15) pts += 2;
    else if (t.maxSlope >= 8) pts += 1;
    if (t.relief300 >= 60) pts += 1;
    if (c && c.annualPrecip > 3000) pts += 1;
    longsor = riskFromPoints(pts);
    sumber = sumber || 'perkiraan topografi + hujan';
  }

  let s = 100;
  for (const [nama, lv] of [['banjir', banjir], ['longsor', longsor], ['gempa', gempa]]) {
    if (!lv) continue;
    notes.push(`Risiko ${nama}: ${lv}`);
    s -= PENALTI_LEVEL[lv];
    if (lv === 'tinggi') warnings.push(`Risiko ${nama} tinggi di lokasi ini.`);
  }
  if (!gempa) notes.push('Risiko gempa belum tersedia (butuh sumber resmi BMKG/PVMBG).');

  const foto = penaltiFoto(findings, 'bencana');
  s -= foto.p;
  warnings.push(...foto.warnings);

  return {
    score: clamp(s),
    notes,
    warnings,
    sumber,
    terverifikasi: !!h,
    detail: { banjir, longsor, gempa },
  };
}

function scoreIklim(c, sun, findings) {
  if (!c && !sun) return null;
  let s = 100;
  const notes = [];
  const warnings = [];
  if (c) {
    if (c.avgRH != null) {
      notes.push(`Kelembapan rata-rata ±${c.avgRH.toFixed(0)}%, hujan ${c.rainyDays} hari/tahun`);
      if (c.avgRH >= 85) {
        s -= 20;
        warnings.push('Kelembapan sangat tinggi, risiko dinding lembap dan jamur besar.');
      } else if (c.avgRH >= 80) {
        s -= 10;
      }
    }
    if (c.rainyDays >= 220) s -= 10;
  }
  if (sun) {
    notes.push(`Matahari sore (15:00) dari arah ±${sun.afternoonBearing}° kompas`);
    if (sun.hotAfternoon === true) {
      s -= 20;
      warnings.push('Fasad utama menghadap arah matahari sore, ruangan berpotensi panas.');
    } else if (sun.hotAfternoon === null) {
      notes.push('Isi arah hadap rumah untuk menilai paparan matahari sore.');
    }
  }
  const foto = penaltiFoto(findings, 'iklim');
  s -= foto.p;
  warnings.push(...foto.warnings);
  return { score: clamp(s), notes, warnings, sumber: 'Open-Meteo + hitungan posisi matahari' };
}

function scoreTanahAir(findings) {
  const relevan = findings.filter((f) => ['tembok', 'tanah', 'air'].includes(f.kategori));
  if (!relevan.length) return null; // belum ada foto: jangan mengarang nilai
  let s = 100;
  const foto = penaltiFoto(findings, 'tanah_air');
  s -= foto.p;
  return {
    score: clamp(s),
    notes: [`Berdasarkan ${relevan.length} temuan foto (indikasi visual, bukan uji lab)`],
    warnings: foto.warnings,
    sumber: 'Analisis foto Gemini',
  };
}

function scoreTataRuang(tr) {
  // Belum tersambung ke GISTARU/RDTR. Kontrak: { zona: 'permukiman'|'hijau'|'industri'|'lainnya' }
  if (!tr) return null;
  const peta = { permukiman: 100, lainnya: 60, industri: 40, hijau: 20 };
  const s = peta[tr.zona];
  if (s == null) return null;
  const warnings = [];
  if (tr.zona === 'hijau') warnings.push('Lokasi masuk zona hijau/lindung, kemungkinan tidak boleh dibangun hunian.');
  if (tr.zona === 'industri') warnings.push('Lokasi dekat/masuk zona industri, perhatikan kebisingan dan polusi.');
  return { score: s, notes: [`Zona: ${tr.zona}`], warnings, sumber: 'Tata ruang' };
}

/**
 * Skor total = rata-rata berbobot dari kriteria yang DATANYA ADA.
 * Kriteria tanpa data tidak dianggap nol atau 100; cakupan dilaporkan terpisah.
 */
function computeAssessment({ terrain, climate, sun, hazards, tataRuang, findings = [] }) {
  const kriteria = {
    topografi: scoreTopografi(terrain),
    bencana: scoreBencana(terrain, climate, hazards, findings),
    iklim: scoreIklim(climate, sun, findings),
    tanah_air: scoreTanahAir(findings),
    tata_ruang: scoreTataRuang(tataRuang),
  };
  let bobotAda = 0;
  let total = 0;
  const detail = [];
  for (const id of Object.keys(BOBOT)) {
    const k = kriteria[id];
    detail.push({
      id,
      label: LABEL[id],
      bobot: BOBOT[id],
      tersedia: !!k,
      skor: k ? k.score : null,
      catatan: k ? k.notes : ['Data belum tersedia'],
      warning: k ? k.warnings : [],
      sumber: k ? k.sumber : null,
      terverifikasi: k && k.terverifikasi === true,
    });
    if (k) {
      bobotAda += BOBOT[id];
      total += k.score * BOBOT[id];
    }
  }
  if (!bobotAda) return null;
  let skor = clamp(total / bobotAda);
  const warnings = detail.flatMap((d) => d.warning);
  // Rata-rata berbobot bisa mengencerkan risiko fatal. Jika ada bencana berisiko
  // tinggi, skor dibatasi agar tidak pernah tampil sebagai "cukup layak/layak".
  const bencana = kriteria.bencana;
  const adaTinggi = bencana && Object.values(bencana.detail || {}).includes('tinggi');
  if (adaTinggi && skor > BATAS_RISIKO_TINGGI) {
    skor = BATAS_RISIKO_TINGGI;
    warnings.push('Skor dibatasi karena ada risiko bencana tingkat tinggi di lokasi ini.');
  }
  const kurang = detail.filter((d) => !d.tersedia).map((d) => d.label);
  // Tanpa data bencana resmi, risiko banjir/longsor hanya perkiraan dari DEM kasar.
  // Jangan beri vonis "Layak" (>=80) atas dasar perkiraan saja.
  const bencanaTerverifikasi = !!(bencana && bencana.terverifikasi);
  if (!bencanaTerverifikasi && skor > BATAS_TANPA_VERIFIKASI) {
    skor = BATAS_TANPA_VERIFIKASI;
    warnings.push(
      'Data bencana resmi belum tersambung, jadi skor dibatasi maksimal 79 dan belum bisa disebut "Layak".'
    );
  }

  // Jangan pernah memberi vonis "layak" bila datanya terlalu sedikit.
  const cakupan = bobotAda / 100;
  const vonis =
    cakupan < BATAS_CAKUPAN
      ? { label: 'Data belum cukup untuk menilai kelayakan', tingkat: 'tidak_cukup' }
      : verdict(skor);
  return {
    skor,
    ...vonis,
    cakupan,
    catatan_cakupan: kurang.length
      ? `Skor dihitung dari ${Math.round(bobotAda)}% bobot penilaian. Belum ada data: ${kurang.join(', ')}.`
      : null,
    kriteria: detail,
    warnings,
  };
}

module.exports = { computeAssessment, BOBOT, JENIS_KE_KRITERIA, verdict };
