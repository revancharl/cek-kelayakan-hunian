import 'dart:convert';
import 'package:http/http.dart' as http;

/// Ganti saat build: flutter run --dart-define=API_BASE=https://xxx.run.app
/// 10.0.2.2 = localhost komputer dari emulator Android.
const apiBase = String.fromEnvironment('API_BASE', defaultValue: 'http://10.0.2.2:8080');

class ApiException implements Exception {
  final String message;
  ApiException(this.message);
  @override
  String toString() => message;
}

class Api {
  static Map<String, dynamic> _decode(http.Response r) {
    final body = jsonDecode(utf8.decode(r.bodyBytes));
    if (r.statusCode != 200) {
      final msg = body is Map && body['error'] != null ? body['error'] : 'Server error ${r.statusCode}';
      throw ApiException(msg.toString());
    }
    return body as Map<String, dynamic>;
  }

  static Future<Map<String, dynamic>> assess({
    required double lat,
    required double lon,
    double? facing,
    List<Map<String, dynamic>> findings = const [],
  }) async {
    try {
      final r = await http
          .post(
            Uri.parse('$apiBase/assess'),
            headers: {'Content-Type': 'application/json'},
            body: jsonEncode({'lat': lat, 'lon': lon, 'facing': facing, 'findings': findings}),
          )
          .timeout(const Duration(seconds: 45));
      return _decode(r);
    } on ApiException {
      rethrow;
    } catch (e) {
      throw ApiException('Tidak bisa terhubung ke server. Cek koneksi dan alamat API.');
    }
  }

  static Future<Map<String, dynamic>> analyzePhoto({
    required List<int> bytes,
    required String mimeType,
    required String kategori,
  }) async {
    try {
      final r = await http
          .post(
            Uri.parse('$apiBase/analyze-photo'),
            headers: {'Content-Type': 'application/json'},
            body: jsonEncode({
              'imageBase64': base64Encode(bytes),
              'mimeType': mimeType,
              'kategori': kategori,
            }),
          )
          .timeout(const Duration(seconds: 60));
      return _decode(r);
    } on ApiException {
      rethrow;
    } catch (e) {
      throw ApiException('Tidak bisa terhubung ke server. Cek koneksi dan alamat API.');
    }
  }
}
