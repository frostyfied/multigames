import { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { clientCatalog, defaultClient, gameChoices } from './catalog.js';
import { PARTY } from '../shared/party.js';
import type { MatchInput, PartyAction, PartyView, Receipt } from '../shared/party.js';
import { partyPaths } from '../shared/session.js';
import { RoomConnection, roomRequest } from './connection.js';
import { GamePicker, Header, Landing, PartyBar } from './party-ui.js';
import type { Admission } from './party-ui.js';
import './play.css';
import '../games/route-crew/style.css';
import '../games/knockout-foundry/style.css';

type Party = PartyView<unknown, unknown>;
type Message = Party | Receipt | { type: 'error'; message: string };
function address(code: string | null) {
  const url = new URL('/', location.href);
  if (code) url.searchParams.set('party', code);
  history.replaceState(null, '', url);
}
function explain(error: unknown) { return error instanceof Error ? error.message : 'The request failed. Try again.'; }

function App() {
  const [invite, setInvite] = useState(() => (new URLSearchParams(location.search).get('party') ?? '').trim().toUpperCase());
  const [room, setRoom] = useState<string | null>(null);
  const [state, setState] = useState<{ party: Party; at: number } | null>(null);
  const [chosenId, setChosenId] = useState(() => new URLSearchParams(location.search).get('game') ?? defaultClient.info.id);
  const chosen = clientCatalog.get(chosenId) ?? defaultClient;
  const [online, setOnline] = useState(false);
  const [busy, setBusy] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const connection = useRef<RoomConnection<Message> | null>(null);
  const transmit = useCallback((message: MatchInput) => connection.current?.send(message) ?? false, []);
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
          if (value.version !== PARTY.version || clientCatalog.get(value.game.id)?.info.rulesVersion !== value.game.rulesVersion) {
            link.close(); setOnline(false); setError('Refresh this page to use the current game version.'); return;
          }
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
      const response = await roomRequest(code ? partyPaths.create + '/' + code + '/join' : partyPaths.create, 'POST',
        { name, role, ...(!code && { gameId: chosen.info.id }) });
      if (!response.room) throw new Error('The party could not be opened.');
      setInvite(response.room); setRoom(response.room); address(response.room);
    } catch (err) { setError(explain(err)); }
    finally { setBusy(false); }
  }
  async function leave() {
    const party = state?.party;
    const playing = party?.match && party.members.some(member => member.id === party.you && member.role === 'player');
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
  const activeGame = party && clientCatalog.get(party.game.id);
  const disabled = !online || busy || pending;
  return <><Header /><div className="page">
    {error && <div className="banner" role="alert">{error}<button type="button" aria-label="Dismiss message" onClick={() => setError('')}>×</button></div>}
    {room && invite && invite !== room && <div className="banner">Your invite is for {invite}. Leave your current party to join it.
      <button className="text-button" onClick={() => { setInvite(room); address(room); }}>Stay here</button></div>}
    {!room && <Landing key={invite} invite={invite} disabled={busy} enter={v => void enter(v)}>
      <div className="game-browser"><GamePicker games={gameChoices} value={chosen.info.id} disabled={busy} change={id => {
        setChosenId(id);
        const url = new URL(location.href);
        url.searchParams.set('game', id);
        history.replaceState(null, '', url);
      }} />
        <chosen.Intro /><chosen.Rules /></div></Landing>}
    {room && <main><PartyBar key={room} room={room} online={online} disabled={busy} leave={() => void leave()} />
      {!party || !state || !activeGame ? <p className="waiting" role="status">Connecting to the party…</p> :
        <activeGame.Screen party={party} disabled={disabled} receivedAt={state.at} send={send} transmit={transmit}
          picker={<GamePicker games={gameChoices} value={party.game.id} disabled={disabled}
            seated={party.members.filter(m => m.role === 'player').length}
            change={gameId => send({ action: 'select-game', gameId, setup: party.setupRevision })} />} />}</main>}
  </div></>;
}

createRoot(document.getElementById('root')!).render(<App />);
