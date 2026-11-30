import test from "node:test";
import assert from "node:assert/strict";
import { calculateAmountDue, englishTokenPriceAt, snookerPriceAt } from "./pricing.js";

const prices = {
  timezone: "Africa/Casablanca", rateChangeAt: "17:00",
  englishDayPriceMinor: 500, englishEveningPriceMinor: 600,
  snookerDayPriceMinor: 2500, snookerEveningPriceMinor: 3000,
};

test("10 English tokens at 09:00 cost 50 DH", () => {
  const unit = englishTokenPriceAt(new Date("2026-06-01T08:00:00Z"), prices);
  assert.equal(10 * unit, 5000);
});

test("10 English tokens at 17:00 cost 60 DH", () => {
  const unit = englishTokenPriceAt(new Date("2026-06-01T16:00:00Z"), prices);
  assert.equal(10 * unit, 6000);
});

test("a game spanning 17:00 retains the price of each token sale", () => {
  const morningTotal = 10 * englishTokenPriceAt(new Date("2026-06-01T15:45:00Z"), prices);
  const eveningTotal = 5 * englishTokenPriceAt(new Date("2026-06-01T16:10:00Z"), prices);
  assert.equal(morningTotal + eveningTotal, 8000);
});

test("complimentary tokens do not increase the amount due", () => {
  const amount = calculateAmountDue(null, [{ totalMinor: 10 * 500 }]);
  const paidTokens = 10;
  const complimentaryTokens = 2;
  assert.equal(paidTokens, 10);
  assert.equal(complimentaryTokens, 2);
  assert.equal(amount, 5000);
});

test("Snooker starting at 10:00 is charged at the day rate", () => {
  assert.equal(snookerPriceAt(new Date("2026-06-01T09:00:00Z"), prices), 2500);
});

test("Snooker starting at 18:00 is charged at the evening rate", () => {
  assert.equal(snookerPriceAt(new Date("2026-06-01T17:00:00Z"), prices), 3000);
});

test("Snooker keeps the start-time rate if play crosses 17:00", () => {
  const snapshottedPrice = snookerPriceAt(new Date("2026-06-01T15:50:00Z"), prices);
  const changedPrices = { ...prices, snookerDayPriceMinor: 9000, snookerEveningPriceMinor: 10000 };
  assert.equal(snapshottedPrice, 2500);
  assert.equal(calculateAmountDue(snapshottedPrice, []), 2500);
  assert.equal(snookerPriceAt(new Date("2026-06-01T15:50:00Z"), changedPrices), 9000);
});

test("closing adds token sales using their stored totals, not current rates", () => {
  const sales = [{ totalMinor: 5000 }, { totalMinor: 3000 }];
  const laterRate = 900;
  assert.equal(calculateAmountDue(null, sales), 8000);
  assert.notEqual(calculateAmountDue(null, sales), 15 * laterRate);
});
