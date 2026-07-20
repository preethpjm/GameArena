# Game Arena

A small shared-state game hub: Sudoku, Tic-Tac-Toe, Scribble, and (new) Liar's Table.
Backend is a single FastAPI file with in-memory game state; frontend is a plain Vite + React app.

```
backend/
  main.py            <- FastAPI app, all game logic, in-memory state
  requirements.txt
frontend/
  index.html
  vite.config.js
  package.json
  src/
    main.jsx          <- Vite/React entry point (unchanged)
    App.jsx            <- shell: name entry, lobby, presence bar, routing between games *(updated)*
    App.css             <- all styling *(updated — new classes appended, nothing removed)*
    index.css          <- base page styles (unchanged)
    api.js              <- fetch wrapper for every backend endpoint *(updated)*
    colors.js          <- deterministic per-player color hash (unchanged)
    Scribble.jsx        <- drawing/guessing game *(updated)*
    LiarsTable.jsx      <- new bluffing/Russian-roulette card game *(new)*
    TicTacToe.jsx      (unchanged)
    sudoku.jsx         (unchanged)
```

---

## 1. Setup

You need **Python 3.10+** and **Node 18+** (anything with `npm`).

### Backend

```bash
cd backend
python3 -m venv venv
source venv/bin/activate        # Windows: venv\Scripts\activate
pip install -r requirements.txt
uvicorn main:app --reload --host 0.0.0.0 --port 8000
```

This starts the API at `http://localhost:8000`. `--reload` restarts on file changes;
drop it for anything that isn't your local machine. `--host 0.0.0.0` is what lets the
frontend's `vite.config.js` (`host: true`) and other devices on your Wi-Fi reach it too —
if you only ever test on one machine you can leave that off.

### Frontend

In a second terminal:

```bash
cd frontend
npm install
npm run dev
```

This starts Vite at `http://localhost:5173`. Open that in a couple of different browser
tabs/windows (or from another device on the same network at `http://<your-ip>:5173`) to
actually test multiplayer — each tab picks its own name and they all talk to the same
backend.

> **Note on the API URL:** `api.js` builds the backend URL as
> `http://${window.location.hostname}:8000`, i.e. "whatever host you loaded the page
> from, port 8000." That's why `--host 0.0.0.0` on the backend matters if you're testing
> across devices — it needs to be reachable on that same hostname/IP, not just
> `localhost`.

### Production-ish build

```bash
cd frontend
npm run build      # outputs static files to frontend/dist
npm run preview    # serve that build locally to sanity-check it
```

Serve `frontend/dist` with any static host (nginx, Caddy, `serve`, etc.), and run the
backend behind a real process manager (e.g. `uvicorn main:app --host 0.0.0.0 --port 8000`
under systemd, or behind gunicorn+uvicorn workers) rather than `--reload`.

Everything is **in-memory** on the backend — restarting the backend process wipes all
scores/games. That's true of the original app too; nothing here changes that.

---

## 2. What changed and why

### Bug fix — Scribble's intermittent blank screen
FastAPI runs sync `def` endpoints on a threadpool, so two overlapping requests
(two tabs polling `/scribble/state` at once, or a poll landing mid-guess) could
both mutate the shared game dict at the same time — clearing strokes while another
request was still reading them, starting two rounds back to back, etc. Added a
`threading.Lock` per game (`SCRIBBLE_LOCK`, `LIARS_LOCK`) that every mutating
handler holds for its full read-modify-write. Also hardened the frontend: it now
force-redraws on any round/phase change (not just when the stroke count differs,
which missed the 0-strokes-to-0-strokes edge case), and the whole game area is
wrapped in a React error boundary so a stray exception shows a "something
glitched, go back" panel instead of a blank screen.

### Leave-to-main-page handling (Scribble + Liar's Table)
Added `/scribble/leave` and `/liars/leave`. The "← All games" button and a
`sendBeacon` on tab-close call these. Leaving marks you **away** — you're skipped
for drawer-picking / turn timeouts / "has everyone guessed" checks — but your
score, hand, and seat are left untouched. Polling the game again (i.e. coming
back) automatically clears the away flag, so if you return during the same round
your score and progress are exactly where you left them. This was possible with a
small change because scores were never actually deleted on disconnect before —
they just had no explicit "I'm leaving" signal to react to.

### Scribble: eraser, more brushes, first-guess leaderboard
- Eraser tool using canvas `destination-out` compositing, sent to the backend as
  an `erase` flag on the stroke so everyone's canvas replays it identically.
- 5 brush sizes instead of a fixed width.
- Correct guesses now carry a "placement" (1st/2nd/3rd...), a first-guess bonus
  (+20), and 🥇🥈🥉 badges in both the live chat feed and the round-end reveal.
- Chat/guess feed and leaderboard were rewired onto CSS classes that already
  existed in `App.css` but weren't actually used by the old JSX — that mismatch
  was a good chunk of why it looked unfinished. No new visual language was
  introduced, it's the same paper/ink aesthetic throughout.

### New game — Liar's Table
Full implementation of the ruleset you provided: 2-4 players, a Table deck that
sets the round's "Innocent" card type, a 20-card Liar deck (6K/6Q/6A/2 Joker),
5-card hands, playing 1-3 cards face-down, calling LIAR, forced-LIAR when
you're the only one left with cards, 6-chamber revolvers (1 Lethal + 5 Blanks),
elimination, and the "loser of the last call starts the next round unless
they're now eliminated, in which case the next active player does" rule.
Server enforces a 30-second turn timer and auto-resolves (auto-play or
auto-LIAR) if nobody acts in time, using the same lock-guarded pattern as
Scribble. UI is a felt-green table with a seat ring showing card/chamber
counts, a card-select hand, and a revolver-reveal animation — styled to match
the rest of the app rather than clash with it.

One deliberate simplification: the source rules don't define what happens if a
player disconnects mid-round. Rather than remove their seat (which would break
turn order and the revolver math), a mid-round leave marks them "away" and the
30s timeout auto-plays/auto-LIARs for them, same as Scribble's away handling.

---

## 3. Quick manual test checklist

1. Start backend + frontend, open 2 browser tabs with different names.
2. **Scribble**: join both into Scribble, let a round start, have the drawer
   test the eraser and a couple of brush sizes, guess correctly from the other
   tab, confirm the 🥇 badge and bonus points show up, then hit "← All games"
   from one tab mid-round and rejoin — score should be unchanged.
3. **Liar's Table**: open a 3rd tab, sit all three down, deal, play a few
   rounds, call LIAR at least once each way (correct and incorrect) to see
   both the "caught" and "wrong call" reveal states, and let one turn time
   out to see the auto-resolve.
