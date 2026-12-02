import { randomInt } from "node:crypto";

export type SetScore = { a: number; b: number };
export type MatchLine = { a: string | null; b: string | null; round: number; phase: string; byeWinner: string | null; inactive?: boolean; winnerTo?: { index: number; slot: "A" | "B" } };
export type DoubleBracketMatch = { a: string | null; b: string | null; round: number; phase: "WINNERS" | "LOSERS" | "GRAND_FINAL"; byeWinner: string | null; inactive?: boolean; winnerTo?: { index: number; slot: "A" | "B" }; loserTo?: { index: number; slot: "A" | "B" } };

export function shuffleParticipants<T>(items: readonly T[]): T[] {
  const shuffled = [...items];
  for (let index = shuffled.length - 1; index > 0; index--) {
    const other = randomInt(index + 1);
    [shuffled[index], shuffled[other]] = [shuffled[other]!, shuffled[index]!];
  }
  return shuffled;
}

function firstRoundParticipantMatches(count: number, format: "bracket" | "roundRobin"): number[][] {
  if (format === "roundRobin") {
    const rotatingCount = count % 2 ? count + 1 : count;
    const matches: number[][] = [];
    for (let index = 0; index < rotatingCount / 2; index++) {
      const pair = [index, rotatingCount - index - 1].filter(position => position < count);
      if (pair.length) matches.push(pair);
    }
    return matches;
  }

  const size = 2 ** Math.ceil(Math.log2(count));
  const byeCount = size - count;
  const byeIndexes = new Set(Array.from({ length: byeCount }, (_, index) => Math.floor((index * (size - 1)) / Math.max(1, byeCount - 1))));
  const matches: number[][] = [];
  let participantIndex = 0;
  for (let slot = 0; slot < size; slot += 2) {
    const pair: number[] = [];
    for (let seat = slot; seat < Math.min(slot + 2, size); seat++) if (!byeIndexes.has(seat)) pair.push(participantIndex++);
    if (pair.length) matches.push(pair);
  }
  return matches;
}

/** Positions that must stay fixed so the configured target keeps its protected early-round path. */
export function protectedEarlyRoundPositions<T>(items: readonly T[], getName: (item: T) => string, targetName: string, format: "bracket" | "roundRobin"): number[] {
  const normalize = (name: string) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const targetIndex = items.findIndex(item => normalize(getName(item)) === normalize(targetName));
  if (targetIndex < 0 || !items.length) return [];

  if (format === "roundRobin") {
    const rotating: (number | null)[] = Array.from({ length: items.length }, (_, index) => index);
    if (rotating.length % 2) rotating.push(null);
    const protectedPositions = new Set([targetIndex]);
    for (let round = 0; round < Math.min(2, rotating.length - 1); round++) {
      for (let index = 0; index < rotating.length / 2; index++) {
        const left = rotating[index], right = rotating[rotating.length - 1 - index];
        if (left === targetIndex && right !== null) protectedPositions.add(right);
        else if (right === targetIndex && left !== null) protectedPositions.add(left);
      }
      const fixed = rotating[0]!;
      const tail = rotating.slice(1);
      tail.unshift(tail.pop()!);
      rotating.splice(0, rotating.length, fixed, ...tail);
    }
    return [...protectedPositions];
  }

  const size = 2 ** Math.ceil(Math.log2(items.length));
  const byeCount = size - items.length;
  const byeIndexes = new Set(Array.from({ length: byeCount }, (_, index) => Math.floor((index * (size - 1)) / Math.max(1, byeCount - 1))));
  const slotsPerPod = Math.min(4, size);
  let targetPod = -1;
  let participantIndex = 0;
  const podPositions = new Map<number, number[]>();
  for (let slot = 0; slot < size; slot++) {
    if (byeIndexes.has(slot)) continue;
    const pod = Math.floor(slot / slotsPerPod);
    const positions = podPositions.get(pod) ?? [];
    positions.push(participantIndex);
    podPositions.set(pod, positions);
    if (participantIndex === targetIndex) targetPod = pod;
    participantIndex++;
  }
  return targetPod < 0 ? [] : podPositions.get(targetPod) ?? [];
}

