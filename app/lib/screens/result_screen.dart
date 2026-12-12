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
    if (pin == null) return;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final d = await Api.assess(
        lat: pin.latitude,
        lon: pin.longitude,
        facing: session.facing,
        findings: session.findings,
      );
      if (!mounted) return;
      setState(() => _data = d);
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Color _warna(String? tingkat) => switch (tingkat) {
        'baik' => const Color(0xFF2E7D32),
        'cukup' => const Color(0xFFF9A825),
        'berisiko' => const Color(0xFFEF6C00),
        'tidak_cukup' => const Color(0xFF757575),
        _ => const Color(0xFFC62828),
      };

  String _rp(num v) {
    final s = v.round().toString();
    final b = StringBuffer();
    for (var i = 0; i < s.length; i++) {
      if (i > 0 && (s.length - i) % 3 == 0) b.write('.');
      b.write(s[i]);
    }
    return 'Rp$b';
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Hasil Penilaian')),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: () async {
          await Navigator.push(context, MaterialPageRoute(builder: (_) => const PhotoScreen()));
          _load(); // hitung ulang dengan temuan foto terbaru
        },
        icon: const Icon(Icons.photo_camera_outlined),
        label: const Text('Scan foto'),
      ),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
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
    final d = _data!;
    final warna = _warna(d['tingkat'] as String?);
    final kriteria = (d['kriteria'] as List).cast<Map<String, dynamic>>();
    final warnings = (d['warnings'] as List).cast<String>();
    final biaya = d['estimasi_biaya'] as Map<String, dynamic>?;

    return ListView(
      padding: const EdgeInsets.fromLTRB(16, 16, 16, 96),
      children: [
        Center(
          child: Stack(
            alignment: Alignment.center,
            children: [
              SizedBox(
                width: 150,
                height: 150,
                child: CircularProgressIndicator(
                  value: (d['skor'] as num) / 100,
                  strokeWidth: 12,
                  color: warna,
                  backgroundColor: warna.withOpacity(0.15),
                ),
              ),
              Column(
                children: [
                  Text('${d['skor']}', style: Theme.of(context).textTheme.displayMedium?.copyWith(color: warna)),
                  const Text('dari 100'),
                ],
              ),
            ],
          ),
        ),
        const SizedBox(height: 12),
        Center(
          child: Text(
            d['label'] as String,
            style: Theme.of(context).textTheme.titleMedium?.copyWith(color: warna, fontWeight: FontWeight.bold),
            textAlign: TextAlign.center,
          ),
        ),
        if (d['catatan_cakupan'] != null) ...[
          const SizedBox(height: 8),
          Card(
            color: Theme.of(context).colorScheme.surfaceContainerHighest,
            child: Padding(
              padding: const EdgeInsets.all(12),
              child: Text(d['catatan_cakupan'] as String),
            ),
          ),
        ],
        if (warnings.isNotEmpty) ...[
          const SizedBox(height: 16),
          Text('Peringatan', style: Theme.of(context).textTheme.titleMedium),
          const SizedBox(height: 4),
          for (final w in warnings)
            ListTile(
              dense: true,
              contentPadding: EdgeInsets.zero,
              leading: const Icon(Icons.warning_amber_rounded, color: Color(0xFFEF6C00)),
              title: Text(w),
            ),
        ],
        const SizedBox(height: 16),
        Text('Rincian per kriteria', style: Theme.of(context).textTheme.titleMedium),
        for (final k in kriteria) _kriteriaCard(context, k),
        if (biaya != null) ...[
          const SizedBox(height: 16),
          Text('Estimasi biaya perbaikan', style: Theme.of(context).textTheme.titleMedium),
          const SizedBox(height: 4),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(12),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  for (final it in (biaya['items'] as List).cast<Map<String, dynamic>>())
                    Padding(
                      padding: const EdgeInsets.only(bottom: 8),
                      child: Text('${it['item']}\n${_rp(it['min'])} – ${_rp(it['max'])}'),
                    ),
                  const Divider(),
                  Text(
                    'Total: ${_rp(biaya['total_min'])} – ${_rp(biaya['total_max'])}',
                    style: const TextStyle(fontWeight: FontWeight.bold),
                  ),
                  const SizedBox(height: 4),
                  Text(biaya['catatan'] as String, style: Theme.of(context).textTheme.bodySmall),
                ],
              ),
            ),
          ),
        ],
        const SizedBox(height: 16),
        Text(d['disclaimer'] as String, style: Theme.of(context).textTheme.bodySmall),
      ],
    );
  }

  Widget _kriteriaCard(BuildContext context, Map<String, dynamic> k) {
    final ada = k['tersedia'] == true;
    final skor = k['skor'] as num?;
    final catatan = (k['catatan'] as List).cast<String>();
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Expanded(child: Text(k['label'] as String, style: const TextStyle(fontWeight: FontWeight.w600))),
                Text(ada ? '$skor' : 'belum ada data'),
              ],
            ),
            if (ada) ...[
              const SizedBox(height: 6),
              LinearProgressIndicator(
                value: skor! / 100,
                color: _warna(skor >= 80 ? 'baik' : skor >= 60 ? 'cukup' : skor >= 40 ? 'berisiko' : 'bahaya'),
              ),
            ],
            const SizedBox(height: 6),
            for (final c in catatan) Text(c, style: Theme.of(context).textTheme.bodySmall),
            if (ada && k['sumber'] != null)
              Text(
                'Sumber: ${k['sumber']}${k['terverifikasi'] == true ? '' : ' (perkiraan)'}',
                style: Theme.of(context).textTheme.bodySmall?.copyWith(fontStyle: FontStyle.italic),
              ),
          ],
        ),
      ),
    );
  }
}
