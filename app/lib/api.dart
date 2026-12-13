import 'dart:async';
import 'dart:convert';

import 'package:http/http.dart' as http;

/// Default production API. Override only for local development with:
/// --dart-define=API_BASE=http://10.0.2.2:8080
final String apiBase = const String.fromEnvironment(
  'API_BASE',
  defaultValue: 'https://cek-hunian-api.vercel.app',
).replaceFirst(RegExp(r'/+$'), '');

class ApiException implements Exception {
  final String message;
  final int? statusCode;

  const ApiException(this.message, {this.statusCode});

  @override
  String toString() => message;
}

class Api {
  static Uri _uri(String path) => Uri.parse('$apiBase$path');

  static Map<String, dynamic> _decode(http.Response response) {
    dynamic decoded;
    try {
      decoded = jsonDecode(utf8.decode(response.bodyBytes));
    } on FormatException {
      final preview = utf8.decode(response.bodyBytes, allowMalformed: true);
      throw ApiException(
        'Server mengirim respons yang bukan JSON (HTTP ${response.statusCode}). '
        '${preview.length > 180 ? preview.substring(0, 180) : preview}',
        statusCode: response.statusCode,
      );
    }

    if (response.statusCode < 200 || response.statusCode >= 300) {
      final message = decoded is Map && decoded['error'] != null
          ? decoded['error'].toString()
          : 'Server mengembalikan HTTP ${response.statusCode}.';
      throw ApiException(message, statusCode: response.statusCode);
    }

    if (decoded is! Map<String, dynamic>) {
      throw const ApiException('Format respons server tidak sesuai.');
    }
    return decoded;
  }

  static Future<Map<String, dynamic>> health() async {
    try {
      final response = await http
          .get(_uri('/health'), headers: const {'Accept': 'application/json'})
          .timeout(const Duration(seconds: 15));
      return _decode(response);
    } on ApiException {
      rethrow;
    } on TimeoutException {
      throw ApiException('Server terlalu lama merespons. Periksa koneksi internet.');
    } catch (error) {
      throw ApiException('Tidak dapat menghubungi $apiBase. Detail: $error');
    }
  }

  static Future<Map<String, dynamic>> assess({
    required double lat,
    required double lon,
    double? facing,
    List<Map<String, dynamic>> findings = const [],
  }) async {
    try {
      final response = await http
          .post(
            _uri('/assess'),
            headers: const {
              'Content-Type': 'application/json',
              'Accept': 'application/json',
            },
            body: jsonEncode({
              'lat': lat,
              'lon': lon,
              'facing': facing,
              'findings': findings,
            }),
          )
          .timeout(const Duration(seconds: 60));
      return _decode(response);
    } on ApiException {
      rethrow;
    } on TimeoutException {
      throw ApiException('Penilaian melewati batas waktu. Coba lagi saat koneksi stabil.');
    } catch (error) {
      throw ApiException('Tidak dapat menghubungi API Self Survey ($apiBase). Detail: $error');
    }
  }

  static Future<Map<String, dynamic>> analyzePhoto({
    required List<int> bytes,
    required String mimeType,
    required String kategori,
  }) async {
    if (bytes.length > 3 * 1024 * 1024) {
      throw const ApiException('Foto terlalu besar (maksimal 3 MB). Ambil ulang dengan kualitas lebih rendah.');
    }
    try {
      final response = await http
          .post(
            _uri('/analyze-photo'),
            headers: const {
              'Content-Type': 'application/json',
              'Accept': 'application/json',
            },
            body: jsonEncode({
              'imageBase64': base64Encode(bytes),
              'mimeType': mimeType,
              'kategori': kategori,
            }),
          )
          .timeout(const Duration(seconds: 90));
      return _decode(response);
    } on ApiException {
      rethrow;
    } on TimeoutException {
      throw ApiException('Analisis foto terlalu lama. Coba foto yang lebih kecil atau ulangi.');
    } catch (error) {
      throw ApiException('Tidak dapat menghubungi API Self Survey ($apiBase). Detail: $error');
    }
  }
}
