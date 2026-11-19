import 'dart:convert';

import 'package:http/http.dart' as http;

import '../models.dart';

class ApiException implements Exception {
  ApiException(this.message, {this.status, this.code});
  final String message;
  final int? status;
  final String? code;

  @override
  String toString() => message;
}

/// REST client for the Buraidah API. Money stays integer halalas end-to-end.
class ApiClient {
  ApiClient({required this.baseUrl, http.Client? client}) : _client = client ?? http.Client();

  final String baseUrl;
  final http.Client _client;
  String? _token;

  void setToken(String? token) => _token = token;

  Map<String, String> _headers({bool json = false}) => {
        if (json) 'content-type': 'application/json',
        if (_token != null) 'authorization': 'Bearer $_token',
      };

  Future<Map<String, dynamic>> _decode(http.Response response) async {
    final body = response.body.isEmpty ? <String, dynamic>{} : jsonDecode(response.body) as Map<String, dynamic>;
    if (response.statusCode >= 400) {
      throw ApiException(
        (body['detail'] ?? body['message'] ?? 'تعذر تنفيذ الطلب').toString(),
        status: response.statusCode,
        code: body['code'] as String?,
      );
    }
    return body;
  }

  Future<String> requestOtp(String phone) async {
    final response = await _client.post(
      Uri.parse('$baseUrl/auth/otp/request'),
      headers: _headers(json: true),
      body: jsonEncode({'phone': phone}),
    );
    final body = await _decode(response);
    return body['devCode'] as String? ?? '';
  }

  Future<Session> verifyOtp({required String phone, required String code, required String deviceId}) async {
    final response = await _client.post(
      Uri.parse('$baseUrl/auth/otp/verify'),
      headers: _headers(json: true),
      body: jsonEncode({'phone': phone, 'code': code, 'deviceId': deviceId}),
    );
    return Session.fromJson(await _decode(response));
  }

  Future<List<CatalogService>> services() async {
    final response = await _client.get(Uri.parse('$baseUrl/catalog/services'), headers: _headers());
    if (response.statusCode >= 400) await _decode(response);
    final list = jsonDecode(response.body) as List<dynamic>;
    return list.map((entry) => CatalogService.fromJson(entry as Map<String, dynamic>)).toList();
  }

  Future<List<Address>> addresses() async {
    final response = await _client.get(Uri.parse('$baseUrl/me/addresses'), headers: _headers());
    final body = await _decode(response);
    final list = body['items'] as List<dynamic>? ?? (body['addresses'] as List<dynamic>?) ?? const [];
    return list.map((entry) => Address.fromJson(entry as Map<String, dynamic>)).toList();
  }

  Future<Address> createAddress({
    required String label,
    required String district,
    required String street,
    required double lat,
    required double lng,
  }) async {
    final response = await _client.post(
      Uri.parse('$baseUrl/me/addresses'),
      headers: _headers(json: true),
      body: jsonEncode({'label': label, 'district': district, 'street': street, 'lat': lat, 'lng': lng}),
    );
    return Address.fromJson(await _decode(response));
  }

  Future<PricePreview> preview({
    required String serviceId,
    required int quantity,
    required String addressId,
    List<String> optionIds = const [],
  }) async {
    final response = await _client.post(
      Uri.parse('$baseUrl/pricing/preview'),
      headers: _headers(json: true),
      body: jsonEncode({
        'items': [
          {'serviceId': serviceId, 'quantity': quantity, 'optionIds': optionIds, 'addOnIds': <String>[]},
        ],
        'addressId': addressId,
      }),
    );
    return PricePreview.fromJson(await _decode(response));
  }

  Future<List<Slot>> availability({required String date, required String serviceId, required String addressId}) async {
    final uri = Uri.parse('$baseUrl/availability').replace(queryParameters: {
      'date': date,
      'serviceId': serviceId,
      'addressId': addressId,
    });
    final response = await _client.get(uri, headers: _headers());
    final body = await _decode(response);
    return ((body['slots'] as List<dynamic>?) ?? const [])
        .map((entry) => Slot.fromJson(entry as Map<String, dynamic>))
        .toList();
  }

  Future<Map<String, dynamic>> holdSlot({
    required String addressId,
    required DateTime slotStart,
    required int durationMinutes,
  }) async {
    final response = await _client.post(
      Uri.parse('$baseUrl/slot-holds'),
      headers: _headers(json: true),
      body: jsonEncode({
        'addressId': addressId,
        'slotStart': slotStart.toUtc().toIso8601String(),
        'durationMinutes': durationMinutes,
      }),
    );
    return _decode(response);
  }

  Future<Map<String, dynamic>> createBooking({
    required String serviceId,
    required int quantity,
    required String addressId,
    required DateTime slotStart,
    required String slotHoldId,
    required String pricingHash,
    required String idempotencyKey,
    String? notes,
  }) async {
    final response = await _client.post(
      Uri.parse('$baseUrl/bookings'),
      headers: {..._headers(json: true), 'idempotency-key': idempotencyKey},
      body: jsonEncode({
        'items': [
          {'serviceId': serviceId, 'quantity': quantity, 'optionIds': <String>[], 'addOnIds': <String>[]},
        ],
        'addressId': addressId,
        'slotStart': slotStart.toUtc().toIso8601String(),
        'slotHoldId': slotHoldId,
        'pricingHash': pricingHash,
        'paymentMethod': 'online',
        if (notes != null && notes.isNotEmpty) 'notes': notes,
      }),
    );
    return _decode(response);
  }

  Future<Map<String, dynamic>> createPaymentIntent({
    required String bookingId,
    required String idempotencyKey,
  }) async {
    final response = await _client.post(
      Uri.parse('$baseUrl/bookings/$bookingId/payment-intent'),
      headers: {..._headers(json: true), 'idempotency-key': idempotencyKey},
    );
    return _decode(response);
  }

  Future<List<BookingSummary>> bookings() async {
    final response = await _client.get(Uri.parse('$baseUrl/bookings'), headers: _headers());
    if (response.statusCode >= 400) await _decode(response);
    final list = jsonDecode(response.body) as List<dynamic>;
    return list.map((entry) => BookingSummary.fromJson(entry as Map<String, dynamic>)).toList();
  }

  Future<Map<String, dynamic>> booking(String bookingId) async {
    final response = await _client.get(Uri.parse('$baseUrl/bookings/$bookingId'), headers: _headers());
    return _decode(response);
  }
}
