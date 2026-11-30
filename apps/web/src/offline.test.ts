import assert from "node:assert/strict";
import test from "node:test";
import { overlayOutbox, type OfflineOperation, type OutboxItem } from "./offline.js";
import type { BilliardTable } from "./api.js";

const table: BilliardTable = { id: "table-1", number: 1, name: "Table 1", kind: "ENGLISH_CLASSIC", activeGame: null };
const at = "2026-11-16T10:00:00.000Z";

function item(operation: OfflineOperation, status: OutboxItem["status"] = "PENDING"): OutboxItem {
  return { ...operation, status, createdAt: at, attempts: 0 } as OutboxItem;
}

test("offline start, token sale, and free tokens appear only as local state", () => {
  const start = item({ id: "local-game-1", kind: "START_GAME", payload: { tableId: table.id, players: ["A", "B"], startedAt: at, snookerPriceMinor: null } });
  const sale = item({ id: "sale-1", kind: "TOKEN_SALE", payload: { gameRef: "local-game-1", quantity: 3, unitPriceMinor: 500, totalMinor: 1500, occurredAt: at } });
  const gift = item({ id: "gift-1", kind: "COMPLIMENTARY_TOKENS", payload: { gameRef: "local-game-1", quantity: 1, occurredAt: at } });

  const visible = overlayOutbox([table], [start, sale, gift]);
  assert.equal(visible[0].activeGame?.id, "local:local-game-1");
  assert.equal(visible[0].activeGame?.players.length, 2);
  assert.equal(visible[0].activeGame?.tokenSales[0]?.totalMinor, 1500);
  assert.equal(visible[0].activeGame?.complimentaryTokens[0]?.quantity, 1);
  assert.equal(table.activeGame, null, "snapshot input is not mutated");
});

test("synced and conflicted operations are not presented as confirmed local activity", () => {
  const start = item({ id: "local-game-2", kind: "START_GAME", payload: { tableId: table.id, players: [], startedAt: at, snookerPriceMinor: null } }, "SYNCED");
  const conflict = item({ id: "local-game-3", kind: "START_GAME", payload: { tableId: table.id, players: [], startedAt: at, snookerPriceMinor: null } }, "CONFLICT");

  assert.equal(overlayOutbox([table], [start, conflict])[0].activeGame, null);
});

test("offline player replacement updates the local view until sync", () => {
  const start = item({ id: "local-game-4", kind: "START_GAME", payload: { tableId: table.id, players: ["A"], startedAt: at, snookerPriceMinor: null } });
  const edit = item({ id: "players-1", kind: "REPLACE_PLAYERS", payload: { gameRef: "local-game-4", expectedNames: ["A"], names: ["A", "B"] } });
  const visible = overlayOutbox([table], [start, edit]);

  assert.deepEqual(visible[0].activeGame?.players.map((player) => player.name), ["A", "B"]);
  assert.deepEqual(table.activeGame, null, "snapshot input is not mutated");
});
