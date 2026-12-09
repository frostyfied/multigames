import { useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import type { GameInfo } from '../shared/match.js';
import { PARTY } from '../shared/party.js';
import type { MemberView, PartyAction, PartyView, Role } from '../shared/party.js';
import { isRoomCode } from '../shared/session.js';

type Party = PartyView<unknown, unknown>;
export type Admission = { code?: string; name: string; role: Role };
type Send = (action: PartyAction) => void;

export function GamePicker({ games, value, disabled, seated = 0, change }: {
  games: GameInfo[]; value: string; disabled: boolean; seated?: number; change: (id: string) => void;
}) {
  const smaller = games.filter(game => game.id !== value && seated > game.maxPlayers);
  return <fieldset className="game-picker"><legend>Choose a game</legend><div className="game-choices">
    {games.map(game => <button key={game.id} type="button" aria-pressed={game.id === value} disabled={disabled}
      onClick={() => { if (game.id !== value) change(game.id); }}>{game.title}</button>)}
  </div>{smaller.map(game => <p key={game.id} className="hint">{game.title} seats the first {game.maxPlayers} seated members. The others will spectate.</p>)}</fieldset>;
}

export function Header() {
  return <header className="masthead"><div className="mast-inner"><a className="brand" href="/" aria-label="Multigames home">
    <span className="brand-mark" aria-hidden="true"><i /><i /><i /></span>Multigames</a>
    <a className="trial-link" href="/trial">Network trial <span aria-hidden="true">↗</span></a></div></header>;
}

export function Landing({ invite, disabled, enter, children }: {
  invite: string; disabled: boolean; enter: (admission: Admission) => void; children: ReactNode;
}) {
  const [mode, setMode] = useState<'create' | 'join'>(invite ? 'join' : 'create');
  const [name, setName] = useState('');
  const [code, setCode] = useState(invite);
  const [watch, setWatch] = useState(false);
  const [invalid, setInvalid] = useState('');
  function submit(e: FormEvent) {
    e.preventDefault();
    const normalized = code.trim().toUpperCase();
    if (mode === 'join' && !isRoomCode(normalized)) { setInvalid('Enter the 8-character code from your friend’s invite.'); return; }
    setInvalid('');
    enter({ name: name.trim(), ...(mode === 'join' ? { code: normalized } : {}), role: mode === 'join' && watch ? 'spectator' : 'player' });
  }
  return <main className={'landing layout' + (mode === 'join' ? ' joining' : '')}>{mode === 'create' && children}<section className="entry-panel panel" aria-labelledby="entry-title">
    <h2 id="entry-title">{mode === 'join' ? 'Join a party' : 'Private party'}</h2>
    <p className="hint">{mode === 'join' ? 'Enter your friend’s code to open their current game.' : 'Start a room for your group or join with an invite code.'}</p>
    <div className="mode-switch" role="group" aria-label="Party access">{(['create', 'join'] as const).map(m =>
      <button type="button" key={m} aria-pressed={mode === m} onClick={() => { setMode(m); setInvalid(''); }}>{m === 'create' ? 'Create' : 'Join'}</button>)}</div>
    <form onSubmit={submit}>
      <label className="field">Your name <span className="optional">Optional</span><input value={name} maxLength={PARTY.maxName} autoComplete="nickname" placeholder="Guest name" onChange={e => setName(e.target.value)} /></label>
      {mode === 'join' && <><label className="field">Party code<input className="code-input" autoCapitalize="characters" spellCheck={false} value={code} maxLength={8} placeholder="8-character code" aria-invalid={!!invalid}
        onChange={e => { setCode(e.target.value.toUpperCase()); setInvalid(''); }} /></label>
        <label className="checkbox-field"><input type="checkbox" checked={watch} onChange={e => setWatch(e.target.checked)} />Join as spectator</label></>}
      {invalid && <p className="inline-error" role="alert">{invalid}</p>}
      <button className="button primary wide" disabled={disabled} type="submit">{mode === 'create' ? 'Create party' : 'Join party'} <span aria-hidden="true">→</span></button>
    </form>
  </section></main>;
}

export function PartyBar({ room, online, leave, disabled }: { room: string; online: boolean; leave: () => void; disabled: boolean }) {
  const [share, setShare] = useState('');
  const [copied, setCopied] = useState(false);
  async function copy() {
    const url = new URL('/', location.href);
    url.searchParams.set('party', room);
    try { await navigator.clipboard.writeText(url.href); setCopied(true); setShare(''); }
    catch { setShare(url.href); }
  }
  return <section className="party-bar" aria-label="Party details"><div className="party-code"><span className="key-label">Party code</span><strong>{room}</strong></div>
    <button className="button small" type="button" onClick={() => void copy()}>{copied ? 'Copy again' : 'Copy invite'}</button>
    <span className={'link-status' + (online ? ' online' : '')}>{online ? 'Connected' : 'Reconnecting…'}</span>
    <button className="text-button leave" type="button" disabled={disabled} onClick={leave}>Leave party</button>
    {copied && <span className="sr-only" role="status">Invite link copied.</span>}
    {share && <label className="share-fallback">Invite link<input readOnly value={share} onFocus={e => e.target.select()} /></label>}
  </section>;
}

export function lobbyStatus(party: Party) {
  const players = party.members.filter(m => m.role === 'player');
  const ready = players.filter(m => m.ready && m.online).length;
  const enough = players.length >= party.game.minPlayers;
  const canStart = enough && ready === players.length;
  const hint = !enough ? 'Invite at least ' + party.game.minPlayers + ' players to start.'
    : !canStart ? ready + ' of ' + players.length + ' players ready.' : 'Everyone is ready.';
  return { players, canStart, hint };
}

export function Lobby({ party, disabled, send, children }: {
  party: Party; disabled: boolean; send: Send; children: ReactNode;
}) {
  const self = party.members.find(m => m.id === party.you)!;
  const host = party.host === party.you;
  const { players, canStart, hint } = lobbyStatus(party);
  const setup = party.setupRevision;
  const seated = self.role === 'player';
  return <section className="lobby panel"><div className="game-meta"><span>Party lobby</span><span>{party.game.minPlayers}–{party.game.maxPlayers} players</span></div>
    <h1>{party.game.title}</h1>
    <p className="hint">Invite friends and ready up when you’re set to play.</p>
    {children}
    <div className="lobby-actions">
      {seated && <button className={'button ' + (self.ready ? 'secondary' : 'primary')} type="button" disabled={disabled}
        onClick={() => send({ action: 'ready', setup, ready: !self.ready })}>{self.ready ? 'Unready' : 'Ready up'}</button>}
      <button className="button" type="button" disabled={disabled || (!seated && players.length >= party.game.maxPlayers)}
        onClick={() => send({ action: 'role', setup, role: seated ? 'spectator' : 'player' })}>{seated ? 'Spectate instead' : 'Take a seat'}</button>
    </div>
    <div className="start-row"><p className="hint" role="status">{hint}{canStart && !host ? ' Waiting for the host to start.' : ''}</p>
      {host && <button className="button primary" type="button" disabled={disabled || !canStart} onClick={() => send({ action: 'start', setup })}>Start match</button>}</div>
  </section>;
}

function MemberRow({ member, party, detail }: { member: MemberView; party: Party; detail?: string }) {
  const tags = [member.id === party.you ? 'You' : '', member.id === party.host ? 'Host' : ''].filter(Boolean);
  const status = !member.online ? 'Reconnecting' : member.role === 'spectator' ? 'Watching'
    : party.phase === 'lobby' ? member.ready ? 'Ready' : 'In lobby' : detail;
  return <li><span className={'avatar' + (member.role === 'spectator' ? ' spectator' : '')} aria-hidden="true">{[...member.name][0].toUpperCase()}</span>
    <div className="member-name"><strong>{member.name}</strong>{tags.length > 0 && <small>{tags.join(' · ')}</small>}</div>
    {status && <span className={'member-status' + (member.online && member.ready && party.phase === 'lobby' ? ' ready' : '')}>{status}</span>}
  </li>;
}

export function Roster({ party, details }: { party: Party; details?: Map<string, string> }) {
  const players = party.members.filter(m => m.role === 'player');
  const spectators = party.members.filter(m => m.role === 'spectator');
  return <section className="panel roster"><h2>At the table <small>{players.length}/{party.game.maxPlayers}</small></h2>
    <ul>{players.map(member => <MemberRow key={member.id} member={member} party={party} detail={details?.get(member.id)} />)}</ul>
    {spectators.length > 0 && <><h3>Watching <small>{spectators.length}</small></h3><ul>{spectators.map(member =>
      <MemberRow key={member.id} member={member} party={party} />)}</ul></>}
  </section>;
}

export function Results({ party, disabled, send, scoreLabel }: { party: Party; disabled: boolean; send: Send; scoreLabel: string }) {
  const result = party.result!;
  const winners = result.standings.filter(p => result.winners.includes(p.id)).map(p => p.name);
  let title = winners.length ? winners.join(' & ') + (winners.length === 1 ? ' wins' : ' win') : 'Match drawn';
  if (result.team) title = winners.length ? 'Team victory' : 'Team defeat';
  if (result.reason === 'cancelled') title = 'Match cancelled';
  const standings = result.team ? result.standings : [...result.standings].sort((a, b) =>
    Number(result.winners.includes(b.id)) - Number(result.winners.includes(a.id)) || b.score - a.score);
  return <section className="panel results"><div className="game-meta"><span>{party.game.title}</span><span>Results</span></div>
    <h1>{title}</h1>
    {result.team && <div className="team-result"><strong>{result.team.objective} · {result.team.completed}/{result.team.target}</strong><p>{result.team.detail}</p></div>}
    {!result.team && result.reason === 'forfeit' && <p className="hint">The last remaining player won by forfeit.</p>}
    <table><caption className="sr-only">Match standings</caption><thead><tr><th>Player</th><th>{scoreLabel}</th></tr></thead>
      <tbody>{standings.map(p => <tr key={p.id}><th scope="row">{p.name}{p.forfeited && <small> · Left match</small>}</th><td>{p.score}</td></tr>)}</tbody></table>
    {party.you === party.host ? <><button className="button primary" disabled={disabled} onClick={() => send({ action: 'rematch', matchId: result.matchId })}>Rematch in this party</button>
      <p className="hint result-hint">Reopen the lobby to play again or switch games.</p></>
      : <p className="hint">Waiting for the host to reopen the lobby.</p>}
  </section>;
}
