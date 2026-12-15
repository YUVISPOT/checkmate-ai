# Checkmate AI

**Checkmate AI** is a free-first chess analysis, coaching, and tactical training platform powered by **Stockfish 19 WASM** (running locally in Web Workers), **chess.js**, **IndexedDB**, and the **Gemini API** (via a secure Express backend proxy).

## Features

- **Real Local Stockfish 19 Analysis**: Evaluates every position in Web Workers with configurable depth (14–28), Multi-PV lines (1–4), Win/Draw/Loss probabilities, evaluation caching, and cancellation—with zero artificial daily limits.
- **Objective Move Classification**: Classifies moves into `Brilliant`, `Great`, `Best`, `Excellent`, `Good`, `Book`, `Inaccuracy`, `Mistake`, `Blunder`, and `Missed Win` using win-probability decay and centipawn thresholds.
- **Tactical & Opening Detection**: Detects hanging pieces, forks, pins, skewers, missed captures, forced checkmates, ECO opening codes, and theory departure moves.
- **Interactive Game Review Board**: Drag-and-drop and click-to-move chessboard with legal move hints, check highlights, best-move/Multi-PV arrows, board flipping, variation exploration, and clickable Recharts evaluation timeline.
- **AI Chess Coach**: Translates Stockfish findings into human explanations at Beginner, Intermediate, and Advanced levels, with move-legality verification and an offline/quota-free deterministic engine explanation mode.
- **Personalized Puzzle Generator**: Extracts validated multi-move puzzles directly from blunders, missed wins, and missed mates in your analyzed games.
- **Unlimited Free Imports**: Public Chess.com Published Data API, public Lichess NDJSON Export API, `.pgn` file upload, and raw PGN paste.
- **Statistics & Training Plan**: Tracks accuracy trends, ACPL, color performance, time controls, opening repertoire, phase weaknesses, and daily training checklists in IndexedDB.

## Prerequisites & Installation

- Node.js `>= 22.0.0`

```bash
npm install
```

Stockfish 19 WASM and JS worker assets (`stockfish-19-lite-single.js`, `stockfish-19-lite-single.wasm`, `stockfish-19-lite.js`, `stockfish-19-lite.wasm`, `stockfish-19-asm.js`) are served from `public/stockfish/`. If you reinstall dependencies, ensure `public/stockfish/` contains the files from `node_modules/stockfish/bin/`:

```bash
mkdir -p public/stockfish
cp node_modules/stockfish/bin/stockfish-19-lite* node_modules/stockfish/bin/stockfish-19-asm.js public/stockfish/
```

## Configuration & Gemini API Setup

1. Copy `.env.example` to `.env`:
   ```bash
   cp .env.example .env
   ```
2. Set `GEMINI_API_KEY` in `.env` (or in your hosting / AI Studio Secrets panel) to enable AI Coach explanations and Gemini-assisted training plans.
   - The key is strictly read on the server inside `server.ts` and is never exposed to the browser.
   - Without a Gemini API key, all Stockfish analysis, game imports, puzzles, statistics, and deterministic engine-only coaching continue working completely free.

## Development & Testing

Start the full-stack development server (Express + Vite middleware on port 3000):

```bash
npm run dev
```

Run pure chess logic and UCI parser unit tests:

```bash
npx --yes tsx --test src/chess/chess.test.ts src/engine/uciParser.test.ts
```

Type-check and build production assets:

```bash
npm run lint
npm run build
```

## Production Deployment

```bash
npm run build
NODE_ENV=production npm start
```

`server.ts` serves the built `dist/` frontend alongside the `/api/coach/*` proxy endpoints on `process.env.PORT || 3000`.
