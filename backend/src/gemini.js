const JENIS_PER_KATEGORI = {
  tembok: ['retak_rambut', 'retak_struktural', 'jamur_lembap', 'rembes_rembesan', 'tidak_ada_masalah'],
  selokan: ['selokan_tersumbat', 'genangan', 'tidak_ada_masalah'],
  tanah: ['tanah_retak_urukan', 'tanah_amblas', 'genangan', 'tidak_ada_masalah'],
  air: ['air_keruh', 'air_berwarna', 'tidak_ada_masalah'],
};
const KEPARAHAN = ['ringan', 'sedang', 'berat'];
const MIME_OK = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_BYTES = 3 * 1024 * 1024;

function buildPrompt(kategori) {
  const jenis = JENIS_PER_KATEGORI[kategori].join(', ');
  const konteks = {
    tembok: 'foto dinding/tembok bangunan',
    selokan: 'foto selokan/saluran drainase di sekitar rumah',
    tanah: 'foto tanah/halaman/pondasi di sekitar rumah',
    air: 'foto sampel air keran dalam gelas/wadah bening',
  }[kategori];
  return `Kamu asisten pemeriksa awal kondisi hunian di Indonesia. Gambar ini adalah ${konteks}.
Identifikasi hanya masalah yang BENAR-BENAR terlihat di gambar. Jangan menebak hal yang tidak terlihat.
Jenis yang diizinkan: ${jenis}.
Jika tidak ada masalah terlihat, kembalikan satu temuan dengan jenis "tidak_ada_masalah".
Jika foto buram/gelap/bukan objek yang diminta, kembalikan temuan kosong dan jelaskan di "catatan".
Keyakinan (0 sampai 1) harus jujur: turunkan jika gambar kurang jelas.
Untuk "saran", tulis tindakan singkat dalam Bahasa Indonesia; untuk retak struktural, tanah amblas, atau tanah urukan, sarankan pemeriksaan insinyur/ahli geoteknik. Untuk air, ingat bahwa foto tidak bisa menilai bakteri/logam berat, sarankan uji laboratorium.
"estimasi_luas_m2" hanya diisi jika area terdampak bisa diperkirakan dari foto, jika tidak isi null.
Jawab HANYA dengan JSON:
{"temuan":[{"jenis":"...","keparahan":"ringan|sedang|berat","keyakinan":0.0,"saran":"...","estimasi_luas_m2":null}],"catatan":"..."}`;
}

function sanitize(raw, kategori) {
  const allowed = new Set(JENIS_PER_KATEGORI[kategori]);
  const temuan = [];
  for (const t of Array.isArray(raw?.temuan) ? raw.temuan : []) {
    if (!allowed.has(t?.jenis)) continue;
    const keparahan = KEPARAHAN.includes(t.keparahan) ? t.keparahan : 'sedang';
    const keyakinan = Math.max(0, Math.min(1, Number(t.keyakinan)));
    const luas = Number(t.estimasi_luas_m2);
    temuan.push({
      jenis: t.jenis,
      keparahan,
      keyakinan: Number.isFinite(keyakinan) ? keyakinan : 0.5,
      saran: String(t.saran || '').slice(0, 300),
      estimasi_luas_m2: Number.isFinite(luas) && luas > 0 ? luas : null,
      kategori,
    });
  }
  return { temuan, catatan: String(raw?.catatan || '').slice(0, 300) };
}

async function analyzePhoto({ imageBase64, mimeType, kategori }) {
  if (!JENIS_PER_KATEGORI[kategori]) throw Object.assign(new Error('kategori tidak valid'), { status: 400 });
  if (!MIME_OK.has(mimeType)) throw Object.assign(new Error('format gambar harus jpeg/png/webp'), { status: 400 });
  if (typeof imageBase64 !== 'string' || imageBase64.length * 0.75 > MAX_BYTES) {
    throw Object.assign(new Error('gambar kosong atau lebih dari 3 MB'), { status: 400 });
  }
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw Object.assign(new Error('Fitur analisis foto belum dikonfigurasi. Admin perlu mengisi GEMINI_API_KEY di Environment Variables Vercel.'), { status: 503 });
  const model = process.env.GEMINI_MODEL || 'gemini-3.8-flash';

  const r = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { text: buildPrompt(kategori) },
              { inline_data: { mime_type: mimeType, data: imageBase64 } },
            ],
          },
        ],
        generationConfig: { responseMimeType: 'application/json', temperature: 0.2 },
      }),
    }
  );
  if (!r.ok) {
    let detail = '';
    try {
      const errorBody = await r.json();
      detail = errorBody.error?.message || '';
    } catch {}
    console.error('Gemini request failed:', { status: r.status, model, detail: detail.slice(0, 500) });
    throw Object.assign(new Error(`Gemini API error ${r.status}: ${detail.slice(0, 250) || 'Tidak ada detail dari Google'}`), { status: 502 });
  }
  const j = await r.json();
  const text = j.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw Object.assign(new Error('Gemini tidak mengembalikan hasil'), { status: 502 });
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw Object.assign(new Error('Format jawaban Gemini tidak valid'), { status: 502 });
  }
  return sanitize(parsed, kategori);
}

module.exports = { analyzePhoto, sanitize, JENIS_PER_KATEGORI };


