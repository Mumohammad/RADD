import 'package:flutter/material.dart';

import '../api/api_client.dart';
import '../format.dart';
import '../models.dart';
import '../session_store.dart';
import '../theme.dart';
import 'bookings_screen.dart';
import 'checkout_screen.dart';

class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key, required this.api, required this.store});
  final ApiClient api;
  final SessionStore store;

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  int index = 0;
  late Future<List<CatalogService>> services = widget.api.services();

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: SafeArea(
        bottom: false,
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 12, 12, 8),
              child: Row(
                children: [
                  const BrandMark(size: 38),
                  const SizedBox(width: 10),
                  Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'رضا',
                        style: Theme.of(context).textTheme.titleLarge?.copyWith(
                              fontWeight: FontWeight.w700,
                              height: 1.1,
                            ),
                      ),
                      const SizedBox(height: 2),
                      Text(
                        index == 0 ? 'خدمات المنازل · بريدة' : 'متابعة طلباتك',
                        style: Theme.of(context).textTheme.bodySmall,
                      ),
                    ],
                  ),
                  const Spacer(),
                  IconButton(
                    tooltip: 'تسجيل الخروج',
                    onPressed: () => widget.store.clear(),
                    icon: const Icon(Icons.logout_rounded, size: 21),
                    color: AppColors.muted,
                  ),
                ],
              ),
            ),
            Expanded(
              child: IndexedStack(
                index: index,
                children: [
                  _ServicesTab(
                    services: services,
                    onRefresh: () => setState(() => services = widget.api.services()),
                    onBook: (service) => Navigator.of(context).push(
                      MaterialPageRoute(
                        builder: (_) => CheckoutScreen(api: widget.api, service: service),
                      ),
                    ),
                  ),
                  BookingsScreen(api: widget.api),
                ],
              ),
            ),
          ],
        ),
      ),
      bottomNavigationBar: Container(
        decoration: const BoxDecoration(
          border: Border(top: BorderSide(color: AppColors.line)),
        ),
        child: NavigationBar(
          selectedIndex: index,
          onDestinationSelected: (value) => setState(() => index = value),
          destinations: const [
            NavigationDestination(
              icon: Icon(Icons.grid_view_rounded),
              selectedIcon: Icon(Icons.grid_view_rounded),
              label: 'الخدمات',
            ),
            NavigationDestination(
              icon: Icon(Icons.event_note_outlined),
              selectedIcon: Icon(Icons.event_note_rounded),
              label: 'حجوزاتي',
            ),
          ],
        ),
      ),
    );
  }
}

class _ServicesTab extends StatelessWidget {
  const _ServicesTab({
    required this.services,
    required this.onRefresh,
    required this.onBook,
  });

  final Future<List<CatalogService>> services;
  final VoidCallback onRefresh;
  final void Function(CatalogService service) onBook;

  @override
  Widget build(BuildContext context) {
    return FutureBuilder<List<CatalogService>>(
      future: services,
      builder: (context, snapshot) {
        if (snapshot.connectionState == ConnectionState.waiting) {
          return const Center(child: CircularProgressIndicator(strokeWidth: 2.4));
        }
        if (snapshot.hasError) {
          return _ErrorState(message: '${snapshot.error}', onRetry: onRefresh);
        }
        final list = snapshot.data ?? const [];
        return ListView(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 28),
          children: [
            const _Hero(),
            const SizedBox(height: 22),
            Row(
              children: [
                Text(
                  'الخدمات المتاحة',
                  style: Theme.of(context).textTheme.titleLarge?.copyWith(fontSize: 17),
                ),
                const SizedBox(width: 8),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                  decoration: BoxDecoration(
                    color: AppColors.palmSoft,
                    borderRadius: BorderRadius.circular(99),
                  ),
                  child: Text(
                    '${list.length}',
                    style: const TextStyle(
                      fontSize: 11,
                      fontWeight: FontWeight.w600,
                      color: AppColors.palm,
                    ),
                  ),
                ),
                const Spacer(),
                Text('داخل بريدة', style: Theme.of(context).textTheme.bodySmall),
              ],
            ),
            const SizedBox(height: 10),
            if (list.isEmpty)
              const _EmptyState(
                icon: Icons.cleaning_services_outlined,
                message: 'لا توجد خدمات متاحة الآن.',
              )
            else
              ...list.map(
                (service) => Padding(
                  padding: const EdgeInsets.only(bottom: 12),
                  child: _ServiceCard(service: service, onBook: () => onBook(service)),
                ),
              ),
            const SizedBox(height: 4),
            Center(
              child: Text(
                'الأسعار بالريال السعودي وتُحسب نهائياً في الخادم.',
                style: Theme.of(context).textTheme.bodySmall,
                textAlign: TextAlign.center,
              ),
            ),
          ],
        );
      },
    );
  }
}

class _Hero extends StatelessWidget {
  const _Hero();

