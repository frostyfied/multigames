import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { PARTY } from '../shared/party.js';
import { isRecord } from '../shared/value.js';
import type { MatchResult, MemberView, PartyView, Receipt, Role } from '../shared/party.js';
import { AdmissionError } from './activity.js';
import type { Activity, Admission, Peer } from './activity.js';
import { defaultGame, gameCatalog } from './catalog.js';
import type { GameSetup, RegisteredGame } from './catalog.js';
import { RuleError } from './game.js';
import type { GameMatch } from './game.js';

interface Member {
  peer: Peer;
  name: string;
  role: Role;
  ready: boolean;
  receipts: Map<string, Receipt>;
}
interface Run { id: string; engine: GameMatch<unknown> }

export class PartyRoom implements Activity {
  private readonly members = new Map<string, Member>();
  private host = '';
  private namesIssued = 0;
  private setupRevision = 0;
  private game: RegisteredGame;
  private setup: GameSetup;
  private readonly savedSetups = new Map<string, GameSetup>();
  private run: Run | null = null;
  private result: MatchResult | null = null;
  private timer?: NodeJS.Timeout;
  private ticker?: NodeJS.Timeout;

  constructor(readonly code: string, gameId: string = defaultGame.info.id) {
    const game = gameCatalog.get(gameId);
    if (!game) throw new AdmissionError('Choose a game from the catalog.', 400);
    this.game = game;
    this.setup = game.configure(game.defaults);
  }
  get size() { return this.members.size; }
  private players() { return [...this.members.values()].filter(m => m.role === 'player'); }
  private get inLobby() { return !this.run && !this.result; }
  private resetReady() {
    this.setupRevision++;
    for (const member of this.members.values()) member.ready = false;
  }

  join(peer: Peer, options: Admission, now: number) {
    if (this.size >= PARTY.capacity) throw new AdmissionError('This party is full.');
    const hasName = (name: string) => [...this.members.values()].some(m => m.name.toLowerCase() === name.toLowerCase());
    let name = options.name;
    if (name && hasName(name)) throw new AdmissionError('That name is already in this party.');
    if (!name) {
      do { name = 'Guest ' + ++this.namesIssued; } while (hasName(name));
    }
    const role = this.inLobby && options.role !== 'spectator' && this.players().length < this.game.info.maxPlayers
      ? 'player' : 'spectator';
    this.members.set(peer.id, { peer, name, role, ready: false, receipts: new Map() });
    if (!this.host) this.host = peer.id;
    if (role === 'player') this.resetReady();
    this.publish(now);
  }
  open(peer: Peer, now: number) {
    this.run?.engine.realtime?.release(peer.id);
    this.publish(now);
  }
  disconnect(peer: Peer, now: number) {
    this.run?.engine.realtime?.release(peer.id);
    if (this.inLobby) this.members.get(peer.id)!.ready = false;
    this.publish(now);
  }
  leave(peer: Peer, now: number) {
    const member = this.members.get(peer.id)!;
    this.members.delete(peer.id);
    if (this.host === peer.id) {
      const remaining = [...this.members.values()];
      this.host = (remaining.find(m => m.peer.online) ?? remaining[0])?.peer.id ?? '';
    }
    if (member.role === 'player') {
      this.resetReady();
      if (this.run) {
        this.run.engine.forfeit(peer.id, now);
        this.syncMatch(now);
      }
    }
    this.publish(now);
  }

  private publish(now: number, replaceable = false) {
    const members: MemberView[] = [...this.members.values()].map(m => ({
      id: m.peer.id, name: m.name, online: m.peer.online, ready: m.ready, role: m.role,
    }));
    for (const { peer } of this.members.values()) {
      if (!peer.online) continue;
      const run = this.run;
      const snapshot: PartyView<object, unknown> = {
        type: 'party', version: PARTY.version, room: this.code, you: peer.id, host: this.host,
        members, setupRevision: this.setupRevision, game: this.game.info, settings: this.setup.settings,
        phase: run ? 'playing' : this.result ? 'results' : 'lobby', result: this.result, serverTime: now,
        match: run ? { id: run.id, revision: run.engine.revision, deadline: run.engine.deadline,
          view: run.engine.view(peer.id) } : null,
      };
      peer.send(snapshot, replaceable);
    }
  }

  private syncMatch(now: number) {
    clearTimeout(this.timer);
    const run = this.run;
    if (!run) return;
    if (run.engine.outcome) {
      this.result = { matchId: run.id, gameId: this.game.info.id, rulesVersion: this.game.info.rulesVersion, ...run.engine.outcome };
      this.run = null;
      clearInterval(this.ticker);
      this.ticker = undefined;
      return;
    }
    const realtime = run.engine.realtime;
    if (realtime) {
      if (this.ticker) return;
      let previous = now, accumulated = 0, steps = 0;
      this.ticker = setInterval(() => {
        const time = performance.now();
        accumulated = Math.min(realtime.stepMs * 5, accumulated + time - previous);
        previous = time;
        let deliver = false;
        while (accumulated >= realtime.stepMs && !run.engine.outcome) {
          accumulated -= realtime.stepMs;
          realtime.step(time - accumulated);
          if (++steps % realtime.snapshotEvery === 0) deliver = true;
        }
        if (run.engine.outcome) {
          this.syncMatch(time);
          this.publish(time);
        } else if (deliver) this.publish(time, true);
      }, Math.max(1, Math.floor(realtime.stepMs / 2)));
      return;
    }
    this.timer = setTimeout(() => {
      const time = performance.now();
      if (this.run !== run) return;
      run.engine.timeout(time);
      this.syncMatch(time);
      this.publish(time);
    }, Math.max(1, Math.ceil(run.engine.deadline - now)));
  }

