import { TurnClock } from '../../web/turn-clock.js';
import { Arena, FoundryCover } from './arena.js';
import { FOUNDRY, ROUND_SECONDS, ROUND_WINS, STOCKS } from './shared.js';
import type { FoundryInput, FoundrySettings, FoundryView } from './shared.js';

export function FoundryIntro() {
  return <article className="game-intro"><FoundryCover /><div className="intro-copy">
    <div className="game-meta"><span>Platform brawler</span><span>{FOUNDRY.minPlayers}–{FOUNDRY.maxPlayers} players</span></div>
    <h1>Knockout Foundry</h1>
    <p>Dodge, wind up a hit, and send your friends over the edge. Recover with a second jump or risk a dash across the shifting platforms.</p>
  </div></article>;
}

export function FoundryRules() {
  return <details className="rules"><summary>How to play Knockout Foundry</summary><ol>
    <li>Move with A and D or the arrow keys. Jump with Space, W, or ↑. You can jump a second time in the air.</li>
    <li>Dash with K or Shift to slip through a hit. Tap J or X to strike. Hold and release for a stronger launch. A fully charged strike releases automatically.</li>
    <li>Hits raise damage and launch fighters farther. Falling costs one stock. The outer conveyors reverse halfway through the round.</li>
    <li>The last fighter with stocks wins the round. When time expires, more stocks win, then lower damage. A tie awards no round win.</li>
  </ol></details>;
}

export function FoundrySetup({ settings, canEdit, disabled, change }: {
  settings: FoundrySettings; canEdit: boolean; disabled: boolean; change: (settings: FoundrySettings) => void;
}) {
  return <fieldset className="setup" disabled={!canEdit || disabled}><legend>Match settings</legend>
    <div className="setup-grid">
      <label>Round wins<select value={settings.rounds} onChange={event => change({ ...settings, rounds: Number(event.target.value) })}>
        {ROUND_WINS.map(n => <option key={n} value={n}>First to {n}</option>)}</select></label>
      <label>Round length<select value={settings.seconds} onChange={event => change({ ...settings, seconds: Number(event.target.value) })}>
        {ROUND_SECONDS.map(n => <option key={n} value={n}>{n} seconds</option>)}</select></label>
      <label>Stocks per fighter<select value={settings.stocks} onChange={event => change({ ...settings, stocks: Number(event.target.value) })}>
        {STOCKS.map(n => <option key={n} value={n}>{n} {n === 1 ? 'stock' : 'stocks'}</option>)}</select></label>
      <label>Conveyors<select value={String(settings.conveyors)} onChange={event => change({ ...settings, conveyors: event.target.value === 'true' })}>
        <option value="true">On</option><option value="false">Off</option></select></label>
    </div>
  </fieldset>;
}

export function FoundryTable({ game, viewerId, settings, remainingMs, receivedAt, disabled, input }: {
  game: FoundryView; viewerId: string; settings: FoundrySettings; remainingMs: number; receivedAt: number;
  disabled: boolean; input: (control: FoundryInput) => boolean;
}) {
  const player = game.fighters.find(fighter => fighter.id === viewerId);
  const winners = game.fighters.filter(fighter => game.roundWinners.includes(fighter.id));
  let banner = '';
  if (game.phase === 'ready') banner = 'Round ' + game.round + ' starts soon';
  if (game.phase === 'break') banner = winners.length ? winners.map(fighter => fighter.name).join(' & ') + ' takes the round' : 'Round drawn';
  return <section aria-label="Knockout Foundry match" className="foundry-table game-table">
    <div className="foundry-header"><div><p>Round {game.round} <span>·</span> First to {settings.rounds}</p><h1>Knockout Foundry</h1></div>
      <TurnClock remaining={remainingMs} receivedAt={receivedAt} /></div>
    <div className="foundry-stage">
      <Arena game={game} viewerId={viewerId} receivedAt={receivedAt} input={input} canControl={!disabled && !!player?.stocks && game.phase !== 'break'} />
      {banner && <p className="arena-banner" role="status">{banner}</p>}
      {!disabled && game.phase === 'fight' && <div className="arena-belt" aria-hidden="true">
        {game.belt === 1 ? '← CONVEYORS →' : game.belt === -1 ? '→ CONVEYORS ←' : ''}</div>}
    </div>
    <ul className="foundry-fighters" aria-label="Fighter stocks and damage">
      {game.fighters.map(fighter => <li className={'slot-' + fighter.slot + (fighter.stocks ? '' : ' eliminated')} key={fighter.id}>
        <div className="pilot"><i aria-hidden="true" /><strong>{fighter.name}</strong>{fighter.id === viewerId && <small>You</small>}</div>
        <div className="pilot-score"><b title="Damage">{fighter.damage}%</b><span>{fighter.stocks} {fighter.stocks === 1 ? 'stock' : 'stocks'}</span></div>
        <small>{fighter.wins} {fighter.wins === 1 ? 'round win' : 'round wins'}</small>
      </li>)}
    </ul>
    {player ? <div className="foundry-keys"><span><kbd>A</kbd><kbd>D</kbd> Move</span><span><kbd>Space</kbd> Jump</span>
      <span><kbd>K</kbd> Dash</span><span><kbd>J</kbd> Strike</span></div> :
      <p className="foundry-keys">Spectating</p>}
  </section>;
}
