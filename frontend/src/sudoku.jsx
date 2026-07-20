import { useState, useEffect, useMemo, useRef } from 'react';
import { api } from './api';
import { colorForPlayer } from './colors';

const INITIAL_BOARD = [
  [5,3,0,0,7,0,0,0,0], [6,0,0,1,9,5,0,0,0], [0,9,8,0,0,0,0,6,0],
  [8,0,0,0,6,0,0,0,3], [4,0,0,8,0,3,0,0,1], [7,0,0,0,2,0,0,0,6],
  [0,6,0,0,0,0,2,8,0], [0,0,0,4,1,9,0,0,5], [0,0,0,0,8,0,0,7,9],
];

export default function Sudoku({ name }) {
  const [board, setBoard] = useState(Array(9).fill().map(() => Array(9).fill(0)));
  const [lastMove, setLastMove] = useState(null);
  const [loading, setLoading] = useState(true);
  const glowTimeout = useRef(null);
  const [showGlow, setShowGlow] = useState(false);

  useEffect(() => {
    const sync = async () => {
      try {
        const data = await api.sudoku.getState();
        setBoard(data.board);
        setLastMove(data.last_move);
      } catch (e) { console.error(e); }
      finally { setLoading(false); }
    };
    sync();
    const interval = setInterval(sync, 2000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    if (!lastMove) return;
    setShowGlow(true);
    clearTimeout(glowTimeout.current);
    glowTimeout.current = setTimeout(() => setShowGlow(false), 1500);
    return () => clearTimeout(glowTimeout.current);
  }, [lastMove?.row, lastMove?.col, lastMove?.player]);

  const givenMask = useMemo(() => INITIAL_BOARD.map(row => row.map(v => v !== 0)), []);

  const handleCellChange = async (r, c, raw) => {
    const digits = raw.replace(/[^1-9]/g, '');
    const value = digits ? parseInt(digits[digits.length - 1], 10) : 0;
    setBoard(prev => { const next = prev.map(row => [...row]); next[r][c] = value; return next; });
    try {
      await api.sudoku.move(r, c, value, name);
    } catch (err) {
      console.error(err);
      const fresh = await api.sudoku.getState().catch(() => null);
      if (fresh) setBoard(fresh.board);
    }
  };

  return (
    <div className="game-panel">
      <div className="panel-header">
        <h2>Sudoku</h2>
        <span className="panel-subtitle">One shared grid — every move is visible to everyone</span>
      </div>

      {loading ? (
        <div className="grid grid--loading" aria-busy="true" aria-label="Loading board">
          {Array.from({ length: 81 }).map((_, i) => <div key={i} className="cell cell-skeleton" />)}
        </div>
      ) : (
        <div className="grid">
          {board.flat().map((val, i) => {
            const r = Math.floor(i / 9), c = i % 9;
            const isGiven = givenMask[r][c];
            const isGlowing = showGlow && lastMove?.row === r && lastMove?.col === c;
            const glowColor = lastMove ? colorForPlayer(lastMove.player) : null;
            return (
              <input
                key={i}
                className={`cell ${c % 3 === 2 && c !== 8 ? 'box-right' : ''} ${r % 3 === 2 && r !== 8 ? 'box-bottom' : ''} ${isGiven ? 'given' : ''} ${isGlowing ? 'glow' : ''}`}
                style={isGlowing ? { '--player-color': glowColor } : undefined}
                value={val === 0 ? '' : val}
                maxLength={1}
                inputMode="numeric"
                readOnly={isGiven}
                onChange={(e) => !isGiven && handleCellChange(r, c, e.target.value)}
              />
            );
          })}
        </div>
      )}

      <p className="last-move-tag">
        {loading ? 'Loading the board…' : lastMove
          ? <><strong>{lastMove.player}</strong> played row {lastMove.row + 1}, col {lastMove.col + 1}</>
          : 'No moves yet — be the first.'}
      </p>
    </div>
  );
}

