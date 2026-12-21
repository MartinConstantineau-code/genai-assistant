import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../core/inference/cloud_gemini_service.dart';
import '../../core/inference/inference_service.dart';
import '../../core/inference/local_gemma_service.dart';

enum BackendKind { onDevice, cloud }

class SettingsController extends ChangeNotifier {
  SettingsController._();

  static const _kBackend = 'backend';
  static const _kGeminiKey = 'gemini_api_key';
  static const _kHfToken = 'huggingface_token';
  static const _kModelUrl = 'model_url';

  BackendKind backend = BackendKind.onDevice;
  String geminiApiKey = '';
  String huggingFaceToken = '';
  String modelUrl = LocalGemmaService.defaultModelUrl;

  static Future<SettingsController> load() async {
    final c = SettingsController._();
    final prefs = await SharedPreferences.getInstance();
    c.backend = BackendKind
        .values[prefs.getInt(_kBackend) ?? BackendKind.onDevice.index];
    c.geminiApiKey = prefs.getString(_kGeminiKey) ?? '';
    c.huggingFaceToken = prefs.getString(_kHfToken) ?? '';
    c.modelUrl = prefs.getString(_kModelUrl) ?? c.modelUrl;
    return c;
  }

  Future<void> _save() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setInt(_kBackend, backend.index);
    await prefs.setString(_kGeminiKey, geminiApiKey);
    await prefs.setString(_kHfToken, huggingFaceToken);
    await prefs.setString(_kModelUrl, modelUrl);
  }

  Future<void> update({
    BackendKind? backend,
    String? geminiApiKey,
    String? huggingFaceToken,
    String? modelUrl,
  }) async {
    this.backend = backend ?? this.backend;
    this.geminiApiKey = geminiApiKey ?? this.geminiApiKey;
    this.huggingFaceToken = huggingFaceToken ?? this.huggingFaceToken;
    this.modelUrl = modelUrl ?? this.modelUrl;
    await _save();
    notifyListeners();
  }

  /// Builds a fresh backend from current settings. Caller disposes the old one.
  InferenceService buildService() {
    switch (backend) {
      case BackendKind.onDevice:
        return LocalGemmaService(
          modelUrl: modelUrl,
          huggingFaceToken:
              huggingFaceToken.isEmpty ? null : huggingFaceToken,
        );
      case BackendKind.cloud:
        return CloudGeminiService(apiKey: geminiApiKey);
    }
  }
}
