export type TournamentSetScore = { a: number; b: number };

export function scoreFromSetWins(winsA: number, winsB: number, bestOf: number): TournamentSetScore[] {
  if (!Number.isInteger(bestOf) || bestOf < 1 || bestOf % 2 === 0) throw new Error("Best of must be a positive odd number");
  const target = Math.ceil(bestOf / 2);
  if (!Number.isInteger(winsA) || !Number.isInteger(winsB) || winsA < 0 || winsB < 0 || (winsA !== target && winsB !== target) || (winsA >= target && winsB >= target)) throw new Error("One player must reach the required number of sets");
  const sets: TournamentSetScore[] = [];
  if (winsA === target) {
    for (let i = 0; i < winsB; i++) sets.push({ a: 0, b: 1 });
    for (let i = 0; i < target; i++) sets.push({ a: 1, b: 0 });
  } else {
    for (let i = 0; i < winsA; i++) sets.push({ a: 1, b: 0 });
    for (let i = 0; i < target; i++) sets.push({ a: 0, b: 1 });
  }
  return sets;
}
