# Tube Desk

A personal YouTube feed with only the channels you choose, plus a short AI summary under each video.

- **The site** (`index.html`, `app.js`, `style.css`) is served by GitHub Pages. Videos play inside it.
- **The refresh job** (`.github/workflows/update.yml` → `scripts/update.mjs`) runs every 3 hours and whenever `channels.json` changes. It reads each channel's public RSS feed (no YouTube API key needed), keeps the newest 30 videos per channel in `data/videos.json`, asks Claude for a 2–3 sentence summary of each new video, then publishes the site.
- **Channels** live in `channels.json`. Edit it here on GitHub, or use the **Channels** button in the corner of the site: paste a channel link or @handle, press Save. Saving from the site needs a fine-grained GitHub token (this repo only, Contents read and write), kept in your browser.

## One-time setup

1. Settings → Pages → Source: **GitHub Actions**.
2. Actions → "Refresh videos and publish" → Run workflow.

## AI summaries

Each viewer opens **Channels** → **AI summaries**, picks Claude, Gemini or ChatGPT, and pastes their own API key. The key stays in their browser and goes only to that service; summaries are made in the browser and saved on that device. The model name is editable in case a provider renames its models.

Optional: a repository secret `ANTHROPIC_API_KEY` makes the refresh job write English Claude summaries into the shared data for everyone (variable `SUMMARY_MODEL` picks the model, default `claude-haiku-5-5`).

Summaries are written from each video's title and description, not the spoken transcript.
