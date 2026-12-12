import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';
import '../state.dart';
import 'result_screen.dart';

const _arah = <String, double>{
  'Utara': 0,
  'Timur Laut': 45,
  'Timur': 90,
  'Tenggara': 135,
  'Selatan': 180,
  'Barat Daya': 225,
  'Barat': 270,
  'Barat Laut': 315,
};

class MapScreen extends StatefulWidget {
  const MapScreen({super.key});

  @override
  State<MapScreen> createState() => _MapScreenState();
}

class _MapScreenState extends State<MapScreen> {
  // Titik awal: Bogor. Ganti sesuai kebutuhan.
  static const _awal = LatLng(-6.595, 106.816);
  static const _minZoom = 3.0;
  static const _maxZoom = 18.0;
  final _map = MapController();

  void _zoom(double delta) {
    final cam = _map.camera;
    _map.move(cam.center, (cam.zoom + delta).clamp(_minZoom, _maxZoom));
  }

  @override
  void dispose() {
    _map.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Cek Kelayakan Hunian')),
      body: ListenableBuilder(
        listenable: session,
        builder: (context, _) {
          final pin = session.pin;
          return Column(
            children: [
              Expanded(
                child: Stack(
                  children: [
                    FlutterMap(
                      mapController: _map,
                      options: MapOptions(
                        initialCenter: _awal,
                        initialZoom: 14,
                        minZoom: _minZoom,
                        maxZoom: _maxZoom,
                        interactionOptions: const InteractionOptions(
                          flags: InteractiveFlag.all & ~InteractiveFlag.rotate,
                        ),
                        onTap: (_, p) => session.setPin(p),
                      ),
                      children: [
                        TileLayer(
                          urlTemplate: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
                          userAgentPackageName: 'com.example.cek_hunian',
                        ),
                        if (pin != null)
                          MarkerLayer(markers: [
                            Marker(
                              point: pin,
                              width: 44,
                              height: 44,
                              child: const Icon(Icons.location_on, size: 44, color: Colors.red),
                            ),
                          ]),
                      ],
                    ),
                    Positioned(
                      right: 12,
                      top: 12,
                      child: Column(
                        children: [
                          FloatingActionButton.small(
                            heroTag: 'zoom_in',
                            tooltip: 'Perbesar',
                            onPressed: () => _zoom(1),
                            child: const Icon(Icons.add),
                          ),
                          const SizedBox(height: 8),
                          FloatingActionButton.small(
                            heroTag: 'zoom_out',
                            tooltip: 'Perkecil',
                            onPressed: () => _zoom(-1),
                            child: const Icon(Icons.remove),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
              Padding(
                padding: const EdgeInsets.all(16),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Text(
                      pin == null
                          ? 'Ketuk peta untuk menandai lokasi hunian.'
                          : 'Lokasi: ${pin.latitude.toStringAsFixed(5)}, ${pin.longitude.toStringAsFixed(5)}',
                      textAlign: TextAlign.center,
                    ),
                    const SizedBox(height: 8),
                    DropdownButtonFormField<double?>(
                      value: session.facing,
                      decoration: const InputDecoration(
                        labelText: 'Arah hadap rumah (opsional)',
                        border: OutlineInputBorder(),
                        isDense: true,
                      ),
                      items: [
                        const DropdownMenuItem<double?>(value: null, child: Text('Tidak tahu')),
                        ..._arah.entries.map(
                          (e) => DropdownMenuItem<double?>(value: e.value, child: Text(e.key)),
                        ),
                      ],
                      onChanged: session.setFacing,
                    ),
                    const SizedBox(height: 12),
                    FilledButton.icon(
                      onPressed: pin == null
                          ? null
                          : () => Navigator.push(
                                context,
                                MaterialPageRoute(builder: (_) => const ResultScreen()),
                              ),
                      icon: const Icon(Icons.home_work_outlined),
                      label: const Text('Cek Kelayakan'),
                    ),
                  ],
                ),
              ),
            ],
          );
        },
      ),
    );
  }
}
