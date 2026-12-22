// The image generation role is experimental in flutter_edge_ai 2.x.
// ignore_for_file: experimental_member_use

import 'dart:io';

import 'package:flutter_edge_ai/flutter_edge_ai.dart';
import 'package:path_provider/path_provider.dart';

/// On-device text-to-image through stable-diffusion.cpp (SD-Turbo, 1-step
/// turbo distillation — fast enough for phone CPUs). The checkpoint and its
/// TAESD decoder download anonymously from HuggingFace on first use.
///
/// Honest limits: Android x86_64 (emulators) has no image runtime at all,
/// and a 512px one-step image takes ~13s on a Galaxy S24 CPU — minutes on
/// weaker phones. First use downloads ~700MB with no progress UI yet.
class ImageGenService {
  ImageGenService._();

  static const checkpointUrl =
      'https://huggingface.co/Green-Sky/SD-Turbo-GGUF/resolve/main/sd_turbo-f16-q8_0.gguf';
  static const taesdUrl =
      'https://huggingface.co/madebyollin/taesd/resolve/main/diffusion_pytorch_model.safetensors';

  /// Path of the most recent generated image, consumed by the chat
  /// controller after the assistant turn ends.
  static String? lastImagePath;

  static Future<void> _ensureInstalled() async {
    if (FlutterEdgeAi.hasActiveImageGenerator()) return;
    await FlutterEdgeAi.installImageGenerator()
        .fromNetwork(checkpointUrl, role: const ModelFileRole('checkpoint'))
        .fromNetwork(
          taesdUrl,
          filename: 'taesd.safetensors',
          role: const ModelFileRole('taesd'),
        )
        .install();
  }

  /// Generate one 512px image for [prompt] and save it into app storage.
  /// Returns the saved file path.
  static Future<String> generate(String prompt) async {
    await _ensureInstalled();
    final generator = await FlutterEdgeAi.getActiveImageGenerator(
      defaults: const ImageGenConfig(
        width: 512,
        height: 512,
        steps: 1,
        guidanceScale: 1,
      ),
    );
    final task = generator.generate(TextToImageRequest(prompt: prompt));
    final images = await task.result;
    if (images.isEmpty) throw StateError('no image produced');
    final png = images.first.toPng();
    final dir = await getApplicationDocumentsDirectory();
    final out = Directory('${dir.path}/images')..createSync(recursive: true);
    final path =
        '${out.path}/gen_${DateTime.now().millisecondsSinceEpoch}.png';
    await File(path).writeAsBytes(png, flush: true);
    lastImagePath = path;
    return path;
  }
}
