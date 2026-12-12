import 'dart:async';
import 'package:audioplayers/audioplayers.dart';
import 'package:camera/camera.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../api.dart';
import '../state.dart';

const _kategori = <String, String>{
  'tembok': 'Tembok',
  'selokan': 'Selokan',
  'tanah': 'Tanah',
  'air': 'Air keran',
};

/// Pindai berkala: kamera mengambil satu frame tiap [_interval], dikirim ke
/// backend (Gemini). Ini BUKAN video real-time penuh: ada jeda beberapa detik
/// per hasil, dan jumlah frame per sesi dibatasi agar kuota tidak habis.
class LiveScanScreen extends StatefulWidget {
  const LiveScanScreen({super.key});

  @override
  State<LiveScanScreen> createState() => _LiveScanScreenState();
}

class _LiveScanScreenState extends State<LiveScanScreen> with WidgetsBindingObserver {
  static const _interval = Duration(seconds: 6);
  static const _maxFrames = 40;
  static const _cooldown = Duration(seconds: 30);
  static const _okMime = {'image/jpeg', 'image/png', 'image/webp'};

  CameraController? _cam;
  final _player = AudioPlayer();
  Timer? _scanTimer;
  Timer? _hapticTimer;

  String _kat = 'tembok';
  bool _running = false;
  bool _inFlight = false;
  bool _alarmOn = false;
  int _frames = 0;
  int _errors = 0;
  String? _error;
  String? _info;
  Map<String, dynamic>? _alert;
  final List<Map<String, dynamic>> _temuan = [];
  final Map<String, DateTime> _muted = {};

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _initCamera();
  }

  Future<void> _initCamera() async {
    try {
      final cams = await availableCameras();
      if (cams.isEmpty) {
        if (mounted) setState(() => _error = 'Kamera tidak ditemukan di perangkat ini.');
        return;
      }
      final desc = cams.firstWhere(
        (c) => c.lensDirection == CameraLensDirection.back,
        orElse: () => cams.first,
      );
      final c = CameraController(desc, ResolutionPreset.medium, enableAudio: false);
      await c.initialize();
      if (!mounted) {
        await c.dispose();
        return;
      }
      setState(() => _cam = c);
    } catch (_) {
      if (!mounted) return;
      setState(() => _error = 'Kamera tidak bisa dibuka. Izinkan akses kamera di browser/HP, lalu buka ulang layar ini.');
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state != AppLifecycleState.resumed) {
      _stop(info: 'Pemindaian dijeda karena aplikasi ke latar belakang.');
      _silence();
    }
  }

  void _start() {
    if (_cam == null || _running) return;
    setState(() {
      _running = true;
      _frames = 0;
      _errors = 0;
      _error = null;
      _info = null;
    });
    _tick();
    _scanTimer = Timer.periodic(_interval, (_) => _tick());
  }

  void _stop({String? info}) {
    _scanTimer?.cancel();
    _scanTimer = null;
    if (mounted) {
      setState(() {
        _running = false;
        if (info != null) _info = info;
      });
    }
  }

  Future<void> _tick() async {
    final cam = _cam;
    if (!_running || _inFlight || cam == null || !cam.value.isInitialized || cam.value.isTakingPicture) return;
    if (_frames >= _maxFrames) {
      _stop(info: 'Sesi berhenti otomatis setelah $_maxFrames pemindaian (hemat kuota). Tekan Mulai untuk lanjut.');
      return;
    }
    _inFlight = true;
    try {
      final x = await cam.takePicture();
      final bytes = await x.readAsBytes();
      final mime = _okMime.contains(x.mimeType) ? x.mimeType! : 'image/jpeg';
      final r = await Api.analyzePhoto(bytes: bytes, mimeType: mime, kategori: _kat);
      if (!mounted || !_running) return;
      _frames++;
      _errors = 0;
      _handle((r['temuan'] as List).cast<Map<String, dynamic>>());
    } catch (e) {
      if (!mounted) return;
      _errors++;
      setState(() => _error = e.toString());
      if (_errors >= 3) _stop(info: 'Dihentikan karena 3 kali gagal berturut-turut.');
    } finally {
      _inFlight = false;
    }
  }

  // Alarm hanya untuk temuan berat dengan keyakinan tinggi, supaya tidak
  // berbunyi terus karena tebakan AI yang ragu-ragu.
  bool _isDanger(Map<String, dynamic> t) =>
      t['keparahan'] == 'berat' && (t['keyakinan'] as num) >= 0.7;

  String _key(Map<String, dynamic> t) => '${t['kategori']}:${t['jenis']}';

  void _handle(List<Map<String, dynamic>> temuan) {
    final nyata = temuan
        .where((t) => t['jenis'] != 'tidak_ada_masalah' && (t['keyakinan'] as num) >= 0.5)
        .toList();
    for (final t in nyata) {
      session.upsertFinding(t);
      final i = _temuan.indexWhere((e) => _key(e) == _key(t));
      if (i >= 0) {
        _temuan[i] = t;
      } else {
        _temuan.add(t);
      }
    }
    final now = DateTime.now();
    final bahaya = nyata.where(_isDanger).where((t) {
      final m = _muted[_key(t)];
      return m == null || now.isAfter(m);
    }).toList();
    if (bahaya.isNotEmpty) {
      _triggerAlarm(bahaya.first);
    } else {
      setState(() {});
    }
  }

  Future<void> _triggerAlarm(Map<String, dynamic> t) async {
    setState(() => _alert = t);
    if (_alarmOn) return;
    _alarmOn = true;
    _hapticTimer = Timer.periodic(const Duration(milliseconds: 700), (_) => HapticFeedback.heavyImpact());
    try {
      await _player.setReleaseMode(ReleaseMode.loop);
      await _player.play(AssetSource('alarm.wav'));
    } catch (_) {
      // Tanpa suara pun banner merah tetap tampil.
    }
  }

  Future<void> _silence() async {
    final t = _alert;
    if (t != null) _muted[_key(t)] = DateTime.now().add(_cooldown);
    _hapticTimer?.cancel();
    _hapticTimer = null;
    _alarmOn = false;
    try {
      await _player.stop();
    } catch (_) {}
    if (mounted) setState(() => _alert = null);
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _scanTimer?.cancel();
    _hapticTimer?.cancel();
    _player.dispose();
    _cam?.dispose();
    super.dispose();
  }

  Color _warnaKeparahan(String? k) => switch (k) {
        'berat' => const Color(0xFFC62828),
        'sedang' => const Color(0xFFEF6C00),
        _ => const Color(0xFFF9A825),
      };

  String _nama(Object? jenis) => (jenis as String).replaceAll('_', ' ');

  @override
  Widget build(BuildContext context) {
    final cam = _cam;
    const putih = TextStyle(color: Colors.white);
    return Scaffold(
      backgroundColor: Colors.black,
      appBar: AppBar(title: const Text('Scan Langsung')),
      body: Stack(
        children: [
          Positioned.fill(
            child: cam == null
                ? Center(
                    child: _error != null
                        ? Padding(padding: const EdgeInsets.all(24), child: Text(_error!, style: putih, textAlign: TextAlign.center))
                        : const CircularProgressIndicator(),
                  )
                : Center(child: CameraPreview(cam)),
          ),
          if (_alert != null)
            Positioned.fill(
              child: IgnorePointer(
                child: Container(decoration: BoxDecoration(border: Border.all(color: Colors.red, width: 10))),
              ),
            ),
          Positioned(
            top: 8,
            left: 8,
            right: 8,
            child: Column(
              children: [
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                  decoration: BoxDecoration(color: Colors.black54, borderRadius: BorderRadius.circular(12)),
                  child: Wrap(
                    spacing: 8,
                    children: [
                      for (final e in _kategori.entries)
                        ChoiceChip(
                          label: Text(e.value),
                          selected: _kat == e.key,
                          onSelected: _running ? null : (_) => setState(() => _kat = e.key),
                        ),
                    ],
                  ),
                ),
                if (_alert != null) ...[
                  const SizedBox(height: 8),
                  Material(
                    color: const Color(0xFFC62828),
                    borderRadius: BorderRadius.circular(12),
                    child: Padding(
                      padding: const EdgeInsets.all(12),
                      child: Row(
                        children: [
                          const Icon(Icons.warning_amber_rounded, color: Colors.white, size: 36),
                          const SizedBox(width: 10),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text('TANDA BAHAYA: ${_nama(_alert!['jenis'])}',
                                    style: putih.copyWith(fontWeight: FontWeight.bold, fontSize: 16)),
                                if ((_alert!['saran'] as String).isNotEmpty)
                                  Text(_alert!['saran'] as String, style: putih),
                              ],
                            ),
                          ),
                          const SizedBox(width: 8),
                          FilledButton(
                            style: FilledButton.styleFrom(backgroundColor: Colors.white, foregroundColor: Colors.red),
                            onPressed: _silence,
                            child: const Text('Matikan alarm'),
                          ),
                        ],
                      ),
                    ),
                  ),
                ],
              ],
            ),
          ),
          Positioned(
            left: 0,
            right: 0,
            bottom: 0,
            child: Container(
              color: Colors.black87,
              padding: const EdgeInsets.all(12),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text(
                    _running
                        ? 'Memindai ($_frames/$_maxFrames). Arahkan kamera perlahan ke objek, tahan ±2 detik.'
                        : (_info ?? 'Pilih objek di atas, lalu tekan Mulai.'),
                    style: putih,
                  ),
                  if (_error != null && cam != null)
                    Text(_error!, style: const TextStyle(color: Colors.orangeAccent, fontSize: 12)),
                  if (_temuan.isNotEmpty) ...[
                    const SizedBox(height: 8),
                    Wrap(
                      spacing: 6,
                      runSpacing: 4,
                      children: [
                        for (final t in _temuan)
                          Chip(
                            label: Text('${_nama(t['jenis'])} • ${t['keparahan']}',
                                style: const TextStyle(color: Colors.white, fontSize: 12)),
                            backgroundColor: _warnaKeparahan(t['keparahan'] as String?),
                            visualDensity: VisualDensity.compact,
                          ),
                      ],
                    ),
                  ],
                  const SizedBox(height: 8),
                  FilledButton.icon(
                    onPressed: cam == null ? null : (_running ? () => _stop() : _start),
                    icon: Icon(_running ? Icons.stop : Icons.play_arrow),
                    label: Text(_running ? 'Berhenti' : 'Mulai'),
                  ),
                  const SizedBox(height: 4),
                  const Text(
                    'Alarm berasal dari tebakan AI dan bisa salah (meleset atau keliru). Bukan pengganti pemeriksaan insinyur.',
                    style: TextStyle(color: Colors.white54, fontSize: 11),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}
