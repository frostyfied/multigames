export interface Player { id: string; name: string }
export interface Standing extends Player { score: number; forfeited: boolean }
export interface Outcome {
  reason: 'completed' | 'forfeit' | 'cancelled';
  winners: string[];
  standings: Standing[];
}
export interface GameInfo {
  id: string;
  title: string;
  rulesVersion: number;
  minPlayers: number;
  maxPlayers: number;
}
