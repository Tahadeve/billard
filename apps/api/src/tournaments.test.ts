import test from "node:test";
import assert from "node:assert/strict";
import { distributeGroups, doubleElimination, roundRobinPairs, singleElimination, validateSetScore, rankStandings } from "./tournaments.js";

test("group allocation is balanced and never duplicates participants", () => {
  const groups = distributeGroups(["a", "b", "c", "d", "e", "f", "g"], 3);
  assert.deepEqual(groups.map(g => g.length), [3, 2, 2]);
  assert.equal(new Set(groups.flat()).size, 7);
  assert.throws(() => distributeGroups(["a", "a"], 1));
});
test("round robin schedules each pair once, including odd participant counts", () => {
  const pairs = roundRobinPairs(["a", "b", "c", "d", "e"]);
  assert.equal(pairs.length, 10);
  assert.equal(new Set(pairs.map(pair => [...pair].sort().join(":"))).size, 10);
});
test("single elimination generates only real matches and routes round-one byes forward", () => {
  const bracket = singleElimination(["a", "b", "c", "d", "e"]);
  assert.equal(bracket.length, 4);
  assert.equal(bracket.filter(m => m.round === 1).length, 1);
  assert.ok(bracket.every(m => m.a && m.b));
  assert.equal(bracket.filter(m => m.winnerTo).length, 3);
  assert.equal(bracket.at(-1)?.phase, "FINAL");
});
test("double elimination creates winner, loser and grand final progression", () => {
  const bracket = doubleElimination(["a", "b", "c", "d", "e", "f", "g", "h"]);
  assert.equal(bracket.filter(m => m.phase === "WINNERS").length, 7);
  assert.equal(bracket.filter(m => m.phase === "LOSERS").length, 6);
  assert.equal(bracket.filter(m => m.phase === "GRAND_FINAL").length, 1);
  assert.ok(bracket.filter(m => m.phase === "WINNERS").every(m => m.winnerTo && m.loserTo));
  assert.equal(bracket.at(-1)?.phase, "GRAND_FINAL");
});
test("set score requires a decisive valid best-of result", () => {
  assert.deepEqual(validateSetScore([{ a: 1, b: 0 }, { a: 1, b: 0 }], 3), { a: 2, b: 0, winner: "a" });
  assert.throws(() => validateSetScore([{ a: 1, b: 0 }], 3), /does not yet decide/);
  assert.throws(() => validateSetScore([{ a: 1, b: 1 }], 3), /decisive/);
  assert.throws(() => validateSetScore([{ a: 1, b: 0 }, { a: 1, b: 0 }, { a: 0, b: 1 }], 3), /after the match/);
});
test("standings apply configured tie-break order", () => {
  const rows = [{ id: "a", wins: 2, points: 6, setDifference: 2 }, { id: "b", wins: 2, points: 6, setDifference: 3 }, { id: "c", wins: 1, points: 3, setDifference: 0 }];
  assert.deepEqual(rankStandings(rows, ["wins", "points", "setDifference"]).map(x => x.id), ["b", "a", "c"]);
});
