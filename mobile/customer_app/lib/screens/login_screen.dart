import 'package:flutter/material.dart';

import '../api/api_client.dart';
import '../session_store.dart';
import '../theme.dart';

class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key, required this.api, required this.store});
  final ApiClient api;
  final SessionStore store;

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final phoneController = TextEditingController(text: '+966500000001');
  final codeController = TextEditingController();
  String? devCode;
  String? error;
  bool busy = false;

  Future<void> _request() async {
    setState(() {
      busy = true;
      error = null;
    });
    try {
      final code = await widget.api.requestOtp(phoneController.text.trim());
      setState(() => devCode = code.isEmpty ? null : code);
    } on ApiException catch (cause) {
      setState(() => error = cause.message);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> _verify() async {
    if (codeController.text.trim().length != 6) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      final session = await widget.api.verifyOtp(
        phone: phoneController.text.trim(),
        code: codeController.text.trim(),
        deviceId: 'flutter-${DateTime.now().millisecondsSinceEpoch}',
      );
      await widget.store.save(session);
    } on ApiException catch (cause) {
      setState(() => error = cause.message);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 28),
          children: [
            Container(
              height: 250,
              clipBehavior: Clip.antiAlias,
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(28),
                gradient: const LinearGradient(
                  begin: AlignmentDirectional.topEnd,
                  end: AlignmentDirectional.bottomStart,
                  colors: [Color(0xFF14513D), AppColors.palm, AppColors.palmDeep],
                ),
              ),
              child: Stack(
                children: [
                  PositionedDirectional(
                    start: -50,
                    bottom: -80,
                    child: Container(
                      width: 220,
                      height: 220,
                      decoration: BoxDecoration(
                        shape: BoxShape.circle,
                        border: Border.all(color: AppColors.lime.withValues(alpha: 0.15)),
                      ),
                    ),
                  ),
                  PositionedDirectional(
                    end: 22,
                    top: 26,
                    child: Icon(
                      Icons.park_rounded,
                      size: 104,
                      color: AppColors.lime.withValues(alpha: 0.18),
                    ),
                  ),
                  Padding(
                    padding: const EdgeInsets.all(24),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const BrandMark(size: 44, inverted: true),
                        const Spacer(),
                        const Text(
                          'عناية تُشبه بيتك.',
                          style: TextStyle(
                            fontSize: 29,
                            height: 1.3,
                            fontWeight: FontWeight.w700,
                            letterSpacing: -0.6,
                            color: Colors.white,
                          ),
                        ),
                        const SizedBox(height: 8),
                        Text(
                          'تنظيف المنازل والمكاتب والمكيفات في بريدة، بفريق شركة رضا وموعد واضح.',
                          style: TextStyle(
                            fontSize: 12.5,
                            height: 1.7,
                            color: Colors.white.withValues(alpha: 0.66),
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 12),
            Container(
              padding: const EdgeInsets.all(20),
              decoration: BoxDecoration(
                color: AppColors.surface,
                borderRadius: BorderRadius.circular(24),
                border: Border.all(color: AppColors.line),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text(
                    'دخول بحسابك',
                    style: Theme.of(context).textTheme.titleLarge,
                  ),
                  const SizedBox(height: 2),
                  Text(
                    'نرسل رمزاً قصيراً إلى جوالك، ثم تختار خدمتك وموعدك.',
                    style: Theme.of(context).textTheme.bodySmall,
                  ),
                  const SizedBox(height: 18),
                  TextField(
                    controller: phoneController,
                    keyboardType: TextInputType.phone,
                    textDirection: TextDirection.ltr,
                    autofillHints: const [AutofillHints.telephoneNumber],
                    decoration: const InputDecoration(
                      labelText: 'رقم الجوال',
                      hintText: '+9665XXXXXXXX',
                      prefixIcon: Icon(Icons.phone_iphone_rounded, size: 19),
                    ),
                  ),
                  const SizedBox(height: 10),
                  OutlinedButton(
                    onPressed: busy ? null : _request,
                    child: Text(busy ? 'جارٍ إرسال الرمز…' : 'إرسال رمز التحقق'),
                  ),
                  if (devCode != null) ...[
                    const SizedBox(height: 12),
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                      decoration: BoxDecoration(
                        color: AppColors.amberSoft,
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(color: const Color(0xFFEFD9A8)),
                      ),
                      child: Row(
                        children: [
                          const Icon(
                            Icons.science_outlined,
                            size: 17,
                            color: AppColors.amber,
                          ),
                          const SizedBox(width: 8),
                          Expanded(
                            child: Text(
                              'رمز التطوير فقط: $devCode',
                              style: const TextStyle(
                                fontSize: 12,
                                color: AppColors.amber,
                                fontWeight: FontWeight.w600,
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                  const SizedBox(height: 14),
                  TextField(
                    controller: codeController,
                    keyboardType: TextInputType.number,
                    maxLength: 6,
                    textDirection: TextDirection.ltr,
                    autofillHints: const [AutofillHints.oneTimeCode],
                    onChanged: (_) => setState(() {}),
                    style: const TextStyle(
                      fontSize: 19,
                      fontWeight: FontWeight.w600,
                      letterSpacing: 5,
                    ),
                    decoration: const InputDecoration(
                      labelText: 'رمز التحقق',
                      hintText: '000000',
                      counterText: '',
                      prefixIcon: Icon(Icons.lock_outline_rounded, size: 19),
                    ),
                  ),
                  if (error != null) ...[
                    const SizedBox(height: 8),
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                      decoration: BoxDecoration(
                        color: AppColors.dangerSoft,
                        borderRadius: BorderRadius.circular(10),
                      ),
                      child: Text(
                        error!,
                        style: const TextStyle(fontSize: 12, color: AppColors.danger),
                      ),
                    ),
                  ],
                  const SizedBox(height: 12),
                  FilledButton(
                    onPressed: busy || codeController.text.trim().length != 6 ? null : _verify,
                    child: Text(busy ? 'جارٍ الدخول…' : 'دخول'),
                  ),
                  const SizedBox(height: 14),
                  Text(
                    'بالمتابعة أنت توافق على الشروط وسياسة الخصوصية. الأسعار بالريال السعودي وتشمل ما هو موضح فقط.',
                    textAlign: TextAlign.center,
                    style: Theme.of(context).textTheme.bodySmall?.copyWith(fontSize: 10.5),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}
