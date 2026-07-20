import { useState, useEffect, useRef, useCallback } from 'react';
import { api } from './api';
import { colorForPlayer } from './colors';

const COLORS = ['#232946', '#ff4d4d', '#4caf50', '#2196f3', '#ffeb3b', '#9c27b0', '#ff9800', '#00bcd4', '#ffffff'];
const BRUSH_SIZES = [2, 4, 7, 12, 18];
const MEDALS = ['🥇', '🥈', '🥉'];

export default function Scribble({ name }) {
  const [state, setState] = useState(null);
  const [loadError, setLoadError] = useState(false);
  const [guessText, setGuessText] = useState("");
  const [guessError, setGuessError] = useState("");
  const [tool, setTool] = useState('brush'); // 'brush' | 'eraser'
  const canvasRef = useRef(null);
  const drawingRef = useRef(false);
  const currentPointsRef = useRef([]);
  const lastStrokeCountRef = useRef(0);
  const lastRoundKeyRef = useRef(null);
  const currentColorRef = useRef('#232946');
  const currentBrushSizeRef = useRef(4);

  const redraw = useCallback((strokes) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    for (const stroke of strokes || []) {
      if (!stroke.points || stroke.points.length < 2) continue;
      ctx.globalCompositeOperation = stroke.erase ? 'destination-out' : 'source-over';
      ctx.strokeStyle = stroke.erase ? 'rgba(0,0,0,1)' : (stroke.color || '#232946');
      ctx.lineWidth = stroke.size || 5;
      ctx.beginPath();
      ctx.moveTo(stroke.points[0][0], stroke.points[0][1]);
      for (const [x, y] of stroke.points.slice(1)) ctx.lineTo(x, y);
      ctx.stroke();
    }
    ctx.globalCompositeOperation = 'source-over';
  }, []);

  useEffect(() => {
    let cancelled = false;
    const sync = async () => {
      try {
        const data = await api.scribble.getState(name);
        if (cancelled) return;
        setLoadError(false);
        setState(data);

        // Redraw whenever the stroke count changes OR we've moved into a
        // new round/phase — comparing stroke count alone missed the case
        // where a fresh round happens to start at the same stroke count
        // (e.g. 0 strokes to 0 strokes), which was one source of the
        // "blank / stuck" canvas between rounds.
        const roundKey = `${data.round}:${data.phase}:${data.current_drawer}`;
        const strokeCount = data.strokes?.length || 0;
        const shouldForceRedraw = roundKey !== lastRoundKeyRef.current;
        if (!drawingRef.current && (strokeCount !== lastStrokeCountRef.current || shouldForceRedraw)) {
          redraw(data.strokes);
          lastStrokeCountRef.current = strokeCount;
        }
        if (data.phase !== 'drawing' || !data.is_drawer) lastStrokeCountRef.current = strokeCount;
        lastRoundKeyRef.current = roundKey;
      } catch (e) {
        console.error(e);
        if (!cancelled) setLoadError(true);
      }
    };
    sync();
    const interval = setInterval(sync, 400);
    return () => { cancelled = true; clearInterval(interval); };
  }, [name, redraw]);

  const canvasPoint = (e) => {
    const canvas = canvasRef.current;
    const rect = canvas.getBoundingClientRect();
    const touch = e.touches?.[0];
    const clientX = touch ? touch.clientX : e.clientX;
    const clientY = touch ? touch.clientY : e.clientY;
    return [
      Math.round((clientX - rect.left) * (canvas.width / rect.width)),
      Math.round((clientY - rect.top) * (canvas.height / rect.height)),
    ];
  };

  const canDraw = state?.phase === 'drawing' && state?.is_drawer;

  const handleStart = (e) => {
    if (!canDraw) return;
    e.preventDefault();
    drawingRef.current = true;
    currentPointsRef.current = [canvasPoint(e)];
  };

  const handleMove = (e) => {
    if (!canDraw || !drawingRef.current) return;
    e.preventDefault();
    const pt = canvasPoint(e);
    currentPointsRef.current.push(pt);

    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    const pts = currentPointsRef.current;
    const erasing = tool === 'eraser';
    ctx.globalCompositeOperation = erasing ? 'destination-out' : 'source-over';
    ctx.strokeStyle = erasing ? 'rgba(0,0,0,1)' : currentColorRef.current;
    ctx.lineWidth = erasing ? currentBrushSizeRef.current * 2.5 : currentBrushSizeRef.current;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(pts[pts.length - 2][0], pts[pts.length - 2][1]);
    ctx.lineTo(pt[0], pt[1]);
    ctx.stroke();
    ctx.globalCompositeOperation = 'source-over';
  };

  const handleEnd = async () => {
    if (!canDraw || !drawingRef.current) return;
    drawingRef.current = false;
    const points = [...currentPointsRef.current];
    currentPointsRef.current = [];
    if (points.length < 2) return;
    const erasing = tool === 'eraser';
    try {
      await api.scribble.stroke(
        points, name, currentColorRef.current,
        erasing ? currentBrushSizeRef.current * 2.5 : currentBrushSizeRef.current,
        erasing
      );
    } catch (e) { console.error(e); }
  };

  const handleClear = async () => {
    try {
      await api.scribble.clear(name);
      const ctx = canvasRef.current.getContext('2d');
      ctx.clearRect(0, 0, canvasRef.current.width, canvasRef.current.height);
    } catch (e) { console.error(e); }
  };

  const handleGuess = async (e) => {
    e.preventDefault();
    if (!guessText.trim()) return;
    setGuessError("");
    try {
      const res = await api.scribble.guess(guessText.trim(), name);
      setGuessText("");
      if (!res.correct) setGuessError("Not quite — try again.");
    } catch (err) { setGuessError(err.message); }
  };

  const handlePlayAgain = async () => {
    try {
      const data = await api.scribble.reset();
      setState(data);
      const ctx = canvasRef.current.getContext('2d');
      ctx.clearRect(0, 0, canvasRef.current.width, canvasRef.current.height);
    } catch (e) { console.error(e); }
  };

  const selectColor = (color) => { currentColorRef.current = color; setTool('brush'); };
  const selectBrush = (size) => { currentBrushSizeRef.current = size; };

  if (loadError && !state) {
    return (
      <div className="game-panel scribble-panel">
        <p className="join-error">Couldn't reach the game server. Retrying…</p>
      </div>
    );
  }
  if (!state) {
    return <div className="game-panel scribble-panel">Loading Scribble…</div>;
  }

  const scores = state.scores || {};
  const scoreboard = Object.entries(scores).sort((a, b) => b[1] - a[1]);
  const guessOrder = state.guessed_this_round || [];
  const hasGuessed = guessOrder.includes(name);
  const feed = state.guess_feed || [];
  const leftPlayers = new Set(state.left_players || []);

  return (
    <div className="game-panel scribble-panel">
      <div className="scribble-header">
        <h2>Scribble</h2>
        <span className="scribble-subtitle">
          {state.phase === 'waiting' && `Waiting for ${state.players_needed} more player${state.players_needed === 1 ? '' : 's'}`}
          {state.phase === 'drawing' && `Round ${state.round} of ${state.max_rounds} — ${state.time_left}s left`}
          {state.phase === 'reveal' && `Round ${state.round} of ${state.max_rounds} — next round soon`}
          {state.phase === 'game_over' && 'Game over — final scores below'}
        </span>
      </div>

      {state.phase === 'waiting' && <p className="last-move-tag">Scribble needs at least two people online...</p>}

      {state.phase !== 'waiting' && (
        <>
          <div className="scribble-round-bar">
            <span className="presence-chip" style={{ '--player-color': colorForPlayer(state.current_drawer) }}>
              <span className="presence-dot" /> {state.is_drawer ? 'You are drawing' : `${state.current_drawer} is drawing`}
            </span>
            {(state.phase === 'drawing' || state.phase === 'reveal') && (
              <span className="scribble-word-card">
                <span className="scribble-word-label">Word</span>
                <span className="scribble-word">{state.word_display}</span>
              </span>
            )}
            <span className="round-pill">Round <strong>{state.round}</strong> / {state.max_rounds}</span>
          </div>

          <div className="scribble-canvas-wrap">
            <canvas
              ref={canvasRef}
              width={560} height={320}
              className={`scribble-canvas ${canDraw ? 'drawable' : ''}`}
              onMouseDown={handleStart} onMouseMove={handleMove} onMouseUp={handleEnd} onMouseLeave={handleEnd}
              onTouchStart={handleStart} onTouchMove={handleMove} onTouchEnd={handleEnd}
            />
            {state.phase === 'reveal' && (
              <div className="scribble-overlay">
                <div className="scribble-overlay-card">
                  <div className="scribble-overlay-title">The word was <strong>{state.last_round_summary?.word}</strong></div>
                  <div className="scribble-overlay-subtitle">
                    {state.last_round_summary?.placements?.length
                      ? state.last_round_summary.placements.slice(0, 3).map((pl, i) =>
                          `${MEDALS[i] || ''} ${pl.player}`).join('   ')
                      : 'Nobody guessed it that round'}
                  </div>
                </div>
              </div>
            )}
          </div>

          {canDraw && (
            <div className="drawing-tools">
              <div className="tool-group">
                <span className="tool-label">Tool</span>
                <button
                  type="button"
                  className={`secondary-button tool-toggle ${tool === 'brush' ? 'active' : ''}`}
                  onClick={() => setTool('brush')}
                >✏️ Brush</button>
                <button
                  type="button"
                  className={`secondary-button tool-toggle ${tool === 'eraser' ? 'active' : ''}`}
                  onClick={() => setTool('eraser')}
                >🧽 Eraser</button>
              </div>

              <div className="tool-group">
                <span className="tool-label">Color</span>
                <div className="color-picker">
                  {COLORS.map((c, i) => (
                    <button
                      key={i}
                      className={`color-swatch ${tool === 'brush' && currentColorRef.current === c ? 'active' : ''}`}
                      style={{ backgroundColor: c, borderColor: c === '#ffffff' ? '#d8cbae' : '#fff' }}
                      onClick={() => selectColor(c)}
                    />
                  ))}
                </div>
              </div>

              <div className="tool-group">
                <span className="tool-label">Size</span>
                <div className="brush-picker">
                  {BRUSH_SIZES.map((sz, i) => (
                    <button
                      key={i}
                      className={`brush-size ${currentBrushSizeRef.current === sz ? 'active' : ''}`}
                      onClick={() => selectBrush(sz)}
                    >
                      <div style={{ width: Math.min(sz, 18), height: Math.min(sz, 18), background: '#232946', borderRadius: '50%' }} />
                    </button>
                  ))}
                </div>
              </div>

              <button className="secondary-button" onClick={handleClear}>Clear canvas</button>
            </div>
          )}

          {state.phase === 'drawing' && !state.is_drawer && (
            <form className="scribble-guess-form" onSubmit={handleGuess}>
              <input value={guessText} onChange={e => { setGuessText(e.target.value); setGuessError(""); }} placeholder={hasGuessed ? "Already guessed!" : "Type your guess…"} disabled={hasGuessed} />
              <button type="submit" disabled={hasGuessed}>Guess</button>
            </form>
          )}
          {guessError && <p className="join-error">{guessError}</p>}

          <div className="scribble-feed">
            <div className="scribble-feed-title">Chat &amp; guesses</div>
            {feed.length === 0 && <p className="scribble-feed-item system">No guesses yet — say something!</p>}
            {feed.slice().reverse().map((g, i) => (
              <div key={i} className={`chat-bubble ${g.correct ? 'chat-bubble--correct' : ''} ${g.player === name ? 'chat-bubble--self' : ''}`}>
                <span className="chat-bubble-dot" style={{ '--player-color': colorForPlayer(g.player) }} />
                {g.correct ? (
                  <span>
                    {g.place && g.place <= 3 && <span className="chat-medal">{MEDALS[g.place - 1]}</span>}
                    <strong>{g.player}</strong> guessed it{g.place ? ` (${ordinal(g.place)})` : ''}! <span className="chat-points">+{g.points}</span>
                  </span>
                ) : (
                  <span><strong>{g.player}</strong>: {g.text}</span>
                )}
              </div>
            ))}
          </div>
        </>
      )}

      {scoreboard.length > 0 && (
        <div className="scribble-leaderboard">
          <div className="scribble-leaderboard-header">Leaderboard</div>
          {scoreboard.map(([p, s], i) => (
            <div key={p} className="scribble-score-row">
              <span className="scribble-player">
                <span className="scribble-player-rank">{MEDALS[i] || `#${i + 1}`}</span>
                <span className="scribble-player-dot" style={{ '--player-color': colorForPlayer(p) }} />
                <span className="scribble-player-name">{p}{leftPlayers.has(p) && <em className="away-tag"> (away)</em>}</span>
              </span>
              <span className="scribble-player-score">{s}</span>
            </div>
          ))}
        </div>
      )}

      {state.phase === 'game_over' && <button className="secondary-button" onClick={handlePlayAgain}>Play Again</button>}
    </div>
  );
}

function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}
