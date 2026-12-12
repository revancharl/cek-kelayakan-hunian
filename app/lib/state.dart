import 'package:flutter/foundation.dart';
import 'package:latlong2/latlong.dart';

/// State sesi penilaian: lokasi pin, arah hadap rumah, dan temuan foto.
class Session extends ChangeNotifier {
  static const _rank = {'ringan': 1, 'sedang': 2, 'berat': 3};

  LatLng? pin;
  double? facing; // derajat kompas, 0 = utara
  final List<Map<String, dynamic>> findings = [];

  void setPin(LatLng p) {
    // Pindah lokasi = temuan foto lama tidak relevan lagi.
    if (pin != null && (pin!.latitude != p.latitude || pin!.longitude != p.longitude)) {
      findings.clear();
    }
    pin = p;
    notifyListeners();
  }

  void setFacing(double? f) {
    facing = f;
    notifyListeners();
  }

  /// Satu temuan per (kategori, jenis): yang paling parah yang disimpan.
  /// Penting untuk scan langsung, supaya frame berulang dari objek yang sama
  /// tidak menggandakan penalti skor maupun estimasi biaya.
  void upsertFinding(Map<String, dynamic> f) {
    final i = findings.indexWhere((e) => e['kategori'] == f['kategori'] && e['jenis'] == f['jenis']);
    if (i < 0) {
      findings.add(f);
    } else if ((_rank[f['keparahan']] ?? 0) >= (_rank[findings[i]['keparahan']] ?? 0)) {
      findings[i] = f;
    }
    notifyListeners();
  }

  void clearFindings() {
    findings.clear();
    notifyListeners();
  }
}

final session = Session();
