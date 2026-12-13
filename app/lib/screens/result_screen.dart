import 'package:flutter/material.dart';

import '../api.dart';
import '../state.dart';
import 'photo_screen.dart';

class ResultScreen extends StatefulWidget {
  const ResultScreen({super.key});

  @override
  State<ResultScreen> createState() => _ResultScreenState();
}

class _ResultScreenState extends State<ResultScreen> {
  static const _deepGreen = Color(0xFF123C3A);
  static const _green = Color(0xFF087F73);

  Map<String, dynamic>? _data;
  String? _error;
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final pin = session.pin;
    if (pin == null) {
      setState(() {
        _loading = false;
        _error = 'Pilih titik lokasi pada peta terlebih dahulu.';
      });
      return;
    }
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final data = await Api.assess(
        lat: pin.latitude,
        lon: pin.longitude,
        facing: session.facing,
        findings: session.findings,
      );
      if (!mounted) return;
      setState(() => _data = data);
    } catch (error) {
      if (!mounted) return;
      setState(() => _error = error.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Color _warna(String? tingkat) => switch (tingkat) {
        'baik' => const Color(0xFF087F73),
        'cukup' => const Color(0xFFB7791F),
        'berisiko' => const Color(0xFFCE7628),
        'tidak_cukup' => const Color(0xFF667B76),
        'belum_terverifikasi' => const Color(0xFF386C68),
        _ => const Color(0xFFB93838),
      };

  String _rp(num value) {
    final digits = value.round().toString();
    final buffer = StringBuffer();
    for (var i = 0; i < digits.length; i++) {
      if (i > 0 && (digits.length - i) % 3 == 0) buffer.write('.');
      buffer.write(digits[i]);
    }
    return 'Rp$buffer';
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        backgroundColor: _deepGreen,
        foregroundColor: Colors.white,
        title: const Text('Hasil Penilaian'),
      ),
      floatingActionButton: FloatingActionButton.extended(
        backgroundColor: _green,
        foregroundColor: Colors.white,
        onPressed: () async {
          await Navigator.push(
            context,
            MaterialPageRoute(builder: (_) => const PhotoScreen()),
          );
          _load();
        },
        icon: const Icon(Icons.photo_camera_outlined),
        label: const Text('Periksa bagian rumah'),
      ),
      body: _loading
          ? const Center(child: CircularProgressIndicator(color: _green))
          : _error != null
              ? Center(
                  child: Padding(
                    padding: const EdgeInsets.all(24),
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(_error!, textAlign: TextAlign.center),
                        const SizedBox(height: 12),
                        FilledButton(onPressed: _load, child: const Text('Coba lagi')),
                      ],
                    ),
                  ),
                )
              : _buildResult(context),
    );
  }

  Widget _buildResult(BuildContext context) {
    final data = _data!;
    final tingkat = data['tingkat']?.toString();
    final color = _warna(tingkat);
    final criteriaRaw = data['kriteria'];
    final criteria = criteriaRaw is List
        ? criteriaRaw.whereType<Map<String, dynamic>>().toList()
        : <Map<String, dynamic>>[];
    final warningRaw = data['warnings'];
    final warnings = warningRaw is List ? warningRaw.map((item) => item.toString()).toList() : <String>[];
    final costs = data['estimasi_biaya'] as Map<String, dynamic>?;
    final score = (data['skor_indikatif'] as num?) ?? (data['skor'] as num);
    final cappedScore = data['skor'] as num;
    final scoreIsIndicative = data['skor_indikatif'] != null && score.round() != cappedScore.round();

    return ListView(
      padding: const EdgeInsets.fromLTRB(16, 16, 16, 100),
      children: [
        Center(
          child: Stack(
            alignment: Alignment.center,
            children: [
              SizedBox(
                width: 150,
                height: 150,
                child: CircularProgressIndicator(
                  value: (score / 100).clamp(0.0, 1.0).toDouble(),
                  strokeWidth: 11,
                  color: color,
                  backgroundColor: color.withValues(alpha: 0.14),
                ),
              ),
              Column(
                children: [
                  Text('$score', style: Theme.of(context).textTheme.displayMedium?.copyWith(color: color, fontWeight: FontWeight.w700)),
                  const Text('indikasi / 100', style: TextStyle(fontSize: 11)),
                ],
              ),
            ],
          ),
        ),
        const SizedBox(height: 12),
        Center(
          child: Text(
            data['label']?.toString() ?? 'Hasil belum tersedia',
            style: Theme.of(context).textTheme.titleMedium?.copyWith(color: color, fontWeight: FontWeight.bold),
            textAlign: TextAlign.center,
          ),
        ),
        if (scoreIsIndicative) ...[
          const SizedBox(height: 8),
          Card(
            color: const Color(0xFFE7F0EE),
            child: Padding(
              padding: const EdgeInsets.all(12),
              child: Text(
                'Skor indikatif berdasarkan data yang tersedia adalah ${score.round()}. ${data['catatan_skor'] ?? 'Skor final masih dibatasi oleh keterbatasan data.'} Angka ini bukan sertifikat aman atau layak bangun.',
                style: const TextStyle(color: _deepGreen, fontSize: 12),
              ),
            ),
          ),
        ],
        if (data['catatan_cakupan'] != null) ...[
          const SizedBox(height: 8),
          Card(
            color: Theme.of(context).colorScheme.surfaceContainerHighest,
            child: Padding(
              padding: const EdgeInsets.all(12),
              child: Text(data['catatan_cakupan'].toString()),
            ),
          ),
        ],
        if (warnings.isNotEmpty) ...[
          const SizedBox(height: 16),
          Text('Peringatan dan hal yang perlu diperiksa', style: Theme.of(context).textTheme.titleMedium?.copyWith(color: _deepGreen)),
          const SizedBox(height: 4),
          for (final warning in warnings)
            ListTile(
              dense: true,
              contentPadding: EdgeInsets.zero,
              leading: const Icon(Icons.info_outline, color: Color(0xFFB7791F)),
              title: Text(warning),
            ),
        ],
        const SizedBox(height: 16),
        Text('Rincian penilaian', style: Theme.of(context).textTheme.titleMedium?.copyWith(color: _deepGreen)),
        for (final criterion in criteria) _kriteriaCard(context, criterion),
        if (costs != null) ...[
          const SizedBox(height: 16),
          Text('Estimasi biaya indikatif', style: Theme.of(context).textTheme.titleMedium?.copyWith(color: _deepGreen)),
          const SizedBox(height: 4),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(12),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  for (final item in ((costs['items'] as List?) ?? []).whereType<Map<String, dynamic>>())
                    Padding(
                      padding: const EdgeInsets.only(bottom: 8),
                      child: Text('${item['item']}\n${_rp(item['min'] as num)} – ${_rp(item['max'] as num)}'),
                    ),
                  if (costs['total_min'] is num && costs['total_max'] is num) ...[
                    const Divider(),
                    Text(
                      'Total acuan: ${_rp(costs['total_min'] as num)} – ${_rp(costs['total_max'] as num)}',
                      style: const TextStyle(fontWeight: FontWeight.bold),
                    ),
                  ],
                  if ((costs['unpriced'] as List?)?.isNotEmpty == true) ...[
                    const SizedBox(height: 6),
                    const Text('Belum ada acuan harga untuk:', style: TextStyle(fontWeight: FontWeight.w600)),
                    for (final item in (costs['unpriced'] as List))
                      Text('• ${item is Map ? item['jenis'] : item}'),
                  ],
                  const SizedBox(height: 6),
                  Text(costs['catatan']?.toString() ?? 'Estimasi bukan RAB.', style: Theme.of(context).textTheme.bodySmall),
                ],
              ),
            ),
          ),
        ],
        const SizedBox(height: 16),
        Text(data['disclaimer']?.toString() ?? '', style: Theme.of(context).textTheme.bodySmall),
      ],
    );
  }

  Widget _kriteriaCard(BuildContext context, Map<String, dynamic> criterion) {
    final available = criterion['tersedia'] == true;
    final score = criterion['skor'] as num?;
    final rawNotes = criterion['catatan'];
    final notes = rawNotes is List ? rawNotes.map((item) => item.toString()).toList() : <String>[];
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Expanded(child: Text(criterion['label']?.toString() ?? 'Kriteria', style: const TextStyle(fontWeight: FontWeight.w600))),
                Text(available ? '${score?.round() ?? '-'} / 100' : 'Belum ada data'),
              ],
            ),
            if (available && score != null) ...[
              const SizedBox(height: 7),
              LinearProgressIndicator(
                value: (score / 100).clamp(0.0, 1.0).toDouble(),
                color: _warna(score >= 80 ? 'baik' : score >= 60 ? 'cukup' : score >= 40 ? 'berisiko' : 'bahaya'),
              ),
            ],
            const SizedBox(height: 6),
            for (final note in notes) Text(note, style: Theme.of(context).textTheme.bodySmall),
            if (available && criterion['sumber'] != null)
              Text(
                'Sumber: ${criterion['sumber']}${criterion['terverifikasi'] == true ? '' : ' (indikasi/perkiraan)'}',
                style: Theme.of(context).textTheme.bodySmall?.copyWith(fontStyle: FontStyle.italic),
              ),
          ],
        ),
      ),
    );
  }
}
