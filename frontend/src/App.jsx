import { useState, useEffect, Component } from 'react';
import { api } from './api';
import { colorForPlayer } from './colors';
import Sudoku from './sudoku';
import TicTacToe from './TicTacToe';
import Scribble from './Scribble';
import LiarsTable from './LiarsTable';
import Battleship from './Battleship';
import './App.css';

const GAMES = [
  { id: 'sudoku', title: 'Sudoku', tagline: 'Slow, shared, one grid for everyone', eyebrow: 'Puzzle' },
  { id: 'tictactoe', title: 'Tic-Tac-Toe', tagline: 'Two players, three marks each, never a draw', eyebrow: 'Duel' },
  { id: 'scribble', title: 'Scribble', tagline: 'Draw, guess, and rack up points across 3 rounds', eyebrow: 'Draw' },
  { id: 'liars', title: "Liar's Table", tagline: 'Bluff your way through the deck — lose, and spin the chamber', eyebrow: 'Bluff' },
  { id: 'battleship', title: 'Sink the Battleship', tagline: 'Deploy your fleet, then hunt down theirs', eyebrow: '1v1' },
];

// Games that keep server-side lobby/round state per player and need to be
// told when someone bails back to the main menu, so they don't keep
// occupying a drawer slot / turn slot while gone.
const LEAVE_HANDLERS = {
  scribble: (name) => api.scribble.leave(name),
  liars: (name) => api.liars.leave(name),
  battleship: (name) => api.battleship.leave(name),
};

class ErrorBoundary extends Component {
  constructor(props) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error, info) { console.error('Game Arena crashed:', error, info); }
  render() {
    if (this.state.error) {
      return (
        <div className="game-panel crash-panel">
          <h2>Something glitched</h2>
          <p className="panel-subtitle">This screen hit an error instead of showing blank. Head back and try again.</p>
          <button className="secondary-button" onClick={() => { this.setState({ error: null }); this.props.onReset?.(); }}>
            &larr; Back to all games
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  const [name, setName] = useState(() => localStorage.getItem('username') || "");
  const [draftName, setDraftName] = useState("");
  const [joinError, setJoinError] = useState("");
  const [screen, setScreen] = useState('lobby');
  const [online, setOnline] = useState([]);

  const handleJoin = () => {
    const trimmed = draftName.trim();
    if (!trimmed) { setJoinError("Enter a name to join the arena."); return; }
    localStorage.setItem('username', trimmed);
    setName(trimmed);
  };

  const goToLobby = () => {
    const handler = LEAVE_HANDLERS[screen];
    if (handler && name) { handler(name).catch((e) => console.error(e)); }
    setScreen('lobby');
  };

  // If someone closes the tab entirely while inside a game, tell the
  // server too — sendBeacon fires even during unload, unlike fetch.
  useEffect(() => {
    const LEAVE_PATHS = { scribble: '/scribble/leave', liars: '/liars/leave', battleship: '/battleship/leave' };
    const onUnload = () => {
      const path = LEAVE_PATHS[screen];
      if (!path || !name) return;
      const base = `http://${window.location.hostname}:8000`;
      const blob = new Blob([JSON.stringify({ player: name })], { type: 'application/json' });
      navigator.sendBeacon?.(`${base}${path}`, blob);
    };
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, [screen, name]);

  useEffect(() => {
    if (!name) return;
    const beat = async () => { try { await api.heartbeat(name); } catch (e) { console.error(e); } };
    const sync = async () => {
      try { const data = await api.getPresence(); setOnline(data.players || []); } catch (e) { console.error(e); }
    };
    beat(); sync();
    const beatInterval = setInterval(beat, 20000);
    const syncInterval = setInterval(sync, 4000);
    return () => { clearInterval(beatInterval); clearInterval(syncInterval); };
  }, [name]);

  if (!name) {
    return (
      <div className="app-shell">
        <div className="join-card">
          <p className="join-eyebrow">Game Arena</p>
          <h2>What should we call you?</h2>
          <input
            value={draftName}
            onChange={(e) => { setDraftName(e.target.value); setJoinError(""); }}
            onKeyDown={(e) => e.key === 'Enter' && handleJoin()}
            placeholder="Enter your name"
            autoFocus
          />
          {joinError && <p className="join-error">{joinError}</p>}
          <button onClick={handleJoin}>Enter the arena</button>
        </div>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <div className="arena">
        {screen !== 'lobby' && (
          <button className="back-link" onClick={goToLobby}>&larr; All games</button>
        )}

        <div className="presence-row" aria-live="polite">
          {online.length === 0 ? (
            <span className="presence-chip presence-chip--muted">Just you so far</span>
          ) : (
            online.map(p => (
              <span key={p} className={`presence-chip ${p === name ? 'presence-chip--self' : ''}`} style={{ '--player-color': colorForPlayer(p) }}>
                <span className="presence-dot" />{p}
              </span>
            ))
          )}
        </div>

        {screen === 'lobby' && (
          <>
            <div className="game-header">
              <h1>Game Arena<span className="subtitle">Pick something, {name}</span></h1>
            </div>
            <div className="game-grid">
              {GAMES.map(g => (
                <button key={g.id} className="game-card" onClick={() => setScreen(g.id)}>
                  <span className="game-card-eyebrow">{g.eyebrow}</span>
                  <span className="game-card-title">{g.title}</span>
                  <span className="game-card-tagline">{g.tagline}</span>
                </button>
              ))}
            </div>
          </>
        )}

        <ErrorBoundary onReset={() => setScreen('lobby')}>
          {screen === 'sudoku' && <Sudoku name={name} />}
          {screen === 'tictactoe' && <TicTacToe name={name} />}
          {screen === 'scribble' && <Scribble name={name} />}
          {screen === 'liars' && <LiarsTable name={name} />}
          {screen === 'battleship' && <Battleship name={name} />}
        </ErrorBoundary>
      </div>
    </div>
  );
}
