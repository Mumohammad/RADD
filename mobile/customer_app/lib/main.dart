import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';

import 'api/api_client.dart';
import 'screens/home_screen.dart';
import 'screens/login_screen.dart';
import 'session_store.dart';
import 'theme.dart';

const apiBaseUrl = String.fromEnvironment('API_BASE_URL', defaultValue: 'http://10.0.2.2:4000/api/v1');

void main() {
  runApp(const BuraidahApp());
}

class BuraidahApp extends StatefulWidget {
  const BuraidahApp({super.key});

  @override
  State<BuraidahApp> createState() => _BuraidahAppState();
}

class _BuraidahAppState extends State<BuraidahApp> {
  final store = SessionStore();
  final api = ApiClient(baseUrl: apiBaseUrl);

  @override
  void initState() {
    super.initState();
    store.addListener(_syncToken);
    store.load();
  }

  void _syncToken() => api.setToken(store.session?.accessToken);

  @override
  void dispose() {
    store.removeListener(_syncToken);
    store.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'رضا — خدمات المنازل',
      debugShowCheckedModeBanner: false,
      locale: const Locale('ar', 'SA'),
      supportedLocales: const [Locale('ar', 'SA'), Locale('en')],
      localizationsDelegates: const [
        GlobalMaterialLocalizations.delegate,
        GlobalWidgetsLocalizations.delegate,
        GlobalCupertinoLocalizations.delegate,
      ],
      theme: AppTheme.light(),
      home: AnimatedBuilder(
        animation: store,
        builder: (context, _) {
          _syncToken();
          if (store.session == null) {
            return LoginScreen(api: api, store: store);
          }
          return HomeScreen(api: api, store: store);
        },
      ),
    );
  }
}
