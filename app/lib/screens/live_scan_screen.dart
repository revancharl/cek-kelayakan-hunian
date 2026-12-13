import 'dart:async';

import 'package:audioplayers/audioplayers.dart';
import 'package:camera/camera.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../api.dart';
import '../brand.dart';
import '../state.dart';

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

class LiveScanScreen extends StatefulWidget {
  const LiveScanScreen({super.key});

  @override
  State<LiveScanScreen> createState() => _LiveScanScreenState();
}

class _LiveScanScreenState extends State<LiveScanScreen>
    with WidgetsBindingObserver, SingleTickerProviderStateMixin {
  static const _interval = Duration(seconds: 6);
  static const _maxFrames = 40;
  static const _cooldown = Duration(seconds: 30);
  static const _okMime = {'image/jpeg', 'image/png', 'image/webp'};

  static const _green = Color(0xFF087F73);
  static const _deepGreen = Color(0xFF123C3A);
  static const _softGreen = Color(0xFFE2F2EE);
  static const _amber = Color(0xFFB7791F);
  static const _softAmber = Color(0xFFFFF4D9);
  static const _red = Color(0xFFB93838);
  static const _softRed = Color(0xFFFCE8E6);

  CameraController? _cam;
  final AudioPlayer _player = AudioPlayer();
  Timer? _scanTimer;
  Timer? _hapticTimer;
  late final AnimationController _scanAnimation;

  String _kat = 'tembok';
  String _status = 'siap';
  String _statusMessage = 'Pilih bagian hunian, lalu mulai pemeriksaan.';
  bool _running = false;
  bool _inFlight = false;
  bool _alarmOn = false;
  bool _torchOn = false;
  bool _torchAvailable = true;
  bool _audioReady = false;
  int _frames = 0;
  int _errors = 0;
  String? _error;
  String? _catatan;
  Map<String, dynamic>? _alert;
  final List<Map<String, dynamic>> _temuan = [];
  final Map<String, DateTime> _muted = {};

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _scanAnimation = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 2400),
    )..repeat();
    unawaited(_configureAudio());
    _initCamera();
  }

  Future<void> _configureAudio() async {
    try {
      await _player.setAudioContext(
        AudioContext(
          android: AudioContextAndroid(
            isSpeakerphoneOn: true,
            stayAwake: true,
            usageType: AndroidUsageType.alarm,
            contentType: AndroidContentType.sonification,
          ),
        ),
      );
      await _player.setVolume(1.0);
      await _player.setReleaseMode(ReleaseMode.loop);
      _audioReady = true;
    } catch (error) {
      debugPrint('Audio setup failed: $error');
    }
  }

  Future<void> _initCamera() async {
    try {
      final cameras = await availableCameras();
      if (cameras.isEmpty) {
        if (mounted) {
          setState(() {
            _error = 'Kamera tidak ditemukan pada perangkat ini.';
            _status = 'error';
            _statusMessage = 'Kamera tidak tersedia.';
          });
        }
        return;
      }

      final description = cameras.firstWhere(
        (camera) => camera.lensDirection == CameraLensDirection.back,
        orElse: () => cameras.first,
      );
      final controller = CameraController(
        description,
        ResolutionPreset.high,
        enableAudio: false,
      );
      await controller.initialize();

      // camera 0.12.1+ supports JPEG quality control; keep files practical
      // for the backend while retaining more detail than the old medium preset.
      try {
        await controller.setJpegImageQuality(82);
      } catch (error) {
        debugPrint('JPEG quality setting not available: $error');
      }
      try {
        await controller.setFlashMode(FlashMode.off);
      } catch (_) {
        // A device without a torch can still use the camera normally.
      }

      if (!mounted) {
        await controller.dispose();
        return;
      }
      setState(() {
        _cam = controller;
        _status = 'siap';
        _statusMessage = 'Kamera siap. Pilih objek yang akan diperiksa.';
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _error = 'Kamera gagal dibuka. Periksa izin kamera perangkat.';
        _status = 'error';
        _statusMessage = 'Kamera belum siap digunakan.';
      });
      debugPrint('Camera initialization failed: $error');
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state != AppLifecycleState.resumed) {
      _stop(info: 'Pemindaian dijeda karena aplikasi berada di latar belakang.');
      unawaited(_silence());
      final camera = _cam;
      if (camera != null && _torchOn) {
        unawaited(camera.setFlashMode(FlashMode.off).catchError((_) {}));
        _torchOn = false;
      }
    }
  }

  Future<void> _toggleTorch() async {
    final camera = _cam;
    if (camera == null || !camera.value.isInitialized || _inFlight) return;
    final next = !_torchOn;
    try {
      await camera.setFlashMode(next ? FlashMode.torch : FlashMode.off);
      if (!mounted) return;
      setState(() {
        _torchOn = next;
        _torchAvailable = true;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _torchAvailable = false;
        _torchOn = false;
        _statusMessage = 'Flash/torch tidak didukung oleh kamera perangkat ini.';
      });
      debugPrint('Torch is not available: $error');
    }
  }

  void _start() {
    if (_cam == null || _running) return;
    setState(() {
      _running = true;
      _frames = 0;
      _errors = 0;
      _error = null;
      _catatan = null;
      _temuan.clear();
      _status = 'memindai';
      _statusMessage = 'Mengambil foto pertama. Arahkan kamera ke objek dengan stabil.';
    });
    _tick();
    _scanTimer = Timer.periodic(_interval, (_) => _tick());
  }

  void _stop({String? info}) {
    _scanTimer?.cancel();
    _scanTimer = null;
    if (!mounted) return;
    setState(() {
      _running = false;
      if (info != null) {
        _statusMessage = info;
      } else if (_status == 'memindai') {
        _statusMessage = 'Pemeriksaan dihentikan.';
      }
      if (_status == 'memindai') _status = 'siap';
    });
  }

  double _confidence(Map<String, dynamic> finding) {
    final value = finding['keyakinan'];
    return value is num ? value.toDouble() : 0;
  }

  String _key(Map<String, dynamic> finding) =>
      '${finding['kategori']}:${finding['jenis']}';

  Future<void> _tick() async {
    final camera = _cam;
    if (!_running ||
        _inFlight ||
        camera == null ||
        !camera.value.isInitialized ||
        camera.value.isTakingPicture) {
      return;
    }
    if (_frames >= _maxFrames) {
      _stop(info: 'Sesi mencapai batas $_maxFrames foto. Mulai sesi baru untuk melanjutkan.');
      return;
    }

    _inFlight = true;
    try {
      final category = _kat;
      final photo = await camera.takePicture();
      final bytes = await photo.readAsBytes();
      final mime = _okMime.contains(photo.mimeType)
          ? photo.mimeType!
          : 'image/jpeg';
      final response = await Api.analyzePhoto(
        bytes: bytes,
        mimeType: mime,
        kategori: category,
      );
      if (!mounted || !_running) return;

      _frames++;
      _errors = 0;
      _error = null;
      final raw = response['temuan'];
      final findings = raw is List
          ? raw.whereType<Map<String, dynamic>>().toList()
          : <Map<String, dynamic>>[];
      _handle(
        findings,
        status: response['status']?.toString() ?? '',
        catatan: response['catatan']?.toString() ?? '',
      );
    } catch (error) {
      if (!mounted) return;
      _errors++;
      setState(() {
        _error = error.toString();
        _status = 'error';
        _statusMessage = 'Analisis gagal. Hasil ini TIDAK dianggap aman.';
      });
      if (_errors >= 3) {
        _stop(info: 'SCAN ERROR: 3 kali analisis gagal berturut-turut. Periksa koneksi/API.');
      }
    } finally {
      _inFlight = false;
    }
  }

  void _handle(
    List<Map<String, dynamic>> findings, {
    required String status,
    required String catatan,
  }) {
    final issues = findings.where((finding) {
      return finding['jenis'] != 'tidak_ada_masalah' &&
          _confidence(finding) >= 0.35;
    }).toList();

    for (final finding in issues) {
      session.upsertFinding(finding);
      final index = _temuan.indexWhere((item) => _key(item) == _key(finding));
      if (index >= 0) {
        _temuan[index] = finding;
      } else {
        _temuan.add(finding);
      }
    }

    _catatan = catatan.isEmpty ? null : catatan;

    if (issues.isNotEmpty) {
      issues.sort((a, b) {
        const rank = {'ringan': 1, 'sedang': 2, 'berat': 3};
        final severity = (rank[b['keparahan']] ?? 0)
            .compareTo(rank[a['keparahan']] ?? 0);
        return severity != 0 ? severity : _confidence(b).compareTo(_confidence(a));
      });
      final primary = issues.first;
      final confidence = _confidence(primary);
      final severity = primary['keparahan'];
      final shouldAlarm =
          (severity == 'berat' && confidence >= 0.6) ||
          (severity == 'sedang' && confidence >= 0.5);
      final mutedUntil = _muted[_key(primary)];
      final isMuted = mutedUntil != null && DateTime.now().isBefore(mutedUntil);

      if (shouldAlarm && !isMuted) {
        unawaited(_triggerAlarm(primary));
      } else {
        if (_alarmOn && _alert != null) return;
        setState(() {
          _alert = primary;
          _status = severity == 'berat' ? 'bahaya' : 'perhatian';
          _statusMessage = severity == 'ringan'
              ? 'Ada indikasi ringan. Periksa bagian yang ditandai lebih dekat.'
              : isMuted
                  ? 'Temuan masih terlihat; alarm untuk temuan ini sedang dalam masa senyap.'
                  : 'Ada indikasi yang perlu diperiksa lebih lanjut.';
        });
        if (severity == 'ringan') HapticFeedback.selectionClick();
      }
      return;
    }

    // A safe state is shown only when the model explicitly returned
    // tidak_ada_masalah. Empty output or an unassessable photo is never green.
    final explicitlySafe = findings.any(
      (finding) => finding['jenis'] == 'tidak_ada_masalah',
    );
    if (_alarmOn && _alert != null) return;

    setState(() {
      _alert = null;
      if (status == 'aman' || explicitlySafe) {
        _status = 'aman';
        _statusMessage = 'Tidak ditemukan indikasi masalah visual pada foto ini.';
      } else {
        _status = 'ulang';
        _statusMessage = catatan.isNotEmpty
            ? catatan
            : 'Objek belum dapat dinilai. Dekatkan kamera, tambah cahaya, lalu pindai ulang.';
      }
    });
  }

  Future<void> _triggerAlarm(Map<String, dynamic> finding) async {
    if (!mounted) return;
    final severe = finding['keparahan'] == 'berat';
    final changed = _alert == null || _key(_alert!) != _key(finding);
    setState(() {
      _alert = finding;
      _status = severe ? 'bahaya' : 'perhatian';
      _statusMessage = severe
          ? 'Indikasi risiko tinggi. Jauhkan diri bila area tampak tidak aman dan minta pemeriksaan ahli.'
          : 'Indikasi perlu perhatian. Periksa temuan dan rekomendasi.';
    });

    if (_alarmOn) {
      if (changed) _startHaptics(severe);
      return;
    }

    _alarmOn = true;
    _startHaptics(severe);
    try {
      if (!_audioReady) await _configureAudio();
      await _player.setVolume(1.0);
      await _player.setReleaseMode(ReleaseMode.loop);
      await _player.play(AssetSource('alarm.wav'));
    } catch (error) {
      debugPrint('Alarm playback failed: $error');
    }
  }

  void _startHaptics(bool severe) {
    _hapticTimer?.cancel();
    final interval = severe
        ? const Duration(milliseconds: 450)
        : const Duration(milliseconds: 900);
    _hapticTimer = Timer.periodic(interval, (_) {
      if (severe) {
        HapticFeedback.heavyImpact();
      } else {
        HapticFeedback.mediumImpact();
      }
    });
    if (severe) {
      HapticFeedback.heavyImpact();
    } else {
      HapticFeedback.mediumImpact();
    }
  }

  Future<void> _silence() async {
    final finding = _alert;
    if (finding != null) {
      _muted[_key(finding)] = DateTime.now().add(_cooldown);
    }
    _hapticTimer?.cancel();
    _hapticTimer = null;
    _alarmOn = false;
    try {
      await _player.stop();
    } catch (_) {}
    if (!mounted) return;
    setState(() {
      _alert = null;
      _status = 'perhatian';
      _statusMessage = 'Alarm dimatikan. Temuan tetap tersimpan untuk diperiksa.';
    });
  }

  Color get _statusColor => switch (_status) {
        'aman' => _green,
        'perhatian' => _amber,
        'bahaya' => _red,
        'ulang' => const Color(0xFF667B76),
        'error' => _red,
        _ => _green,
      };

  Color get _statusSurface => switch (_status) {
        'aman' => _softGreen,
        'perhatian' => _softAmber,
        'bahaya' || 'error' => _softRed,
        'ulang' => const Color(0xFFE9EFED),
        _ => _softGreen,
      };

  String get _statusLabel => switch (_status) {
        'aman' => 'TIDAK ADA INDIKASI',
        'perhatian' => 'PERLU PERHATIAN',
        'bahaya' => 'BAHAYA TERDETEKSI',
        'ulang' => 'PERLU FOTO ULANG',
        'error' => 'SCAN ERROR',
        'memindai' => 'PEMERIKSAAN BERJALAN',
        _ => 'KAMERA SIAP',
      };

  Color _severityColor(String? severity) => switch (severity) {
        'berat' => _red,
        'sedang' => _amber,
        _ => _green,
      };

  String _pretty(Object? value) =>
      (value ?? 'temuan').toString().replaceAll('_', ' ');

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _scanTimer?.cancel();
    _hapticTimer?.cancel();
    _scanAnimation.dispose();
    _player.dispose();
    final camera = _cam;
    if (camera != null) {
      if (_torchOn) unawaited(camera.setFlashMode(FlashMode.off).catchError((_) {}));
      unawaited(camera.dispose());
    }
    super.dispose();
  }

  Widget _cameraPreview() {
    final camera = _cam;
    if (camera == null || !camera.value.isInitialized) {
      return Container(
        color: _deepGreen,
        alignment: Alignment.center,
        child: Text(
          _error ?? 'Menyiapkan kamera...',
          textAlign: TextAlign.center,
          style: const TextStyle(color: Colors.white70),
        ),
      );
    }

    return Stack(
      fit: StackFit.expand,
      children: [
        Center(child: CameraPreview(camera)),
        if (_running)
          IgnorePointer(
            child: AnimatedBuilder(
              animation: _scanAnimation,
              builder: (context, child) {
                return Align(
                  alignment: Alignment(0, -0.9 + (_scanAnimation.value * 1.8)),
                  child: Container(
                    height: 2,
                    margin: const EdgeInsets.symmetric(horizontal: 22),
                    decoration: BoxDecoration(
                      color: const Color(0xFF5AD6B7).withValues(alpha: 0.8),
                      boxShadow: [
                        BoxShadow(
                          color: const Color(0xFF5AD6B7).withValues(alpha: 0.25),
                          blurRadius: 10,
                          spreadRadius: 2,
                        ),
                      ],
                    ),
                  ),
                );
              },
            ),
          ),
        Positioned(
          left: 16,
          top: 14,
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 7),
            decoration: BoxDecoration(
              color: Colors.black.withValues(alpha: 0.48),
              borderRadius: BorderRadius.circular(20),
            ),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(Icons.circle, size: 8, color: _running ? const Color(0xFF5AD6B7) : Colors.white70),
                const SizedBox(width: 7),
                Text(
                  _running ? 'PEMERIKSAAN AKTIF' : 'KAMERA SIAP',
                  style: const TextStyle(color: Colors.white, fontSize: 10, fontWeight: FontWeight.w700, letterSpacing: 0.8),
                ),
              ],
            ),
          ),
        ),
        Positioned(
          right: 14,
          top: 8,
          child: IconButton.filledTonal(
            tooltip: _torchOn ? 'Matikan flash' : 'Nyalakan flash',
            onPressed: (_cam == null || !_torchAvailable || _inFlight) ? null : _toggleTorch,
            style: IconButton.styleFrom(
              backgroundColor: Colors.black.withValues(alpha: 0.5),
              foregroundColor: Colors.white,
            ),
            icon: Icon(_torchOn ? Icons.flash_on : Icons.flash_off),
          ),
        ),
        if (_alert != null)
          Positioned.fill(
            child: IgnorePointer(
              child: DecoratedBox(
                decoration: BoxDecoration(
                  border: Border.all(color: _statusColor.withValues(alpha: 0.9), width: 5),
                ),
              ),
            ),
          ),
        Positioned(
          left: 16,
          right: 16,
          bottom: 14,
          child: Text(
            _running
                ? 'Arahkan kamera ke ${_kategori[_kat]?.toLowerCase()} dan tahan stabil.'
                : 'Pastikan objek terlihat jelas dan mendapat cahaya cukup.',
            textAlign: TextAlign.center,
            style: const TextStyle(color: Colors.white, fontSize: 11, shadows: [Shadow(color: Colors.black87, blurRadius: 6)]),
          ),
        ),
      ],
    );
  }

  Widget _statusCard() {
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: _statusSurface,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: _statusColor.withValues(alpha: 0.25)),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(
            switch (_status) {
              'aman' => Icons.verified_outlined,
              'perhatian' => Icons.info_outline,
              'bahaya' || 'error' => Icons.warning_amber_rounded,
              'ulang' => Icons.camera_alt_outlined,
              'memindai' => Icons.radar,
              _ => Icons.shield_outlined,
            },
            color: _statusColor,
            size: 24,
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(_statusLabel, style: TextStyle(color: _statusColor, fontWeight: FontWeight.w800, fontSize: 11, letterSpacing: 0.7)),
                const SizedBox(height: 4),
                Text(_statusMessage, style: const TextStyle(color: _deepGreen, fontSize: 12, height: 1.35)),
                if (_catatan != null && _catatan!.isNotEmpty && _status != 'aman') ...[
                  const SizedBox(height: 4),
                  Text('Catatan AI: $_catatan', style: const TextStyle(color: _deepGreen, fontSize: 11)),
                ],
                if (_alert != null && _alarmOn) ...[
                  const SizedBox(height: 10),
                  Align(
                    alignment: Alignment.centerLeft,
                    child: FilledButton.tonalIcon(
                      onPressed: _silence,
                      icon: const Icon(Icons.volume_off, size: 17),
                      label: const Text('Matikan alarm'),
                      style: FilledButton.styleFrom(foregroundColor: _red),
                    ),
                  ),
                ],
              ],
            ),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: selfSurveyBackground,
      appBar: AppBar(
        backgroundColor: _deepGreen,
        foregroundColor: Colors.white,
        title: const Text('Pemeriksaan Hunian', style: TextStyle(fontSize: 17, fontWeight: FontWeight.w700)),
        actions: [
          Padding(
            padding: const EdgeInsets.only(right: 14),
            child: Center(
              child: Text('$_frames/$_maxFrames', style: const TextStyle(color: Colors.white70, fontSize: 12)),
            ),
          ),
        ],
      ),
      body: Column(
        children: [
          Expanded(flex: 5, child: _cameraPreview()),
          Expanded(
            flex: 6,
            child: SingleChildScrollView(
              padding: const EdgeInsets.fromLTRB(16, 14, 16, 18),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  const Text('PILIH BAGIAN YANG DIPERIKSA', style: TextStyle(color: _deepGreen, fontSize: 11, fontWeight: FontWeight.w800, letterSpacing: 0.7)),
                  const SizedBox(height: 8),
                  Wrap(
                    spacing: 7,
                    runSpacing: 3,
                    children: [
                      for (final entry in _kategori.entries)
                        ChoiceChip(
                          label: Text(entry.value),
                          selected: _kat == entry.key,
                          onSelected: _running ? null : (_) => setState(() => _kat = entry.key),
                          selectedColor: _softGreen,
                          backgroundColor: Colors.white,
                          side: BorderSide(color: _kat == entry.key ? _green : const Color(0xFFD7E2DE)),
                          labelStyle: TextStyle(color: _kat == entry.key ? _deepGreen : const Color(0xFF52645F), fontWeight: _kat == entry.key ? FontWeight.w700 : FontWeight.w500, fontSize: 12),
                          avatar: _kat == entry.key ? const Icon(Icons.check_circle, size: 16, color: _green) : null,
                        ),
                    ],
                  ),
                  const SizedBox(height: 10),
                  _statusCard(),
                  const SizedBox(height: 10),
                  Row(
                    children: [
                      Icon(Icons.timer_outlined, size: 15, color: Colors.blueGrey.shade600),
                      const SizedBox(width: 5),
                      Expanded(child: Text('Foto dianalisis setiap 6 detik • maksimal 40 foto/sesi', style: TextStyle(color: Colors.blueGrey.shade700, fontSize: 10))),
                    ],
                  ),
                  if (_error != null) ...[
                    const SizedBox(height: 7),
                    Text(_error!, style: const TextStyle(color: _red, fontSize: 11)),
                  ],
                  if (_temuan.isNotEmpty) ...[
                    const SizedBox(height: 12),
                    const Text('TEMUAN PADA SESI INI', style: TextStyle(color: _deepGreen, fontSize: 11, fontWeight: FontWeight.w800, letterSpacing: 0.7)),
                    const SizedBox(height: 6),
                    for (final finding in _temuan.take(8))
                      Container(
                        margin: const EdgeInsets.only(bottom: 6),
                        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                        decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(10)),
                        child: Row(
                          children: [
                            Container(width: 7, height: 7, decoration: BoxDecoration(color: _severityColor(finding['keparahan']?.toString()), shape: BoxShape.circle)),
                            const SizedBox(width: 8),
                            Expanded(child: Text(_pretty(finding['jenis']), style: const TextStyle(color: _deepGreen, fontSize: 12, fontWeight: FontWeight.w600))),
                            Text('${(_confidence(finding) * 100).round()}%', style: TextStyle(color: Colors.blueGrey.shade600, fontSize: 11)),
                          ],
                        ),
                      ),
                  ],
                  const SizedBox(height: 10),
                  SizedBox(
                    height: 48,
                    child: FilledButton.icon(
                      onPressed: _cam == null ? null : (_running ? () => _stop() : _start),
                      style: FilledButton.styleFrom(
                        backgroundColor: _running ? const Color(0xFF9F3434) : _green,
                        foregroundColor: Colors.white,
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                      ),
                      icon: Icon(_running ? Icons.stop_circle_outlined : Icons.center_focus_strong),
                      label: Text(_running ? 'HENTIKAN PEMERIKSAAN' : 'MULAI PEMERIKSAAN', style: const TextStyle(fontWeight: FontWeight.w800, letterSpacing: 0.5)),
                    ),
                  ),
                  const SizedBox(height: 8),
                  const Text(
                    'Hasil merupakan indikasi visual AI. Foto tidak dapat memastikan kualitas mikrobiologi air, kekuatan struktur, atau kondisi bagian yang tertutup.',
                    textAlign: TextAlign.center,
                    style: TextStyle(color: Color(0xFF71817C), fontSize: 9, height: 1.35),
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
