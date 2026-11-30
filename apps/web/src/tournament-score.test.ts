import test from "node:test";
import assert from "node:assert/strict";
import { scoreFromSetWins } from "./tournament-score.js";

test("score entry puts the losing sets before the winning final set", () => {
  assert.deepEqual(scoreFromSetWins(2, 1, 3), [{ a: 0, b: 1 }, { a: 1, b: 0 }, { a: 1, b: 0 }]);
  assert.deepEqual(scoreFromSetWins(1, 2, 3), [{ a: 1, b: 0 }, { a: 0, b: 1 }, { a: 0, b: 1 }]);
  assert.equal(scoreFromSetWins(3, 2, 5).length, 5);
});

test("score entry rejects undecided and impossible set counts", () => {
  assert.throws(() => scoreFromSetWins(1, 1, 3));
  assert.throws(() => scoreFromSetWins(2, 2, 3));
  assert.throws(() => scoreFromSetWins(4, 1, 5));
});