  private requireHost(member: Member) {
    if (member.peer.id !== this.host) throw new RuleError('Only the party host can do that.');
  }
  private apply(member: Member, command: Record<string, unknown>, now: number) {
    const { action, matchId } = command;
    if (action === 'rematch') {
      this.requireHost(member);
      if (!this.result || this.result.matchId !== matchId) throw new RuleError('Those results are no longer current.');
      this.result = null;
      this.resetReady();
      return;
    }
    if (action === 'move' || action === 'cancel') {
      const run = this.run;
      if (!run || run.id !== matchId) throw new RuleError('That match has ended.');
      if (action === 'cancel') {
        this.requireHost(member);
        run.engine.cancel();
      } else {
        if (member.role !== 'player') throw new RuleError('Spectators can watch the public table.');
        if (command.revision !== run.engine.revision) throw new RuleError('The turn has changed. Choose again.');
        run.engine.act(member.peer.id, command.move, now);
      }
      this.syncMatch(now);
      return;
    }
    if (!this.inLobby || command.setup !== this.setupRevision) throw new RuleError('The lobby has changed. Check the current setup.');
    switch (action) {
      case 'select-game': {
        this.requireHost(member);
        const next = typeof command.gameId === 'string' && gameCatalog.get(command.gameId);
        if (!next) throw new RuleError('Choose a game from the catalog.');
        if (next === this.game) return;
        const nextSetup = this.savedSetups.get(next.info.id) ?? next.configure(next.defaults);
        this.savedSetups.set(this.game.info.id, this.setup);
        this.game = next;
        this.setup = nextSetup;
        for (const extra of this.players().slice(next.info.maxPlayers)) extra.role = 'spectator';
        this.resetReady();
        return;
      }
      case 'ready':
        if (member.role !== 'player' || typeof command.ready !== 'boolean') throw new RuleError('Take a seat to ready up.');
        member.ready = command.ready;
        return;
      case 'role': {
        const role = command.role;
        if (role !== 'player' && role !== 'spectator') throw new RuleError('Choose a valid role.');
        if (role === member.role) return;
        if (role === 'player' && this.players().length >= this.game.info.maxPlayers) throw new RuleError('All player seats are taken.');
        member.role = role;
        this.resetReady();
        return;
      }
      case 'settings': {
        this.requireHost(member);
        const next = this.game.configure(command.settings);
        if (isDeepStrictEqual(next.settings, this.setup.settings)) return;
        this.setup = next;
        this.resetReady();
        return;
      }
      case 'start': {
        this.requireHost(member);
        const players = this.players();
        if (players.length < this.game.info.minPlayers || players.length > this.game.info.maxPlayers ||
            !players.every(m => m.ready && m.peer.online)) {
          throw new RuleError('Every seated player must be connected and ready.');
        }
        const roster = players.map(m => ({ id: m.peer.id, name: m.name }));
        this.run = { id: randomUUID(), engine: this.setup.start(roster, now) };
        this.syncMatch(now);
        return;
      }
      default: throw new RuleError('Unknown party action.');
    }
  }

  receive(peer: Peer, value: unknown, now: number) {
    if (isRecord(value) && value.type === 'input') {
      const run = this.run;
      if (run && value.matchId === run.id && this.members.get(peer.id)?.role === 'player') {
        run.engine.realtime?.input(peer.id, value.input, now);
      }
      return;
    }
    if (!isRecord(value) || value.type !== 'command' || typeof value.id !== 'string' ||
        !/^[a-zA-Z0-9_-]{1,80}$/.test(value.id)) {
      peer.send({ type: 'error', message: 'Invalid party command.' });
      return;
    }
    const member = this.members.get(peer.id)!;
    const cached = member.receipts.get(value.id);
    if (cached) { peer.send(cached); return; }
    if (this.run && !this.run.engine.realtime && now >= this.run.engine.deadline) {
      this.run.engine.timeout(now);
      this.syncMatch(now);
      this.publish(now);
    }
    let receipt: Receipt = { type: 'receipt', id: value.id, ok: true };
    try { this.apply(member, value, now); }
    catch (err) {
      if (!(err instanceof RuleError)) throw err;
      receipt = { ...receipt, ok: false, error: err.message };
    }
    if (member.receipts.size >= 64) member.receipts.delete(member.receipts.keys().next().value!);
    member.receipts.set(receipt.id, receipt);
    if (receipt.ok) this.publish(now);
    peer.send(receipt);
  }
  dispose() { clearTimeout(this.timer); clearInterval(this.ticker); }
}
