import type { ComponentType, ReactNode } from 'react';
import type { GameInfo } from '../shared/match.js';
import type { MatchInput, PartyAction, PartyView } from '../shared/party.js';
import { Lobby, Results, Roster } from './party-ui.js';

type Party = PartyView<unknown, unknown>;
interface RoomProps {
  party: Party; receivedAt: number; disabled: boolean; send: (action: PartyAction) => void; picker: ReactNode;
  transmit: (message: MatchInput) => boolean;
}
interface Presentation<S, V, M> {
  info: GameInfo;
  Intro: ComponentType;
  Rules: ComponentType;
  Setup: ComponentType<{ settings: S; canEdit: boolean; disabled: boolean; change: (settings: S) => void }>;
  Table: ComponentType<{ game: V; settings: S; viewerId: string; remainingMs: number; receivedAt: number; disabled: boolean;
    move: (m: M) => void; input: (value: unknown) => boolean }>;
  rosterDetails(view: V): Map<string, string>;
  scoreLabel: string;
}

export function gameScreen<S, V, M>({ info, Intro, Rules, Setup, Table, rosterDetails, scoreLabel }: Presentation<S, V, M>) {
  function Screen({ party: snapshot, receivedAt, disabled, send, transmit, picker }: RoomProps) {
    // The socket entry selects this renderer by the server's game ID and rules version.
    const party = snapshot as PartyView<S, V>;
    const match = party.match;
    const host = party.host === party.you;
    return <div className="room-layout"><div className="room-main">{party.phase === 'lobby' ?
      <Lobby party={party} disabled={disabled} send={send}>{host && picker}
        <Setup settings={party.settings} canEdit={host} disabled={disabled}
          change={settings => send({ action: 'settings', setup: party.setupRevision, settings })} /></Lobby> :
      match ? <Table key={match.id} game={match.view} settings={party.settings} viewerId={party.you} disabled={disabled}
        remainingMs={match.deadline - party.serverTime} receivedAt={receivedAt}
        input={value => transmit({ type: 'input', matchId: match.id, input: value })}
        move={move => send({ action: 'move', matchId: match.id, revision: match.revision, move })} /> :
      <Results party={party} disabled={disabled} send={send} scoreLabel={scoreLabel} />}</div>
      <aside className="room-side"><Roster party={party} details={match ? rosterDetails(match.view) : undefined} /><Rules />
        {match && host && <button type="button" className="text-button cancel" disabled={disabled} onClick={() => {
          if (window.confirm('End this match for everyone? Your party will stay together.')) send({ action: 'cancel', matchId: match.id });
        }}>Cancel match</button>}</aside>
    </div>;
  }
  return { info, Intro, Rules, Screen };
}
