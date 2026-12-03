import 'dart:convert';
import 'dart:io';
import 'dart:math';

import 'package:flutter/services.dart';

const defaultServer = String.fromEnvironment(
  'BGR_SERVER_URL',
  defaultValue: 'https://iwk.gardik.my.id',
);

class BgrError implements Exception {
  const BgrError(this.message, [this.status]);
  final String message;
  final int? status;
}

class BgrApi {
  static const _sessionStore = MethodChannel('kas_bgr/session');
  static const _sessionCookie = 'connect.sid';
  final _client = HttpClient()..connectionTimeout = const Duration(seconds: 12);
  final _cookies = <String, Cookie>{};
  Uri? _base;
  String? _csrf;

  static String newId() {
    final random = Random.secure();
    return List.generate(
      12,
      (_) => random.nextInt(256).toRadixString(16).padLeft(2, '0'),
    ).join();
  }

  static Uri serverUri(String input) {
    final uri = Uri.tryParse(input.trim());
    if (uri == null ||
        !uri.hasAuthority ||
        uri.host.isEmpty ||
        uri.userInfo.isNotEmpty ||
        uri.hasQuery ||
        uri.hasFragment ||
        !['', '/'].contains(uri.path)) {
      throw const BgrError(
        'Isi alamat dasar server, misalnya https://kas.contoh.id.',
      );
    }
    final bytes = InternetAddress.tryParse(uri.host)?.rawAddress;
    final local =
        bytes != null &&
        bytes.length == 4 &&
        (bytes[0] == 10 ||
            bytes[0] == 127 ||
            (bytes[0] == 192 && bytes[1] == 168) ||
            (bytes[0] == 172 && bytes[1] >= 16 && bytes[1] <= 31));
    final configured = Uri.tryParse(defaultServer);
    final configuredHttp =
        configured?.scheme == 'http' &&
        uri.host == configured?.host &&
        uri.port == configured?.port;
    if (uri.scheme != 'https' &&
        !(uri.scheme == 'http' && (local || configuredHttp))) {
      throw const BgrError(
        'Gunakan HTTPS, atau HTTP dengan IP jaringan lokal.',
      );
    }
    return uri;
  }

  Future<Map<String, dynamic>> _request(
    String path, [
    Map<String, Object?>? body,
  ]) async {
    final request = await _client.openUrl(
      body == null ? 'GET' : 'POST',
      _base!.resolve(path),
    );
    request.followRedirects = false;
    request.headers.set(HttpHeaders.acceptHeader, 'application/json');
    request.cookies.addAll(_cookies.values);
    if (body != null) {
      request.headers.contentType = ContentType.json;
      request.write(jsonEncode(body));
    }
    final response = await request.close().timeout(const Duration(seconds: 20));
    final location = response.headers.value(HttpHeaders.locationHeader);
    if (body == null &&
        _base!.scheme == 'http' &&
        _cookies.isEmpty &&
        response.isRedirect &&
        location != null) {
      final target = _base!.resolve(location);
      if (target.scheme == 'https' &&
          target.host == _base!.host &&
          target.userInfo.isEmpty &&
          target.path == path) {
        await response.drain<void>();
        _base = target.replace(path: '/', query: null, fragment: null);
        return _request(path);
      }
    }
    for (final cookie in response.cookies) {
      if (cookie.maxAge == 0) {
        _cookies.remove(cookie.name);
      } else {
        _cookies[cookie.name] = cookie;
      }
    }
    final text = await utf8.decoder
        .bind(response)
        .join()
        .timeout(const Duration(seconds: 20));
    Object? result;
    try {
      result = jsonDecode(text);
    } on FormatException {
      /* handled below */
    }
    if (response.statusCode < 200 ||
        response.statusCode >= 300 ||
        result is! Map<String, dynamic>) {
      final message = result is Map<String, dynamic> ? result['message'] : null;
      throw BgrError(
        message is String
            ? message
            : 'Server tidak dapat memproses permintaan (${response.statusCode}).',
        response.statusCode,
      );
    }
    return result;
  }

  Future<String> login(String server, String username, String password) async {
    clear();
    _base = serverUri(server);
    final challenge = await _request('/api/bgr-mobile/login');
    final result = await _request('/api/bgr-mobile/login', {
      'username': username,
      'password': password,
      'token': challenge['token'],
    });
    _csrf = result['csrfToken'] as String;
    final cookie = _cookies[_sessionCookie];
    if (cookie != null) {
      await _sessionStore.invokeMethod<void>(
        'write',
        jsonEncode({'server': _base.toString(), 'cookie': cookie.value}),
      );
    }
    return result['nama'] as String;
  }

  Future<String?> resume() async {
    final saved = await _sessionStore.invokeMethod<String>('read');
    if (saved == null) return null;
    final data = jsonDecode(saved) as Map<String, dynamic>;
    _base = serverUri(data['server'] as String);
    _cookies[_sessionCookie] = Cookie(_sessionCookie, data['cookie'] as String);
    try {
      final result = await _request('/api/bgr-mobile/sesi');
      _csrf = result['csrfToken'] as String;
      return result['nama'] as String;
    } on BgrError catch (error) {
      if (error.status != 401 && error.status != 403) rethrow;
      await forgetSession();
      return null;
    }
  }

  Future<Map<String, dynamic>> summary() =>
      _request('/api/bgr-mobile/ringkasan');

  Future<String> save(String kind, Map<String, Object?> data) async {
    final result = await _request('/api/bgr-mobile/$kind', {
      ...data,
      'csrfToken': _csrf,
    });
    return result['message'] as String;
  }

  Future<void> logout() async {
    try {
      await _request('/api/auth/logout', {});
    } finally {
      await forgetSession();
    }
  }

  Future<void> forgetSession() async {
    clear();
    await _sessionStore.invokeMethod<void>('clear');
  }

  void clear() {
    _csrf = null;
    _cookies.clear();
  }

  void dispose() => _client.close(force: true);
}
