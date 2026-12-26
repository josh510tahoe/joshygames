# JoshyGames

Phone-first multiplayer party games built for quick rounds with friends—no separate TV screen needed.

## Games

- **SoundOff** (`/games/soundoff/`): One player (the Sound Maker) receives a 5-word list with a highlighted secret word and records a short audio clip (up to 4 seconds) right in the browser. Everyone else listens and guesses which word it is, followed by a round reveal and live scoreboard. Includes a single-device **Local Demo Mode** fallback.
- **Coming Soon**: Slot ready for the next JoshyGames release.

## Project Structure

- `public/index.html` — JoshyGames Hub landing page
- `public/firebase-config.js` — Shared Firebase Web SDK initialization (Auth + Firestore Enterprise)
- `public/games/soundoff/` — SoundOff game UI, prompt packs, `MediaRecorder` audio engine, and Demo Mode
- `server.js` — Lightweight Node.js / Express server serving `public/` on `PORT` (default `8080`)
- `firebase.json`, `.firebaserc`, `firestore.rules`, `storage.rules`, `firebase-blueprint.json`

## Local Development

```bash
npm install
npm run serve
```

Then open `http://localhost:8080`.