/** Move designated players between first-round matches until no designated pair faces each other. */
export function separatePlayersInFirstRound<T>(
  items: readonly T[],
  getName: (item: T) => string,
  separatedNames: readonly string[],
  format: "bracket" | "roundRobin",
  protectedPositions: readonly number[] = [],
): T[] {
  const normalize = (name: string) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const separated = new Set(separatedNames.map(normalize));
  const isSeparated = (item: T) => separated.has(normalize(getName(item)));
  const result = [...items];
  if (separated.size < 2 || !result.some(isSeparated)) return result;
  const matches = firstRoundParticipantMatches(result.length, format);
  const pinned = new Set(protectedPositions);

  for (let attempt = 0; attempt <= result.length; attempt++) {
    const conflict = matches.find(match => match.filter(index => isSeparated(result[index]!)).length > 1);
    if (!conflict) return result;
    const movingIndex = conflict.find(index => isSeparated(result[index]!) && !pinned.has(index));
    if (movingIndex === undefined) throw Object.assign(new Error("Cannot separate the selected players in the first round with this participant list"), { status: 409 });
    const donorMatch = matches.find(match => match !== conflict && !match.some(index => isSeparated(result[index]!)) && match.some(index => !pinned.has(index)));
    const donorIndex = donorMatch?.find(index => !pinned.has(index));
    if (donorIndex === undefined) throw Object.assign(new Error("Cannot separate the selected players in the first round with this participant list"), { status: 409 });
    [result[movingIndex], result[donorIndex]] = [result[donorIndex]!, result[movingIndex]!];
  }
  throw Object.assign(new Error("Cannot separate the selected players in the first round with this participant list"), { status: 409 });
}

/** Put each configured pair into the same first-round fixture without breaking protected positions. */
export function pairPlayersInFirstRound<T>(
  items: readonly T[],
  getName: (item: T) => string,
  requiredPairs: readonly (readonly [string, string])[],
  format: "bracket" | "roundRobin",
  protectedPositions: readonly number[] = [],
  protectedTargetName = "",
  forbiddenOpponentNames: readonly string[] = [],
  separatedNames: readonly string[] = [],
): T[] {
  const normalize = (name: string) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const pinned = new Set(protectedPositions);
  const target = normalize(protectedTargetName);
  const forbidden = new Set(forbiddenOpponentNames.map(normalize));
  const separated = new Set(separatedNames.map(normalize));
  const matches = firstRoundParticipantMatches(items.length, format);
  const result = [...items];

  for (const [firstName, secondName] of requiredPairs) {
    const first = normalize(firstName), second = normalize(secondName);
    const firstIndex = result.findIndex(item => normalize(getName(item)) === first);
    const secondIndex = result.findIndex(item => normalize(getName(item)) === second);
    if (firstIndex < 0 || secondIndex < 0) continue;
    if (matches.some(match => match.includes(firstIndex) && match.includes(secondIndex))) continue;

    let paired = false;
    for (const match of matches) {
      if (match.length !== 2 || match.some(index => pinned.has(index))) continue;
      const candidate = [...result];
      const swapInto = (item: T, destination: number) => {
        const source = candidate.indexOf(item);
        [candidate[source], candidate[destination]] = [candidate[destination]!, candidate[source]!];
      };
      const firstItem = candidate[firstIndex]!;
      const secondItem = candidate[secondIndex]!;
      swapInto(firstItem, match[0]!);
      swapInto(secondItem, match[1]!);
      const protectsTarget = !target || !candidate.some((item, index) => pinned.has(index) && normalize(getName(item)) !== target && forbidden.has(normalize(getName(item))));
      const keepsSeparatedPlayersApart = matches.every(firstRoundMatch => firstRoundMatch.filter(index => separated.has(normalize(getName(candidate[index]!)))).length <= 1);
      if (protectsTarget && keepsSeparatedPlayersApart) {
        result.splice(0, result.length, ...candidate);
        paired = true;
        break;
      }
    }
    if (!paired) throw Object.assign(new Error(`Cannot pair ${firstName} and ${secondName} in the first round while preserving the protected draw`), { status: 409 });
  }
  return result;
}

