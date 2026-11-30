import { useEffect, useState } from 'react';
import { RECONNECT_GRACE_MS } from '../../shared/session.js';
import { ROUND_TARGETS, SIGNAL_DECK, SIGNAL_RULES, SYMBOLS, matches } from './shared.js';
import type { Face, SignalMove, SignalSettings, SignalView } from './shared.js';

export function CardFace({ card }: { card: Face }) {
  return <span className={'card-face color-' + card.color} aria-hidden="true">
    <span className="card-corner">{SYMBOLS[card.glyph]}</span>
    <span className="card-pip">{SYMBOLS[card.glyph]}</span>
    <span className="card-label">{card.color} · {card.glyph}</span>
    <span className="card-corner bottom">{SYMBOLS[card.glyph]}</span>
  </span>;
}

export function DeckCover() {
  return <div className="deck-cover" aria-hidden="true">
    <div className="cover-ring ring-small" /><div className="cover-ring ring-large" />
    <div className="card-fan">
      <CardFace card={{ color: 'gold', glyph: 'spark' }} />
      <CardFace card={{ color: 'indigo', glyph: 'wave' }} />
      <CardFace card={{ color: 'mint', glyph: 'prism' }} />
    </div>
  </div>;
}

export function GameIntro() {
  return <article className="game-intro"><DeckCover /><div className="intro-copy">
    <div className="game-meta"><span>Card game</span><span>{SIGNAL_DECK.minPlayers}–{SIGNAL_DECK.maxPlayers} players</span></div>
    <h1>{SIGNAL_DECK.title}</h1>
    <p>Match the color or the symbol on the table. The first player to empty their hand wins the round.</p>
  </div></article>;
}

export function SignalRules() {
  return <details className="rules"><summary>How to play Signal Deck</summary><ol>
    <li>Each player starts with {SIGNAL_RULES.handSize} cards. On your turn, play one card matching the color or symbol of the top discard.</li>
    <li>If nothing matches, draw one card and end your turn. Used discards refill an empty pile. If everyone has to pass, the smallest hands share the round win.</li>
    <li>Empty your hand to win a round. Reach the party’s target to win the match. The first turn rotates each round, and a turn passes after {SIGNAL_RULES.turnMs / 1000} seconds.</li>
    <li>A disconnected player has {RECONNECT_GRACE_MS / 1000} seconds to return while play continues. Leaving gives up your seat. The last remaining player wins by forfeit.</li>
  </ol></details>;
}

export function SignalSetup({ settings, canEdit, disabled, change }: {
  settings: SignalSettings; canEdit: boolean; disabled: boolean; change: (v: SignalSettings) => void;
}) {
  return <fieldset className="setup"><legend>Round wins to finish</legend>
    {canEdit ? <div className="target-options">{ROUND_TARGETS.map(goal =>
      <button key={goal} type="button" className={settings.targetWins === goal ? 'selected' : ''}
        aria-pressed={settings.targetWins === goal} disabled={disabled}
        onClick={() => { if (settings.targetWins !== goal) change({ targetWins: goal }); }}>{goal}</button>)}</div>
      : <strong>First to {settings.targetWins}</strong>}
  </fieldset>;
}

function Clock({ remaining, receivedAt }: { remaining: number; receivedAt: number }) {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(performance.now()), 250);
    return () => window.clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.ceil((remaining - Math.max(0, now - receivedAt)) / 1000));
  return <time className="turn-clock" aria-label={seconds + ' seconds left'}>{seconds}s</time>;
}

export function SignalTable({ game, viewerId, settings, remainingMs, receivedAt, disabled, move }: {
  game: SignalView; viewerId: string; settings: SignalSettings; remainingMs: number; receivedAt: number;
  disabled: boolean; move: (input: SignalMove) => void;
}) {
  const mine = game.turn === viewerId && game.hand !== undefined;
  const current = game.players.find(p => p.id === game.turn)!;
  const canMatch = game.hand?.some(card => matches(card, game.top)) ?? false;
  const round = game.previousRound;
  const hand = game.hand;
  return <section className="game-table" aria-label="Signal Deck table">
    <div className="table-heading"><div><div className="game-meta"><span>Round {game.round}</span><span>First to {settings.targetWins}</span></div><h1>Signal Deck</h1></div>
      <Clock remaining={remainingMs} receivedAt={receivedAt} /></div>
    <div className="felt">
      <div className="turn-title" aria-live="polite">{mine ? 'Your turn' : current.name + '’s turn'}</div>
      <div className="piles">
        <div className="pile"><div className="discard" role="img" aria-label={game.top.color + ' ' + game.top.glyph}><CardFace card={game.top} /></div><span>Top discard</span></div>
        <div className="pile"><button className="card-back" type="button" aria-label={game.drawCount ? 'Draw one card' : 'Draw from recycled discards or pass'}
          disabled={disabled || !mine || canMatch} onClick={() => move({ kind: 'draw' })}><span>✦</span></button><span>Draw pile · {game.drawCount}</span></div>
      </div>
      <p className="table-log" role="status">{game.lastEvent}</p>
    </div>
    {hand ? <section className="hand-area" aria-label="Your private hand">
      <div className="hand-title"><h2>Your hand</h2><span>{hand.length} {hand.length === 1 ? 'card' : 'cards'}</span></div>
      <p className="hint">{mine ? canMatch ? 'Choose a card that matches the discard.' : 'Nothing matches. Select the draw pile to finish your turn.' : 'Your cards are private. Wait for your turn to play.'}</p>
      <div className="hand">{hand.map(card => {
        const playable = mine && matches(card, game.top);
        return <button type="button" key={card.id} className={'hand-card' + (playable ? ' playable' : '')}
          aria-label={'Play ' + card.color + ' ' + card.glyph} disabled={disabled || !playable}
          onClick={() => move({ kind: 'play', cardId: card.id })}><CardFace card={card} /></button>;
      })}</div>
    </section> : <p className="watch-note">You’re spectating. You can take a seat in the next lobby.</p>}
    {round && <p className="hint round-recap">Round {round.number} · {game.players.filter(p => round.winners.includes(p.id)).map(p => p.name).join(' & ')} won{round.blocked ? ' with the fewest cards' : ''}.</p>}
  </section>;
}
