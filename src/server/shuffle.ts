import { randomInt } from 'node:crypto';

export function shuffle<T>(items: T[], pick: (max: number) => number = randomInt): void {
  for (let i = items.length - 1; i > 0; i--) {
    const j = pick(i + 1);
    [items[i], items[j]] = [items[j], items[i]];
  }
}
