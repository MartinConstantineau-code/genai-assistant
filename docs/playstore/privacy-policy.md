# Nova — Privacy Policy

Last updated: December 2026

## Summary

Nova is local-first. Chat prefers an on-device or user-configured local AI
model, documents are indexed locally, and conversation data is stored on the
device. On Android, the relational local store is SQLCipher-encrypted with a
random device key wrapped by Android Keystore. Cross-device cloud sync is off
by default. Portable backups are user-initiated and protected by a user-chosen
passphrase; Android OS Auto Backup is disabled. Cloud services are used
only as a fallback or for capabilities that are explicitly cloud-backed, such
as web search, image understanding/generation, server reminders/routines and
optional sync.

Nova has no accounts, no analytics, no advertising, and no tracking SDKs.

## What data Nova processes, and where

| Data | Where it goes |
|---|---|
| Chat messages | Processed on-device or by your configured local AI server when available. If local inference is unavailable, they may be sent to the configured Nova server as a cloud fallback. Stored locally on your device unless you explicitly enable cloud sync. |
| Photos you share | Currently processed through the configured cloud backend when you ask Nova to interpret an image. They are not sent when using text-only local chat. |
| Documents you import | Text extraction and document indexing run locally/on-device whenever the format is supported. A document may use the server extraction fallback only when local extraction is unavailable. |
| Voice input | Android speech recognition is requested with the offline-recognition preference in local-first mode. Depending on the device and recognizer, Android's speech service may still use a platform service. Cloud voice-note transcription is used only in cloud mode or as a fallback. |
| Spoken replies | Android text-to-speech is used first. Nova's cloud voice endpoint is only a fallback unless you choose local-only speech. |
| Web searches | Only when you enable or ask for search: the necessary query/request is sent through the configured Nova server. |
| Reminders, routines and briefings | These automation features are currently server-backed. If you use them, their content and schedule are stored on the configured Nova server so they can fire while the app is closed. Fresh installs do not poll the automation server in the background before these features are used. |
| Cloud sync | Off by default. If enabled, conversations, memories, document metadata/content needed for sync, wellbeing entries and related state are uploaded to the configured Nova server under your sync code. |
| Encrypted backups | Created only when you choose export in Settings. The file is encrypted with your chosen passphrase and stored where you choose. PIN hashes, sync credentials, downloaded models and original PDF files are excluded. |

## Network access

Nova uses the network for:

1. **Downloading AI models** (once per model, from huggingface.co — the
   download is anonymous and carries no user data)
2. **Local inference connections** if you configure Ollama, LM Studio or
   another local/OpenAI-compatible server
3. **Cloud fallback or explicitly cloud-backed features** through the
   configured Nova server
4. **Optional cross-device sync**, only after you enable it in Settings

There are no analytics, crash-reporting SDKs, or advertising SDKs in the app.

## Data retention and deletion

Local data remains on your device. Clearing the app's storage (Android Settings
→ Apps → Nova → Storage → Clear data) or uninstalling the app permanently
deletes local conversations, document indexes, model files and settings. It does
not delete encrypted backup files you exported to shared storage or another
provider; those files remain under your control and can be deleted separately.

If you enabled cloud sync or used server-backed automation, delete the matching
server-side data or stop using that server/account namespace. Nova does not
currently provide a one-tap server-deletion flow.

## Children

Nova has no age-restricted content of its own and does not knowingly collect
data from children.

## Changes

This policy is versioned with the app source code. Material changes are
announced in the release notes.

## Contact

Open an issue at https://github.com/MartinConstantineau-code/genai-assistant
