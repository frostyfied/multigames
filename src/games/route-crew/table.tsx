import { useState } from 'react';
import { RECONNECT_GRACE_MS } from '../../shared/session.js';
import { TurnClock } from '../../web/turn-clock.js';
import { RailGrid } from './board.js';
import { BOARDS, CARD_NAMES, CARD_USES, DELIVERY_TARGETS, ROUTE_CREW, ROUTE_RULES, SUPPLIES, TURN_LIMITS, WORK_CARDS,
  canBuild, placeName, routeOptions } from './shared.js';
import type { RouteBoard, RouteMove, RouteSettings, RouteView, WorkCard } from './shared.js';

export function RouteIntro() {
  const map = BOARDS['canal-ward'];
  return <article className="game-intro route-intro"><div className="route-cover" aria-hidden="true">
    <div className="cover-grid"><RailGrid preview map={map} tracks={[5, 6, 7, 8]} train={7} target={9} /></div>
    <div className="waybill"><span className="ticket-line">Delivery manifest</span><strong>East Market</strong><span>Canal Ward · Station B</span></div>
  </div><div className="intro-copy"><div className="game-meta"><span>Cooperative board game</span><span>{ROUTE_CREW.minPlayers}–{ROUTE_CREW.maxPlayers} players</span></div>
    <h1>Route Crew</h1><p>Lay track, bridge the river, and drive one freight train together. Deliver to every station on the manifest before your shift ends.</p>
  </div></article>;
}

export function RouteRules() {
  return <details className="rules"><summary>How to play Route Crew</summary><ol>
    <li>Your crew shares one train, one stock of work cards and a turn budget. The manifest lists your delivery stops in order.</li>
    <li>Choose Rail for land, Bridge for water, or Wild for either. Select a highlighted square to lay one tile next to the line connected to the freight yard. Rocks block construction. Stations already have track.</li>
    <li>Choose Drive to move up to {ROUTE_RULES.driveRange} squares along connected track. End the move at the next station on your manifest to deliver. Tracks join across shared edges.</li>
    <li>Each build, drive or pass spends one crew turn. A turn passes after {ROUTE_RULES.turnMs / 1000} seconds. Everyone wins with the last delivery, even on the final turn. Running out of turns or usable track can end the shift early.</li>
    <li>After a disconnect you have {RECONNECT_GRACE_MS / 1000} seconds to reclaim your seat. A crew of at least two can keep playing when someone leaves.</li>
  </ol></details>;
}

export function RouteSetup({ settings, canEdit, disabled, change }: {
  settings: RouteSettings; canEdit: boolean; disabled: boolean; change: (s: RouteSettings) => void;
}) {
  const stock = SUPPLIES[settings.supplies];
  return <fieldset className="setup route-settings" disabled={!canEdit || disabled}><legend>Shift settings</legend>
    <div className="setup-grid">
      <label>Board<select value={settings.boardId} onChange={e => change({ ...settings, boardId: e.target.value as RouteSettings['boardId'] })}>
        {Object.entries(BOARDS).map(([id, map]) => <option key={id} value={id}>{map.title}</option>)}</select></label>
      <label>Starting supplies<select value={settings.supplies} onChange={e => change({ ...settings, supplies: e.target.value as RouteSettings['supplies'] })}>
        {Object.keys(SUPPLIES).map(id => <option key={id} value={id}>{id[0].toUpperCase() + id.slice(1)}</option>)}</select></label>
      <label>Delivery goal<select value={settings.deliveries} onChange={e => change({ ...settings, deliveries: Number(e.target.value) })}>
        {DELIVERY_TARGETS.map(n => <option key={n} value={n}>{n} {n === 1 ? 'stop' : 'stops'}</option>)}</select></label>
      <label>Shared turn budget<select value={settings.turnLimit} onChange={e => change({ ...settings, turnLimit: Number(e.target.value) })}>
        {TURN_LIMITS.map(n => <option key={n} value={n}>{n} turns</option>)}</select></label>
    </div><p className="hint kit-detail">Starting cards · {stock.rail} rail, {stock.bridge} bridge, {stock.wild} wild</p>
  </fieldset>;
}

type Tool = WorkCard | 'drive';
interface TurnProps { map: RouteBoard; game: RouteView; mine: boolean; disabled: boolean; move: (m: RouteMove) => void }

