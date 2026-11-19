import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import '../api/api_client.dart';
import '../format.dart';
import '../models.dart';
import '../theme.dart';

class CheckoutScreen extends StatefulWidget {
  const CheckoutScreen({super.key, required this.api, required this.service});
  final ApiClient api;
  final CatalogService service;

  @override
  State<CheckoutScreen> createState() => _CheckoutScreenState();
}

class _CheckoutScreenState extends State<CheckoutScreen> {
  late Future<List<Address>> addressesFuture = widget.api.addresses();
  Address? address;
  int quantity = 1;
  DateTime date = DateTime.now().add(const Duration(days: 1));
  Future<List<Slot>>? slotsFuture;
  Slot? slot;
  PricePreview? preview;
  bool busy = false;
  String? error;

  @override
  void initState() {
    super.initState();
    _loadAddresses();
  }

  Future<void> _loadAddresses() async {
    try {
      final list = await widget.api.addresses();
      if (!mounted) return;
      setState(() {
        address = list.isEmpty ? null : list.first;
        addressesFuture = Future.value(list);
      });
      if (address != null) await _refreshPreview();
    } on ApiException catch (cause) {
      if (mounted) setState(() => error = cause.message);
    }
  }

  Future<void> _refreshPreview() async {
    final selected = address;
    if (selected == null) return;
    setState(() => error = null);
    try {
      final result = await widget.api.preview(serviceId: widget.service.id, quantity: quantity, addressId: selected.id);
      if (mounted) setState(() => preview = result);
    } on ApiException catch (cause) {
      if (mounted) setState(() => error = cause.message);
    }
  }

  Future<void> _loadSlots() async {
    final selected = address;
    if (selected == null) return;
    setState(() {
      slot = null;
      slotsFuture = widget.api.availability(
        date: dateOnlyRiyadh(date),
        serviceId: widget.service.id,
        addressId: selected.id,
      );
    });
  }

  Future<void> _pickDate() async {
    final picked = await showDatePicker(
      context: context,
      initialDate: date,
      firstDate: DateTime.now(),
      lastDate: DateTime.now().add(const Duration(days: 30)),
      helpText: 'اختر يوم الخدمة',
    );
    if (picked == null) return;
    setState(() => date = picked);
    await _refreshPreview();
    await _loadSlots();
  }

