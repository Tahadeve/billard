import type { BilliardTable, DailyReport, Pricing } from "./api";

const DB_NAME = "billiard-manager";
const SNAPSHOT_STORE = "snapshots";
const OUTBOX_STORE = "outbox";
export type LocalSnapshot = { tables: BilliardTable[]; daily: DailyReport; pricing: Pricing; savedAt: string };
export type OfflineOperation =
  | { id: string; kind: "START_GAME"; payload: { tableId: string; players: string[]; memberIds?: (string | null)[]; isChallenge?: boolean; observations?: string; startedAt: string; snookerPriceMinor: number | null } }
  | { id: string; kind: "REPLACE_PLAYERS"; payload: { gameRef: string; expectedNames: string[]; names: string[]; memberIds?: (string | null)[] } }
  | { id: string; kind: "TOKEN_SALE"; payload: { gameRef: string; quantity: number; unitPriceMinor: number; totalMinor: number; occurredAt: string; memberPhone?: string } }
  | { id: string; kind: "COMPLIMENTARY_TOKENS"; payload: { gameRef: string; quantity: number; occurredAt: string } }
  | { id: string; kind: "FINISH_GAME"; payload: { gameRef: string; expectedAmountMinor: number; endedAt: string; winnerMemberId?: string } }
  | { id: string; kind: "TOURNAMENT_RESULT"; payload: { tournamentId: string; matchId: string; expectedStatus: "PENDING" | "SCHEDULED" | "IN_PROGRESS"; sets: { a: number; b: number }[] } };
export type OutboxItem = OfflineOperation & { status: "PENDING" | "ERROR" | "CONFLICT" | "SYNCED"; createdAt: string; syncedAt?: string; attempts: number; error?: string };

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 2);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(SNAPSHOT_STORE)) request.result.createObjectStore(SNAPSHOT_STORE);
      if (!request.result.objectStoreNames.contains(OUTBOX_STORE)) request.result.createObjectStore(OUTBOX_STORE, { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function saveSnapshot(snapshot: LocalSnapshot) {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(SNAPSHOT_STORE, "readwrite");
    tx.objectStore(SNAPSHOT_STORE).put(snapshot, "latest");
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function readSnapshot(): Promise<LocalSnapshot | null> {
  const db = await openDb();
  const result = await new Promise<LocalSnapshot | null>((resolve, reject) => {
    const request = db.transaction(SNAPSHOT_STORE, "readonly").objectStore(SNAPSHOT_STORE).get("latest");
    request.onsuccess = () => resolve((request.result as LocalSnapshot | undefined) ?? null);
    request.onerror = () => reject(request.error);
  });
  db.close();
  return result;
}

export async function readOutbox(): Promise<OutboxItem[]> {
  const db = await openDb();
  const result = await new Promise<OutboxItem[]>((resolve, reject) => {
    const request = db.transaction(OUTBOX_STORE, "readonly").objectStore(OUTBOX_STORE).getAll();
    request.onsuccess = () => resolve((request.result as OutboxItem[]).sort((a, b) => a.createdAt.localeCompare(b.createdAt)));
    request.onerror = () => reject(request.error);
  });
  db.close();
  return result;
}

export function overlayOutbox(tables: BilliardTable[], items: OutboxItem[]): BilliardTable[] {
  const result = structuredClone(tables);
  for (const item of items) {
    if (item.status === "SYNCED" || item.status === "CONFLICT") continue;
    if (item.kind === "START_GAME") {
      const table = result.find((entry) => entry.id === item.payload.tableId);
      if (table && !table.activeGame) table.activeGame = {
        id: `local:${item.id}`, tableId: table.id, status: "ACTIVE", startedAt: item.payload.startedAt, endedAt: null,
        observations: item.payload.observations ?? null, snookerPriceMinor: item.payload.snookerPriceMinor,
        players: item.payload.players.map((name, index) => ({ id: `${item.id}:${index}`, name })), tokenSales: [], complimentaryTokens: [],
      };
    } else if (item.kind === "TOURNAMENT_RESULT") {
      continue;
    } else {
      const gameRef = item.payload.gameRef;
      const game = result.map((table) => table.activeGame).find((active) => active && (active.id === gameRef || active.id === `local:${gameRef}`));
      if (!game) continue;
      if (item.kind === "REPLACE_PLAYERS") game.players = item.payload.names.map((name, index) => ({ id: `${item.id}:${index}`, name }));
      else if (item.kind === "TOKEN_SALE") game.tokenSales.push({ id: item.id, quantity: item.payload.quantity, unitPriceMinor: item.payload.unitPriceMinor, totalMinor: item.payload.totalMinor, soldAt: item.payload.occurredAt });
      else if (item.kind === "COMPLIMENTARY_TOKENS") game.complimentaryTokens.push({ id: item.id, quantity: item.payload.quantity, grantedAt: item.payload.occurredAt });
      else {
        const table = result.find((entry) => entry.activeGame === game);
        if (table) table.activeGame = null;
      }
    }
  }
  return result;
}

export async function enqueueOperation(operation: OfflineOperation): Promise<OutboxItem[]> {
  const db = await openDb();
  const item: OutboxItem = { ...operation, status: "PENDING", createdAt: new Date().toISOString(), attempts: 0 };
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(OUTBOX_STORE, "readwrite");
    tx.objectStore(OUTBOX_STORE).add(item);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
  return readOutbox();
}

export async function removeOutboxOperation(id: string): Promise<OutboxItem[]> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(OUTBOX_STORE, "readwrite");
    tx.objectStore(OUTBOX_STORE).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
  return readOutbox();
}

async function updateOutbox(id: string, update: Partial<OutboxItem>) {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(OUTBOX_STORE, "readwrite");
    const store = tx.objectStore(OUTBOX_STORE);
    const request = store.get(id);
    request.onsuccess = () => { if (request.result) store.put({ ...request.result, ...update }); };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function syncOutbox(): Promise<OutboxItem[]> {
  if (!navigator.onLine) return readOutbox();
  const items = await readOutbox();
  for (const item of items) {
    if (item.status === "CONFLICT") break;
    if (item.status === "SYNCED") continue;
    try {
      const response = await fetch("/api/sync", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(item) });
      const result = await response.json().catch(() => ({})) as { status?: string; error?: string };
      if (response.status === 401) {
        await updateOutbox(item.id, { status: "ERROR", attempts: item.attempts + 1, error: "Sign in again to sync queued operations" });
        break;
      }
      if (!response.ok) {
        await updateOutbox(item.id, { status: "ERROR", attempts: item.attempts + 1, error: result.error ?? `Sync failed (${response.status})` });
        break;
      }
      if (result.status === "CONFLICT") {
        await updateOutbox(item.id, { status: "CONFLICT", attempts: item.attempts + 1, error: result.error ?? "Conflict needs review" });
        break;
      }
      await updateOutbox(item.id, { status: "SYNCED", attempts: item.attempts + 1, syncedAt: new Date().toISOString(), error: undefined });
    } catch (error) {
      await updateOutbox(item.id, { status: "ERROR", attempts: item.attempts + 1, error: error instanceof Error ? error.message : "Network unavailable" });
      break;
    }
  }
  return readOutbox();
}
