// Mapping temuan visual ke kriteria lokasi/hunian yang terdampak.
const JENIS_KE_KRITERIA = {
  // Dinding, lantai, pondasi, tanah, dan air.
  jamur_lembap: 'iklim',
  rembes_rembesan: 'iklim',
  retak_rambut: 'tanah_air',
  retak_struktural: 'tanah_air',
  lantai_retak: 'tanah_air',
  lantai_ambles: 'tanah_air',
  lantai_terangkat: 'tanah_air',
  pondasi_retak: 'tanah_air',
  pondasi_ambles: 'tanah_air',
  pondasi_terekspos: 'tanah_air',
  tanah_retak_urukan: 'tanah_air',
  tanah_amblas: 'tanah_air',
  erosi_tanah: 'bencana',
  air_keruh: 'tanah_air',
  air_berwarna: 'tanah_air',
  endapan_air: 'tanah_air',
  partikel_air: 'tanah_air',
  lapisan_permukaan_air: 'tanah_air',
  // Atap dan plafon: kebocoran, pelapukan, dan kelembapan.
  atap_bocor: 'iklim',
  genteng_rusak: 'iklim',
  rangka_atap_rusak: 'iklim',
  plafon_bercak_air: 'iklim',
  plafon_jamur: 'iklim',
  plafon_melendut: 'iklim',
  plafon_rusak: 'iklim',
  // Drainase dan genangan.
  selokan_tersumbat: 'bencana',
  saluran_rusak: 'bencana',
  genangan: 'bencana',
};

const BOBOT = { topografi: 25, bencana: 30, iklim: 20, tanah_air: 15, tata_ruang: 10 };
const LABEL = {
  topografi: 'Topografi & ketinggian',
  bencana: 'Kerawanan bencana',
  iklim: 'Iklim mikro',
  tanah_air: 'Kondisi tanah, bangunan & air',
  tata_ruang: 'Tata ruang sekitar',
};
const PENALTI_KEPARAHAN = { ringan: 8, sedang: 18, berat: 30 };
const BATAS_RISIKO_TINGGI = 55;
const BATAS_TANPA_VERIFIKASI = 79;
const BATAS_CAKUPAN = 0.5;

const clamp = (v) => Math.max(0, Math.min(100, Math.round(v)));

function verdict(skor) {
  if (skor >= 80) return { label: 'Layak', tingkat: 'baik' };
  if (skor >= 60) return { label: 'Cukup layak, perlu perhatian', tingkat: 'cukup' };
  if (skor >= 40) return { label: 'Berisiko', tingkat: 'berisiko' };
  return { label: 'Tidak disarankan tanpa kajian lanjut', tingkat: 'bahaya' };
}

function penaltiFoto(findings, kriteria) {
  let penalty = 0;
  const warnings = [];
  for (const finding of findings) {
    if (JENIS_KE_KRITERIA[finding.jenis] !== kriteria) continue;
    if (typeof finding.keyakinan === 'number' && finding.keyakinan < 0.4) continue;
    penalty += PENALTI_KEPARAHAN[finding.keparahan] ?? 0;
    warnings.push(
      `Foto: ${finding.jenis.replace(/_/g, ' ')} (${finding.keparahan}). ${finding.saran || ''}`.trim(),
    );
  }
  return { p: penalty, warnings };
}

function scoreTopografi(terrain) {
  if (!terrain) return null;
  let score = 100;
  const notes = [`Elevasi ±${Math.round(terrain.elevation)} m, lereng maks ±${terrain.maxSlope.toFixed(1)}°`];
  const warnings = [];
  if (terrain.basin) {
    score -= 30;
    warnings.push('Lokasi berada di cekungan dibanding sekitarnya; air berpotensi menggenang.');
  }
  if (terrain.elevation < 5) {
    score -= 25;
    warnings.push('Elevasi sangat rendah (<5 m); perlu memeriksa potensi genangan/rob setempat.');
  } else if (terrain.elevation < 15) {
    score -= 10;
  }
  if (terrain.maxSlope >= 20) {
    score -= 30;
    warnings.push('Lereng sekitar sangat curam; perlu kajian kestabilan lereng.');
  } else if (terrain.maxSlope >= 10) {
    score -= 15;
  } else if (terrain.maxSlope >= 5) {
    score -= 5;
  }
  if (terrain.cliffEdge) {
    score -= 15;
    warnings.push('Ada perubahan elevasi tajam pada sampel sekitar; perlu inspeksi lapangan.');
  }
  return { score: clamp(score), notes, warnings, sumber: 'DEM Open-Meteo (~90 m), indikasi topografi' };
}

