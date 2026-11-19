class Session {
  const Session({
    required this.accessToken,
    required this.refreshToken,
    required this.userId,
    required this.role,
    this.displayName,
    this.phone,
  });

  final String accessToken;
  final String refreshToken;
  final String userId;
  final String role;
  final String? displayName;
  final String? phone;

  factory Session.fromJson(Map<String, dynamic> json) {
    final user = json['user'] as Map<String, dynamic>;
    return Session(
      accessToken: json['accessToken'] as String,
      refreshToken: json['refreshToken'] as String,
      userId: user['id'] as String,
      role: user['role'] as String,
      displayName: user['displayName'] as String?,
      phone: user['phone'] as String?,
    );
  }
}

class ServiceOption {
  const ServiceOption({required this.id, required this.kind, required this.nameAr, required this.priceDeltaHalalas});
  final String id;
  final String kind;
  final String nameAr;
  final int priceDeltaHalalas;

  factory ServiceOption.fromJson(Map<String, dynamic> json) => ServiceOption(
        id: json['id'] as String,
        kind: json['kind'] as String,
        nameAr: json['nameAr'] as String,
        priceDeltaHalalas: (json['priceDeltaHalalas'] as num?)?.toInt() ?? 0,
      );
}

class CatalogService {
  const CatalogService({
    required this.id,
    required this.slug,
    required this.nameAr,
    required this.descriptionAr,
    required this.basePriceHalalas,
    required this.unitLabelAr,
    required this.durationMinutes,
    required this.maxQuantity,
    required this.options,
  });

  final String id;
  final String slug;
  final String nameAr;
  final String descriptionAr;
  final int basePriceHalalas;
  final String unitLabelAr;
  final int durationMinutes;
  final int maxQuantity;
  final List<ServiceOption> options;

  factory CatalogService.fromJson(Map<String, dynamic> json) => CatalogService(
        id: json['id'] as String,
        slug: json['slug'] as String,
        nameAr: json['nameAr'] as String,
        descriptionAr: (json['descriptionAr'] as String?) ?? '',
        basePriceHalalas: ((json['basePriceHalalas'] ?? json['fromPriceHalalas']) as num).toInt(),
        unitLabelAr: (json['unitLabelAr'] as String?) ?? 'وحدة',
        durationMinutes: (json['durationMinutes'] as num?)?.toInt() ?? 60,
        maxQuantity: (json['maxQuantity'] as num?)?.toInt() ?? 8,
        options: ((json['options'] as List<dynamic>?) ?? const [])
            .map((entry) => ServiceOption.fromJson(entry as Map<String, dynamic>))
            .toList(),
      );
}

class Address {
  const Address({
    required this.id,
    required this.label,
    required this.district,
    required this.street,
    this.building,
    this.zoneNameAr,
  });

  final String id;
  final String label;
  final String district;
  final String street;
  final String? building;
  final String? zoneNameAr;

  factory Address.fromJson(Map<String, dynamic> json) => Address(
        id: json['id'] as String,
        label: json['label'] as String,
        district: json['district'] as String,
        street: json['street'] as String,
        building: json['building'] as String?,
        zoneNameAr: json['zoneNameAr'] as String?,
      );
}

class PriceLine {
  const PriceLine({required this.descriptionAr, required this.quantity, required this.lineTotalHalalas});
  final String descriptionAr;
  final int quantity;
  final int lineTotalHalalas;

  factory PriceLine.fromJson(Map<String, dynamic> json) => PriceLine(
        descriptionAr: json['descriptionAr'] as String,
        quantity: (json['quantity'] as num).toInt(),
        lineTotalHalalas: (json['lineTotalHalalas'] as num).toInt(),
      );
}

class PricePreview {
  const PricePreview({
    required this.lines,
    required this.subtotalHalalas,
    required this.discountHalalas,
    required this.taxHalalas,
    required this.totalHalalas,
    required this.durationMinutes,
    required this.pricingHash,
    required this.quoteRequired,
  });

  final List<PriceLine> lines;
  final int subtotalHalalas;
  final int discountHalalas;
  final int taxHalalas;
  final int totalHalalas;
  final int durationMinutes;
  final String pricingHash;
  final bool quoteRequired;

  factory PricePreview.fromJson(Map<String, dynamic> json) => PricePreview(
        lines: ((json['lines'] as List<dynamic>?) ?? const [])
            .map((entry) => PriceLine.fromJson(entry as Map<String, dynamic>))
            .toList(),
        subtotalHalalas: (json['subtotalHalalas'] as num).toInt(),
        discountHalalas: (json['discountHalalas'] as num).toInt(),
        taxHalalas: (json['taxHalalas'] as num).toInt(),
        totalHalalas: (json['totalHalalas'] as num).toInt(),
        durationMinutes: (json['durationMinutes'] as num).toInt(),
        pricingHash: json['pricingHash'] as String,
        quoteRequired: (json['quoteRequired'] as bool?) ?? false,
      );
}

class Slot {
  const Slot({required this.start, required this.end});
  final DateTime start;
  final DateTime end;

  factory Slot.fromJson(Map<String, dynamic> json) => Slot(
        start: DateTime.parse(json['start'] as String),
        end: DateTime.parse(json['end'] as String),
      );
}

class BookingSummary {
  const BookingSummary({
    required this.id,
    required this.bookingNumber,
    required this.status,
    required this.totalHalalas,
    required this.slotStart,
  });

  final String id;
  final String bookingNumber;
  final String status;
  final int totalHalalas;
  final DateTime slotStart;

  factory BookingSummary.fromJson(Map<String, dynamic> json) => BookingSummary(
        id: json['id'] as String,
        bookingNumber: json['bookingNumber'] as String,
        status: json['status'] as String,
        totalHalalas: (json['totalHalalas'] as num).toInt(),
        slotStart: DateTime.parse(json['slotStart'] as String),
      );
}
