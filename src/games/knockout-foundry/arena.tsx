import { useEffect, useRef, useState } from 'react';
import type { FocusEvent, PointerEvent } from 'react';
import { drawArena } from './paint.js';
import type { Burst } from './paint.js';
import { HEIGHT, KEYS, STEP_MS, WIDTH, outside, walk } from './shared.js';
import type { Fighter, FoundryInput, FoundryView } from './shared.js';

const CODE_KEYS: Readonly<Record<string, number>> = {
  KeyA: KEYS.left, ArrowLeft: KEYS.left, KeyD: KEYS.right, ArrowRight: KEYS.right,
  KeyW: KEYS.jump, ArrowUp: KEYS.jump, Space: KEYS.jump, ShiftLeft: KEYS.dash, ShiftRight: KEYS.dash, KeyK: KEYS.dash,
  KeyJ: KEYS.strike, KeyX: KEYS.strike,
};
const PADS = [
  { label: 'Left', glyph: '←', flag: KEYS.left }, { label: 'Right', glyph: '→', flag: KEYS.right },
  { label: 'Jump', glyph: '↑', flag: KEYS.jump }, { label: 'Dash', glyph: '»', flag: KEYS.dash },
  { label: 'Strike', glyph: '✦', flag: KEYS.strike },
];
const SNAPSHOT_BUFFER_MS = 90;
interface Snapshot { view: FoundryView; at: number }
interface Controls { keys: number; pressed: number; seq: number; lastSent: number; sources: Map<string, number> }
interface Props { game: FoundryView; viewerId: string; receivedAt: number; canControl: boolean; input: (input: FoundryInput) => boolean }

function remoteFrame(frames: Snapshot[], now: number) {
  const sampleAt = now - SNAPSHOT_BUFFER_MS;
  const right = frames.findIndex(f => f.at > sampleAt);
  const to = right >= 0 ? frames[right] : frames[frames.length - 1];
  const from = frames[right - 1];
  if (!from || from.view.phase !== to.view.phase || from.view.round !== to.view.round) return to.view;
  const blend = Math.max(0, Math.min(1, (sampleAt - from.at) / (to.at - from.at)));
  return {
    ...to.view, arenaMs: from.view.arenaMs + (to.view.arenaMs - from.view.arenaMs) * blend,
    fighters: to.view.fighters.map(p => {
      const older = from.view.fighters[p.slot];
      if (!older?.alive || !p.alive || older.entry !== p.entry) return p;
      return { ...p, x: older.x + (p.x - older.x) * blend, y: older.y + (p.y - older.y) * blend };
    }),
  };
}

function playEffect(audio: AudioContext, kind: Burst['effect']['kind']) {
  if (audio.state !== 'running') return;
  const oscillator = audio.createOscillator(), volume = audio.createGain();
  const at = audio.currentTime;
  oscillator.type = kind === 'turn' ? 'sine' : 'triangle';
  oscillator.frequency.setValueAtTime(kind === 'fall' ? 235 : kind === 'heavy' ? 128 : kind === 'turn' ? 510 : 335, at);
  oscillator.frequency.exponentialRampToValueAtTime(kind === 'turn' ? 390 : 48, at + .16);
  volume.gain.setValueAtTime(kind === 'heavy' ? .12 : .075, at);
  volume.gain.exponentialRampToValueAtTime(.001, at + .18);
  oscillator.connect(volume); volume.connect(audio.destination);
  oscillator.start(at); oscillator.stop(at + .19);
}