function riskFromPoints(points) {
  return points >= 4 ? 'tinggi' : points >= 2 ? 'sedang' : 'rendah';
}
const PENALTI_LEVEL = { rendah: 0, sedang: 15, tinggi: 35 };

function scoreBencana(terrain, climate, hazards, findings) {
  if (!terrain && !hazards) return null;
  const notes = [];
  const warnings = [];
  let flood = hazards?.flood || null;
  let landslide = hazards?.landslide || null;
  let earthquake = hazards?.earthquake || null;
  let source = hazards?.sumber || null;
  let estimatedAny = false;

  if (!flood && terrain) {
    let points = 0;
    if (terrain.elevation < 10) points += 2;
    else if (terrain.elevation < 25) points += 1;
    if (terrain.basin) points += 1;
    if (terrain.relief300 < 6) points += 1;
    if (climate && climate.maxDailyPrecip > 100) points += 1;
    flood = riskFromPoints(points);
    estimatedAny = true;
  }
  if (!landslide && terrain) {
    let points = 0;
    if (terrain.maxSlope >= 15) points += 2;
    else if (terrain.maxSlope >= 8) points += 1;
    if (terrain.relief300 >= 60) points += 1;
    if (climate && climate.annualPrecip > 3000) points += 1;
    landslide = riskFromPoints(points);
    estimatedAny = true;
  }

  let score = 100;
  for (const [name, level] of [['banjir', flood], ['longsor', landslide], ['gempa', earthquake]]) {
    if (!level) {
      notes.push(`Data risiko ${name} belum tersedia.`);
      continue;
    }
    notes.push(`Risiko ${name}: ${level}`);
    score -= PENALTI_LEVEL[level];
    if (level === 'tinggi') warnings.push(`Indikasi risiko ${name} tinggi; perlu verifikasi dengan sumber resmi dan kondisi lapangan.`);
  }

  const photo = penaltiFoto(findings, 'bencana');
  score -= photo.p;
  warnings.push(...photo.warnings);

  const completeOfficialData = Boolean(
    hazards?.flood && hazards?.landslide && hazards?.earthquake,
  );
  if (estimatedAny) {
    source = source
      ? `${source} + estimasi topografi/iklim`
      : 'Estimasi topografi + data hujan Open-Meteo';
    notes.push('Sebagian komponen risiko dihitung sebagai indikasi, bukan data kejadian resmi.');
  }
  if (!completeOfficialData) {
    warnings.push('Data bencana resmi belum lengkap; hasil banjir/longsor/gempa perlu diverifikasi.');
  }

  return {
    score: clamp(score),
    notes,
    warnings,
    sumber: source || 'Estimasi topografi/iklim',
    terverifikasi: completeOfficialData,
    detail: { banjir: flood, longsor: landslide, gempa: earthquake },
  };
}

function scoreIklim(climate, sun, findings) {
  if (!climate && !sun) return null;
  let score = 100;
  const notes = [];
  const warnings = [];
  if (climate) {
    if (climate.avgRH != null) {
      notes.push(`Kelembapan rata-rata ±${climate.avgRH.toFixed(0)}%, hujan ${climate.rainyDays} hari/tahun`);
      if (climate.avgRH >= 85) {
        score -= 20;
        warnings.push('Kelembapan sangat tinggi; risiko lembap dan jamur pada bangunan meningkat.');
      } else if (climate.avgRH >= 80) {
        score -= 10;
        warnings.push('Kelembapan relatif tinggi; periksa ventilasi dan area yang lembap.');
      }
    }
    if (climate.rainyDays >= 220) score -= 10;
  }
  if (sun) {
    notes.push(`Matahari sore (15:00) dari arah ±${sun.afternoonBearing}° kompas`);
    if (sun.hotAfternoon === true) {
      score -= 20;
      warnings.push('Fasad utama terpapar matahari sore; ruangan berpotensi lebih panas.');
    } else if (sun.hotAfternoon === null) {
      notes.push('Isi arah hadap rumah untuk menilai paparan matahari sore.');
    }
  }
  const photo = penaltiFoto(findings, 'iklim');
  score -= photo.p;
  warnings.push(...photo.warnings);
  return { score: clamp(score), notes, warnings, sumber: 'Open-Meteo Archive + hitungan posisi matahari' };
}

