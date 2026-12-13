import 'dart:async';

import 'package:flutter/material.dart';

import 'brand.dart';
import 'screens/map_screen.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(const SelfSurveyApp());
}

class SelfSurveyApp extends StatelessWidget {
  const SelfSurveyApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'Self Survey',
      debugShowCheckedModeBanner: false,
      // Keep the original Material look; only change the accent to the approved logo teal.
      theme: ThemeData(
        colorScheme: ColorScheme.fromSeed(seedColor: selfSurveyTeal),
        useMaterial3: true,
      ),
      home: const SelfSurveySplashScreen(),
    );
  }
}

class SelfSurveySplashScreen extends StatefulWidget {
  const SelfSurveySplashScreen({super.key});

  @override
  State<SelfSurveySplashScreen> createState() => _SelfSurveySplashScreenState();
}

class _SelfSurveySplashScreenState extends State<SelfSurveySplashScreen> {
  Timer? _timer;

  @override
  void initState() {
    super.initState();
    _timer = Timer(const Duration(milliseconds: 1100), () {
      if (!mounted) return;
      Navigator.of(context).pushReplacement(
        MaterialPageRoute(builder: (_) => const MapScreen()),
      );
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: selfSurveyBackground,
      body: Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Image.asset(
              'assets/branding/self_survey_mark.png',
              width: 128,
              height: 128,
              fit: BoxFit.contain,
            ),
            const SizedBox(height: 18),
            const Text(
              'Self Survey',
              style: TextStyle(fontSize: 26, fontWeight: FontWeight.w700, color: Color(0xFF123C3A)),
            ),
            const SizedBox(height: 6),
            const Text(
              'Smart Housing & Safety Assessment',
              textAlign: TextAlign.center,
              style: TextStyle(fontSize: 12, color: Color(0xFF46615D)),
            ),
          ],
        ),
      ),
    );
  }
}
