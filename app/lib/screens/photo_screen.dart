import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import '../api.dart';
import '../state.dart';
import 'live_scan_screen.dart';

const _kategori = <String, String>{
  'tembok': 'Tembok',
  'selokan': 'Selokan',
  'tanah': 'Tanah sekitar',
  'air': 'Air keran',
};

class PhotoScreen extends StatefulWidget {
  const PhotoScreen({super.key});

  @override
  State<PhotoScreen> createState() => _PhotoScreenState();
}

class _PhotoScreenState extends State<PhotoScreen> {
  final _picker = ImagePicker();
  String _kat = 'tembok';
  bool _busy = false;
  String? _error;
  Map<String, dynamic>? _last;

  Future<void> _scan(ImageSource src) async {
    final x = await _picker.pickImage(source: src, maxWidth: 1280, imageQuality: 80);
    if (x == null) return;
    setState(() {
      _busy = true;
      _error = null;
      _last = null;
    });
    try {
      final bytes = await x.readAsBytes();
      // Di web path berupa blob tanpa ekstensi, jadi utamakan mimeType dari file.
      final lower = x.path.toLowerCase();
      const okMime = {'image/jpeg', 'image/png', 'image/webp'};
      final mime = okMime.contains(x.mimeType)
          ? x.mimeType!
          : lower.endsWith('.png')
              ? 'image/png'
              : lower.endsWith('.webp')
                  ? 'image/webp'
                  : 'image/jpeg';
      final r = await Api.analyzePhoto(bytes: bytes, mimeType: mime, kategori: _kat);
      final temuan = (r['temuan'] as List).cast<Map<String, dynamic>>();
      for (final t in temuan) {
        session.upsertFinding(t);
      }
      if (!mounted) return;
      setState(() => _last = r);
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final temuan = (_last?['temuan'] as List?)?.cast<Map<String, dynamic>>() ?? [];
    return Scaffold(
      appBar: AppBar(title: const Text('Scan Foto')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          const Text('Pilih objek yang difoto:'),
          const SizedBox(height: 8),
          Wrap(
            spacing: 8,
            children: [
              for (final e in _kategori.entries)
                ChoiceChip(
                  label: Text(e.value),
                  selected: _kat == e.key,
                  onSelected: _busy ? null : (_) => setState(() => _kat = e.key),
                ),
            ],
          ),
          const SizedBox(height: 16),
          Row(
            children: [
              Expanded(
                child: FilledButton.icon(
                  onPressed: _busy ? null : () => _scan(ImageSource.camera),
                  icon: const Icon(Icons.photo_camera),
                  label: const Text('Kamera'),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: OutlinedButton.icon(
                  onPressed: _busy ? null : () => _scan(ImageSource.gallery),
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
            icon: const Icon(Icons.sensors),
            label: const Text('Scan langsung (dengan alarm)'),
          ),
          const SizedBox(height: 16),
          if (_busy) const Center(child: CircularProgressIndicator()),
          if (_error != null) Text(_error!, style: TextStyle(color: Theme.of(context).colorScheme.error)),
          if (_last != null) ...[
            Text('Hasil analisis', style: Theme.of(context).textTheme.titleMedium),
            if (temuan.isEmpty) const Text('Tidak ada temuan yang bisa dipastikan dari foto ini.'),
            for (final t in temuan)
              Card(
                child: ListTile(
                  title: Text((t['jenis'] as String).replaceAll('_', ' ')),
                  subtitle: Text(
                    t['jenis'] == 'tidak_ada_masalah'
                        ? 'Tidak ada masalah terlihat di foto ini.'
                        : 'Keparahan: ${t['keparahan']} • keyakinan ${(((t['keyakinan'] as num) * 100).round())}%\n${t['saran']}',
                  ),
                  isThreeLine: t['jenis'] != 'tidak_ada_masalah',
                ),
              ),
            if ((_last!['catatan'] as String).isNotEmpty) Text(_last!['catatan'] as String),
          ],
          const SizedBox(height: 16),
          Text(
            'Hasil scan adalah indikasi visual, bukan diagnosis. Retak struktural, tanah urukan, dan kualitas air perlu dicek ahli/laboratorium.',
            style: Theme.of(context).textTheme.bodySmall,
          ),
          const SizedBox(height: 8),
          if (session.findings.isNotEmpty)
            TextButton(
              onPressed: _busy ? null : () => setState(() => session.clearFindings()),
              child: Text('Hapus semua temuan foto (${session.findings.length})'),
            ),
        ],
      ),
    );
  }
}