function scoreTanahAir(findings) {
  const relevantCategories = ['tembok', 'lantai', 'pondasi', 'tanah', 'air'];
  const relevant = findings.filter((finding) => relevantCategories.includes(finding.kategori));
  if (!relevant.length) return null;
  let score = 100;
  const photo = penaltiFoto(findings, 'tanah_air');
  score -= photo.p;
  return {
    score: clamp(score),
    notes: [`Berdasarkan ${relevant.length} temuan foto dari bagian hunian/tanah/air (indikasi visual)`],
    warnings: photo.warnings,
    sumber: 'Analisis foto Gemini; bukan pemeriksaan struktur atau uji laboratorium',
  };
}

function scoreTataRuang(spatial) {
  if (!spatial) return null;
  const mapping = { permukiman: 100, lainnya: 60, industri: 40, hijau: 20 };
  const score = mapping[spatial.zona];
  if (score == null) return null;
  const warnings = [];
  if (spatial.zona === 'hijau') warnings.push('Lokasi terindikasi masuk zona hijau/lindung; periksa ketentuan RDTR resmi.');
  if (spatial.zona === 'industri') warnings.push('Lokasi terindikasi pada/dekat zona industri; periksa kebisingan dan polusi.');
  return { score, notes: [`Zona: ${spatial.zona}`], warnings, sumber: spatial.sumber || 'Data tata ruang' };
}

function computeAssessment({ terrain, climate, sun, hazards, tataRuang, findings = [] }) {
  const criteria = {
    topografi: scoreTopografi(terrain),
    bencana: scoreBencana(terrain, climate, hazards, findings),
    iklim: scoreIklim(climate, sun, findings),
    tanah_air: scoreTanahAir(findings),
    tata_ruang: scoreTataRuang(tataRuang),
  };
  let availableWeight = 0;
  let weightedTotal = 0;
  const detail = [];
  for (const id of Object.keys(BOBOT)) {
    const criterion = criteria[id];
    detail.push({
      id,
      label: LABEL[id],
      bobot: BOBOT[id],
      tersedia: Boolean(criterion),
      skor: criterion ? criterion.score : null,
      catatan: criterion ? criterion.notes : ['Data belum tersedia'],
      warning: criterion ? criterion.warnings : [],
      sumber: criterion ? criterion.sumber : null,
      terverifikasi: Boolean(criterion?.terverifikasi),
    });
    if (criterion) {
      availableWeight += BOBOT[id];
      weightedTotal += criterion.score * BOBOT[id];
    }
  }
  if (!availableWeight) return null;

  const scoreIndicative = clamp(weightedTotal / availableWeight);
  let score = scoreIndicative;
  let scoreCapNote = null;
  const warnings = detail.flatMap((item) => item.warning);
  const disaster = criteria.bencana;
  const hasHighRisk = disaster && Object.values(disaster.detail || {}).includes('tinggi');
  if (hasHighRisk && score > BATAS_RISIKO_TINGGI) {
    score = BATAS_RISIKO_TINGGI;
    scoreCapNote = 'Skor kelayakan final dibatasi karena terdapat komponen risiko bencana tingkat tinggi.';
    warnings.push(scoreCapNote)
  }

  const missing = detail.filter((item) => !item.tersedia).map((item) => item.label);
  const disasterVerified = Boolean(disaster?.terverifikasi);
  if (!disasterVerified && score > BATAS_TANPA_VERIFIKASI) {
    score = BATAS_TANPA_VERIFIKASI;
    scoreCapNote = 'Skor kelayakan final dibatasi maksimal 79 karena data bencana resmi belum lengkap.';
    warnings.push(scoreCapNote)
  }

  const coverage = availableWeight / 100;
  let judgment = verdict(score);
  if (coverage < BATAS_CAKUPAN) {
    judgment = { label: 'Data belum cukup untuk menilai kelayakan', tingkat: 'tidak_cukup' };
  } else if (!disasterVerified && scoreIndicative > BATAS_TANPA_VERIFIKASI && !hasHighRisk) {
    judgment = { label: 'Skor indikatif tinggi; verifikasi bencana belum lengkap', tingkat: 'belum_terverifikasi' };
  }

  return {
    skor: score,
    skor_indikatif: scoreIndicative,
    catatan_skor: scoreCapNote,
    ...judgment,
    cakupan: coverage,
    catatan_cakupan: missing.length
      ? `Skor dihitung dari ${Math.round(availableWeight)}% bobot penilaian. Belum ada data: ${missing.join(', ')}.`
      : null,
    kriteria: detail,
    warnings,
  };
}

module.exports = { computeAssessment, BOBOT, JENIS_KE_KRITERIA, verdict };
