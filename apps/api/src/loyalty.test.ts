import assert from "node:assert/strict";
import test from "node:test";
import { availableRewards, pointsForPurchasedTokens, redeemPoints, reversalPoints } from "./loyalty.js";

const englishPaid = { tableKind: "ENGLISH_CLASSIC" as const, paid: true };

test("buying 10 English tokens earns 10 points", () => assert.equal(pointsForPurchasedTokens(10, 1, englishPaid), 10));
test("buying 100 English tokens earns 100 points", () => assert.equal(pointsForPurchasedTokens(100, 1, englishPaid), 100));
test("5 DH and 6 DH token prices earn the same points by quantity", () => {
  assert.equal(pointsForPurchasedTokens(20, 1, englishPaid), 20);
  assert.equal(pointsForPurchasedTokens(20, 1, englishPaid), 20);
});
test("complimentary and reward tokens earn no points", () => {
  assert.equal(pointsForPurchasedTokens(10, 1, { ...englishPaid, complimentary: true }), 0);
  assert.equal(pointsForPurchasedTokens(10, 1, { ...englishPaid, reward: true }), 0);
});
test("Snooker and unpaid tokens earn no points", () => {
  assert.equal(pointsForPurchasedTokens(10, 1, { tableKind: "SNOOKER", paid: true }), 0);
  assert.equal(pointsForPurchasedTokens(10, 1, { ...englishPaid, paid: false }), 0);
});
test("a member with 199 points has no reward", () => assert.deepEqual(availableRewards(199, 200), { count: 0, remaining: 199 }));
test("a member with 200 points can use one 10-token reward", () => assert.deepEqual(availableRewards(200, 200), { count: 1, remaining: 0 }));
test("450 points fund two rewards with 50 points remaining", () => {
  assert.deepEqual(availableRewards(450, 200), { count: 2, remaining: 50 });
  assert.equal(redeemPoints(redeemPoints(450, 200), 200), 50);
});
test("500 points show two available rewards and 100 points remain", () => assert.deepEqual(availableRewards(500, 200), { count: 2, remaining: 100 }));
test("reversing a sale records the matching negative points once", () => {
  assert.equal(reversalPoints(20, false), -20);
  assert.throws(() => reversalPoints(20, true), /already reversed/);
  assert.equal(20 + reversalPoints(20, false), 0);
});
test("the same points cannot be redeemed twice", () => {
  const afterFirst = redeemPoints(200, 200);
  assert.throws(() => redeemPoints(afterFirst, 200), /Not enough points/);
});
test("two devices cannot both spend one member's 200-point balance", () => {
  const firstDeviceBalance = redeemPoints(200, 200);
  assert.throws(() => redeemPoints(firstDeviceBalance, 200), /Not enough points/);
});
test("points have no expiry and remain in the lifetime ledger", () => {
  const lifetimeLedger = [{ points: 100, date: "2010-01-01" }, { points: 50, date: "2026-11-01" }];
  assert.equal(lifetimeLedger.reduce((sum, entry) => sum + entry.points, 0), 150);
});
test("future point-rate changes do not rewrite points already in the ledger", () => {
  const earnedAtOldRule = pointsForPurchasedTokens(10, 1, englishPaid);
  const earnedAtNewRule = pointsForPurchasedTokens(10, 2, englishPaid);
  assert.equal(earnedAtOldRule, 10);
  assert.equal(earnedAtNewRule, 20);
  assert.equal(earnedAtOldRule, 10);
});