export function Arena({ game, viewerId, receivedAt, canControl, input }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const control = useRef<Controls>({ keys: 0, pressed: 0, seq: 0, lastSent: 0, sources: new Map() });
  const latest = useRef({ game, receivedAt, canControl, input });
  const audio = useRef<AudioContext | null>(null);
  const muted = useRef(true);
  const [sound, setSound] = useState(false);
  const [held, setHeld] = useState(0);
  useEffect(() => { latest.current = { game, receivedAt, canControl, input }; }, [game, receivedAt, canControl, input]);

  function send(clear = false) {
    const state = control.current;
    if (latest.current.input({ seq: ++state.seq, keys: state.keys, ...(clear && { clear: true }) })) {
      state.lastSent = performance.now();
    }
  }
  function source(id: string, flag: number) {
    const state = control.current;
    if (flag) {
      if (!latest.current.canControl || state.sources.has(id)) return;
      state.sources.set(id, flag);
    } else if (!state.sources.delete(id)) return;
    const next = [...state.sources.values()].reduce((bits, key) => bits | key, 0);
    if (state.keys === next) return;
    state.pressed |= next & ~state.keys;
    state.keys = next;
    setHeld(next);
    send();
  }
  function clearInput() {
    const state = control.current;
    if (!state.sources.size && !state.keys) return;
    state.sources.clear(); state.keys = 0; state.pressed = 0; setHeld(0);
    send(true);
  }
  function blur(event: FocusEvent<HTMLDivElement>) {
    if (!event.currentTarget.contains(event.relatedTarget)) clearInput();
  }
  function press(event: PointerEvent<HTMLButtonElement>, flag: number) {
    if (!latest.current.canControl) return;
    event.preventDefault();
    canvas.current?.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    source('pointer-' + event.pointerId, flag);
  }
  async function toggleSound() {
    if (sound) { muted.current = true; setSound(false); }
    else {
      try {
        audio.current ??= new AudioContext();
        await audio.current.resume();
        muted.current = false; setSound(true);
      } catch { muted.current = true; }
    }
    if (latest.current.canControl) canvas.current?.focus({ preventScroll: true });
  }

  useEffect(() => {
    if (canControl) return;
    clearInput();
  }, [canControl]);
  useEffect(() => {
    const context = canvas.current?.getContext('2d');
    if (!context) return;
    const pen = context;
    function down(e: KeyboardEvent) {
      const key = CODE_KEYS[e.code];
      if (!key || e.altKey || e.ctrlKey || e.metaKey || document.activeElement !== canvas.current || !latest.current.canControl) return;
      e.preventDefault();
      if (!e.repeat) source(e.code, key);
    }
    function up(e: KeyboardEvent) { source(e.code, 0); }
    function visibility() { if (document.hidden) clearInput(); }
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', clearInput);
    document.addEventListener('visibilitychange', visibility);
    if (latest.current.canControl) canvas.current?.focus({ preventScroll: true });

    const frames: Snapshot[] = [];
    let newest: Snapshot | undefined, local: Fighter | undefined;
    let simulate = 0, previous = performance.now(), animation = 0, effectId = -1;
    let bursts: Burst[] = [];
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    function frame(now: number) {
      const { game: view, receivedAt: at, canControl: enabled } = latest.current;
      const player = view.fighters.find(p => p.id === viewerId);
      const state = control.current;
      if (enabled && state.keys && now - state.lastSent >= 45) send();
      const playing = player?.alive && enabled && view.phase === 'fight' && now - at < 240;
      const last = newest?.view;
      if (newest?.view !== view) {
        const movedRound = last?.round !== view.round;
        if (movedRound || last?.phase !== view.phase || now - (newest?.at ?? at) > 240) frames.length = 0;
        newest = { view, at };
        frames.push(newest);
        if (frames.length > 8) frames.shift();
        if (effectId < 0) effectId = view.effects.at(-1)?.id ?? 0;
        for (const effect of view.effects) if (effect.id > effectId) {
          if (!reduceMotion) bursts.push({ effect, started: now });
          if (!muted.current && audio.current) playEffect(audio.current, effect.kind);
          effectId = effect.id;
        }
        if (!playing || !player || !local || local.entry !== player.entry || local.damage !== player.damage ||
            movedRound || last?.phase !== view.phase || Math.hypot(local.x - player.x, local.y - player.y) > 94) {
          local = player && { ...player };
          simulate = 0;
        } else {
          // Look ahead slightly while a direction is held to preserve immediate steering under delay.
          const goal = { ...player };
          if (state.keys & (KEYS.left | KEYS.right)) {
            for (let tick = 1; tick <= 3; tick++) walk(goal, state.keys, 0, view.arenaMs + STEP_MS * tick, view.belt);
          }
          const delta = Math.hypot(goal.x - local.x, goal.y - local.y);
          const freshJumpOrDash = (local.platform < 0 && player.platform >= 0 && local.vy < 0) || local.dash > player.dash + STEP_MS;
          if (delta > 3 && !freshJumpOrDash) {
            local.x += (goal.x - local.x) * .32;
            local.y += (goal.y - local.y) * .32;
            if (goal.platform >= 0 && Math.abs(local.y - goal.y) < 4) Object.assign(local, { platform: goal.platform, jumps: goal.jumps, y: goal.y });
          }
          Object.assign(local, { stocks: player.stocks, charge: player.charge, shield: player.shield,
            swing: player.swing, alive: player.alive, wins: player.wins });
        }
      }
      if (playing && local) {
        simulate = Math.min(simulate + now - previous, STEP_MS * 4);
        while (simulate >= STEP_MS) {
          simulate -= STEP_MS;
          if (!outside(local)) walk(local, state.keys, state.pressed, view.arenaMs + Math.max(0, now - at - simulate), view.belt);
          state.pressed = 0;
        }
      } else {
        simulate = 0;
        state.pressed = 0;
        local = player && { ...player };
      }
      previous = now;
      const display = remoteFrame(frames, now);
      bursts = bursts.filter(burst => now - burst.started < 430);
      drawArena(pen, display.fighters.map(p => local?.id === p.id ? local : p), viewerId, display.arenaMs, display.belt, now, bursts);
      animation = requestAnimationFrame(frame);
    }
    animation = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(animation);
      if (control.current.keys) latest.current.input({ seq: ++control.current.seq, keys: 0, clear: true });
      window.removeEventListener('keydown', down); window.removeEventListener('keyup', up);
      window.removeEventListener('blur', clearInput); document.removeEventListener('visibilitychange', visibility);
      if (audio.current) { void audio.current.close(); audio.current = null; }
    };
  }, [viewerId]);

  return <div className="foundry-arena" onBlur={blur}>
    <canvas ref={canvas} width={WIDTH} height={HEIGHT} className="foundry-canvas" tabIndex={0}
      aria-label="Foundry arena. Focus here to use keyboard controls." />
    <button type="button" className="foundry-sound" aria-pressed={sound} onClick={() => void toggleSound()}>{sound ? 'Sound on' : 'Sound off'}</button>
    {game.fighters.some(fighter => fighter.id === viewerId) && <div className="foundry-pads" aria-label="Touch controls">
      {PADS.map(pad => <button key={pad.flag} type="button" aria-label={pad.label} disabled={!canControl}
        className={held & pad.flag ? 'held' : ''} onPointerDown={e => press(e, pad.flag)}
        onPointerUp={e => source('pointer-' + e.pointerId, 0)} onPointerCancel={e => source('pointer-' + e.pointerId, 0)}
        onLostPointerCapture={e => source('pointer-' + e.pointerId, 0)}>
        <strong aria-hidden="true">{pad.glyph}</strong>{pad.label}</button>)}
    </div>}
  </div>;
}

export function FoundryCover() {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx) return;
    const model = { id: '', name: '', wins: 0, stocks: 2, vy: 0, vx: 0, alive: true, damage: 0, jumps: 1,
      platform: 0, shield: 0, dash: 0, stun: 0, cooldown: 0, entry: 1, forfeited: false };
    drawArena(ctx, [
      { ...model, id: '1', slot: 0, x: 404, y: 410, facing: 1, swing: 280, charge: 0 },
      { ...model, id: '2', slot: 1, x: 487, y: 385, facing: -1, swing: 0, charge: 0 },
      { ...model, id: '3', slot: 2, x: 640, y: 294, facing: -1, swing: 0, charge: 430 },
    ], '1', 710, 1, 900, [{ effect: { id: 7, kind: 'heavy', x: 466, y: 382 }, started: 817 }]);
  }, []);
  return <div className="foundry-cover" aria-hidden="true"><canvas ref={canvas} width={WIDTH} height={HEIGHT} /></div>;
}
