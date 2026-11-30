import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { GameIntro, SignalRules, SignalSetup, SignalTable } from '../games/signal-deck/table.js';
import type { SignalSettings, SignalView } from '../games/signal-deck/shared.js';
import { PARTY } from '../shared/party.js';
import type { PartyAction, PartyView, Receipt } from '../shared/party.js';
import { partyPaths } from '../shared/session.js';
import { RoomConnection, roomRequest } from './connection.js';
import { Header, Landing, Lobby, PartyBar, Results, Roster } from './party-ui.js';
import type { Admission } from './party-ui.js';
import './play.css';

type SignalParty = PartyView<SignalSettings, SignalView>;
type Message = SignalParty | Receipt | { type: 'error'; message: string };
function address(code: string | null) {
  const url = new URL('/', location.href);
  if (code) url.searchParams.set('party', code);
  history.replaceState(null, '', url);
}
function explain(error: unknown) { return error instanceof Error ? error.message : 'The request failed. Try again.'; }

function App() {
  const [invite, setInvite] = useState(() => (new URLSearchParams(location.search).get('party') ?? '').trim().toUpperCase());
  const [room, setRoom] = useState<string | null>(null);
  const [state, setState] = useState<{ party: SignalParty; at: number } | null>(null);
  const [online, setOnline] = useState(false);
  const [busy, setBusy] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const connection = useRef<RoomConnection<Message> | null>(null);
  const commandId = useRef('');
  useEffect(() => {
    let mounted = true;
    void roomRequest(partyPaths.session).then(session => {
      if (mounted && session.room) {
        setRoom(session.room);
        if (!new URLSearchParams(location.search).get('party')) address(session.room);
      }
    }).catch(err => { if (mounted) setError(explain(err)); }).finally(() => { if (mounted) setBusy(false); });
    return () => { mounted = false; };
  }, []);
  useEffect(() => {
    if (!room) return;
    const link = new RoomConnection<Message>(partyPaths, room, {
      message(value) {
        if (value.type === 'party') {
          if (value.version !== PARTY.version) { link.close(); setOnline(false); setError('Refresh this page to use the current party version.'); return; }
          setState({ party: value, at: performance.now() }); setOnline(true);
        } else if (value.type === 'receipt' && commandId.current === value.id) {
          commandId.current = ''; setPending(false);
          if (!value.ok) setError(value.error ?? 'That action could not be applied.');
        } else if (value.type === 'error') setError(value.message);
      },
      disconnected() { setOnline(false); commandId.current = ''; setPending(false); },
      lost(reason) {
        setError(reason); setRoom(null); setState(null); setOnline(false); setPending(false); commandId.current = '';
        setInvite(previous => previous || room);
      },
    });
    connection.current = link;
    link.start();
    return () => { link.close(); if (connection.current === link) connection.current = null; };
  }, [room]);
  async function enter({ code, name, role }: Admission) {
    setBusy(true); setError('');
    try {
      const response = await roomRequest(code ? partyPaths.create + '/' + code + '/join' : partyPaths.create, 'POST', { name, role });
      if (!response.room) throw new Error('The party could not be opened.');
      setInvite(response.room); setRoom(response.room); address(response.room);
    } catch (err) { setError(explain(err)); }
    finally { setBusy(false); }
  }
  async function leave() {
    const match = state?.party.match;
    const playing = match?.view.hand !== undefined;
    if (playing && !window.confirm('Leave this match and give up your seat?')) return;
    const next = invite && invite !== room ? invite : '';
    setBusy(true); setError('');
    try {
      await roomRequest(partyPaths.leave, 'POST');
      connection.current?.close(); setState(null); setRoom(null); setInvite(next); address(next || null);
      setOnline(false); commandId.current = ''; setPending(false); setError('');
    } catch (err) { setError(explain(err)); }
    finally { setBusy(false); }
  }
  function send(action: PartyAction) {
    if (commandId.current || !connection.current?.online) return;
    const id = Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, '0')).join('');
    commandId.current = id; setError('');
    if (connection.current.send({ type: 'command', id, ...action })) setPending(true);
    else { commandId.current = ''; setError('The connection is busy. Try again.'); }
  }
  const party = state?.party;
  const match = party?.match;
  const disabled = !online || busy || pending;
  const details = match && new Map(match.view.players.map(p => [p.id, p.count + (p.count === 1 ? ' card' : ' cards') + ' · ' + p.wins + (p.wins === 1 ? ' win' : ' wins')]));
  return <><Header /><div className="page">
    {error && <div className="banner" role="alert">{error}<button type="button" aria-label="Dismiss message" onClick={() => setError('')}>×</button></div>}
    {room && invite && invite !== room && <div className="banner">Your invite is for {invite}. Leave your current party to join it.
      <button className="text-button" onClick={() => { setInvite(room); address(room); }}>Stay here</button></div>}
    {!room && <><Landing key={invite} invite={invite} disabled={busy} enter={v => void enter(v)}><GameIntro /></Landing><div className="landing-rules"><SignalRules /></div></>}
    {room && <main><PartyBar key={room} room={room} online={online} disabled={busy} leave={() => void leave()} />
      {!party || !state ? <p className="waiting" role="status">Connecting to the party…</p> : <div className="room-layout">
        <div className="room-main">{party.phase === 'lobby' ?
          <Lobby party={party} send={send} disabled={disabled}><SignalSetup canEdit={party.host === party.you} disabled={disabled} settings={party.settings}
            change={settings => send({ action: 'settings', setup: party.setupRevision, settings })} /></Lobby> :
          match ? <SignalTable game={match.view} viewerId={party.you} settings={party.settings} remainingMs={match.deadline - party.serverTime}
            receivedAt={state.at} disabled={disabled} move={move => send({ action: 'move', revision: match.revision, matchId: match.id, move })} /> :
          <Results party={party} disabled={disabled} send={send} scoreLabel="Round wins" />}</div>
        <aside className="room-side"><Roster party={party} details={details || undefined} /><SignalRules />
          {party.match && party.host === party.you && <button type="button" className="text-button cancel" disabled={disabled} onClick={() => {
            if (party.match && window.confirm('End this match for everyone? Your party will stay together.')) send({ action: 'cancel', matchId: party.match.id });
          }}>Cancel match</button>}</aside>
      </div>}</main>}
  </div></>;
}

createRoot(document.getElementById('root')!).render(<App />);
