# Nova phone testing checklist

Everything on this list behaves differently on real hardware than on the
emulator — these are the paths only a physical phone can prove. Roughly
15 minutes total.

## Core inference
- [ ] Install the APK, finish onboarding, send a text message — reply streams in, speed feels reasonable (GPU backend)
- [ ] Airplane mode ON — send another message: still answers (fully offline)
- [ ] Send a photo of a document/object — Nova describes it accurately (vision)

## Voice
- [ ] Tap the mic, speak a question — transcribed correctly, reply spoken aloud
- [ ] Long-press the mic for continuous mode — hands-free back-and-forth for 3+ turns
- [ ] While Nova is speaking, tap to interrupt (barge-in) — speech stops, listening resumes
- [ ] Settings → Voice → wake word ON — in voice mode, speech not addressed to "Nova" is ignored

## Proactive features
- [ ] Settings → Morning briefing → set time 2 minutes from now — notification fires, tap it, briefing generates and speaks with real weather/calendar/news/markets
- [ ] Ask "remind me in 1 minute to stretch" — notification fires; test Snooze 10 min and Complete buttons
- [ ] Add a calendar event 35 minutes from now, restart Nova — "Leaving soon?" heads-up fires ~5 min later

## Tools
- [ ] "Where am I?" — GPS coordinates + street-level place name
- [ ] Set home address in Settings, then "directions home" — maps app opens in navigation mode
- [ ] "Set an alarm for 7 am" — clock app opens with the alarm
- [ ] "Turn on the flashlight" / "turn it off" — torch responds
- [ ] "What's my battery at?" — correct percentage

## Images
- [ ] "Draw a cat" — first use downloads the image model (~700MB, progress bar + cancel work), image renders in the chat
- [ ] Drawer → Media — all attached/generated images in a grid, tap for fullscreen zoom
- [ ] Chat overflow menu → Photos in this chat — scoped gallery

## Memory & documents
- [ ] "Remember that I like tea" → new conversation → "what do I like?" — recalls correctly
- [ ] Settings → Nova's memory — fact visible, delete works
- [ ] Documents → import a PDF → ask about its contents — answer correct with Sources citation

## Data & backup
- [ ] Settings → Export all data → share the JSON somewhere; Import backup restores it
- [ ] Google Drive backup — sign in (requires the Cloud Console setup in README), Back up now, then reinstall and Restore
- [ ] Add the home-screen widget — shows Nova's last reply; tap opens straight into voice listening
- [ ] Quick settings tile (edit the shade) — opens Nova

## Tablet/foldable (if available)
- [ ] Two-pane layout: conversation list docked left, chat right

## Battery reality check
- [ ] Use Nova normally for a day — no unusual drain in Settings → Battery
