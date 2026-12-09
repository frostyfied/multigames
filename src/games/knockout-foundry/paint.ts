import { BELT_INSET, BODY_HEIGHT, COLORS, HEIGHT, WIDTH, platforms } from './shared.js';
import type { Fighter, FoundryEffect } from './shared.js';

export interface Burst { effect: FoundryEffect; started: number }
type Pen = CanvasRenderingContext2D;

function rectangle(ctx: Pen, color: string, x: number, y: number, w: number, h: number) {
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, h);
}
function line(ctx: Pen, color: string, width: number, ...coords: number[]) {
  ctx.strokeStyle = color; ctx.lineWidth = width; ctx.beginPath();
  ctx.moveTo(coords[0], coords[1]);
  for (let i = 2; i < coords.length; i += 2) ctx.lineTo(coords[i], coords[i + 1]);
  ctx.stroke();
}
function disk(ctx: Pen, color: string, x: number, y: number, radius: number) {
  ctx.fillStyle = color; ctx.beginPath(); ctx.arc(x, y, radius, 0, 2 * Math.PI); ctx.fill();
}

function backdrop(ctx: Pen) {
  const sky = ctx.createLinearGradient(0, 0, 0, HEIGHT);
  sky.addColorStop(0, '#0a1723');
  sky.addColorStop(.73, '#1b3541');
  sky.addColorStop(1, '#8a4c3d');
  rectangle(ctx, '#101a25', 0, 0, WIDTH, HEIGHT);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  for (let x = -40; x < WIDTH; x += 122) {
    rectangle(ctx, '#182b37', x, 40, 19, 455);
    line(ctx, '#29434c', 2, x + 17, 42, x + 17, 485);
    line(ctx, '#142530', 7, x + 16, 466, x + 122, 224);
  }
  for (const x of [115, 458, 800]) {
    rectangle(ctx, '#101f29', x, 150, 44, 320);
    rectangle(ctx, '#26434e', x + 4, 150, 4, 320);
    for (let y = 164; y < 460; y += 26) rectangle(ctx, '#1d343e', x + 12, y, 26, 3);
  }
  rectangle(ctx, '#14232c', 0, 75, WIDTH, 19);
  line(ctx, '#39545b', 2, 0, 89, WIDTH, 89);
  for (let x = 66; x < WIDTH; x += 137) {
    rectangle(ctx, '#314750', x, 87, 4, 38);
    rectangle(ctx, '#86a6a8', x - 14, 125, 32, 3);
  }
  ctx.font = '700 47px monospace';
  ctx.letterSpacing = '5px';
  ctx.fillStyle = '#35545b'; ctx.textAlign = 'left'; ctx.fillText('FOUNDRY', 32, 202);
  ctx.letterSpacing = '0px';
}

function paintFloor(ctx: Pen, arenaMs: number, belt: number) {
  for (const [index, floor] of platforms(arenaMs).entries()) {
    const { x, y, width: w } = floor;
    rectangle(ctx, '#081721', x - 3, y - 1, w + 6, index === 0 ? 31 : 17);
    rectangle(ctx, '#3b575f', x, y, w, index === 0 ? 25 : 12);
    rectangle(ctx, index === 3 ? '#a7e1d7' : '#b8c8bd', x, y, w, 3);
    rectangle(ctx, '#1c343e', x, y + 6, w, 4);
    for (let offset = 11; offset < w - 4; offset += 27) disk(ctx, '#132931', x + offset, y + 7, 2);
    if (index === 3) {
      line(ctx, '#78a2a6', 1, x + 12, 95, x + 12, y);
      line(ctx, '#78a2a6', 1, x + w - 12, 95, x + w - 12, y);
    }
    if (index !== 0) continue;
    for (const left of [true, false]) {
      const start = left ? x + 2 : WIDTH - BELT_INSET;
      const end = left ? BELT_INSET : x + w - 2;
      const direction = (left ? -1 : 1) * belt;
      rectangle(ctx, '#101d25', start, y + 11, end - start, 12);
      ctx.save(); ctx.beginPath(); ctx.rect(start + 4, y + 11, end - start - 8, 12); ctx.clip();
      const drift = (arenaMs * .05 * direction) % 22;
      for (let chevron = start - 22 + drift; chevron < end + 25; chevron += 22) {
        line(ctx, belt ? '#f0ae55' : '#769095', 2, chevron - direction * 3, y + 13,
          chevron + direction * 2, y + 17, chevron - direction * 3, y + 21);
      }
      ctx.restore();
    }
  }
}