function DispatchDesk({ map, game, mine, disabled, move }: TurnProps) {
  const options = routeOptions(map, game.tracks, game.train);
  const choices = new Map<Tool, Set<number>>([['drive', options.drives]]);
  for (const card of WORK_CARDS) {
    choices.set(card, new Set([...options.frontier].filter(cell => canBuild(map, options, game.stock, card, cell))));
  }
  const target = game.manifest[game.delivered];
  const [tool, setTool] = useState<Tool>(() => options.drives.has(target) ? 'drive' :
    WORK_CARDS.find(card => choices.get(card)!.size > 0) ?? 'drive');
  const canAct = mine && !disabled;
  const current = game.players.find(p => p.id === game.turn)!;
  const name = placeName(map, target);
  return <><div className="dispatch-desk">
    <div className="dispatch-title"><strong>{mine ? 'Your turn' : current.name + '’s turn'}</strong>
      <span>Next stop <b>{name}</b></span></div>
    <div className="work-cards" role="group" aria-label="Choose a crew action">
      <button type="button" className="work-card drive-card" aria-pressed={tool === 'drive'} disabled={!canAct || !options.drives.size}
        onClick={() => setTool('drive')}><strong>Drive</strong><small>Up to {ROUTE_RULES.driveRange} squares</small></button>
      {WORK_CARDS.map(card => <button key={card} type="button" className={'work-card work-' + card}
        aria-pressed={tool === card} disabled={!canAct || !choices.get(card)!.size} onClick={() => setTool(card)}>
        <strong>{CARD_NAMES[card]} <span>×{game.stock[card]}</span></strong><small>{CARD_USES[card]}</small>
      </button>)}
    </div>
    {mine && <p className="desk-hint">{tool === 'drive' ? 'Choose a highlighted stop for the train.' : 'Choose a highlighted square to lay track.'}</p>}
    <RailGrid map={map} tracks={game.tracks} train={game.train} target={target} choices={canAct ? choices.get(tool) : undefined}
      actionLabel={tool === 'drive' ? 'Drive' : 'Build with ' + CARD_NAMES[tool]}
      choose={cell => move(tool === 'drive' ? { kind: 'drive', cell } : { kind: 'build', card: tool, cell })} />
    <div className="board-key"><span><i className="key-train" />Train</span><span><i className="key-target" />Next stop</span>
      <span><i className="key-water">≈</i>Water</span><span><i className="key-rock">▲</i>Rock</span></div>
  </div><div className="dispatch-log"><p role="status">{game.lastEvent}</p>
    {mine && <button type="button" className="text-button" disabled={disabled} onClick={() => move({ kind: 'pass' })}>Pass turn</button>}
  </div></>;
}

export function RouteTable({ game, viewerId, settings, remainingMs, receivedAt, disabled, move }: {
  game: RouteView; viewerId: string; settings: RouteSettings; remainingMs: number; receivedAt: number; disabled: boolean; move: (m: RouteMove) => void;
}) {
  const map = BOARDS[settings.boardId];
  const member = game.players.find(p => p.id === viewerId && !p.forfeited);
  return <section className="game-table route-table" aria-label="Route Crew table">
    <div className="table-heading"><div><div className="game-meta"><span>{map.title}</span><span>{game.turnsLeft} crew turns left</span></div>
      <h1>Route Crew</h1></div><TurnClock remaining={remainingMs} receivedAt={receivedAt} /></div>
    <DispatchDesk key={game.turn + '-' + game.turnsLeft} map={map} game={game} mine={member?.id === game.turn} disabled={disabled} move={move} />
    <section className="manifest"><div className="hand-title"><h2>Delivery manifest</h2><span>{game.delivered}/{game.manifest.length} delivered</span></div>
      <ol>{game.manifest.map((cell, i) => <li key={cell} aria-current={i === game.delivered ? 'step' : undefined}>
        <span className="stop-code">{map.cells[cell]}</span><strong>{placeName(map, cell)}</strong>
        <span>{i < game.delivered ? 'Delivered' : i === game.delivered ? 'Next stop' : 'Queued'}</span></li>)}</ol>
    </section>
    {!member && <p className="watch-note">You’re watching the crew’s shared board and supplies.</p>}
  </section>;
}
