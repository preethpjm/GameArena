import { useState, useEffect, useCallback, useRef } from 'react';
import { api } from './api';
import { colorForPlayer } from './colors';

const CARD_LABEL = { K: 'King', Q: 'Queen', A: 'Ace', J: 'Joker' };
const CARD_GLYPH = { K: '♔', Q: '♕', A: 'A', J: '🃏' };

// Timings for the staged revolver reveal. Kept comfortably inside the
// backend's LIARS_REVEAL_SECONDS window so the round never advances out
// from under the animation.
const STAGE_CARDS_MS = 1100;
const STAGE_SPIN_MS = 2400;

export default function LiarsTable({ name }) {
  const [state, setState] = useState(null);
  const [loadError, setLoadError] = useState(false);
  const [selected, setSelected] = useState([]);
  const [actionError, setActionError] = useState("");
  const [now, setNow] = useState(Date.now() / 1000);
  const [showRules, setShowRules] = useState(false);

  // 'cards' -> show the revealed play & who was right/wrong
  // 'spinning' -> revolver cylinder spins, outcome hidden
  // 'result' -> chamber stops, lethal/blank is revealed
  const [revealStage, setRevealStage] = useState('cards');
  const [cylDeg, setCylDeg] = useState(0);
  const revealKeyRef = useRef(null);
  const revealTimersRef = useRef([]);

  const sync = useCallback(async () => {
    try {
      const data = await api.liars.getState(name);
      setState(data);
      setLoadError(false);
      setSelected((prev) => prev.filter((i) => i < (data.your_hand?.length || 0)));
    } catch (e) {
      console.error(e);
      setLoadError(true);
    }
  }, [name]);

  useEffect(() => {
    sync();
    const interval = setInterval(sync, 500);
    return () => clearInterval(interval);
  }, [sync]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now() / 1000), 250);
    return () => clearInterval(t);
  }, []);

  const info = state?.reveal_info;
  const revealKeyLive = state?.phase === 'round_end' && info
    ? `${state.round_num}-${info.loser}-${info.result}`
    : null;

  useEffect(() => {
    if (!revealKeyLive) {
      revealKeyRef.current = null;
      return;
    }
    if (revealKeyRef.current === revealKeyLive) return; // already animating this event
    revealKeyRef.current = revealKeyLive;

    revealTimersRef.current.forEach(clearTimeout);
    revealTimersRef.current = [];
    setRevealStage('cards');
    revealTimersRef.current.push(setTimeout(() => {
      setRevealStage('spinning');
      // A few full turns plus a random offset, so it never looks like it
      // stops in the same place twice. The deceleration comes entirely
      // from the CSS transition's easing curve on .liars-cylinder below.
      setCylDeg((d) => d + 1080 + Math.floor(Math.random() * 360));
    }, STAGE_CARDS_MS));
    revealTimersRef.current.push(setTimeout(() => setRevealStage('result'), STAGE_CARDS_MS + STAGE_SPIN_MS));

    return () => { revealTimersRef.current.forEach(clearTimeout); };
  }, [revealKeyLive]); // <- primitive string, stable across polls that carry the same event

  const handleJoin = async () => {
    setActionError("");
    try { await api.liars.join(name); sync(); } catch (e) { setActionError(e.message); }
  };
  const handleLeaveTable = async () => {
    try { await api.liars.leave(name); sync(); } catch (e) { console.error(e); }
  };
  const handleStart = async () => {
    setActionError("");
    try { await api.liars.start(name); sync(); } catch (e) { setActionError(e.message); }
  };
  const toggleCard = (i) => {
    setSelected((prev) => {
      if (prev.includes(i)) return prev.filter((x) => x !== i);
      if (prev.length >= 3) return prev;
      return [...prev, i];
    });
  };
  const handlePlay = async () => {
    setActionError("");
    try {
      await api.liars.play(name, selected);
      setSelected([]);
      sync();
    } catch (e) { setActionError(e.message); }
  };
  const handleCallLiar = async () => {
    setActionError("");
    try { await api.liars.callLiar(name); sync(); } catch (e) { setActionError(e.message); }
  };
  const handlePlayAgain = async () => {
    try { await api.liars.reset(); sync(); } catch (e) { console.error(e); }
  };

  if (loadError && !state) {
    return <div className="game-panel liars-panel"><p className="join-error">Couldn't reach the game server. Retrying…</p></div>;
  }
  if (!state) {
    return <div className="game-panel liars-panel">Loading Liar's Table…</div>;
  }

  const youAreSeated = state.players.some((p) => p.name === name);
  const you = state.players.find((p) => p.name === name);
  const timeLeft = state.turn_deadline ? Math.max(0, Math.round(state.turn_deadline - now)) : null;
  const revealLeft = state.reveal_until ? Math.max(0, Math.round(state.reveal_until - now)) : null;

  return (
    <div className="game-panel liars-panel">
      <div className="scribble-header">
        <h2>
          Liar's Table
          <button
            type="button"
            className="rules-info-btn"
            onClick={() => setShowRules(true)}
            aria-label="How to play Liar's Table"
            title="How to play"
          >i</button>
        </h2>
        <span className="scribble-subtitle">
          {state.phase === 'waiting' && `Seating players — ${state.players.length}/${state.max_players}`}
          {state.phase === 'playing' && `Round ${state.round_num} — table is ${state.table_type_name}s`}
          {state.phase === 'round_end' && 'Revealing the play…'}
          {state.phase === 'game_over' && 'Game over'}
        </span>
      </div>

      {showRules && <LiarsRulesModal onClose={() => setShowRules(false)} />}

      {state.phase === 'waiting' && (
        <div className="liars-lobby">
          <p className="last-move-tag">
            2 to 4 players sit down, then anyone at the table can deal the first round.
            Each player gets a 5-card hand and a loaded Revolver — 1 live round, 5 blanks.
          </p>
          <div className="liars-seats">
            {state.players.map((p) => (
              <span key={p.name} className="presence-chip presence-chip--self" style={{ '--player-color': colorForPlayer(p.name) }}>
                <span className="presence-dot" />{p.name}
              </span>
            ))}
            {state.players.length === 0 && <span className="presence-chip presence-chip--muted">No one's sat down yet</span>}
          </div>
          {actionError && <p className="join-error">{actionError}</p>}
          <div className="liars-lobby-actions">
            {!youAreSeated
              ? <button className="secondary-button" onClick={handleJoin} disabled={state.players.length >= state.max_players}>Sit down</button>
              : <button className="secondary-button" onClick={handleLeaveTable}>Stand up</button>}
            {youAreSeated && (
              <button
                className="secondary-button liars-start-btn"
                onClick={handleStart}
                disabled={state.players.length < state.min_players}
              >Deal the round</button>
            )}
          </div>
        </div>
      )}

      {state.phase !== 'waiting' && (
        <>
          <div className="liars-table-felt">
            <div className="liars-table-center">
              <span className="liars-table-type">{CARD_GLYPH[state.table_type]}</span>
              <span className="scribble-word-label">Innocent this round</span>
              <span className="scribble-word">{state.table_type_name}{state.table_type ? 's' : ''} &amp; Jokers</span>
              {state.last_play_player && (
                <span className="liars-last-play">
                  {state.last_play_player} played {state.last_play_count} card{state.last_play_count !== 1 ? 's' : ''} face down
                </span>
              )}
            </div>

            <div className="liars-seat-ring">
              {state.players.map((p) => (
                <div key={p.name} className={`liars-seat ${p.is_turn ? 'liars-seat--turn' : ''} ${p.eliminated ? 'liars-seat--out' : ''}`}>
                  <span className="scribble-player-dot" style={{ '--player-color': colorForPlayer(p.name) }} />
                  <span className="liars-seat-name">{p.name}{p.name === name ? ' (you)' : ''}</span>
                  <span className="liars-seat-meta">
                    🂠 {p.cards_left} &nbsp; {'●'.repeat(1)}{'○'.repeat(Math.max(0, p.chambers_left - 1))}
                  </span>
                  {p.eliminated && <span className="liars-seat-tag liars-seat-tag--out">Eliminated</span>}
                  {!p.eliminated && p.away && <span className="liars-seat-tag">Away</span>}
                  {p.is_turn && !p.eliminated && <span className="liars-seat-tag liars-seat-tag--turn">Their turn</span>}
                </div>
              ))}
            </div>
          </div>

          {state.phase === 'playing' && (
            <>
              {timeLeft !== null && (
                <div className="liars-timer-bar">
                  <div className="liars-timer-fill" style={{ width: `${Math.max(0, Math.min(100, (timeLeft / 30) * 100))}%` }} />
                  <span className="liars-timer-label">{timeLeft}s</span>
                </div>
              )}

              {state.is_your_turn && (
                <div className="liars-hand-panel">
                  <div className="tool-label" style={{ marginBottom: '0.6rem' }}>
                    {state.must_call_liar ? "You're out of alternatives — call LIAR." : 'Pick 1-3 cards to play face down, or call LIAR on the last play.'}
                  </div>
                  <div className="liars-hand">
                    {state.your_hand.map((c, i) => (
                      <button
                        key={i}
                        className={`liars-card ${selected.includes(i) ? 'liars-card--selected' : ''}`}
                        onClick={() => toggleCard(i)}
                        disabled={state.must_call_liar}
                      >
                        <span className="liars-card-glyph">{CARD_GLYPH[c]}</span>
                        <span className="liars-card-label">{CARD_LABEL[c]}</span>
                      </button>
                    ))}
                  </div>
                  {actionError && <p className="join-error">{actionError}</p>}
                  <div className="liars-actions">
                    <button className="secondary-button" onClick={handlePlay} disabled={state.must_call_liar || selected.length === 0}>
                      Play {selected.length || ''} card{selected.length === 1 ? '' : 's'} face down
                    </button>
                    <button
                      className="secondary-button liars-call-btn"
                      onClick={handleCallLiar}
                      disabled={!state.can_call_liar}
                    >📢 Call LIAR</button>
                  </div>
                </div>
              )}

              {!state.is_your_turn && youAreSeated && !you?.eliminated && (
                <p className="last-move-tag">Waiting on <strong>{state.current_turn}</strong>…</p>
              )}

              {youAreSeated && you?.eliminated && (
                <p className="last-move-tag">You're out this game — watching the rest of the table play.</p>
              )}

              {!youAreSeated && (
                <p className="last-move-tag">You're watching from outside the table this round.</p>
              )}
            </>
          )}

          {state.phase === 'round_end' && state.reveal_info && (
            <div className="liars-reveal-backdrop">
              <div className="liars-reveal-modal">
                <div className="liars-reveal-cards">
                  {state.reveal_info.cards.map((c, i) => (
                    <span key={i} className={`liars-card liars-card--flat ${c !== 'J' && c !== state.table_type ? 'liars-card--liar' : 'liars-card--truth'}`}>
                      <span className="liars-card-glyph">{CARD_GLYPH[c]}</span>
                      <span className="liars-card-label">{CARD_LABEL[c]}</span>
                    </span>
                  ))}
                </div>
                <p className="scribble-overlay-subtitle" style={{ margin: '0.6rem 0' }}>
                  {state.reveal_info.had_liar
                    ? <><strong>{state.reveal_info.accused}</strong> was bluffing — caught by <strong>{state.reveal_info.caller}</strong>.</>
                    : <><strong>{state.reveal_info.caller}</strong> called it wrong — {state.reveal_info.accused} was telling the truth.</>}
                </p>

                <div className="liars-cylinder-stage">
                  <p className="liars-cylinder-caption">
                    {revealStage === 'cards' && <>🔫 <strong>{state.reveal_info.loser}</strong> has to spin the chamber…</>}
                    {revealStage === 'spinning' && <>🔫 Spinning…</>}
                    {revealStage === 'result' && (
                      state.reveal_info.eliminated
                        ? <>💥 <strong>LETHAL</strong> — <strong>{state.reveal_info.loser}</strong> is eliminated.</>
                        : <>😮‍💨 Blank — <strong>{state.reveal_info.loser}</strong> lives to bluff again.</>
                    )}
                  </p>

                  <div className={`liars-cylinder-wrap ${revealStage === 'result' && state.reveal_info.eliminated ? 'liars-cylinder-wrap--lethal' : ''}`}>
                    <svg
                      viewBox="0 0 160 160"
                      className="liars-cylinder"
                      style={{ transform: `rotate(${cylDeg}deg)`, transitionDuration: `${STAGE_SPIN_MS}ms` }}
                    >
                      <circle cx="80" cy="80" r="70" className="liars-cylinder-body" />
                      {Array.from({ length: 6 }).map((_, i) => {
                        const angle = (i / 6) * Math.PI * 2 - Math.PI / 2;
                        const cx = 80 + Math.cos(angle) * 46;
                        const cy = 80 + Math.sin(angle) * 46;
                        const isLoaded = i === 0 && revealStage === 'result' && state.reveal_info.eliminated;
                        return (
                          <circle
                            key={i}
                            cx={cx} cy={cy} r="14"
                            className={`liars-chamber ${isLoaded ? 'liars-chamber--loaded' : ''}`}
                          />
                        );
                      })}
                      <circle cx="80" cy="80" r="10" className="liars-cylinder-hub" />
                    </svg>
                    <div className="liars-cylinder-pin" />
                    {revealStage === 'result' && (
                      <div className={`liars-cylinder-flash ${state.reveal_info.eliminated ? 'liars-cylinder-flash--bang' : 'liars-cylinder-flash--safe'}`}>
                        {state.reveal_info.eliminated ? '💥' : '💨'}
                      </div>
                    )}
                  </div>
                </div>

                {revealLeft !== null && revealStage === 'result' && (
                  <p className="last-move-tag">Next round in {revealLeft}s…</p>
                )}
              </div>
            </div>
          )}

          {state.phase === 'game_over' && (
            <div className="liars-reveal">
              <div className="scribble-overlay-title" style={{ fontSize: '1.5rem' }}>
                🏆 {state.winner} wins the table!
              </div>
              <button className="secondary-button" onClick={handlePlayAgain}>Play Again</button>
            </div>
          )}

          <div className="scribble-feed liars-log">
            <div className="scribble-feed-title">Table talk</div>
            {state.log.slice().reverse().map((l, i) => (
              <p key={i} className="scribble-feed-item system">{l.text}</p>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function LiarsRulesModal({ onClose }) {
  return (
    <div className="rules-modal-backdrop" onClick={onClose}>
      <div className="rules-modal" onClick={(e) => e.stopPropagation()}>
        <div className="rules-modal-header">
          <h3>How to play Liar's Table</h3>
          <button className="rules-modal-close" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="rules-modal-body">
          <p><strong>Goal:</strong> be the last player standing. 2 to 4 players sit down; the loser of each Russian-roulette spin risks elimination.</p>

          <p><strong>Setup each round:</strong> a Table card is revealed — King, Queen, or Ace. For that round, cards matching the table type and Jokers are <strong>Innocent</strong>; everything else is a <strong>Liar</strong>. Everyone gets a fresh 5-card hand.</p>

          <p><strong>On your turn</strong> you either:</p>
          <ul>
            <li>Play 1–3 cards face down, claiming (truthfully or not) that they're Innocent, or</li>
            <li>Call <strong>LIAR</strong> on the player before you — only once at least one play has happened this round.</li>
          </ul>

          <p><strong>Calling LIAR:</strong> the accused player's last play is revealed. If <em>any</em> card in it is a Liar, the accused was bluffing and spins the chamber. If all of it was actually Innocent, the caller was wrong instead, and <em>they</em> spin.</p>

          <p><strong>Out of cards:</strong> once you've played your whole hand, you're skipped for the rest of the round. If you're the only player left holding cards, you must call LIAR on your turn — you can't play.</p>

          <p><strong>The Revolver:</strong> each player has their own 6-chamber revolver — 1 live round, 5 blanks, shuffled at the start of the game. Losing a call means spinning it: a blank means you're safe (and one round lighter for next time), a live round means you're eliminated.</p>

          <p><strong>Next round:</strong> starts with whoever just lost the call (the caught bluffer or the wrong caller) — unless they were just eliminated, in which case it passes to the next player still standing.</p>

          <p><strong>Winning:</strong> when only one player is left un-eliminated, they win the table.</p>

          <p className="rules-modal-footnote">Turns have a 30-second timer — if it runs out, you'll auto-play a random card, or auto-call LIAR if the rules force it.</p>
        </div>
      </div>
    </div>
  );
}
