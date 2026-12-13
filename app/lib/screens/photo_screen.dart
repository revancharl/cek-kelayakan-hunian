import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';

import '../api.dart';
import '../brand.dart';
import '../state.dart';
import 'live_scan_screen.dart';

const _kategori = <String, String>{
  'tembok': 'Tembok',
  'lantai': 'Lantai',
  'atap': 'Atap',
  'plafon': 'Plafon',
  'pondasi': 'Pondasi',
  'selokan': 'Selokan',
  'tanah': 'Tanah',
  'air': 'Air',
};

class PhotoScreen extends StatefulWidget {
  const PhotoScreen({super.key});

  @override
  State<PhotoScreen> createState() => _PhotoScreenState();
}

class _PhotoScreenState extends State<PhotoScreen> {
  static const _green = Color(0xFF087F73);
  static const _deepGreen = Color(0xFF123C3A);
  static const _amber = Color(0xFFB7791F);
  static const _red = Color(0xFFB93838);

  final _picker = ImagePicker();
  String _kat = 'tembok';
  bool _busy = false;
  String? _error;
  Map<String, dynamic>? _last;

  Future<void> _scan(ImageSource source) async {
    final photo = await _picker.pickImage(
      source: source,
      maxWidth: 1600,
      imageQuality: 82,
    );
    if (photo == null || !mounted) return;

    setState(() {
      _busy = true;
      _error = null;
      _last = null;
    });

    try {
      final bytes = await photo.readAsBytes();
      final lower = photo.path.toLowerCase();
      const supported = {'image/jpeg', 'image/png', 'image/webp'};
      final mime = supported.contains(photo.mimeType)
          ? photo.mimeType!
          : lower.endsWith('.png')
              ? 'image/png'
              : lower.endsWith('.webp')
                  ? 'image/webp'
                  : 'image/jpeg';
      final response = await Api.analyzePhoto(
        bytes: bytes,
        mimeType: mime,
        kategori: _kat,
      );
      final raw = response['temuan'];
      final findings = raw is List
          ? raw.whereType<Map<String, dynamic>>().toList()
          : <Map<String, dynamic>>[];
      for (final finding in findings) {
        if (finding['jenis'] != 'tidak_ada_masalah') {
          session.upsertFinding(finding);
        }
      }
      if (!mounted) return;
      setState(() => _last = response);
    } catch (error) {
      if (!mounted) return;
      setState(() => _error = error.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Color _statusColor(String? status) => switch (status) {
        'aman' => _green,
        'perhatian' => _amber,
        'bahaya' => _red,
        _ => const Color(0xFF667B76),
      };

  String _statusTitle(String? status) => switch (status) {
        'aman' => 'Tidak ada indikasi masalah visual',
        'perhatian' => 'Perlu perhatian',
        'bahaya' => 'Indikasi risiko tinggi',
        _ => 'Belum dapat dinilai',
      };

  String _pretty(Object? value) =>
      (value ?? 'temuan').toString().replaceAll('_', ' ');

  @override
  Widget build(BuildContext context) {
    final raw = _last?['temuan'];
    final findings = raw is List
        ? raw.whereType<Map<String, dynamic>>().toList()
        : <Map<String, dynamic>>[];
    final issues = findings
        .where((finding) => finding['jenis'] != 'tidak_ada_masalah')
        .toList();
    final status = _last?['status']?.toString();
    final notes = _last?['catatan']?.toString() ?? '';

    return Scaffold(
      backgroundColor: selfSurveyBackground,
      appBar: AppBar(
        backgroundColor: _deepGreen,
        foregroundColor: Colors.white,
        title: const Text('Pemeriksaan Foto'),
      ),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          const Text(
            'PILIH BAGIAN HUNIAN',
            style: TextStyle(color: _deepGreen, fontSize: 11, fontWeight: FontWeight.w800, letterSpacing: 0.7),
          ),
          const SizedBox(height: 8),
          Wrap(
            spacing: 7,
            runSpacing: 3,
            children: [
              for (final entry in _kategori.entries)
                ChoiceChip(
                  label: Text(entry.value),
                  selected: _kat == entry.key,
                  onSelected: _busy ? null : (_) => setState(() => _kat = entry.key),
                  selectedColor: const Color(0xFFE2F2EE),
                  backgroundColor: Colors.white,
                  side: BorderSide(color: _kat == entry.key ? _green : const Color(0xFFD7E2DE)),
                  labelStyle: TextStyle(color: _kat == entry.key ? _deepGreen : Colors.blueGrey.shade700, fontWeight: FontWeight.w600, fontSize: 12),
                ),
            ],
          ),
          const SizedBox(height: 14),
          Row(
            children: [
              Expanded(
                child: FilledButton.icon(
                  onPressed: _busy ? null : () => _scan(ImageSource.camera),
                  style: FilledButton.styleFrom(backgroundColor: _green, foregroundColor: Colors.white),
                  icon: const Icon(Icons.photo_camera_outlined),
                  label: const Text('Kamera'),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: OutlinedButton.icon(
                  onPressed: _busy ? null : () => _scan(ImageSource.gallery),
                  style: OutlinedButton.styleFrom(foregroundColor: _deepGreen),
                  icon: const Icon(Icons.photo_library_outlined),
                  label: const Text('Galeri'),
                ),
              ),
            ],
          ),
          const SizedBox(height: 8),
          FilledButton.tonalIcon(
            onPressed: _busy
                ? null
                : () async {
                    await Navigator.push(
                      context,
                      MaterialPageRoute(builder: (_) => const LiveScanScreen()),
                    );
                    if (mounted) setState(() {});
                  },
            style: FilledButton.styleFrom(foregroundColor: _deepGreen),
            icon: const Icon(Icons.center_focus_strong),
            label: const Text('Pemeriksaan langsung + alarm'),
          ),
          const SizedBox(height: 16),
          if (_busy) ...[
            const Center(child: CircularProgressIndicator(color: _green)),
            const SizedBox(height: 8),
            const Center(child: Text('Foto sedang dianalisis...', style: TextStyle(color: _deepGreen))),
          ],
          if (_error != null)
            Container(
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(color: const Color(0xFFFCE8E6), borderRadius: BorderRadius.circular(12)),
              child: Text('Analisis gagal — hasil tidak dianggap aman.\n$_error', style: const TextStyle(color: _red)),
            ),
          if (_last != null) ...[
            Container(
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(
                color: _statusColor(status).withValues(alpha: 0.10),
                borderRadius: BorderRadius.circular(13),
                border: Border.all(color: _statusColor(status).withValues(alpha: 0.35)),
              ),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Icon(
                    status == 'aman'
                        ? Icons.verified_outlined
                        : status == 'bahaya'
                            ? Icons.warning_amber_rounded
                            : Icons.info_outline,
                    color: _statusColor(status),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(_statusTitle(status), style: TextStyle(color: _statusColor(status), fontWeight: FontWeight.w800)),
                        if (notes.isNotEmpty) ...[
                          const SizedBox(height: 4),
                          Text(notes, style: const TextStyle(color: _deepGreen, fontSize: 12)),
                        ],
                      ],
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 12),
            Text('Hasil analisis', style: Theme.of(context).textTheme.titleMedium?.copyWith(color: _deepGreen, fontWeight: FontWeight.w700)),
            if (issues.isEmpty && status != 'aman')
              const Padding(
                padding: EdgeInsets.only(top: 8),
                child: Text('Foto belum cukup jelas untuk menyatakan kondisi aman. Ambil ulang dengan cahaya cukup dan objek lebih dekat.'),
              ),
            for (final finding in findings)
              Card(
                color: Colors.white,
                child: ListTile(
                  leading: Icon(
                    finding['jenis'] == 'tidak_ada_masalah' ? Icons.check_circle_outline : Icons.info_outline,
                    color: finding['jenis'] == 'tidak_ada_masalah' ? _green : _amber,
                  ),
                  title: Text(_pretty(finding['jenis']), style: const TextStyle(color: _deepGreen, fontWeight: FontWeight.w600)),
                  subtitle: Text(
                    finding['jenis'] == 'tidak_ada_masalah'
                        ? 'Tidak tampak masalah visual pada foto ini.'
                        : 'Keparahan: ${finding['keparahan']} • keyakinan ${(((finding['keyakinan'] as num?) ?? 0) * 100).round()}%\n${finding['saran'] ?? ''}',
                  ),
                  isThreeLine: finding['jenis'] != 'tidak_ada_masalah',
                ),
              ),
          ],
          const SizedBox(height: 12),
          const Text(
            'Foto hanya menunjukkan indikasi visual. Kualitas air untuk konsumsi memerlukan uji laboratorium; retak struktur, pondasi, atap, dan tanah perlu pemeriksaan ahli bila ada indikasi kerusakan.',
            style: TextStyle(color: Color(0xFF71817C), fontSize: 10, height: 1.4),
          ),
          if (session.findings.isNotEmpty)
            Align(
              alignment: Alignment.centerRight,
              child: TextButton(
                onPressed: _busy ? null : () => setState(() => session.clearFindings()),
                child: Text('Hapus temuan (${session.findings.length})'),
              ),
            ),
        ],
      ),
    );
  }
}
