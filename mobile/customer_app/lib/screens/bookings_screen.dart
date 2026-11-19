import 'package:flutter/material.dart';

import '../api/api_client.dart';
import '../format.dart';
import '../models.dart';
import '../theme.dart';

const statusLabels = {
  'awaiting_payment': 'بانتظار الدفع',
  'confirmed': 'مؤكد',
  'assigned': 'تم إسناد الفريق',
  'en_route': 'الفريق في الطريق',
  'arrived': 'وصل الفريق',
  'in_progress': 'جاري التنفيذ',
  'completed': 'مكتمل',
  'cancelled_by_customer': 'ملغي',
  'cancelled_by_company': 'ملغي من الشركة',
  'refund_pending': 'قيد الاسترداد',
  'refunded': 'مسترد',
  'payment_failed': 'فشل الدفع',
  'quote_requested': 'بانتظار عرض السعر',
};

class BookingsScreen extends StatefulWidget {
  const BookingsScreen({super.key, required this.api});
  final ApiClient api;

  @override
  State<BookingsScreen> createState() => _BookingsScreenState();
}

class _BookingsScreenState extends State<BookingsScreen> {
  late Future<List<BookingSummary>> future = widget.api.bookings();

  @override
  Widget build(BuildContext context) {
    return RefreshIndicator(
      color: AppColors.palm,
      backgroundColor: AppColors.surface,
      onRefresh: () async => setState(() => future = widget.api.bookings()),
      child: FutureBuilder<List<BookingSummary>>(
        future: future,
        builder: (context, snapshot) {
          if (snapshot.connectionState == ConnectionState.waiting) {
            return const Center(child: CircularProgressIndicator(strokeWidth: 2.4));
          }
          if (snapshot.hasError) {
            return ListView(
              padding: const EdgeInsets.all(24),
              children: [
                Text(
                  '${snapshot.error}',
                  textAlign: TextAlign.center,
                  style: Theme.of(context).textTheme.bodyMedium,
                ),
              ],
            );
          }
          final bookings = snapshot.data ?? const [];
          if (bookings.isEmpty) {
            return ListView(
              padding: const EdgeInsets.fromLTRB(16, 20, 16, 28),
              children: [
                Text('حجوزاتي', style: Theme.of(context).textTheme.headlineMedium),
                const SizedBox(height: 4),
                Text(
                  'تابع مواعيدك وحالة كل طلب من هنا.',
                  style: Theme.of(context).textTheme.bodySmall,
                ),
                const SizedBox(height: 28),
                Container(
                  padding: const EdgeInsets.symmetric(vertical: 48, horizontal: 24),
                  decoration: BoxDecoration(
                    color: AppColors.surface,
                    borderRadius: BorderRadius.circular(22),
                    border: Border.all(color: AppColors.line),
                  ),
                  child: Column(
                    children: [
                      Container(
                        padding: const EdgeInsets.all(15),
                        decoration: const BoxDecoration(
                          color: AppColors.palmSoft,
                          shape: BoxShape.circle,
                        ),
                        child: const Icon(
                          Icons.event_available_rounded,
                          color: AppColors.palm,
                          size: 28,
                        ),
                      ),
                      const SizedBox(height: 14),
                      Text(
                        'لا حجوزات بعد',
                        style: Theme.of(context).textTheme.titleMedium,
                      ),
                      const SizedBox(height: 4),
                      Text(
                        'اختر خدمة من التبويب الأول وحدد موعدك.',
                        textAlign: TextAlign.center,
                        style: Theme.of(context).textTheme.bodySmall,
                      ),
                    ],
                  ),
                ),
              ],
            );
          }
          return ListView.separated(
            padding: const EdgeInsets.fromLTRB(16, 20, 16, 28),
            itemCount: bookings.length + 1,
            separatorBuilder: (_, __) => const SizedBox(height: 10),
            itemBuilder: (context, index) {
              if (index == 0) {
                return Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Text(
                          'حجوزاتي',
                          style: Theme.of(context).textTheme.headlineMedium,
                        ),
                        const SizedBox(width: 8),
                        Container(
                          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                          decoration: BoxDecoration(
                            color: AppColors.palmSoft,
                            borderRadius: BorderRadius.circular(99),
                          ),
                          child: Text(
                            '${bookings.length}',
                            style: const TextStyle(
                              fontSize: 11,
                              fontWeight: FontWeight.w600,
                              color: AppColors.palm,
                            ),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 4),
                    Text(
                      'تابع مواعيدك وحالة كل طلب من هنا.',
                      style: Theme.of(context).textTheme.bodySmall,
                    ),
                    const SizedBox(height: 14),
                  ],
                );
              }
              final booking = bookings[index - 1];
              return _BookingCard(booking: booking);
            },
          );
        },
      ),
    );
  }
}

class _BookingCard extends StatelessWidget {
  const _BookingCard({required this.booking});
  final BookingSummary booking;

  @override
  Widget build(BuildContext context) {
    final label = statusLabels[booking.status] ?? booking.status;
    final isClosed = booking.status.startsWith('cancelled') ||
        booking.status == 'completed' ||
        booking.status == 'refunded';

    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: AppColors.line),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Container(
                width: 38,
                height: 38,
                decoration: BoxDecoration(
                  color: isClosed ? AppColors.paper : AppColors.palmSoft,
                  borderRadius: BorderRadius.circular(12),
                ),
                child: Icon(
                  isClosed ? Icons.check_rounded : Icons.event_note_rounded,
                  size: 19,
                  color: isClosed ? AppColors.muted : AppColors.palm,
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      booking.bookingNumber,
                      style: Theme.of(context).textTheme.titleMedium,
                    ),
                    const SizedBox(height: 2),
                    Text(
                      formatRiyadh(booking.slotStart),
                      style: Theme.of(context).textTheme.bodySmall,
                    ),
                  ],
                ),
              ),
              StatusPill(label: label, status: booking.status),
            ],
          ),
          const SizedBox(height: 12),
          const Divider(),
          const SizedBox(height: 10),
          Row(
            children: [
              Text(
                'الإجمالي',
                style: Theme.of(context).textTheme.bodySmall,
              ),
              const Spacer(),
              Text(
                formatHalalas(booking.totalHalalas),
                style: const TextStyle(
                  fontSize: 16,
                  fontWeight: FontWeight.w700,
                  color: AppColors.ink,
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