  Future<void> _addAddress() async {
    final label = TextEditingController(text: 'المنزل');
    final district = TextEditingController();
    final street = TextEditingController();
    final lat = TextEditingController(text: '26.3260');
    final lng = TextEditingController(text: '43.9750');
    final saved = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('إضافة عنوان'),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              TextField(controller: label, decoration: const InputDecoration(labelText: 'الاسم')),
              TextField(controller: district, decoration: const InputDecoration(labelText: 'الحي')),
              TextField(controller: street, decoration: const InputDecoration(labelText: 'الشارع')),
              TextField(controller: lat, textDirection: TextDirection.ltr, decoration: const InputDecoration(labelText: 'خط العرض')),
              TextField(controller: lng, textDirection: TextDirection.ltr, decoration: const InputDecoration(labelText: 'خط الطول')),
              const SizedBox(height: 8),
              const Text(
                'تُقبل العناوين داخل نطاقات بريدة فقط. الإحداثيات التجريبية تقع في وسط بريدة.',
                style: TextStyle(fontSize: 12, color: Colors.black54),
              ),
            ],
          ),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('إلغاء')),
          FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('حفظ')),
        ],
      ),
    );
    if (saved != true) return;
    try {
      final created = await widget.api.createAddress(
        label: label.text.trim(),
        district: district.text.trim(),
        street: street.text.trim(),
        lat: double.parse(lat.text),
        lng: double.parse(lng.text),
      );
      if (!mounted) return;
      setState(() => address = created);
      await _loadAddresses();
      await _loadSlots();
    } on ApiException catch (cause) {
      if (mounted) setState(() => error = cause.message);
    }
  }

  Future<void> _confirm() async {
    final selectedAddress = address;
    final selectedSlot = slot;
    final price = preview;
    if (selectedAddress == null || selectedSlot == null || price == null) return;
    setState(() {
      busy = true;
      error = null;
    });
    final idempotencyKey = 'flutter-${DateTime.now().microsecondsSinceEpoch}';
    try {
      final hold = await widget.api.holdSlot(
        addressId: selectedAddress.id,
        slotStart: selectedSlot.start,
        durationMinutes: price.durationMinutes,
      );
      final booking = await widget.api.createBooking(
        serviceId: widget.service.id,
        quantity: quantity,
        addressId: selectedAddress.id,
        slotStart: selectedSlot.start,
        slotHoldId: hold['id'] as String,
        pricingHash: price.pricingHash,
        idempotencyKey: idempotencyKey,
      );
      final intent = await widget.api.createPaymentIntent(
        bookingId: booking['id'] as String,
        idempotencyKey: '$idempotencyKey-intent',
      );
      final checkoutUrl = intent['checkoutUrl'] as String?;
      if (checkoutUrl != null && checkoutUrl.isNotEmpty) {
        await launchUrl(Uri.parse(checkoutUrl), mode: LaunchMode.externalApplication);
      }
      if (!mounted) return;
      await showDialog<void>(
        context: context,
        builder: (context) => AlertDialog(
          title: const Text('تم حجز الموعد'),
          content: Text(
            'رقم الحجز ${booking['bookingNumber']}.\n'
            'لا يُعد الدفع ناجحاً حتى يؤكده مزوّد الدفع. تابع حالته من «حجوزاتي».',
          ),
          actions: [
            FilledButton(
              onPressed: () => Navigator.pop(context),
              child: const Text('حسناً'),
            ),
          ],
        ),
      );
      if (mounted) Navigator.of(context).pop();
    } on ApiException catch (cause) {
      if (mounted) setState(() => error = cause.message);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: Text(widget.service.nameAr),
        centerTitle: false,
      ),
      bottomNavigationBar: SafeArea(
        child: Container(
          padding: const EdgeInsets.fromLTRB(16, 10, 16, 12),
          decoration: const BoxDecoration(
            color: AppColors.surface,
            border: Border(top: BorderSide(color: AppColors.line)),
          ),
          child: Row(
            children: [
              Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text('الإجمالي', style: Theme.of(context).textTheme.bodySmall),
                  Text(
                    preview == null ? '—' : formatHalalas(preview!.totalHalalas),
                    style: const TextStyle(
                      fontSize: 17,
                      fontWeight: FontWeight.w700,
                      color: AppColors.ink,
                    ),
                  ),
                ],
              ),
              const SizedBox(width: 16),
              Expanded(
                child: FilledButton(
                  onPressed: busy || preview == null || slot == null ? null : _confirm,
                  child: Text(busy ? 'جارٍ إنشاء الحجز…' : 'تأكيد الحجز والدفع'),
                ),
              ),
            ],
          ),
        ),
      ),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(16, 8, 16, 24),
        children: [
          Row(
            children: [
              _stepPill('1', 'الكمية', true),
              _stepConnector(),
              _stepPill('2', 'الموعد', slot != null),
              _stepConnector(),
              _stepPill('3', 'الدفع', false),
            ],
          ),
          const SizedBox(height: 14),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  _sectionTitle(Icons.straighten_rounded, 'الكمية'),
                  const SizedBox(height: 8),
                  Row(
                    children: [
                      IconButton(
                        onPressed: quantity > 1
                            ? () {
                                setState(() => quantity -= 1);
                                _refreshPreview();
                              }
                            : null,
                        icon: const Icon(Icons.remove_circle_outline),
                      ),
                      Text('$quantity ${widget.service.unitLabelAr}'),
                      IconButton(
                        onPressed: quantity < widget.service.maxQuantity
                            ? () {
                                setState(() => quantity += 1);
                                _refreshPreview();
                              }
                            : null,
                        icon: const Icon(Icons.add_circle_outline),
                      ),
                    ],
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 12),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      _sectionTitle(Icons.location_on_outlined, 'العنوان'),
                      TextButton(onPressed: _addAddress, child: const Text('إضافة عنوان')),
                    ],
                  ),
                  FutureBuilder<List<Address>>(
                    future: addressesFuture,
                    builder: (context, snapshot) {
                      final list = snapshot.data ?? const [];
                      if (list.isEmpty) return const Text('أضف عنواناً داخل نطاق الخدمة للمتابعة.');
                      return Column(
                        children: list
                            .map(
                              (item) => RadioListTile<String>(
                                value: item.id,
                                groupValue: address?.id,
                                title: Text(item.label),
                                subtitle: Text('${item.district}، ${item.street}${item.zoneNameAr == null ? '' : ' · ${item.zoneNameAr}'}'),
                                onChanged: (value) async {
                                  setState(() {
                                    address = item;
                                    slot = null;
                                  });
                                  await _refreshPreview();
                                  await _loadSlots();
                                },
                              ),
                            )
                            .toList(),
                      );
                    },
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 12),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      _sectionTitle(Icons.event_available_outlined, 'الموعد'),
                      TextButton(onPressed: _pickDate, child: Text(dateOnlyRiyadh(date))),
                    ],
                  ),
                  if (slotsFuture == null)
                    const Text('اختر اليوم لعرض المواعيد المتاحة (الجمعة مغلق).')
                  else
                    FutureBuilder<List<Slot>>(
                      future: slotsFuture,
                      builder: (context, snapshot) {
                        if (snapshot.connectionState == ConnectionState.waiting) {
                          return const Padding(
                            padding: EdgeInsets.all(12),
                            child: Center(child: CircularProgressIndicator()),
                          );
                        }
                        if (snapshot.hasError) return Text('${snapshot.error}');
                        final slots = snapshot.data ?? const [];
                        if (slots.isEmpty) return const Text('لا مواعيد متاحة في هذا اليوم.');
                        return Wrap(
                          spacing: 8,
                          runSpacing: 8,
                          children: slots
                              .map(
                                (item) => ChoiceChip(
                                  label: Text(formatRiyadh(item.start)),
                                  selected: slot?.start == item.start,
                                  onSelected: (_) => setState(() => slot = item),
                                ),
                              )
                              .toList(),
                        );
                      },
                    ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 12),
          if (preview != null)
            Card(
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    _sectionTitle(Icons.receipt_long_outlined, 'ملخص السعر'),
                    const SizedBox(height: 8),
                    ...preview!.lines.map(
                      (line) => Padding(
                        padding: const EdgeInsets.symmetric(vertical: 2),
                        child: Row(
                          children: [
                            Expanded(child: Text('${line.descriptionAr} × ${line.quantity}')),
                            Text(formatHalalas(line.lineTotalHalalas)),
                          ],
                        ),
                      ),
                    ),
                    const Divider(),
                    _totalRow('المجموع', preview!.subtotalHalalas),
                    if (preview!.discountHalalas > 0) _totalRow('الخصم', -preview!.discountHalalas),
                    _totalRow('الضريبة', preview!.taxHalalas),
                    _totalRow('الإجمالي', preview!.totalHalalas, bold: true),
                    const SizedBox(height: 8),
                    const Text(
                      'الأسعار نهائية فقط بعد تأكيد الدفع من المزوّد. أي عمل إضافي يتطلب عرض سعر وموافقة صريحة.',
                      style: TextStyle(fontSize: 12, color: Colors.black54),
                    ),
                  ],
                ),
              ),
            ),
          if (error != null)
            Padding(
              padding: const EdgeInsets.all(8),
              child: Text(
                error!,
                style: const TextStyle(color: AppColors.danger, fontSize: 12),
              ),
            ),
        ],
      ),
    );
  }

  Widget _stepPill(String number, String label, bool done) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Container(
          width: 20,
          height: 20,
          alignment: Alignment.center,
          decoration: BoxDecoration(
            color: done ? AppColors.palm : AppColors.palmSoft,
            shape: BoxShape.circle,
          ),
          child: Text(
            number,
            style: TextStyle(
              fontSize: 10,
              fontWeight: FontWeight.w700,
              color: done ? Colors.white : AppColors.palm,
            ),
          ),
        ),
        const SizedBox(width: 5),
        Text(
          label,
          style: TextStyle(
            fontSize: 11,
            fontWeight: FontWeight.w500,
            color: done ? AppColors.ink : AppColors.muted,
          ),
        ),
      ],
    );
  }

  Widget _stepConnector() {
    return Container(
      width: 18,
      height: 1,
      margin: const EdgeInsets.symmetric(horizontal: 6),
      color: AppColors.line,
    );
  }

  Widget _sectionTitle(IconData icon, String label) {
    return Row(
      children: [
        Icon(icon, size: 17, color: AppColors.palm),
        const SizedBox(width: 7),
        Text(label, style: Theme.of(context).textTheme.titleMedium),
      ],
    );
  }

  Widget _totalRow(String label, int halalas, {bool bold = false}) {
    final style = TextStyle(fontWeight: bold ? FontWeight.bold : FontWeight.normal);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 2),
      child: Row(
        children: [
          Expanded(child: Text(label, style: style)),
          Text(formatHalalas(halalas), style: style),
        ],
      ),
    );
  }
}
