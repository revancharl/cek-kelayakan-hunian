import 'package:flutter/material.dart';
import 'screens/map_screen.dart';

void main() => runApp(const CekHunianApp());

class CekHunianApp extends StatelessWidget {
  const CekHunianApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'Cek Kelayakan Hunian',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        colorScheme: ColorScheme.fromSeed(seedColor: const Color(0xFF1B6B5A)),
        useMaterial3: true,
      ),
      home: const MapScreen(),
    );
  }
}