  @override
  Widget build(BuildContext context) {
    return Container(
      height: 192,
      clipBehavior: Clip.antiAlias,
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(26),
        gradient: const LinearGradient(
          begin: AlignmentDirectional.topEnd,
          end: AlignmentDirectional.bottomStart,
          colors: [Color(0xFF14513D), AppColors.palm, AppColors.palmDeep],
        ),
        boxShadow: [
          BoxShadow(
            color: AppColors.palm.withValues(alpha: 0.22),
            blurRadius: 28,
            offset: const Offset(0, 14),
          ),
        ],
      ),
      child: Stack(
        children: [
          PositionedDirectional(
            start: -42,
            bottom: -64,
            child: Container(
              width: 200,
              height: 200,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                border: Border.all(color: AppColors.lime.withValues(alpha: 0.16)),
              ),
            ),
          ),
          PositionedDirectional(
            start: 20,
            top: -55,
            child: Container(
              width: 140,
              height: 140,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                color: AppColors.lime.withValues(alpha: 0.07),
              ),
            ),
          ),
          PositionedDirectional(
            end: 16,
            top: 30,
            child: Icon(
              Icons.park_rounded,
              size: 90,
              color: AppColors.lime.withValues(alpha: 0.22),
            ),
          ),
          Padding(
            padding: const EdgeInsets.all(22),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 4),
                  decoration: BoxDecoration(
                    border: Border.all(color: Colors.white.withValues(alpha: 0.18)),
                    borderRadius: BorderRadius.circular(99),
                  ),
                  child: const Text(
                    'عناية بالمنزل والمكتب',
                    style: TextStyle(fontSize: 10.5, color: AppColors.lime),
                  ),
                ),
                const SizedBox(height: 12),
                const Text(
                  'بيتك أنظف،\nووقتك لك.',
                  style: TextStyle(
                    fontSize: 28,
                    height: 1.3,
                    fontWeight: FontWeight.w700,
                    letterSpacing: -0.5,
                    color: Colors.white,
                  ),
                ),
                const Spacer(),
                Text(
                  'فريق شركة رضا يصل إلى بابك في الموعد.',
                  style: TextStyle(
                    fontSize: 12.5,
                    color: Colors.white.withValues(alpha: 0.65),
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _ServiceCard extends StatelessWidget {
  const _ServiceCard({required this.service, required this.onBook});
  final CatalogService service;
  final VoidCallback onBook;

  @override
  Widget build(BuildContext context) {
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
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Container(
                width: 46,
                height: 46,
                decoration: BoxDecoration(
                  color: AppColors.palmSoft,
                  borderRadius: BorderRadius.circular(14),
                ),
                child: const Icon(
                  Icons.cleaning_services_rounded,
                  color: AppColors.palm,
                  size: 23,
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      service.nameAr,
                      style: Theme.of(context).textTheme.titleLarge?.copyWith(fontSize: 16),
                    ),
                    const SizedBox(height: 3),
                    Text(
                      service.descriptionAr,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.bodySmall,
                    ),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 12),
          Row(
            children: [
              _MetaChip(
                icon: Icons.schedule_rounded,
                label: '${service.durationMinutes} دقيقة',
              ),
              const SizedBox(width: 6),
              _MetaChip(
                icon: Icons.straighten_rounded,
                label: service.unitLabelAr,
              ),
              const Spacer(),
              Text(
                'من ${formatHalalas(service.basePriceHalalas)}',
                style: const TextStyle(
                  fontSize: 13,
                  fontWeight: FontWeight.w700,
                  color: AppColors.ink,
                ),
              ),
            ],
          ),
          const SizedBox(height: 12),
          SizedBox(
            width: double.infinity,
            child: FilledButton(
              onPressed: onBook,
              child: const Text('احجز الآن'),
            ),
          ),
        ],
      ),
    );
  }
}

class _MetaChip extends StatelessWidget {
  const _MetaChip({required this.icon, required this.label});
  final IconData icon;
  final String label;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
      decoration: BoxDecoration(
        color: AppColors.paper,
        borderRadius: BorderRadius.circular(8),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 13, color: AppColors.muted),
          const SizedBox(width: 4),
          Text(
            label,
            style: const TextStyle(fontSize: 10.5, color: AppColors.muted),
          ),
        ],
      ),
    );
  }
}

class _ErrorState extends StatelessWidget {
  const _ErrorState({required this.message, required this.onRetry});
  final String message;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(
                color: AppColors.dangerSoft,
                borderRadius: BorderRadius.circular(16),
              ),
              child: const Icon(Icons.wifi_off_rounded, color: AppColors.danger),
            ),
            const SizedBox(height: 12),
            Text(
              message,
              textAlign: TextAlign.center,
              style: Theme.of(context).textTheme.bodyMedium,
            ),
            const SizedBox(height: 12),
            FilledButton(onPressed: onRetry, child: const Text('إعادة المحاولة')),
          ],
        ),
      ),
    );
  }
}

class _EmptyState extends StatelessWidget {
  const _EmptyState({required this.icon, required this.message});
  final IconData icon;
  final String message;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(vertical: 40, horizontal: 20),
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: AppColors.line),
      ),
      child: Column(
        children: [
          Icon(icon, size: 30, color: AppColors.muted),
          const SizedBox(height: 10),
          Text(
            message,
            textAlign: TextAlign.center,
            style: Theme.of(context).textTheme.bodySmall,
          ),
        ],
      ),
    );
  }
}