/** Return how many early opponents a round-robin draw needs to keep clear. */
export function earlyRoundRobinOpponentCount(count: number): number {
  if (count < 2) return 0;
  if (count === 2) return 1;
  return count % 2 === 0 ? 2 : 1;
}

/** Shuffle a draw so a named player cannot meet specified opponents in its first two rounds. */
export function shuffleParticipantsAvoidingFirstTwoRounds<T>(
  items: readonly T[],
  getName: (item: T) => string,
  targetName: string,
  forbiddenOpponentNames: readonly string[],
  format: "bracket" | "roundRobin",
  giveTargetByeWhenOdd = false,
): T[] {
  const shuffled = shuffleParticipants(items);
  const normalize = (name: string) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const target = normalize(targetName);
  const forbidden = new Set(forbiddenOpponentNames.map(normalize));
  const targetItem = shuffled.find(item => normalize(getName(item)) === target);
  if (!targetItem || items.length < 2) return shuffled;
  const restrictedItems = shuffled.filter(item => item !== targetItem && forbidden.has(normalize(getName(item))));
  if (!restrictedItems.length && !(giveTargetByeWhenOdd && items.length % 2 === 1 && format === "bracket")) return shuffled;
  const eligible = shuffleParticipants(shuffled.filter(item => item !== targetItem && !forbidden.has(normalize(getName(item)))));
  const output = Array.from({ length: items.length }) as T[];

  if (format === "roundRobin") {
    const opponentCount = earlyRoundRobinOpponentCount(items.length);
    if (eligible.length < opponentCount) throw Object.assign(new Error("Cannot keep the selected opponents out of the first two rounds with this participant list"), { status: 409 });
    output[0] = targetItem;
    const protectedIndexes = items.length % 2 === 0
      ? items.length === 2 ? [1] : [items.length - 2, items.length - 1]
      : items.length >= 3 ? [items.length - 1] : [];
    protectedIndexes.forEach((index, offset) => { output[index] = eligible[offset]!; });
    const usedEligible = new Set(eligible.slice(0, protectedIndexes.length));
    const remaining = shuffleParticipants(shuffled.filter(item => item !== targetItem && !usedEligible.has(item)));
    let next = 0;
    for (let index = 1; index < output.length; index++) if (output[index] === undefined) output[index] = remaining[next++]!;
    return output;
  }

  const size = 2 ** Math.ceil(Math.log2(items.length));
  const byeCount = size - items.length;
  const byeIndexes = new Set(Array.from({ length: byeCount }, (_, index) => Math.floor((index * (size - 1)) / Math.max(1, byeCount - 1))));
  const slotsPerEarlyPod = Math.min(4, size);
  const podSeats = new Map<number, number[]>();
  let participantIndex = 0;
  for (let slot = 0; slot < size; slot++) {
    if (byeIndexes.has(slot)) continue;
    const pod = Math.floor(slot / slotsPerEarlyPod);
    const positions = podSeats.get(pod) ?? [];
    positions.push(participantIndex++);
    podSeats.set(pod, positions);
  }
  const singletonMatches = firstRoundParticipantMatches(items.length, "bracket").filter(match => match.length === 1).map(match => match[0]!);
  const possiblePods = [...podSeats.values()].filter(positions =>
    positions.length <= eligible.length + 1 && (!giveTargetByeWhenOdd || !singletonMatches.length || positions.some(position => singletonMatches.includes(position))),
  );
  if (!possiblePods.length) throw Object.assign(new Error("Cannot keep the selected opponents out of the first two rounds with this participant list"), { status: 409 });
  const protectedPositions = shuffleParticipants(possiblePods)[0]!;
  const byePositions = protectedPositions.filter(position => singletonMatches.includes(position));
  const targetPosition = giveTargetByeWhenOdd && byePositions.length ? byePositions[randomInt(byePositions.length)]! : protectedPositions[randomInt(protectedPositions.length)]!;
  output[protectedPositions[targetPosition]!] = targetItem;
  const selectedEligible = shuffleParticipants(eligible).slice(0, protectedPositions.length - 1);
  let eligibleIndex = 0;
  for (let position = 0; position < protectedPositions.length; position++) {
    const participantPosition = protectedPositions[position]!;
    if (position !== targetPosition) output[participantPosition] = selectedEligible[eligibleIndex++]!;
  }
  const protectedItems = new Set([targetItem, ...selectedEligible]);
  const remaining = shuffleParticipants(shuffled.filter(item => !protectedItems.has(item)));
  let next = 0;
  for (let index = 0; index < output.length; index++) if (output[index] === undefined) output[index] = remaining[next++]!;
  return output;
}