function paintFighter(ctx: Pen, p: Fighter, mine: boolean, elapsed: number) {
  const color = COLORS[p.slot];
  if (p.x < 20 || p.x > WIDTH - 20 || p.y < 56 || p.y > HEIGHT - 10) {
    const x = Math.max(30, Math.min(WIDTH - 30, p.x));
    const y = Math.max(24, Math.min(HEIGHT - 18, p.y - 20));
    disk(ctx, '#122733', x, y, 14);
    ctx.font = 'bold 19px monospace'; ctx.textAlign = 'center'; ctx.fillStyle = color;
    ctx.fillText(p.y < 56 ? '↑' : p.y > HEIGHT - 10 ? '↓' : p.x < 20 ? '←' : '→', x, y + 6);
    return;
  }
  ctx.save();
  ctx.translate(p.x, p.y);
  if (p.shield > 0) {
    ctx.strokeStyle = '#ecfff3'; ctx.lineWidth = 2; ctx.setLineDash([4, 4]);
    ctx.beginPath(); ctx.arc(0, -21, 27, 0, 2 * Math.PI); ctx.stroke(); ctx.setLineDash([]);
  }
  if (mine) {
    line(ctx, '#fff0c6', 2, -4, -52, 0, -47, 4, -52);
  }
  ctx.scale(p.facing, 1);
  const stride = p.platform >= 0 && Math.abs(p.vx) > 24 ? Math.sin(elapsed / 48) * 4 : 0;
  if (p.dash > 0) {
    for (let i = 1; i <= 3; i++) {
      ctx.globalAlpha = .13 * (4 - i);
      line(ctx, color, 3, -12 - 20 * i, -31 + 7 * i, -40 - 20 * i, -31 + 7 * i);
    }
    ctx.globalAlpha = 1;
  }
  const paint = p.stun > 220 ? '#fff4e5' : color;
  rectangle(ctx, '#0a121b', -14, -20, 28, 20);
  rectangle(ctx, paint, -12, -25, 24, 17);
  rectangle(ctx, '#0c1d26', -12, -8 + stride, 8, 8);
  rectangle(ctx, '#0c1d26', 4, -8 - stride, 9, 8);
  rectangle(ctx, '#a0bcbf', -12, -4 + stride, 8, 4);
  rectangle(ctx, '#a0bcbf', 4, -4 - stride, 9, 4);
  rectangle(ctx, '#0a1521', -15, -BODY_HEIGHT - 3, 30, 19);
  rectangle(ctx, paint, -12, -BODY_HEIGHT, 24, 13);
  rectangle(ctx, '#122735', -3, -36, 16, 8);
  rectangle(ctx, '#f8f1ca', 5, -35, 6, 3);
  rectangle(ctx, '#172836', -6, -19, 16, 8);
  rectangle(ctx, paint, 9, -19, 8, 8);
  if (p.charge > 0) {
    disk(ctx, p.charge >= 300 ? '#ffe392' : '#fff8d9', 21, -17, 3 + p.charge / 100);
    line(ctx, '#ffd161', 3, -15, 6, -15 + p.charge / 550 * 30, 6);
  }
  if (p.swing > 118) {
    ctx.beginPath(); ctx.strokeStyle = p.swing > 225 ? '#ffd18a' : color;
    ctx.globalAlpha = .8; ctx.lineWidth = p.swing > 225 ? 8 : 4;
    ctx.ellipse(12, -20, p.swing > 225 ? 62 : 41, 24, 0, -1.05, 1.1); ctx.stroke();
  }
  ctx.restore();
}

function paintBurst(ctx: Pen, burst: Burst, now: number) {
  const { effect } = burst, age = (now - burst.started) / 430;
  if (age >= 1 || effect.kind === 'turn') return;
  const heavy = effect.kind === 'heavy';
  ctx.save(); ctx.globalAlpha = Math.max(0, 1 - age);
  const count = heavy ? 10 : 6;
  for (let i = 0; i < count; i++) {
    const angle = effect.id + i / count * Math.PI * 2;
    const distance = 5 + age * (heavy ? 94 : 62);
    const x = effect.x + Math.cos(angle) * distance, y = effect.y + Math.sin(angle) * distance;
    line(ctx, i % 2 ? '#fff0b7' : '#ff994d', heavy ? 4 : 2, x, y, x + Math.cos(angle) * 10, y + Math.sin(angle) * 10);
  }
  ctx.restore();
}

export function drawArena(ctx: Pen, fighters: Fighter[], viewerId: string, arenaMs: number, belt: number, now: number, bursts: Burst[] = []) {
  backdrop(ctx);
  ctx.save();
  const shock = bursts.find(b => b.effect.kind === 'heavy' && now - b.started < 115);
  if (shock) ctx.translate(Math.sin(now / 8) * 3, 0);
  paintFloor(ctx, arenaMs, belt);
  for (const p of fighters) if (p.alive) paintFighter(ctx, p, p.id === viewerId, now);
  for (const burst of bursts) paintBurst(ctx, burst, now);
  ctx.restore();
}
