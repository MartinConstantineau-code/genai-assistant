# Nova — Personal GenAI Assistant (Web)

Nova is a personal GenAI assistant web application migrated from the original Flutter project to React, TypeScript, Vite, Tailwind CSS, and Express.

## Features

- **Multi-conversation Chat**: Markdown rendering, photo uploads, starred messages, search, rename, and per-conversation instructions.
- **Built-in Tools & Grounding**: Current time, safe math evaluation, persistent memory (`remember`/`forget`), mood logging (`log_mood`), and optional Google Search grounding powered server-side via `@google/genai`.
- **Documents & Citations (Local RAG)**: Import text, markdown, CSV, or pasted notes; chunks and retrieves relevant excerpts locally in your browser with inline `Sources:` citations.
- **Nova's Memory**: View, add, forget, or clear persistent user facts injected into conversations.
- **Templates & Focus Modes**: Daily journal, Workout log, Meeting notes, Brainstorm, Language practice, custom templates, and Personal/Work/Study/Driving focus modes.
- **Voice & Accessibility**: Browser speech-to-text input, speech synthesis reply reading, dark theme, high-contrast theme, and adjustable text scale.
- **Wellbeing & Achievements**: Journaling streak tracking, 1–5 mood check-ins, and milestone achievements, plus JSON backup export/restore.

## Development

```bash
npm install
npm run dev
```

Set `GEMINI_API_KEY` in the server environment (see `.env.example`).