export function distributeGroups(ids: string[], count: number): string[][] {
  if (!Number.isInteger(count) || count < 1 || count > ids.length) throw new Error("Group count must be between one and the participant count");
  if (new Set(ids).size !== ids.length) throw new Error("A participant cannot be assigned more than once");
  const groups = Array.from({ length: count }, () => [] as string[]);
  ids.forEach((id, index) => groups[index % count]!.push(id));
  return groups;
}

export function roundRobinSchedule(ids: string[]): [string, string][][] {
  if (new Set(ids).size !== ids.length) throw new Error("Duplicate participants");
  const rotating: (string | null)[] = [...ids];
  if (rotating.length % 2) rotating.push(null);
  const rounds: [string, string][][] = [];
  for (let round = 0; round < rotating.length - 1; round++) {
    const fixtures: [string, string][] = [];
    for (let i = 0; i < rotating.length / 2; i++) {
      const left = rotating[i], right = rotating[rotating.length - 1 - i];
      if (left && right) fixtures.push(round % 2 ? [right, left] : [left, right]);
    }
    rounds.push(fixtures);
    const fixed = rotating[0]!;
    const tail = rotating.slice(1);
    tail.unshift(tail.pop()!);
    rotating.splice(0, rotating.length, fixed, ...tail);
  }
  return rounds;
}

export function roundRobinPairs(ids: string[]): [string, string][] { return roundRobinSchedule(ids).flat(); }

function bracketSlotsWithDistributedByes(ids: string[], size: number): (string | null)[] {
  const byeCount = size - ids.length;
  const slots: (string | null)[] = Array.from({ length: size }, () => null);
  // Place the necessary byes at separate ends of first-round pairs, avoiding
  // consecutive automatic advances into round two where possible.
  const byeIndexes = Array.from({ length: byeCount }, (_, index) => Math.floor((index * (size - 1)) / Math.max(1, byeCount - 1)));
  const byeIndexSet = new Set(byeIndexes);
  let participantIndex = 0;
  for (let index = 0; index < size; index++) {
    if (byeIndexSet.has(index)) continue;
    slots[index] = ids[participantIndex++] ?? null;
  }
  for (const index of byeIndexes) slots[index] = null;
  return slots;
}

