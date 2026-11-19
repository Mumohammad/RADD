/// Formats integer halalas without floating point arithmetic.
String formatHalalas(int halalas) {
  final sign = halalas < 0 ? '-' : '';
  final absolute = halalas.abs();
  final whole = absolute ~/ 100;
  final fraction = (absolute % 100).toString().padLeft(2, '0');
  return '$sign$whole.$fraction ر.س';
}

/// Business timestamps are stored in UTC and displayed in Asia/Riyadh (UTC+3).
String formatRiyadh(DateTime value) {
  final riyadh = value.toUtc().add(const Duration(hours: 3));
  final date = '${riyadh.year}-${riyadh.month.toString().padLeft(2, '0')}-${riyadh.day.toString().padLeft(2, '0')}';
  final time = '${riyadh.hour.toString().padLeft(2, '0')}:${riyadh.minute.toString().padLeft(2, '0')}';
  return '$date · $time';
}

String dateOnlyRiyadh(DateTime value) {
  final riyadh = value.toUtc().add(const Duration(hours: 3));
  return '${riyadh.year}-${riyadh.month.toString().padLeft(2, '0')}-${riyadh.day.toString().padLeft(2, '0')}';
}
