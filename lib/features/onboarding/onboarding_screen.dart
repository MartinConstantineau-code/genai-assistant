import 'package:material_ui/material_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../settings/settings_controller.dart';

/// Shown once on first launch: what Nova is, and which on-device model to
/// start with. The choice only writes the same model_url preference the
/// settings screen edits — no separate state to drift out of sync.
class OnboardingScreen extends StatefulWidget {
  const OnboardingScreen({
    super.key,
    required this.settings,
    required this.onDone,
  });

  final SettingsController settings;
  final VoidCallback onDone;

  static const prefKey = 'onboarding_done';

  @override
  State<OnboardingScreen> createState() => _OnboardingScreenState();
}

class _OnboardingScreenState extends State<OnboardingScreen> {
  static const _choices = [
    (
      label: 'Vision — text + photos',
      detail: 'Qwen2-VL 2B · ~1.6 GB download · understands images you share',
      url:
          'https://huggingface.co/litert-community/Qwen2-VL-2B/resolve/main/Qwen2-VL-2B.litertlm',
    ),
    (
      label: 'Fast — text only',
      detail: 'Qwen2.5 1.5B · ~940 MB · quicker replies, no photo understanding',
      url:
          'https://huggingface.co/bartowski/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/Qwen2.5-1.5B-Instruct-Q4_K_M.gguf',
    ),
    (
      label: 'Tiny — lowest storage',
      detail: 'SmolLM2 135M · ~138 MB · noticeably less capable, very fast',
      url:
          'https://huggingface.co/bartowski/SmolLM2-135M-Instruct-GGUF/resolve/main/SmolLM2-135M-Instruct-Q8_0.gguf',
    ),
  ];

  int _selected = 0;

  Future<void> _finish() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setBool(OnboardingScreen.prefKey, true);
    await widget.settings.update(modelUrl: _choices[_selected].url);
    widget.onDone();
  }

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    return Scaffold(
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.all(24),
          children: [
            const SizedBox(height: 32),
            Icon(Icons.auto_awesome, size: 64, color: colors.primary),
            const SizedBox(height: 16),
            Text(
              'Welcome to Nova',
              style: Theme.of(context).textTheme.headlineMedium,
              textAlign: TextAlign.center,
            ),
            const SizedBox(height: 24),
            const ListTile(
              leading: Icon(Icons.lock_outline),
              title: Text('Private and on-device'),
              subtitle: Text(
                'Replies are generated on your phone — nothing leaves it.',
              ),
            ),
            const ListTile(
              leading: Icon(Icons.mic_none),
              title: Text('Voice conversations'),
              subtitle: Text('Talk to Nova, hear the answers spoken back.'),
            ),
            const ListTile(
              leading: Icon(Icons.description_outlined),
              title: Text('Your documents'),
              subtitle: Text(
                'Import PDFs and ebooks, then ask questions about them.',
              ),
            ),
            const SizedBox(height: 24),
            Text(
              'Choose your starting model',
              style: Theme.of(context).textTheme.titleMedium,
            ),
            const SizedBox(height: 8),
            RadioGroup<int>(
              groupValue: _selected,
              onChanged: (v) => setState(() => _selected = v ?? 0),
              child: Column(
                children: [
                  for (var i = 0; i < _choices.length; i++)
                    RadioListTile<int>(
                      value: i,
                      title: Text(_choices[i].label),
                      subtitle: Text(_choices[i].detail),
                      contentPadding: EdgeInsets.zero,
                    ),
                ],
              ),
            ),
            const SizedBox(height: 8),
            Text(
              'Downloads once over Wi-Fi or data. You can switch models '
              'later in Settings.',
              style: TextStyle(fontSize: 12, color: colors.onSurfaceVariant),
            ),
            const SizedBox(height: 24),
            FilledButton(
              onPressed: _finish,
              child: const Padding(
                padding: EdgeInsets.symmetric(vertical: 12),
                child: Text('Get started', style: TextStyle(fontSize: 16)),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
