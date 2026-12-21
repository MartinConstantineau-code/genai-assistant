import 'package:material_ui/material_ui.dart';

import 'settings_controller.dart';

class SettingsScreen extends StatefulWidget {
  const SettingsScreen({super.key, required this.settings});

  final SettingsController settings;

  @override
  State<SettingsScreen> createState() => _SettingsScreenState();
}

class _SettingsScreenState extends State<SettingsScreen> {
  late final TextEditingController _geminiKey;
  late final TextEditingController _hfToken;
  late final TextEditingController _modelUrl;

  @override
  void initState() {
    super.initState();
    _geminiKey = TextEditingController(text: widget.settings.geminiApiKey);
    _hfToken = TextEditingController(text: widget.settings.huggingFaceToken);
    _modelUrl = TextEditingController(text: widget.settings.modelUrl);
  }

  @override
  void dispose() {
    _geminiKey.dispose();
    _hfToken.dispose();
    _modelUrl.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    await widget.settings.update(
      geminiApiKey: _geminiKey.text.trim(),
      huggingFaceToken: _hfToken.text.trim(),
      modelUrl: _modelUrl.text.trim(),
    );
    if (mounted) Navigator.of(context).pop();
  }

  @override
  Widget build(BuildContext context) {
    final settings = widget.settings;
    return Scaffold(
      appBar: AppBar(title: const Text('Settings')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Text(
            'Inference backend',
            style: Theme.of(context).textTheme.titleMedium,
          ),
          RadioGroup<BackendKind>(
            groupValue: settings.backend,
            onChanged: (v) => setState(() => settings.backend = v!),
            child: const Column(
              children: [
                RadioListTile<BackendKind>(
                  title: Text('On-device (Gemma)'),
                  subtitle: Text(
                    'Free, private, offline. Downloads a model once.',
                  ),
                  value: BackendKind.onDevice,
                ),
                RadioListTile<BackendKind>(
                  title: Text('Cloud (Gemini API)'),
                  subtitle: Text(
                    'Uses your own API key. Data leaves the device.',
                  ),
                  value: BackendKind.cloud,
                ),
              ],
            ),
          ),
          const Divider(),
          TextField(
            controller: _hfToken,
            obscureText: true,
            decoration: const InputDecoration(
              labelText: 'HuggingFace token',
              helperText: 'Needed once to download the on-device Gemma model',
              border: OutlineInputBorder(),
            ),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _modelUrl,
            decoration: const InputDecoration(
              labelText: 'Model URL',
              border: OutlineInputBorder(),
            ),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _geminiKey,
            obscureText: true,
            decoration: const InputDecoration(
              labelText: 'Gemini API key (cloud fallback)',
              border: OutlineInputBorder(),
            ),
          ),
          const SizedBox(height: 24),
          FilledButton(onPressed: _save, child: const Text('Save')),
        ],
      ),
    );
  }
}
