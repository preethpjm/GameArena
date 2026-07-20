import { useState, useEffect } from 'react';
import { api } from './api';
import { colorForPlayer } from './colors';

export default function TicTacToe({ name }) {
  const [state, setState] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const bootstrap = async () => {
      try { const data = await api.tictactoe.join(name); setState(data); }
      catch (e) { console.error(e); }
      finally { setLoading(false); }
    };
    bootstrap();
    const interval = setInterval(async () => {
      try { const data = await api.tictactoe.getState(); setState(data); } catch (e) { console.error(e); }
    }, 1200);
    return () => clearInterval(interval);
  }, [name]);

  const handleCellClick = async (idx) => {
    setError("");
    try {
      const data = await api.tictactoe.move(idx, name);
      setState(data);
    } catch (err) {
      setError(err.message);
    }
  };

  const handleReset = async () => {
    const data = await api.tictactoe.reset();
    setState(data);
  };

  if (loading || !state) {
    return (
      <div className="game-panel">
        <div className="panel-header"><h2>Tic-Tac-Toe</h2></div>
        <div className="ttt-grid">
          {Array.from({ length: 9 }).map((_, i) => <div key={i} className="ttt-cell cell-skeleton" />)}
        </div>
      </div>
    );
  }

  const me = state.players[name];
  const opponent = Object.keys(state.players).find(p => p !== name);

  let status;
  if (state.winner) {
    status = state.winner === name ? "You win! 🎉" : `${state.winner} wins.`;
  } else if (!me) {
    status = "Game's full — watching this one.";
  } else if (!opponent) {
    status = "Waiting for an opponent…";
  } else {
    status = state.turn === name ? "Your move." : `Waiting on ${state.turn}.`;
  }

  return (
    <div className="game-panel">
      <div className="panel-header">
        <h2>Tic-Tac-Toe</h2>
        <span className="panel-subtitle">Three marks each, max — the oldest vanishes to make room</span>
      </div>

      <div className="ttt-players">
        {Object.entries(state.players).map(([p, info]) => (
          <span key={p} className="presence-chip" style={{ '--player-color': colorForPlayer(p) }}>
            <span className="presence-dot" />{p} &middot; {info.symbol}
          </span>
        ))}
      </div>

      <div className="ttt-grid">
        {state.cells.map((cell, i) => (
          <button
            key={i}
            className={`ttt-cell ${cell ? 'filled' : ''}`}
            style={cell ? { '--player-color': colorForPlayer(cell.player) } : undefined}
            onClick={() => handleCellClick(i)}
            disabled={!!state.winner || !!cell}
          >
            {cell?.symbol}
          </button>
        ))}
      </div>

      <p className="last-move-tag">{status}</p>
      {error && <p className="join-error">{error}</p>}
      {state.winner && <button className="secondary-button" onClick={handleReset}>Play again</button>}
    </div>
  );
}


