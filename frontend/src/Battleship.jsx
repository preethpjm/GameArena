import { useState, useEffect, useCallback, useMemo } from 'react';
import { api } from './api';

const SIZE = 10;
const COLS = ['A','B','C','D','E','F','G','H','I','J'];

export default function Battleship({ name }) {
  const [state, setState] = useState(null);
  const [loadError, setLoadError] = useState(false);
  const [actionError, setActionError] = useState("");
  const [now, setNow] = useState(Date.now() / 1000);
  const [showRules, setShowRules] = useState(false);

  // placement UI
  const [orientation, setOrientation] = useState('H'); // H | V
  const [placedShips, setPlacedShips] = useState({}); // name -> [[r,c],...]
  const [placeError, setPlaceError] = useState("");

  const sync = useCallback(async () => {
    try {
      const data = await api.battleship.getState(name);
      setState(data);
      setLoadError(false);
    } catch (e) {
      console.error(e);
      setLoadError(true);
    }
  }, [name]);

  useEffect(() => {
    sync();
    const interval = setInterval(sync, 600);
    return () => clearInterval(interval);
  }, [sync]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now() / 1000), 250);
    return () => clearInterval(t);
  }, []);

  // Once the server already has our fleet locked in (e.g. we reloaded the
  // page mid-placement-phase after already going ready), reflect that
  // locally too so the UI doesn't ask us to place again.
  useEffect(() => {
    if (state?.your_ships?.length && Object.keys(placedShips).length === 0) {
      const rebuilt = {};
      for (const s of state.your_ships) rebuilt[s.name] = s.cells;
      setPlacedShips(rebuilt);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state?.your_ships]);

  const handleJoin = async () => {
    setActionError("");
    try { await api.battleship.join(name); sync(); } catch (e) { setActionError(e.message); }
  };
  const handleLeave = async () => {
    try { await api.battleship.leave(name); sync(); } catch (e) { console.error(e); }
  };
  const handleRandomize = async () => {
    setPlaceError("");
    try {
      const res = await api.battleship.randomize(name);
      const rebuilt = {};
      for (const s of res.ships) rebuilt[s.name] = s.cells;
      setPlacedShips(rebuilt);
      sync();
    } catch (e) { setPlaceError(e.message); }
  };
  const handleConfirmPlacement = async () => {
    setPlaceError("");
    try {
      const ships = Object.entries(placedShips).map(([shipName, cells]) => ({ name: shipName, cells }));
      await api.battleship.place(name, ships);
      sync();
    } catch (e) { setPlaceError(e.message); }
  };
  const handleResetPlacement = () => { setPlacedShips({}); setPlaceError(""); };
  const handleFire = async (row, col) => {
    setActionError("");
    try { await api.battleship.fire(name, row, col); sync(); } catch (e) { setActionError(e.message); }
  };
  const handlePlayAgain = async () => {
    try { await api.battleship.reset(); sync(); } catch (e) { console.error(e); }
  };

  const fleet = state?.fleet || [];
  const occupiedCells = useMemo(() => {
    const set = new Set();
    for (const cells of Object.values(placedShips)) for (const [r, c] of cells) set.add(`${r},${c}`);
    return set;
  }, [placedShips]);
  const nextUnplacedShip = fleet.find((s) => !placedShips[s.name]);

  const tryPlaceShip = (row, col) => {
    if (!nextUnplacedShip) return;
    const { name: shipName, size } = nextUnplacedShip;
    const cells = [];
    for (let i = 0; i < size; i++) {
      cells.push(orientation === 'H' ? [row, col + i] : [row + i, col]);
    }
    if (cells.some(([r, c]) => r >= SIZE || c >= SIZE)) {
      setPlaceError(`${shipName} doesn't fit there — try another spot or flip orientation.`);
      return;
    }
    if (cells.some(([r, c]) => occupiedCells.has(`${r},${c}`))) {
      setPlaceError(`${shipName} would overlap another ship.`);
      return;
    }
    setPlaceError("");
    setPlacedShips((prev) => ({ ...prev, [shipName]: cells }));
  };

  if (loadError && !state) {
    return <div className="game-panel battleship-panel"><p className="join-error">Couldn't reach the game server. Retrying…</p></div>;
  }
  if (!state) {
    return <div className="game-panel battleship-panel">Loading Battleship…</div>;
  }

  const youAreSeated = state.players.includes(name);
  const youAreReady = state.ready.includes(name);
  const opponent = state.opponent;
  const turnLeft = state.turn_deadline ? Math.max(0, Math.round(state.turn_deadline - now)) : null;

  return (
    <div className="game-panel battleship-panel">
      <div className="scribble-header">
        <h2>
          Sink the Battleship
          <button type="button" className="rules-info-btn" onClick={() => setShowRules(true)} aria-label="How to play" title="How to play">i</button>
        </h2>
        <span className="scribble-subtitle">
          {state.phase === 'waiting' && `Waiting for an opponent — ${state.players.length}/2`}
          {state.phase === 'placement' && (youAreReady ? "Waiting on your opponent's fleet…" : 'Deploy your fleet')}
          {state.phase === 'battle' && (state.is_your_turn ? 'Your shot' : `Waiting on ${state.turn}…`)}
          {state.phase === 'game_over' && 'Battle over'}
        </span>
      </div>

      {showRules && <BattleshipRulesModal onClose={() => setShowRules(false)} />}

      {state.phase === 'waiting' && (
        <div className="liars-lobby">
          <p className="last-move-tag">Sink the Battleship is 1v1 — sit down and wait for a second captain.</p>
          <div className="liars-seats">
            {state.players.map((p) => <span key={p} className="presence-chip presence-chip--self">{p}</span>)}
            {state.players.length === 0 && <span className="presence-chip presence-chip--muted">Nobody's here yet</span>}
          </div>
          {actionError && <p className="join-error">{actionError}</p>}
          {!youAreSeated
            ? <button className="secondary-button" onClick={handleJoin} disabled={state.players.length >= 2}>Join battle</button>
            : <button className="secondary-button" onClick={handleLeave}>Leave</button>}
        </div>
      )}

      {state.phase === 'placement' && (
        <div className="battleship-placement">
          {!youAreReady ? (
            <>
              <div className="battleship-placement-controls">
                <span className="tool-label">
                  {nextUnplacedShip ? `Placing: ${nextUnplacedShip.name} (${nextUnplacedShip.size} cells)` : 'Fleet ready to confirm'}
                </span>
                <button type="button" className={`secondary-button tool-toggle ${orientation === 'H' ? 'active' : ''}`} onClick={() => setOrientation('H')}>↔ Horizontal</button>
                <button type="button" className={`secondary-button tool-toggle ${orientation === 'V' ? 'active' : ''}`} onClick={() => setOrientation('V')}>↕ Vertical</button>
              </div>

              <BattleshipGrid
                size={SIZE}
                onCellClick={(r, c) => tryPlaceShip(r, c)}
                cellState={(r, c) => (occupiedCells.has(`${r},${c}`) ? 'ship' : null)}
                interactive={!!nextUnplacedShip}
              />

              {placeError && <p className="join-error">{placeError}</p>}

              <div className="liars-actions" style={{ marginTop: '0.8rem' }}>
                <button className="secondary-button" onClick={handleResetPlacement} disabled={Object.keys(placedShips).length === 0}>Reset fleet</button>
                <button className="secondary-button" onClick={handleRandomize}>🎲 Auto-deploy</button>
                <button className="secondary-button liars-start-btn" onClick={handleConfirmPlacement} disabled={!!nextUnplacedShip}>Confirm fleet</button>
              </div>
            </>
          ) : (
            <>
              <p className="last-move-tag">Your fleet is locked in. Waiting for {opponent || 'your opponent'} to finish deploying…</p>
              <BattleshipGrid size={SIZE} cellState={(r, c) => (occupiedCells.has(`${r},${c}`) ? 'ship' : null)} interactive={false} />
            </>
          )}
        </div>
      )}

      {(state.phase === 'battle' || state.phase === 'game_over') && (
        <>
          {turnLeft !== null && state.phase === 'battle' && (
            <div className="liars-timer-bar">
              <div className="liars-timer-fill" style={{ width: `${Math.max(0, Math.min(100, (turnLeft / 45) * 100))}%` }} />
              <span className="liars-timer-label">{turnLeft}s</span>
            </div>
          )}

          {state.last_shot && (
            <p className={`battleship-last-shot ${state.last_shot.hit ? 'battleship-last-shot--hit' : ''}`}>
              {state.last_shot.sunk
                ? `💥 ${state.last_shot.by} sank the ${state.last_shot.sunk}!`
                : state.last_shot.hit
                  ? `🎯 ${state.last_shot.by} scored a hit at ${COLS[state.last_shot.col]}${state.last_shot.row + 1}`
                  : `〰️ ${state.last_shot.by} missed at ${COLS[state.last_shot.col]}${state.last_shot.row + 1}`}
            </p>
          )}

          {actionError && <p className="join-error">{actionError}</p>}

          <div className="battleship-boards">
            <div className="battleship-board-col">
              <div className="battleship-board-title">
                {opponent || 'Opponent'}'s waters {state.is_your_turn && state.phase === 'battle' && <span className="round-pill">Fire!</span>}
              </div>
              <BattleshipGrid
                size={SIZE}
                cellState={(r, c) => state.opponent_board?.[r]?.[c] || null}
                interactive={state.phase === 'battle' && state.is_your_turn}
                onCellClick={(r, c) => handleFire(r, c)}
              />
            </div>
            <div className="battleship-board-col">
              <div className="battleship-board-title">Your fleet</div>
              <BattleshipGrid
                size={SIZE}
                cellState={(r, c) => state.your_board?.[r]?.[c] || null}
                interactive={false}
              />
            </div>
          </div>

          {state.phase === 'game_over' && (
            <div className="liars-reveal">
              <div className="scribble-overlay-title" style={{ fontSize: '1.5rem' }}>
                🏆 {state.winner} sinks the fleet and wins!
              </div>
              <button className="secondary-button" onClick={handlePlayAgain}>Play Again</button>
            </div>
          )}

          <div className="scribble-feed liars-log">
            <div className="scribble-feed-title">Battle log</div>
            {state.log.slice().reverse().map((l, i) => (
              <p key={i} className="scribble-feed-item system">{l.text}</p>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function BattleshipGrid({ size, cellState, onCellClick, interactive }) {
  return (
    <div className="battleship-grid-wrap">
      <div className="battleship-grid-labels-top">
        <span className="battleship-corner" />
        {COLS.slice(0, size).map((c) => <span key={c} className="battleship-label">{c}</span>)}
      </div>
      {Array.from({ length: size }).map((_, r) => (
        <div key={r} className="battleship-row">
          <span className="battleship-label battleship-label--row">{r + 1}</span>
          {Array.from({ length: size }).map((_, c) => {
            const cs = cellState(r, c);
            return (
              <button
                key={c}
                type="button"
                className={`battleship-cell ${cs === 'ship' ? 'battleship-cell--ship' : ''} ${cs === 'hit' ? 'battleship-cell--hit' : ''} ${cs === 'miss' ? 'battleship-cell--miss' : ''} ${interactive ? 'battleship-cell--interactive' : ''}`}
                onClick={() => interactive && onCellClick && onCellClick(r, c)}
                disabled={!interactive}
                aria-label={`${COLS[c]}${r + 1}`}
              >
                {cs === 'hit' && '🔥'}
                {cs === 'miss' && '•'}
                {cs === 'ship' && '🚢'}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}

function BattleshipRulesModal({ onClose }) {
  return (
    <div className="rules-modal-backdrop" onClick={onClose}>
      <div className="rules-modal" onClick={(e) => e.stopPropagation()}>
        <div className="rules-modal-header">
          <h3>How to play Sink the Battleship</h3>
          <button className="rules-modal-close" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="rules-modal-body">
          <p><strong>Goal:</strong> sink your opponent's entire fleet before they sink yours.</p>
          <p><strong>Fleet:</strong> Carrier (5), Battleship (4), Cruiser (3), Submarine (3), Destroyer (2) — five ships, placed anywhere on your 10×10 grid in a straight horizontal or vertical line. No overlaps.</p>
          <p><strong>Placement:</strong> pick an orientation, then click a cell to drop the next ship in your fleet starting there. Not feeling it? Hit Auto-deploy to place your whole fleet randomly in one click.</p>
          <p><strong>Battle:</strong> once both captains confirm their fleets, you take turns firing at a cell on your opponent's board. A hit is marked 🔥, a miss is marked •. Turns simply alternate — no bonus shot for a hit.</p>
          <p><strong>Sinking:</strong> once every cell of one of your opponent's ships has been hit, that ship is sunk.</p>
          <p><strong>Winning:</strong> the first captain to sink every ship in the enemy fleet wins.</p>
          <p className="rules-modal-footnote">Shots have a 45-second timer — if it runs out, you'll fire blind at a random unfired cell.</p>
        </div>
      </div>
    </div>
  );
}