export function singleElimination(ids: string[]): MatchLine[] {
  if (ids.length < 2 || new Set(ids).size !== ids.length) throw new Error("At least two unique participants are required");
  const size = 2 ** Math.ceil(Math.log2(ids.length));
  const slots = bracketSlotsWithDistributedByes(ids, size);
  const matches: MatchLine[] = [];
  type BracketSlot = { id: string | null; active: boolean; sourceMatchIndex: number | null };
  let roundSlots: BracketSlot[] = slots.map(id => ({ id, active: Boolean(id), sourceMatchIndex: null }));
  let round = 1;
  while (roundSlots.length > 1) {
    const next: BracketSlot[] = [];
    for (let i = 0; i < roundSlots.length; i += 2) {
      const a = roundSlots[i] ?? { id: null, active: false, sourceMatchIndex: null };
      const b = roundSlots[i + 1] ?? { id: null, active: false, sourceMatchIndex: null };
      if (!a.active && !b.active) {
        next.push({ id: null, active: false, sourceMatchIndex: null });
        continue;
      }
      // A lone entrant advances directly into the next bracket slot. It is
      // not a match and must not create a fake "Exemption vs player" result.
      if (a.active !== b.active) {
        next.push(a.active ? a : b);
        continue;
      }
      const matchIndex = matches.length;
      matches.push({
        a: a.sourceMatchIndex === null ? a.id : null,
        b: b.sourceMatchIndex === null ? b.id : null,
        round,
        phase: round === Math.ceil(Math.log2(size)) ? "FINAL" : `ROUND_${round}`,
        byeWinner: null,
      });
      if (a.sourceMatchIndex !== null) matches[a.sourceMatchIndex]!.winnerTo = { index: matchIndex, slot: "A" };
      if (b.sourceMatchIndex !== null) matches[b.sourceMatchIndex]!.winnerTo = { index: matchIndex, slot: "B" };
      next.push({ id: null, active: true, sourceMatchIndex: matchIndex });
    }
    roundSlots = next;
    round++;
  }
  return matches;
}

export function doubleElimination(ids: string[]): DoubleBracketMatch[] {
  if (ids.length < 2 || new Set(ids).size !== ids.length) throw new Error("At least two unique participants are required");
  const size = 2 ** Math.ceil(Math.log2(ids.length));
  const rounds = Math.log2(size);
  const matches: DoubleBracketMatch[] = [];
  const winners: number[][] = [];
  let initial = bracketSlotsWithDistributedByes(ids, size);
  for (let round = 1; round <= rounds; round++) {
    const current: number[] = [];
    for (let i = 0; i < initial.length; i += 2) {
      const a = initial[i] ?? null, b = initial[i + 1] ?? null;
      current.push(matches.length);
      matches.push({ a, b, round, phase: "WINNERS", byeWinner: a && !b ? a : b && !a ? b : null, inactive: !a && !b && round === 1 });
    }
    winners.push(current);
    initial = Array.from({ length: current.length }, () => null);
  }
  const loserRounds = new Map<number, number[]>();
  if (rounds > 1) {
    const first = Array.from({ length: size / 4 }, (_, i) => {
      const index = matches.length;
      matches.push({ a: null, b: null, round: 1, phase: "LOSERS", byeWinner: null });
      return index;
    });
    loserRounds.set(1, first);
    for (let winnerRound = 2; winnerRound <= rounds; winnerRound++) {
      const winnerMatches = winners[winnerRound - 1]!.length;
      if (winnerRound >= 3) {
        const preliminary: number[] = [];
        for (let i = 0; i < winnerMatches / 2; i++) {
          preliminary.push(matches.length);
          matches.push({ a: null, b: null, round: 2 * winnerRound - 3, phase: "LOSERS", byeWinner: null });
        }
        const prior = loserRounds.get(2 * winnerRound - 4)!;
        preliminary.forEach((targetIndex, i) => {
          matches[prior[i * 2]!]!.winnerTo = { index: targetIndex, slot: "A" };
          matches[prior[i * 2 + 1]!]!.winnerTo = { index: targetIndex, slot: "B" };
        });
        loserRounds.set(2 * winnerRound - 3, preliminary);
      }
      const merge: number[] = [];
      for (let i = 0; i < winnerMatches; i++) {
        merge.push(matches.length);
        matches.push({ a: null, b: null, round: 2 * winnerRound - 2, phase: "LOSERS", byeWinner: null });
      }
      const prior = loserRounds.get(2 * winnerRound - 3)!;
      prior.forEach((sourceIndex, i) => { matches[sourceIndex]!.winnerTo = { index: merge[i]!, slot: "A" }; });
      winners[winnerRound - 1]!.forEach((sourceIndex, i) => {
        matches[sourceIndex]!.loserTo = { index: merge[i]!, slot: "B" };
      });
      loserRounds.set(2 * winnerRound - 2, merge);
    }
  }
  for (let round = 1; round < rounds; round++) winners[round - 1]!.forEach((sourceIndex, i) => { matches[sourceIndex]!.winnerTo = { index: winners[round]![Math.floor(i / 2)]!, slot: i % 2 ? "B" : "A" }; });
  const finalIndex = matches.length;
  matches.push({ a: null, b: null, round: rounds + 1, phase: "GRAND_FINAL", byeWinner: null });
  winners[rounds - 1]!.forEach((sourceIndex) => { matches[sourceIndex]!.winnerTo = { index: finalIndex, slot: "A" }; });
  if (rounds === 1) winners[0]!.forEach(sourceIndex => { matches[sourceIndex]!.loserTo = { index: finalIndex, slot: "B" }; });
  else loserRounds.get(2 * rounds - 2)!.forEach(sourceIndex => { matches[sourceIndex]!.winnerTo = { index: finalIndex, slot: "B" }; });
  if (rounds > 1) {
    winners[0]!.forEach((sourceIndex, i) => { matches[sourceIndex]!.loserTo = { index: loserRounds.get(1)![Math.floor(i / 2)]!, slot: i % 2 ? "B" : "A" }; });
  }
  return matches;
}

