# Cek Kelayakan Hunian

Aplikasi mobile (Flutter) untuk menilai kelayakan suatu lokasi hunian: pin lokasi di peta, scan foto dengan kamera, hasilnya skor 0-100 plus peringatan dan estimasi biaya perbaikan.

```
app/       Flutter (peta OpenStreetMap, hasil, scan foto)
backend/   Node.js + Express, siap deploy ke Cloud Run
```

## Status

| Bagian | Status |
|---|---|
| Elevasi, lereng, deteksi cekungan/tepi tebing | Jalan (DEM Open-Meteo, ~90 m, indikasi) |
| Iklim (hujan, kelembapan) | Jalan (Open-Meteo Archive) |
| Arah matahari sore | Jalan (hitungan SunCalc) |
| Risiko banjir/longsor | **Perkiraan** dari topografi + hujan. Data resmi belum tersambung |
| Risiko gempa | Belum ada (butuh sumber resmi) |
| Tata ruang (RDTR) | Belum ada (kontrak sudah disiapkan di `scoring.js`) |
| Scan foto Gemini | Jalan (perlu `GEMINI_API_KEY`) |
| Estimasi biaya | Jalan, tapi **harga di `costs.js` masih placeholder**, ganti dengan harga daerahmu |

Belum diuji: aplikasi Flutter (Flutter tidak terpasang di lingkungan pembuatan) dan panggilan ke Open-Meteo/Gemini sungguhan. Backend punya 10 tes unit untuk logika skor.

## Scan Langsung (alarm)

Dari layar Scan Foto, tombol "Scan langsung" membuka kamera yang mengambil satu frame tiap 6 detik dan mengirimnya ke Gemini. Ini bukan video real-time penuh: hasil muncul dengan jeda beberapa detik, dan sesi berhenti otomatis setelah 40 frame (hemat kuota). Tiap frame memakai satu panggilan Gemini, jadi perhatikan batas kuota gratis.

- Alarm suara, getar (HP), dan layar merah hanya untuk temuan **berat dengan keyakinan >= 70%**.
- Temuan sedang atau berat dengan keyakinan lebih rendah hanya muncul sebagai label di bawah layar.
- Setelah "Matikan alarm", temuan yang sama tidak membunyikan alarm lagi selama 30 detik.
- Temuan disimpan satu per jenis (yang paling parah), jadi frame berulang tidak menggandakan penalti skor atau biaya.
- Alarm adalah tebakan AI: bisa meleset (tidak terdeteksi) atau keliru (alarm palsu).

## Cara skor dihitung

Skor dihitung dengan rumus tetap, bukan ditebak LLM. Bobot: bencana 30, topografi 25, iklim 20, tanah & air 15, tata ruang 10. Kriteria tanpa data tidak dihitung (bukan dianggap 0 atau 100); persentase cakupan ditampilkan. Aturan pengaman:

- Cakupan di bawah 50%: vonis "Data belum cukup", bukan "Layak".
- Ada risiko bencana tinggi: skor dibatasi maksimal 55.
- Data bencana resmi belum tersambung: skor dibatasi maksimal 79 (belum bisa "Layak").
- Gemini hanya mengenali temuan dari foto; jenis temuan dibatasi daftar tetap, dan harga selalu dari tabel `costs.js`.

## Jalankan backend (lokal)

```bash
cd backend
npm install
cp .env.example .env        # isi GEMINI_API_KEY (ambil di Google AI Studio)
export $(grep -v '^#' .env | xargs)
npm start                   # http://localhost:8080
npm test
```

## Jalankan app

Platform Android/iOS belum dibuat. Buat sekali:

```bash
cd app
flutter create . --platforms=android,ios --org com.contoh
flutter pub get
```

Tambahkan izin:
- Android `android/app/src/main/AndroidManifest.xml`: `<uses-permission android:name="android.permission.INTERNET"/>` dan `<uses-permission android:name="android.permission.CAMERA"/>`
- iOS `ios/Runner/Info.plist`: `NSCameraUsageDescription` dan `NSPhotoLibraryUsageDescription`

Jalankan (emulator Android memakai `10.0.2.2` untuk mengakses localhost komputer, itu default-nya):

```bash
flutter run
# HP fisik / Cloud Run:
flutter run --dart-define=API_BASE=https://nama-service.run.app
```

## Deploy ke Cloud Run

```bash
cd backend
echo -n "ISI_API_KEY" | gcloud secrets create gemini-key --data-file=-
gcloud run deploy cek-hunian --source . --region asia-southeast2 \
  --set-secrets GEMINI_API_KEY=gemini-key:latest --allow-unauthenticated
```

Peringatan: `--allow-unauthenticated` membuat siapa pun yang tahu URL-nya bisa memakai kuota Gemini-mu. Sebelum rilis publik, tambahkan Firebase App Check atau autentikasi, rate limiting, dan batas anggaran (budget alert).

## Langkah berikutnya

1. Sambungkan data bencana resmi (InaRISK/PVMBG/BMKG) lewat `src/hazards.js`; cek syarat pemakaian datanya.
2. Sambungkan tata ruang (GISTARU/RDTR) dan gempa.
3. Isi `costs.js` dengan harga satuan daerahmu.
4. Laporan PDF yang bisa dibagikan, riwayat penilaian (Firestore), login.