export function validateSetScore(sets: SetScore[], bestOf: number): { a: number; b: number; winner: "a" | "b" } {
  if (!Number.isInteger(bestOf) || bestOf < 1 || bestOf % 2 === 0 || sets.length < 1 || sets.length > bestOf) throw new Error("Invalid set configuration");
  const target = Math.ceil(bestOf / 2);
  let a = 0, b = 0;
  for (const set of sets) {
    if (!Number.isInteger(set.a) || !Number.isInteger(set.b) || set.a < 0 || set.b < 0 || set.a === set.b) throw new Error("Each set must have a valid, decisive score");
    if (a === target || b === target) throw new Error("No sets may be entered after the match is decided");
    set.a > set.b ? a++ : b++;
  }
  if (a !== target && b !== target) throw new Error("The score does not yet decide the match");
  return { a, b, winner: a > b ? "a" : "b" };
}

export function scoreFromSetWins(winsA: number, winsB: number, bestOf: number): SetScore[] {
  if (!Number.isInteger(bestOf) || bestOf < 1 || bestOf % 2 === 0) throw new Error("Best of must be a positive odd number");
  const target = Math.ceil(bestOf / 2);
  if (!Number.isInteger(winsA) || !Number.isInteger(winsB) || winsA < 0 || winsB < 0 || (winsA !== target && winsB !== target) || winsA >= target && winsB >= target) throw new Error("One player must reach the required number of sets");
  const sets: SetScore[] = [];
  if (winsA === target) {
    for (let i = 0; i < winsB; i++) sets.push({ a: 0, b: 1 });
    for (let i = 0; i < target; i++) sets.push({ a: 1, b: 0 });
  } else {
    for (let i = 0; i < winsA; i++) sets.push({ a: 1, b: 0 });
    for (let i = 0; i < target; i++) sets.push({ a: 0, b: 1 });
  }
  return sets;
}

export type StandingInput = { id: string; wins: number; points: number; setDifference: number };
export function rankStandings(rows: StandingInput[], tieBreakers: ("wins" | "points" | "setDifference" | "headToHead")[], headToHead: Map<string, string> = new Map()) {
  const allowed = new Set(["wins", "points", "setDifference", "headToHead"]);
  if (tieBreakers.some((key) => !allowed.has(key))) throw new Error("Unknown tie-break criterion");
  return [...rows].sort((a, b) => {
    for (const key of tieBreakers) {
      const difference = key === "wins" ? b.wins - a.wins : key === "points" ? b.points - a.points : key === "setDifference" ? b.setDifference - a.setDifference : (headToHead.get(`${b.id}:${a.id}`) === "win" ? 1 : 0) - (headToHead.get(`${a.id}:${b.id}`) === "win" ? 1 : 0);
      if (difference) return difference;
    }
    return a.id.localeCompare(b.id);
  });
}

