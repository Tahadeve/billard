import "./config.js";
import express from "express";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { LoyaltyTransactionType, Prisma, TableKind } from "../generated/client-v4/index.js";
import { z } from "zod";
import { prisma } from "./prisma.js";
import { englishTokenPriceAt, snookerPriceAt, calculateAmountDue } from "./pricing.js";
import { availableRewards, pointsForPurchasedTokens, redeemPoints, reversalPoints } from "./loyalty.js";
import { applyOfflineTournamentResult, publicMatchScoreRouter, tournamentRouter } from "./tournament-router.js";

const app = express();
app.use(express.json({ limit: "96kb" }));

const playerNamesSchema = z.array(z.string().trim().min(1).max(60)).max(16).default([]);
const oneVersusOnePlayersSchema = z.array(z.string().trim().min(1).max(60)).length(2);
const phoneNumberSchema = z.string().trim().min(8).max(24);
const startGameSchema = z.object({
  tableId: z.string().min(1),
  players: oneVersusOnePlayersSchema,
  memberIds: z.array(z.string().min(1).nullable()).length(2).optional(),
  isChallenge: z.boolean().optional(),
  observations: z.string().trim().max(1000).optional().nullable(),
});
const replacePlayersSchema = z.object({ players: oneVersusOnePlayersSchema, memberIds: z.array(z.string().min(1).nullable()).length(2).optional() });
const quantitySchema = z.object({ quantity: z.number().int().positive().max(1000), expectedUnitPriceMinor: z.number().int().nonnegative().optional(), memberPhone: phoneNumberSchema.optional() });
const tokenSaleSchema = quantitySchema.extend({ idempotencyKey: z.string().uuid() });
const syncOperationSchema = z.discriminatedUnion("kind", [
  z.object({ id: z.string().uuid(), kind: z.literal("START_GAME"), payload: z.object({ tableId: z.string().min(1), players: oneVersusOnePlayersSchema, memberIds: z.array(z.string().min(1).nullable()).length(2).optional(), isChallenge: z.boolean().optional(), observations: z.string().trim().max(1000).optional(), startedAt: z.string().datetime(), snookerPriceMinor: z.number().int().nonnegative().nullable() }) }),
  z.object({ id: z.string().uuid(), kind: z.literal("REPLACE_PLAYERS"), payload: z.object({ gameRef: z.string().min(1).max(191), expectedNames: playerNamesSchema, names: oneVersusOnePlayersSchema, memberIds: z.array(z.string().min(1).nullable()).length(2).optional() }) }),
  z.object({ id: z.string().uuid(), kind: z.literal("TOKEN_SALE"), payload: z.object({ gameRef: z.string().min(1).max(191), quantity: z.number().int().positive().max(1000), unitPriceMinor: z.number().int().nonnegative(), totalMinor: z.number().int().nonnegative(), occurredAt: z.string().datetime(), memberPhone: phoneNumberSchema.optional() }) }),
  z.object({ id: z.string().uuid(), kind: z.literal("COMPLIMENTARY_TOKENS"), payload: z.object({ gameRef: z.string().min(1).max(191), quantity: z.number().int().positive().max(1000), occurredAt: z.string().datetime() }) }),
  z.object({ id: z.string().uuid(), kind: z.literal("FINISH_GAME"), payload: z.object({ gameRef: z.string().min(1).max(191), expectedAmountMinor: z.number().int().nonnegative(), endedAt: z.string().datetime(), winnerMemberId: z.string().min(1).optional() }) }),
  z.object({ id: z.string().uuid(), kind: z.literal("TOURNAMENT_RESULT"), payload: z.object({ tournamentId: z.string().min(1), matchId: z.string().min(1), expectedStatus: z.enum(["PENDING", "SCHEDULED", "IN_PROGRESS"]), sets: z.array(z.object({ a: z.number().int().nonnegative(), b: z.number().int().nonnegative() })).min(1) }) }),
]);
const settingsPatchSchema = z.object({
  venueName: z.string().trim().min(1).max(100).optional(),
  timezone: z.string().trim().min(1).max(80).optional(),
  businessStartAt: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
  rateChangeAt: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
  closingAt: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
  englishDayPriceMinor: z.number().int().min(0).max(100_000_000).optional(),
  englishEveningPriceMinor: z.number().int().min(0).max(100_000_000).optional(),
  snookerDayPriceMinor: z.number().int().min(0).max(100_000_000).optional(),
  snookerEveningPriceMinor: z.number().int().min(0).max(100_000_000).optional(),
  loyaltyPointsPerToken: z.number().int().min(1).max(100).optional(),
  loyaltyPointsPerGame: z.number().int().min(0).max(10000).optional(),
  loyaltyChallengeBonus: z.number().int().min(0).max(10000).optional(),
}).refine((value) => Object.keys(value).length > 0, "Provide at least one setting");
const loyaltyMemberSchema = z.object({ fullName: z.string().trim().min(2).max(120), phoneNumber: phoneNumberSchema });
const tablePatchSchema = z.object({ name: z.string().trim().min(1).max(40) });
const loginSchema = z.object({ username: z.string().trim().min(3).max(32).regex(/^[a-zA-Z0-9._-]+$/), password: z.string().min(1).max(200) });
const setupSchema = loginSchema.extend({ displayName: z.string().trim().min(1).max(80), password: z.string().min(12).max(200) });
const employeeSchema = loginSchema.extend({ displayName: z.string().trim().min(1).max(80), password: z.string().min(12).max(200) });
const activeSchema = z.object({ active: z.boolean() });
const SESSION_COOKIE = "billiard_session";
const SESSION_SECONDS = 12 * 60 * 60;
const loginAttempts = new Map<string, { count: number; resetAt: number }>();

function sessionSecret() {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret === "replace-with-a-long-random-secret" || secret.length < 32) throw new Error("Configure SESSION_SECRET with at least 32 random characters");
  return secret;
}
function sessionCookie(user: { id: string; username: string; displayName: string; role: string }) {
  const payload = Buffer.from(JSON.stringify({ ...user, exp: Math.floor(Date.now() / 1000) + SESSION_SECONDS })).toString("base64url");
  const signature = createHmac("sha256", sessionSecret()).update(payload).digest("base64url");
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${SESSION_COOKIE}=${payload}.${signature}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_SECONDS}${secure}`;
}
function requestUser(request: express.Request) {
  const cookie = request.headers.cookie?.split(";").map((entry) => entry.trim()).find((entry) => entry.startsWith(`${SESSION_COOKIE}=`));
  if (!cookie) return null;
  const token = cookie.slice(SESSION_COOKIE.length + 1);
  const [payload, signature] = token.split(".");
  if (!payload || !signature) return null;
  try {
    const expected = createHmac("sha256", sessionSecret()).update(payload).digest();
    const provided = Buffer.from(signature, "base64url");
    if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) return null;
    const user = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { id: string; username: string; displayName: string; role: "ADMIN" | "EMPLOYEE"; exp: number };
    return user.exp > Math.floor(Date.now() / 1000) ? user : null;
  } catch { return null; }
}
function hashPassword(password: string, salt = randomBytes(16).toString("hex")) {
  return `${salt}:${scryptSync(password, salt, 64).toString("hex")}`;
}
function passwordMatches(password: string, stored: string) {
  const [salt, hash] = stored.split(":");
  if (!salt || !hash) return false;
  const expected = Buffer.from(hash, "hex");
  const actual = scryptSync(password, salt, expected.length);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

app.get("/api/auth/session", async (request, response) => {
  try {
    const user = requestUser(request);
    if (user) {
      const current = await prisma.user.findUnique({ where: { id: user.id }, select: { id: true, username: true, displayName: true, role: true, active: true } });
      if (current?.active) return response.json({ authenticated: true, user: { id: current.id, username: current.username, displayName: current.displayName, role: current.role } });
      response.setHeader("Set-Cookie", `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
    }
    response.json({ authenticated: false, setupRequired: await prisma.user.count() === 0 });
  } catch {
    response.status(503).json({ error: "Database is not configured" });
  }
});

app.post("/api/auth/setup", async (request, response, next) => {
  const parsed = setupSchema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ error: "Enter a username, display name, and a password of at least 12 characters", details: parsed.error.flatten() });
  try {
    const created = await prisma.$transaction(async (tx) => {
      const lock = await tx.$queryRaw<{ acquired: number | null }[]>`SELECT GET_LOCK('billiard_manager_initial_admin', 10) AS acquired`;
      if (lock[0]?.acquired !== 1) throw new RouteError(503, "Could not lock administrator setup; try again");
      try {
        if (await tx.user.count()) throw new RouteError(409, "Initial administrator already exists; sign in instead");
        const admin = await tx.user.create({ data: { username: parsed.data.username.toLowerCase(), displayName: parsed.data.displayName, passwordHash: hashPassword(parsed.data.password), role: "ADMIN" } });
        await recordAudit(tx, admin.id, "ADMIN_SETUP", "User", admin.id, { username: admin.username });
        return admin;
      } finally {
        await tx.$queryRaw`SELECT RELEASE_LOCK('billiard_manager_initial_admin')`;
      }
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    response.setHeader("Set-Cookie", sessionCookie(created));
    response.status(201).json({ user: { id: created.id, username: created.username, displayName: created.displayName, role: created.role } });
  } catch (error) {
    if (error instanceof RouteError) return response.status(error.status).json({ error: error.message });
    next(error);
  }
});

app.post("/api/auth/login", async (request, response, next) => {
  const parsed = loginSchema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ error: "Enter a valid username and password" });
  const key = request.ip ?? "unknown";
  const attempt = loginAttempts.get(key);
  if (attempt && attempt.resetAt > Date.now() && attempt.count >= 8) return response.status(429).json({ error: "Too many attempts; try again in a few minutes" });
  try {
    const user = await prisma.user.findUnique({ where: { username: parsed.data.username.toLowerCase() } });
    if (!user || !user.active || !passwordMatches(parsed.data.password, user.passwordHash)) {
      const nextAttempt = attempt && attempt.resetAt > Date.now() ? { count: attempt.count + 1, resetAt: attempt.resetAt } : { count: 1, resetAt: Date.now() + 10 * 60 * 1000 };
      loginAttempts.set(key, nextAttempt);
      return response.status(401).json({ error: "Incorrect username or password" });
    }
    loginAttempts.delete(key);
    response.setHeader("Set-Cookie", sessionCookie(user));
    response.json({ user: { id: user.id, username: user.username, displayName: user.displayName, role: user.role } });
  } catch (error) { next(error); }
});

app.post("/api/auth/logout", (_request, response) => {
  response.setHeader("Set-Cookie", `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
  response.status(204).end();
});

app.use("/api/public/match-score", publicMatchScoreRouter);

app.use("/api", (request, response, next) => {
  if (["/auth/session", "/auth/setup", "/auth/login", "/auth/logout", "/health"].includes(request.path)) return next();
  const sessionUser = requestUser(request);
  if (!sessionUser) return response.status(401).json({ error: "Authentication required" });
  void prisma.user.findUnique({ where: { id: sessionUser.id }, select: { id: true, username: true, displayName: true, role: true, active: true } }).then((user) => {
    if (!user?.active) {
      response.setHeader("Set-Cookie", `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
      return response.status(401).json({ error: "Account is inactive" });
    }
    response.locals.user = user;
    next();
  }).catch(next);
});

app.use("/api/tournaments", tournamentRouter);

app.get("/api/users", async (_request, response, next) => {
  if (response.locals.user?.role !== "ADMIN") return response.status(403).json({ error: "Administrator role required" });
  try {
    const users = await prisma.user.findMany({ select: { id: true, username: true, displayName: true, role: true, active: true, createdAt: true }, orderBy: [{ role: "asc" }, { displayName: "asc" }] });
    response.json(users);
  } catch (error) { next(error); }
});

app.post("/api/users", async (request, response, next) => {
  if (response.locals.user?.role !== "ADMIN") return response.status(403).json({ error: "Administrator role required" });
  const parsed = employeeSchema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ error: "Enter a valid username, display name, and password of at least 12 characters", details: parsed.error.flatten() });
  try {
    const user = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({ data: { username: parsed.data.username.toLowerCase(), displayName: parsed.data.displayName, passwordHash: hashPassword(parsed.data.password), role: "EMPLOYEE" }, select: { id: true, username: true, displayName: true, role: true, active: true, createdAt: true } });
      await recordAudit(tx, response.locals.user.id, "EMPLOYEE_CREATED", "User", created.id, { username: created.username, displayName: created.displayName, role: created.role });
      return created;
    });
    response.status(201).json(user);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return response.status(409).json({ error: "That username is already in use" });
    next(error);
  }
});

app.patch("/api/users/:id", async (request, response, next) => {
  if (response.locals.user?.role !== "ADMIN") return response.status(403).json({ error: "Administrator role required" });
  const parsed = activeSchema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ error: "Provide an active status" });
  if (request.params.id === response.locals.user.id && !parsed.data.active) return response.status(400).json({ error: "You cannot deactivate your own account" });
  try {
    const user = await prisma.$transaction(async (tx) => {
      const updated = await tx.user.update({ where: { id: request.params.id }, data: { active: parsed.data.active }, select: { id: true, username: true, displayName: true, role: true, active: true, createdAt: true } });
      await recordAudit(tx, response.locals.user.id, parsed.data.active ? "EMPLOYEE_ACTIVATED" : "EMPLOYEE_SUSPENDED", "User", updated.id, { username: updated.username, active: updated.active });
      return updated;
    });
    response.json(user);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") return response.status(404).json({ error: "User not found" });
    next(error);
  }
});

app.get("/api/audit", async (request, response, next) => {
  if (response.locals.user?.role !== "ADMIN") return response.status(403).json({ error: "Administrator role required" });
  const requestedLimit = Number(request.query.limit ?? 100);
  const take = Number.isInteger(requestedLimit) ? Math.max(1, Math.min(200, requestedLimit)) : 100;
  try {
    const entries = await prisma.auditLog.findMany({ take, orderBy: { occurredAt: "desc" }, include: { actor: { select: { id: true, username: true, displayName: true } } } });
    response.json(entries);
  } catch (error) { next(error); }
});

function localDateKey(date: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
  const value = (kind: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === kind)?.value ?? "00";
  return `${value("year")}-${value("month")}-${value("day")}`;
}
function localMidnight(dateKey: string, timezone: string) {
  const [year, month, day] = dateKey.split("-").map(Number);
  const naiveUtc = Date.UTC(year, month - 1, day);
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(new Date(naiveUtc));
  const value = (kind: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === kind)?.value ?? 0);
  const localAsUtc = Date.UTC(value("year"), value("month") - 1, value("day"), value("hour"), value("minute"), value("second"));
  return new Date(naiveUtc - (localAsUtc - naiveUtc));
}
function nextDateKey(dateKey: string) {
  const [year, month, day] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10);
}
function validDateKey(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}
async function currentSettings(tx: Prisma.TransactionClient) {
  return tx.settings.upsert({ where: { id: "default" }, update: {}, create: { id: "default" } });
}
async function recordAudit(tx: Prisma.TransactionClient, actorUserId: string | null, action: string, entityType: string, entityId: string, details?: Prisma.InputJsonValue) {
  await tx.auditLog.create({ data: { actorUserId, action, entityType, entityId, ...(details === undefined ? {} : { details }) } });
}
function normalizePhone(value: string) {
  const trimmed = value.trim();
  const digits = trimmed.replace(/\D/g, "");
  return trimmed.startsWith("+") || trimmed.startsWith("00") ? `+${trimmed.startsWith("00") ? digits.slice(2) : digits}` : digits;
}
async function pointsBalance(tx: Prisma.TransactionClient, memberId: string) {
  const result = await tx.loyaltyTransaction.aggregate({ where: { memberId }, _sum: { points: true } });
  return result._sum.points ?? 0;
}
async function loyaltyPointsAt(tx: Prisma.TransactionClient, at: Date, fallback: { loyaltyPointsPerToken: number }) {
  const version = await tx.loyaltyRuleVersion.findFirst({ where: { effectiveAt: { lte: at } }, orderBy: { effectiveAt: "desc" } });
  return version?.pointsPerToken ?? fallback.loyaltyPointsPerToken;
}
async function awardGamePoints(tx: Prisma.TransactionClient, gameId: string, memberIds: Array<string | null | undefined>, winnerMemberId: string | undefined, actorUserId: string | null) {
  const settings = await currentSettings(tx);
  const uniqueMembers = [...new Set(memberIds.filter((id): id is string => Boolean(id)))];
  for (const memberId of uniqueMembers) {
    if (settings.loyaltyPointsPerGame > 0 && !await tx.loyaltyTransaction.findFirst({ where: { memberId, sourceGameId: gameId, type: "GAME_EARN" } })) {
      await tx.loyaltyTransaction.create({ data: { memberId, sourceGameId: gameId, type: "GAME_EARN", points: settings.loyaltyPointsPerGame, reason: "Points pour une partie terminée", createdById: actorUserId } });
    }
  }
  if (winnerMemberId && settings.loyaltyChallengeBonus > 0 && !await tx.loyaltyTransaction.findFirst({ where: { memberId: winnerMemberId, sourceGameId: gameId, type: "CHALLENGE_WIN" } })) {
    await tx.loyaltyTransaction.create({ data: { memberId: winnerMemberId, sourceGameId: gameId, type: "CHALLENGE_WIN", points: settings.loyaltyChallengeBonus, reason: "Bonus pour défi remporté", createdById: actorUserId } });
  }
}
function attachLoyaltyBalances<T extends { loyaltyMembers: { member: { transactions: { points: number }[] } }[] }>(game: T) {
  return { ...game, loyaltyMembers: game.loyaltyMembers.map(({ member, ...link }) => ({ ...link, ...member, pointsBalance: member.transactions.reduce((sum, entry) => sum + entry.points, 0), transactions: undefined })) };
}

app.get("/api/loyalty", async (_request, response, next) => {
  try {
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const [members, newMembers, ledger, rewards, redemptions, settings] = await Promise.all([
      prisma.loyaltyMember.count({ where: { status: "ACTIVE" } }),
      prisma.loyaltyMember.count({ where: { status: "ACTIVE", createdAt: { gte: monthStart } } }),
      prisma.loyaltyTransaction.groupBy({ by: ["type"], _sum: { points: true } }),
      prisma.loyaltyReward.findMany({ where: { isActive: true } }),
      prisma.rewardRedemption.count(),
      prisma.settings.upsert({ where: { id: "default" }, update: {}, create: { id: "default" } }),
    ]);
    const earned = ledger.filter((item) => ["EARN", "GAME_EARN", "CHALLENGE_WIN"].includes(item.type)).reduce((sum, item) => sum + (item._sum.points ?? 0), 0);
    const used = Math.abs(ledger.find((item) => item.type === "REDEEM")?._sum.points ?? 0);
    const adjustment = ledger.find((item) => item.type === "ADJUSTMENT")?._sum.points ?? 0;
    const reversal = ledger.find((item) => item.type === "REVERSAL")?._sum.points ?? 0;
    const balance = earned - used + adjustment + reversal;
    const threshold = rewards[0]?.requiredPoints ?? 200;
    const activeMembers = await prisma.loyaltyMember.findMany({ where: { status: "ACTIVE" }, select: { id: true } });
    const memberBalances = await prisma.loyaltyTransaction.groupBy({ by: ["memberId"], where: { memberId: { in: activeMembers.map((member) => member.id) } }, _sum: { points: true } });
    const rewardsAvailable = memberBalances.reduce((sum, member) => sum + availableRewards(member._sum.points ?? 0, threshold).count, 0);
    response.json({ members, newMembers, pointsEarned: earned, pointsUsed: used, rewardsGranted: redemptions, rewardsAvailable, pointsBalance: balance, pointsPerToken: settings.loyaltyPointsPerToken, pointsPerGame: settings.loyaltyPointsPerGame, challengeBonus: settings.loyaltyChallengeBonus, reward: rewards[0] ?? null });
  } catch (error) { next(error); }
});

app.get("/api/loyalty/leaderboard", async (request, response, next) => {
  try {
    const settings = await currentSettings(prisma as unknown as Prisma.TransactionClient);
    const requested = typeof request.query.month === "string" && /^\d{4}-\d{2}$/.test(request.query.month) ? request.query.month : new Intl.DateTimeFormat("en-CA", { timeZone: settings.timezone, year: "numeric", month: "2-digit" }).format(new Date());
    const [year, month] = requested.split("-").map(Number);
    if (month < 1 || month > 12) return response.status(400).json({ error: "Month must use YYYY-MM format" });
    const fromKey = `${requested}-01`;
    const toKey = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10);
    const from = localMidnight(fromKey, settings.timezone);
    const to = localMidnight(toKey, settings.timezone);
    const [games, participants, activeMembers, hiddenEntries] = await Promise.all([
      prisma.game.findMany({ where: { status: "COMPLETED", endedAt: { gte: from, lt: to } }, select: { id: true, isChallenge: true, challengeWinnerMemberId: true, players: { select: { name: true, memberId: true, member: { select: { id: true, fullName: true, phoneNumber: true } } } } } }),
      prisma.tournamentParticipant.findMany({ where: { status: { not: "WITHDRAWN" }, tournament: { status: "COMPLETED" } }, include: { member: { select: { id: true, fullName: true, phoneNumber: true } }, tournament: { select: { id: true, name: true } }, awards: { include: { prize: { select: { place: true } } } }, matchesAsA: { where: { phase: "FINAL", startedAt: { gte: from, lt: to } }, select: { winnerId: true } }, matchesAsB: { where: { phase: "FINAL", startedAt: { gte: from, lt: to } }, select: { winnerId: true } } } }),
      prisma.loyaltyMember.findMany({ where: { status: "ACTIVE" }, select: { id: true, fullName: true, phoneNumber: true } }),
      prisma.auditLog.findMany({ where: { entityType: "PlayerDirectoryEntry", action: "PLAYER_DIRECTORY_HIDDEN" }, select: { entityId: true } }),
    ]);
    type MonthlyRow = { member: { id: string; fullName: string; phoneNumber: string }; points: number; gamesPlayed: number; challengesWon: number; wonTournaments: Set<string> };
    const rankingByPlayer = new Map<string, MonthlyRow>();
    const memberByPhone = new Map(activeMembers.map(member => [member.phoneNumber.replace(/\D/g, ""), member]));
    const memberById = new Map(activeMembers.map(member => [member.id, member]));
    const playerKey = (memberId: string | null, phoneNumber: string | null | undefined, fullName: string) => {
      const linkedMemberId = memberId ?? (phoneNumber ? memberByPhone.get(phoneNumber.replace(/\D/g, ""))?.id : undefined);
      return linkedMemberId ? `member:${linkedMemberId}` : phoneNumber ? `phone:${phoneNumber.replace(/\D/g, "")}` : `name:${fullName.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().replace(/\s+/g, " ").toLocaleLowerCase()}`;
    };
    const getRow = (memberId: string | null, member: { id: string; fullName: string; phoneNumber: string } | null, fallbackName: string, fallbackPhone: string | null = null) => {
      const phone = member?.phoneNumber ?? fallbackPhone;
      const key = playerKey(memberId, phone, member?.fullName ?? fallbackName);
      let row = rankingByPlayer.get(key);
      const canonicalId = memberId ?? (phone ? memberByPhone.get(phone.replace(/\D/g, ""))?.id : undefined);
      if (!row) { row = { member: member ?? (canonicalId ? memberById.get(canonicalId) : undefined) ?? { id: canonicalId ?? `player:${key}`, fullName: fallbackName, phoneNumber: fallbackPhone ?? "" }, points: 0, gamesPlayed: 0, challengesWon: 0, wonTournaments: new Set() }; rankingByPlayer.set(key, row); }
      return row;
    };
    for (const game of games) {
      const seen = new Set<string>();
      for (const player of game.players) {
        const key = playerKey(player.memberId, player.member?.phoneNumber, player.member?.fullName ?? player.name);
        if (seen.has(key)) continue;
        seen.add(key);
        const row = getRow(player.memberId, player.member, player.name);
        row.points += 0.25; row.gamesPlayed += 1;
        if (game.isChallenge && game.challengeWinnerMemberId && player.memberId === game.challengeWinnerMemberId) { row.points += 0.75; row.challengesWon += 1; }
      }
    }
    for (const participant of participants) {
      const isWinner = [...participant.matchesAsA, ...participant.matchesAsB].some(match => match.winnerId === participant.id) || participant.awards.some(award => award.prize.place === 1 && award.awardedAt >= from && award.awardedAt < to);
      if (!isWinner) continue;
      const row = getRow(participant.memberId, participant.member, participant.displayName, participant.phoneNumber);
      if (!row.wonTournaments.has(participant.tournament.id)) { row.wonTournaments.add(participant.tournament.id); row.points += 5; }
    }
    const hiddenKeys = new Set(hiddenEntries.map(entry => entry.entityId));
    const ranking = [...rankingByPlayer.entries()].filter(([key]) => !hiddenKeys.has(key)).map(([, row]) => row)
      .filter(row => row.points > 0).sort((a, b) => b.points - a.points || a.member.fullName.localeCompare(b.member.fullName, "fr", { sensitivity: "base" })).slice(0, 50)
      .map((row, index) => ({ member: row.member, points: Math.round(row.points * 100) / 100, gamesPlayed: row.gamesPlayed, challengesWon: row.challengesWon, tournamentsWon: row.wonTournaments.size, rank: index + 1 }));
    response.json({ month: requested, playerOfMonth: ranking[0] ?? null, ranking });
  } catch (error) { next(error); }
});

app.get("/api/loyalty/rewards", async (_request, response, next) => {
  try {
    const reward = await prisma.loyaltyReward.upsert({ where: { id: "default-10-tokens" }, update: {}, create: { id: "default-10-tokens", name: "10 jetons gratuits", requiredPoints: 200, rewardTokens: 10 } });
    response.json([reward]);
  } catch (error) { next(error); }
});

app.patch("/api/loyalty/rewards/:id", async (request, response, next) => {
  if (response.locals.user?.role !== "ADMIN") return response.status(403).json({ error: "Administrator role required" });
  const parsed = z.object({ name: z.string().trim().min(2).max(100).optional(), requiredPoints: z.number().int().positive().max(100000).optional(), rewardTokens: z.number().int().positive().max(1000).optional(), isActive: z.boolean().optional() }).refine((value) => Object.keys(value).length > 0).safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ error: "Provide valid reward settings" });
  try {
    const reward = await prisma.$transaction(async (tx) => {
      const updated = await tx.loyaltyReward.update({ where: { id: request.params.id }, data: parsed.data });
      await recordAudit(tx, response.locals.user.id, "LOYALTY_REWARD_SETTINGS_UPDATED", "LoyaltyReward", updated.id, parsed.data as Prisma.InputJsonValue);
      return updated;
    });
    response.json(reward);
  } catch (error) { if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") return response.status(404).json({ error: "Reward not found" }); next(error); }
});

app.get("/api/loyalty/members/lookup", async (request, response, next) => {
  const parsed = phoneNumberSchema.safeParse(request.query.phone);
  if (!parsed.success) return response.status(400).json({ error: "Enter a valid phone number" });
  try {
    const member = await prisma.loyaltyMember.findFirst({ where: { phoneNumber: normalizePhone(parsed.data), status: "ACTIVE" } });
    response.json(member ? { id: member.id, fullName: member.fullName, phoneNumber: member.phoneNumber, pointsBalance: await pointsBalance(prisma as unknown as Prisma.TransactionClient, member.id) } : null);
  } catch (error) { next(error); }
});

app.get("/api/loyalty/members", async (request, response, next) => {
  try {
    const search = typeof request.query.search === "string" ? request.query.search.trim().slice(0, 120) : "";
    const from = validDateKey(request.query.from) ? localMidnight(request.query.from, "Africa/Casablanca") : undefined;
    const to = validDateKey(request.query.to) ? localMidnight(nextDateKey(request.query.to), "Africa/Casablanca") : undefined;
    const activeReward = await prisma.loyaltyReward.findFirst({ where: { isActive: true }, orderBy: { createdAt: "asc" } });
    const rewardThreshold = activeReward?.requiredPoints ?? Number.MAX_SAFE_INTEGER;
    const where = { status: "ACTIVE" as const, ...(from || to ? { createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lt: to } : {}) } } : {}), ...(search ? { OR: [{ fullName: { contains: search } }, { phoneNumber: { contains: normalizePhone(search) } }] } : {}) };
    const members = await prisma.loyaltyMember.findMany({ where, orderBy: { createdAt: "desc" }, take: 500 });
    const ids = members.map((member) => member.id);
    const [ledger, redemptions] = await Promise.all([
      prisma.loyaltyTransaction.groupBy({ by: ["memberId"], where: { memberId: { in: ids } }, _sum: { points: true }, _max: { createdAt: true } }),
      prisma.rewardRedemption.groupBy({ by: ["memberId"], where: { memberId: { in: ids } }, _count: { _all: true } }),
    ]);
    response.json(members.map((member) => {
      const pointsBalance = ledger.find((item) => item.memberId === member.id)?._sum.points ?? 0;
      return { id: member.id, fullName: member.fullName, phoneNumber: member.phoneNumber, createdAt: member.createdAt, pointsBalance, rewardsAvailable: activeReward ? availableRewards(pointsBalance, rewardThreshold).count : 0, rewardsObtained: redemptions.find((item) => item.memberId === member.id)?._count._all ?? 0, lastActivity: ledger.find((item) => item.memberId === member.id)?._max.createdAt ?? member.createdAt };
    }));
  } catch (error) { next(error); }
});

app.get("/api/players", async (_request, response, next) => {
  try {
    const [members, participants, unlinkedGames, hiddenEntries] = await Promise.all([prisma.loyaltyMember.findMany({
      where: { status: "ACTIVE" },
      orderBy: { fullName: "asc" },
      take: 500,
      include: {
        billiardGames: {
          where: { game: { status: "COMPLETED" } },
          orderBy: { game: { startedAt: "desc" } },
          take: 5000,
          include: { game: { select: { id: true, startedAt: true, endedAt: true, isChallenge: true, challengeWinnerMemberId: true, table: { select: { name: true } }, players: { select: { name: true, memberId: true } } } } },
        },
      },
    }), prisma.tournamentParticipant.findMany({
      where: { status: { not: "WITHDRAWN" } },
      orderBy: { joinedAt: "desc" },
      take: 5000,
      include: {
        member: { select: { id: true, fullName: true, phoneNumber: true } },
        tournament: { select: { id: true, name: true, startsAt: true, status: true } },
        awards: { include: { prize: { select: { name: true, place: true } } } },
        matchesAsA: { where: { phase: "FINAL" }, select: { winnerId: true } },
        matchesAsB: { where: { phase: "FINAL" }, select: { winnerId: true } },
      },
    }), prisma.game.findMany({ where: { status: "COMPLETED", players: { some: { memberId: null } } }, orderBy: { startedAt: "desc" }, take: 5000, select: { id: true, startedAt: true, endedAt: true, isChallenge: true, challengeWinnerMemberId: true, table: { select: { name: true } }, players: { select: { id: true, name: true, memberId: true } } } }), prisma.auditLog.findMany({ where: { entityType: "PlayerDirectoryEntry", action: "PLAYER_DIRECTORY_HIDDEN" }, select: { entityId: true } })]);
    type PlayerDirectoryRecord = {
      id: string; loyaltyMemberId: string | null; fullName: string; phoneNumber: string; photoUrl: string | null; createdAt: Date; pointsBalance: number;
      billiardGames: typeof members[number]["billiardGames"];
      tournamentParticipants: { id: string; tournamentId: string; status: string; tournament: { id: string; name: string; startsAt: Date; status: string } }[];
      titles: { tournamentId: string; tournamentName: string; title: string; place: number; awardedAt: Date }[];
    };
    const directory = new Map<string, PlayerDirectoryRecord>();
    const memberKeyByPhone = new Map<string, string>();
    const normalize = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().replace(/\s+/g, " ").toLocaleLowerCase();
    for (const member of members) {
      directory.set(`member:${member.id}`, { id: member.id, loyaltyMemberId: member.id, fullName: member.fullName, phoneNumber: member.phoneNumber, photoUrl: null, createdAt: member.createdAt, pointsBalance: 0, billiardGames: member.billiardGames, tournamentParticipants: [], titles: [] });
      memberKeyByPhone.set(member.phoneNumber.replace(/\D/g, ""), member.id);
    }
    for (const participant of participants) {
      const normalizedPhone = participant.phoneNumber?.replace(/\D/g, "") ?? "";
      const linkedMemberId = participant.memberId ?? (normalizedPhone ? memberKeyByPhone.get(normalizedPhone) ?? null : null);
      const key = linkedMemberId ? `member:${linkedMemberId}` : normalizedPhone ? `phone:${normalizedPhone}` : `name:${normalize(participant.displayName)}`;
      let player = directory.get(key);
      if (!player) {
        player = { id: linkedMemberId ?? `tournament:${key}`, loyaltyMemberId: linkedMemberId, fullName: participant.member?.fullName ?? participant.displayName, phoneNumber: participant.member?.phoneNumber ?? participant.phoneNumber ?? "", photoUrl: participant.photoUrl, createdAt: participant.joinedAt, pointsBalance: 0, billiardGames: [], tournamentParticipants: [], titles: [] };
        directory.set(key, player);
      }
      if (!player.photoUrl && participant.photoUrl) player.photoUrl = participant.photoUrl;
      if (!player.tournamentParticipants.some((item) => item.id === participant.id)) player.tournamentParticipants.push({ id: participant.id, tournamentId: participant.tournament.id, status: participant.status, tournament: participant.tournament });
      const awards = participant.tournament.status === "COMPLETED" ? participant.awards.map((award) => ({ tournamentId: participant.tournament.id, tournamentName: participant.tournament.name, title: award.prize.name || (award.prize.place === 1 ? "Champion" : `Place ${award.prize.place}`), place: award.prize.place, awardedAt: award.awardedAt })) : [];
      const isChampion = participant.tournament.status === "COMPLETED" && [...participant.matchesAsA, ...participant.matchesAsB].some((match) => match.winnerId === participant.id);
      if (isChampion && !awards.some((award) => award.place === 1)) awards.push({ tournamentId: participant.tournament.id, tournamentName: participant.tournament.name, title: "Champion", place: 1, awardedAt: participant.tournament.startsAt });
      for (const award of awards) if (!player.titles.some((title) => title.tournamentId === award.tournamentId && title.place === award.place)) player.titles.push(award);
    }
    for (const game of unlinkedGames) for (const billiardPlayer of game.players.filter((player) => !player.memberId)) {
      const key = `name:${normalize(billiardPlayer.name)}`;
      let player = directory.get(key);
      if (!player) {
        player = { id: `player:${key}`, loyaltyMemberId: null, fullName: billiardPlayer.name, phoneNumber: "", photoUrl: null, createdAt: game.startedAt, pointsBalance: 0, billiardGames: [], tournamentParticipants: [], titles: [] };
        directory.set(key, player);
      }
      if (!player.billiardGames.some((link) => link.game.id === game.id)) player.billiardGames.push({ id: billiardPlayer.id, name: billiardPlayer.name, memberId: null, gameId: game.id, game });
    }
    const hiddenKeys = new Set(hiddenEntries.map((entry) => entry.entityId));
    response.json([...directory.entries()].filter(([key]) => !hiddenKeys.has(key)).map(([, player]) => {
      const games = player.billiardGames.filter((link, index, all) => all.findIndex((item) => item.game.id === link.game.id) === index);
      const challengeWins = games.filter((link) => link.game.challengeWinnerMemberId === player.loyaltyMemberId).length;
      return { ...player, playerPoints: Math.round((games.length * 0.25 + challengeWins * 0.75 + player.titles.filter((title) => title.place === 1).length * 5) * 100) / 100, gamesPlayed: games.length, challengesWon: challengeWins, billiardGames: games };
    }).sort((a, b) => b.playerPoints - a.playerPoints || a.fullName.localeCompare(b.fullName, "fr")));
  } catch (error) { next(error); }
});

app.delete("/api/players/:id", async (request, response, next) => {
  if (response.locals.user?.role !== "ADMIN") return response.status(403).json({ error: "Administrator role required" });
  const id = request.params.id;
  const identityKey = id.startsWith("tournament:") || id.startsWith("player:") ? id.slice(id.indexOf(":") + 1) : `member:${id}`;
  if (!identityKey || identityKey.length > 255) return response.status(400).json({ error: "Invalid player profile" });
  try {
    await prisma.$transaction(async (tx) => {
      const existing = await tx.auditLog.findFirst({ where: { entityType: "PlayerDirectoryEntry", entityId: identityKey, action: "PLAYER_DIRECTORY_HIDDEN" }, select: { id: true } });
      if (!existing) await recordAudit(tx, response.locals.user.id, "PLAYER_DIRECTORY_HIDDEN", "PlayerDirectoryEntry", identityKey, { removedFromDirectory: true, historyPreserved: true });
    });
    response.status(204).end();
  } catch (error) { next(error); }
});

app.post("/api/loyalty/members", async (request, response, next) => {
  const parsed = loyaltyMemberSchema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ error: "Provide a member name and valid phone number", details: parsed.error.flatten() });
  try {
    const member = await prisma.$transaction(async (tx) => {
      const created = await tx.loyaltyMember.create({ data: { fullName: parsed.data.fullName, phoneNumber: normalizePhone(parsed.data.phoneNumber) } });
      await recordAudit(tx, response.locals.user.id, "LOYALTY_MEMBER_CREATED", "LoyaltyMember", created.id, { fullName: created.fullName, phoneNumber: created.phoneNumber });
      return created;
    });
    response.status(201).json({ ...member, pointsBalance: 0, rewardsAvailable: 0, rewardsObtained: 0 });
  } catch (error) { if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return response.status(409).json({ error: "This phone number already has a loyalty account" }); next(error); }
});

app.patch("/api/loyalty/members/:id", async (request, response, next) => {
  if (response.locals.user?.role !== "ADMIN") return response.status(403).json({ error: "Administrator role required" });
  const parsed = loyaltyMemberSchema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ error: "Provide a member name and valid phone number", details: parsed.error.flatten() });
  try {
    const updated = await prisma.$transaction(async (tx) => {
      const before = await tx.loyaltyMember.findUnique({ where: { id: request.params.id } });
      if (!before || before.status !== "ACTIVE") throw new RouteError(404, "Active member not found");
      const member = await tx.loyaltyMember.update({ where: { id: before.id }, data: { fullName: parsed.data.fullName, phoneNumber: normalizePhone(parsed.data.phoneNumber) } });
      await recordAudit(tx, response.locals.user.id, "LOYALTY_MEMBER_UPDATED", "LoyaltyMember", member.id, { before: { fullName: before.fullName, phoneNumber: before.phoneNumber }, after: { fullName: member.fullName, phoneNumber: member.phoneNumber } });
      return member;
    });
    response.json(updated);
  } catch (error) {
    if (error instanceof RouteError) return response.status(error.status).json({ error: error.message });
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return response.status(409).json({ error: "This phone number already has a loyalty account" });
    next(error);
  }
});

app.delete("/api/loyalty/members/:id", async (request, response, next) => {
  if (response.locals.user?.role !== "ADMIN") return response.status(403).json({ error: "Administrator role required" });
  try {
    await prisma.$transaction(async (tx) => {
      const member = await tx.loyaltyMember.findUnique({ where: { id: request.params.id } });
      if (!member) throw new RouteError(404, "Member not found");
      if (member.status === "ACTIVE") {
        await tx.loyaltyMember.update({ where: { id: member.id }, data: { status: "INACTIVE" } });
        await recordAudit(tx, response.locals.user.id, "LOYALTY_MEMBER_DEACTIVATED", "LoyaltyMember", member.id, { fullName: member.fullName, phoneNumber: member.phoneNumber });
      }
    });
    response.status(204).end();
  } catch (error) { if (error instanceof RouteError) return response.status(error.status).json({ error: error.message }); next(error); }
});

app.get("/api/loyalty/members/:id", async (request, response, next) => {
  try {
    const member = await prisma.loyaltyMember.findUnique({
      where: { id: request.params.id },
      include: {
        transactions: {
          orderBy: { createdAt: "desc" }, take: 500,
          include: { createdBy: { select: { displayName: true } }, tokenSale: { include: { game: { include: { table: true } } } }, sourceGame: { include: { table: true } } },
        },
        redemptions: {
          orderBy: { createdAt: "desc" },
          include: { reward: true, game: { include: { table: true } }, createdBy: { select: { displayName: true } } },
        },
        tokenSales: { orderBy: { soldAt: "desc" }, take: 200, include: { game: { include: { table: true } } } },
      },
    });
    if (!member) return response.status(404).json({ error: "Member not found" });
    const [balance, rewardsObtained, activeReward] = await Promise.all([pointsBalance(prisma as unknown as Prisma.TransactionClient, member.id), prisma.rewardRedemption.count({ where: { memberId: member.id } }), prisma.loyaltyReward.findFirst({ where: { isActive: true }, orderBy: { createdAt: "asc" } })]);
    response.json({ ...member, pointsBalance: balance, rewardsAvailable: activeReward ? availableRewards(balance, activeReward.requiredPoints).count : 0, rewardsObtained });
  } catch (error) { next(error); }
});

app.post("/api/loyalty/members/:id/adjustments", async (request, response, next) => {
  if (response.locals.user?.role !== "ADMIN") return response.status(403).json({ error: "Administrator role required" });
  const parsed = z.object({ points: z.number().int().min(-100000).max(100000).refine((value) => value !== 0), reason: z.string().trim().min(5).max(500) }).safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ error: "A non-zero point amount and reason are required" });
  try {
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM LoyaltyMember WHERE id = ${request.params.id} FOR UPDATE`;
      const member = await tx.loyaltyMember.findUnique({ where: { id: request.params.id } });
      if (!member || member.status !== "ACTIVE") throw new RouteError(404, "Active member not found");
      const balance = await pointsBalance(tx, member.id);
      if (balance + parsed.data.points < 0) throw new RouteError(409, "Adjustment cannot make the points balance negative");
      const entry = await tx.loyaltyTransaction.create({ data: { memberId: member.id, type: "ADJUSTMENT", points: parsed.data.points, reason: parsed.data.reason, createdById: response.locals.user.id } });
      await recordAudit(tx, response.locals.user.id, "LOYALTY_POINTS_ADJUSTED", "LoyaltyMember", member.id, { points: entry.points, reason: entry.reason, resultingBalance: balance + entry.points });
      return { entry, pointsBalance: balance + entry.points };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    response.status(201).json(result);
  } catch (error) { if (error instanceof RouteError) return response.status(error.status).json({ error: error.message }); next(error); }
});

app.post("/api/loyalty/redeem", async (request, response, next) => {
  const parsed = z.object({ idempotencyKey: z.string().uuid(), memberId: z.string().min(1), rewardId: z.string().min(1), gameId: z.string().min(1) }).safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ error: "Invalid reward redemption" });
  try {
    const result = await prisma.$transaction(async (tx) => {
      const repeated = await tx.rewardRedemption.findUnique({ where: { idempotencyKey: parsed.data.idempotencyKey }, include: { complimentaryTokens: true } });
      if (repeated) return { status: "REDEEMED", redemption: repeated };
      await tx.$queryRaw`SELECT id FROM LoyaltyMember WHERE id = ${parsed.data.memberId} FOR UPDATE`;
      const [member, reward, game] = await Promise.all([
        tx.loyaltyMember.findUnique({ where: { id: parsed.data.memberId } }),
        tx.loyaltyReward.findUnique({ where: { id: parsed.data.rewardId } }),
        tx.game.findUnique({ where: { id: parsed.data.gameId }, include: { table: true } }),
      ]);
      if (!member || member.status !== "ACTIVE") throw new RouteError(404, "Active member not found");
      if (!reward?.isActive) throw new RouteError(404, "Reward is not available");
      if (!game || game.status !== "ACTIVE") throw new RouteError(409, "Rewards can only be used during an active game");
      if (game.table.kind === TableKind.SNOOKER) throw new RouteError(400, "Loyalty rewards are available only on English pool tables");
      const balance = await pointsBalance(tx, member.id);
      let newBalance: number;
      try { newBalance = redeemPoints(balance, reward.requiredPoints); } catch { throw new RouteError(409, "Not enough points for this reward"); }
      const transaction = await tx.transaction.create({ data: { gameId: game.id, kind: "COMPLIMENTARY_TOKENS", quantity: reward.rewardTokens, amountMinor: 0 } });
      const redemption = await tx.rewardRedemption.create({ data: { idempotencyKey: parsed.data.idempotencyKey, memberId: member.id, rewardId: reward.id, gameId: game.id, tableId: game.tableId, pointsUsed: reward.requiredPoints, freeTokensGranted: reward.rewardTokens, createdById: response.locals.user.id } });
      const grant = await tx.complimentaryTokens.create({ data: { gameId: game.id, quantity: reward.rewardTokens, transactionId: transaction.id, redemptionId: redemption.id } });
      const ledgerEntry = await tx.loyaltyTransaction.create({ data: { memberId: member.id, type: "REDEEM", points: -reward.requiredPoints, rewardRedemptionId: redemption.id, createdById: response.locals.user.id } });
      await tx.gameLoyaltyMember.upsert({ where: { gameId_memberId: { gameId: game.id, memberId: member.id } }, update: {}, create: { gameId: game.id, memberId: member.id } });
      await recordAudit(tx, response.locals.user.id, "LOYALTY_REWARD_REDEEMED", "RewardRedemption", redemption.id, { memberId: member.id, gameId: game.id, tableId: game.tableId, points: reward.requiredPoints, tokens: reward.rewardTokens });
      return { status: "REDEEMED", redemption: { ...redemption, complimentaryTokens: grant, pointsTransaction: ledgerEntry }, pointsBalance: newBalance };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    response.status(201).json(result);
  } catch (error) {
    if (error instanceof RouteError) return response.status(error.status).json({ error: error.message });
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const repeated = await prisma.rewardRedemption.findUnique({ where: { idempotencyKey: parsed.data.idempotencyKey }, include: { complimentaryTokens: true } }).catch(() => null);
      if (repeated) return response.json({ status: "REDEEMED", redemption: repeated, pointsBalance: await pointsBalance(prisma as unknown as Prisma.TransactionClient, repeated.memberId) });
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError && ["P2002", "P2034"].includes(error.code)) return response.status(409).json({ error: "Concurrent redemption or repeated request; refresh the member balance" });
    next(error);
  }
});

app.get("/api/health", async (_request, response) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    response.json({ status: "ok", database: "connected" });
  } catch {
    response.status(503).json({ status: "degraded", database: "disconnected" });
  }
});

app.get("/api/tables", async (_request, response, next) => {
  try {
    const tables = await prisma.billiardTable.findMany({
      where: { active: true }, orderBy: { number: "asc" },
      include: {
        games: {
          where: { status: "ACTIVE" }, take: 1,
          include: {
            players: true,
            tokenSales: { where: { reversedAt: null } },
            complimentaryTokens: true,
            loyaltyMembers: { include: { member: { include: { transactions: { select: { points: true } } } } } },
          },
        },
      },
    });
    response.json(tables.map(({ games, ...table }) => ({ ...table, activeGame: games[0] ? attachLoyaltyBalances(games[0]) : null })));
  } catch (error) { next(error); }
});

app.patch("/api/tables/:id", async (request, response, next) => {
  if (response.locals.user?.role !== "ADMIN") return response.status(403).json({ error: "Administrator role required" });
  const parsed = tablePatchSchema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ error: "Invalid table name", details: parsed.error.flatten() });
  try {
    const table = await prisma.$transaction(async (tx) => {
      const before = await tx.billiardTable.findUnique({ where: { id: request.params.id } });
      if (!before) throw new RouteError(404, "Table not found");
      const updated = await tx.billiardTable.update({ where: { id: before.id }, data: { name: parsed.data.name } });
      await recordAudit(tx, response.locals.user.id, "TABLE_RENAMED", "BilliardTable", updated.id, { previousName: before.name, name: updated.name });
      return updated;
    });
    response.json(table);
  } catch (error) {
    if (error instanceof RouteError) return response.status(error.status).json({ error: error.message });
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") return response.status(404).json({ error: "Table not found" });
    next(error);
  }
});

app.get("/api/settings", async (_request, response, next) => {
  try {
    const [settings, tables] = await Promise.all([
      prisma.settings.upsert({ where: { id: "default" }, update: {}, create: { id: "default" } }),
      prisma.billiardTable.findMany({ orderBy: { number: "asc" } }),
    ]);
    response.json({ ...settings, tables });
  } catch (error) { next(error); }
});

app.patch("/api/settings", async (request, response, next) => {
  if (response.locals.user?.role !== "ADMIN") return response.status(403).json({ error: "Administrator role required" });
  const parsed = settingsPatchSchema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ error: "Invalid settings", details: parsed.error.flatten() });
  if (parsed.data.timezone) {
    try { new Intl.DateTimeFormat("en", { timeZone: parsed.data.timezone }); }
    catch { return response.status(400).json({ error: "Unknown time zone" }); }
  }
  try {
    const settings = await prisma.$transaction(async (tx) => {
      const previous = await currentSettings(tx);
      const updated = await tx.settings.upsert({ where: { id: "default" }, update: parsed.data, create: { id: "default", ...parsed.data } });
      if (parsed.data.loyaltyPointsPerToken !== undefined && parsed.data.loyaltyPointsPerToken !== previous.loyaltyPointsPerToken) {
        await tx.loyaltyRuleVersion.create({ data: { effectiveAt: new Date(), pointsPerToken: parsed.data.loyaltyPointsPerToken, createdById: response.locals.user.id } });
      }
      await recordAudit(tx, response.locals.user.id, "SETTINGS_UPDATED", "Settings", updated.id, parsed.data as Prisma.InputJsonValue);
      return updated;
    });
    response.json(settings);
  } catch (error) { next(error); }
});

app.get("/api/games", async (request, response, next) => {
  try {
    const status = request.query.status;
    const where = status === "active" ? { status: "ACTIVE" as const } : status === "completed" ? { status: "COMPLETED" as const } : {};
    const games = await prisma.game.findMany({
      where, orderBy: { startedAt: "desc" }, take: 200,
      include: { table: true, players: true, tokenSales: { where: { reversedAt: null } }, complimentaryTokens: true, payments: true, loyaltyMembers: { include: { member: { include: { transactions: { select: { points: true } } } } } } },
    });
    response.json(games.map(attachLoyaltyBalances));
  } catch (error) { next(error); }
});

app.get("/api/pricing", async (_request, response, next) => {
  try {
    const settings = await prisma.settings.upsert({ where: { id: "default" }, update: {}, create: { id: "default" } });
    const now = new Date();
    const englishTokenUnitMinor = englishTokenPriceAt(now, settings);
    const currentSnookerMinor = snookerPriceAt(now, settings);
    response.json({
      currency: "MAD", timezone: settings.timezone, rateChangeAt: settings.rateChangeAt,
      englishTokenUnitMinor,
      englishDayUnitMinor: settings.englishDayPriceMinor,
      englishEveningUnitMinor: settings.englishEveningPriceMinor,
      snookerDayMinor: settings.snookerDayPriceMinor,
      snookerEveningMinor: settings.snookerEveningPriceMinor,
      currentSnookerMinor,
      loyaltyPointsPerToken: settings.loyaltyPointsPerToken,
    });
  } catch (error) { next(error); }
});

app.get("/api/reports/daily", async (request, response, next) => {
  try {
    const settings = await prisma.settings.upsert({ where: { id: "default" }, update: {}, create: { id: "default" } });
    const date = validDateKey(request.query.date) ? request.query.date : localDateKey(new Date(), settings.timezone);
    const start = localMidnight(date, settings.timezone);
    const end = localMidnight(nextDateKey(date), settings.timezone);
    const [tablesCount, activeGamesCount, transactions, games] = await Promise.all([
      prisma.billiardTable.count({ where: { active: true } }),
      prisma.game.count({ where: { status: "ACTIVE" } }),
      prisma.transaction.findMany({ where: { occurredAt: { gte: start, lt: end } }, include: { game: { include: { table: true } }, tokenSale: true } }),
      prisma.game.findMany({ where: { startedAt: { gte: start, lt: end } }, select: { status: true, table: { select: { kind: true, number: true, name: true } } } }),
    ]);
    const activeTransactions = transactions.filter((item) => item.kind !== "TOKEN_SALE" || !item.tokenSale?.reversedAt);
    const payments = activeTransactions.filter((item) => item.kind === "PAYMENT");
    response.json({
      date, tablesCount, activeGamesCount,
      tokensSold: activeTransactions.filter((item) => item.kind === "TOKEN_SALE").reduce((sum, item) => sum + (item.quantity ?? 0), 0),
      complimentaryTokens: activeTransactions.filter((item) => item.kind === "COMPLIMENTARY_TOKENS").reduce((sum, item) => sum + (item.quantity ?? 0), 0),
      cashReceivedMinor: payments.reduce((sum, item) => sum + item.amountMinor, 0),
      englishRevenueMinor: payments.filter((item) => item.game.table.kind !== TableKind.SNOOKER).reduce((sum, item) => sum + item.amountMinor, 0),
      snookerRevenueMinor: payments.filter((item) => item.game.table.kind === TableKind.SNOOKER).reduce((sum, item) => sum + item.amountMinor, 0),
      englishGames: games.filter((game) => game.table.kind !== TableKind.SNOOKER).length,
      snookerGames: games.filter((game) => game.table.kind === TableKind.SNOOKER).length,
      revenueByTable: [...new Map(payments.map((item) => [item.game.tableId, { tableId: item.game.tableId, number: item.game.table.number, name: item.game.table.name, amountMinor: 0 }])).values()].map((table) => ({ ...table, amountMinor: payments.filter((item) => item.game.tableId === table.tableId).reduce((sum, item) => sum + item.amountMinor, 0) })),
    });
  } catch (error) { next(error); }
});

app.get("/api/reports/range", async (request, response, next) => {
  try {
    const settings = await prisma.settings.upsert({ where: { id: "default" }, update: {}, create: { id: "default" } });
    const today = localDateKey(new Date(), settings.timezone);
    const from = validDateKey(request.query.from) ? request.query.from : today;
    const to = validDateKey(request.query.to) ? request.query.to : today;
    const start = localMidnight(from, settings.timezone);
    const end = localMidnight(nextDateKey(to), settings.timezone);
    if (start >= end || end.getTime() - start.getTime() > 366 * 24 * 60 * 60 * 1000) return response.status(400).json({ error: "Invalid date range (maximum 366 days)" });
    const transactions = await prisma.transaction.findMany({ where: { occurredAt: { gte: start, lt: end } }, include: { game: { include: { table: true } }, tokenSale: true }, orderBy: { occurredAt: "asc" } });
    const buckets = new Map<string, { date: string; cashReceivedMinor: number; englishRevenueMinor: number; snookerRevenueMinor: number; tokensSold: number; complimentaryTokens: number }>();
    for (const item of transactions) {
      if (item.kind === "TOKEN_SALE" && item.tokenSale?.reversedAt) continue;
      const key = localDateKey(item.occurredAt, settings.timezone);
      const bucket = buckets.get(key) ?? { date: key, cashReceivedMinor: 0, englishRevenueMinor: 0, snookerRevenueMinor: 0, tokensSold: 0, complimentaryTokens: 0 };
      if (item.kind === "PAYMENT") {
        bucket.cashReceivedMinor += item.amountMinor;
        if (item.game.table.kind === TableKind.SNOOKER) bucket.snookerRevenueMinor += item.amountMinor;
        else bucket.englishRevenueMinor += item.amountMinor;
      } else if (item.kind === "TOKEN_SALE") bucket.tokensSold += item.quantity ?? 0;
      else if (item.kind === "COMPLIMENTARY_TOKENS") bucket.complimentaryTokens += item.quantity ?? 0;
      buckets.set(key, bucket);
    }
    const daily = [...buckets.values()];
    response.json({ from, to, daily, totals: daily.reduce((sum, item) => ({ cashReceivedMinor: sum.cashReceivedMinor + item.cashReceivedMinor, englishRevenueMinor: sum.englishRevenueMinor + item.englishRevenueMinor, snookerRevenueMinor: sum.snookerRevenueMinor + item.snookerRevenueMinor, tokensSold: sum.tokensSold + item.tokensSold, complimentaryTokens: sum.complimentaryTokens + item.complimentaryTokens }), { cashReceivedMinor: 0, englishRevenueMinor: 0, snookerRevenueMinor: 0, tokensSold: 0, complimentaryTokens: 0 }) });
  } catch (error) { next(error); }
});

app.get("/api/transactions", async (request, response, next) => {
  try {
    const settings = await prisma.settings.upsert({ where: { id: "default" }, update: {}, create: { id: "default" } });
    const today = localDateKey(new Date(), settings.timezone);
    const from = validDateKey(request.query.from) ? request.query.from : today;
    const to = validDateKey(request.query.to) ? request.query.to : today;
    const allowedKinds = ["TOKEN_SALE", "COMPLIMENTARY_TOKENS", "SNOOKER_GAME", "PAYMENT"] as const;
    const kind = typeof request.query.kind === "string" && allowedKinds.includes(request.query.kind as typeof allowedKinds[number]) ? request.query.kind as typeof allowedKinds[number] : undefined;
    const items = await prisma.transaction.findMany({ where: { occurredAt: { gte: localMidnight(from, settings.timezone), lt: localMidnight(nextDateKey(to), settings.timezone) }, ...(kind ? { kind } : {}) }, include: { game: { include: { table: true } }, tokenSale: true }, orderBy: { occurredAt: "desc" }, take: 500 });
    response.json(items.filter((item) => item.kind !== "TOKEN_SALE" || !item.tokenSale?.reversedAt));
  } catch (error) { next(error); }
});

app.post("/api/sync", async (request, response, next) => {
  const parsed = syncOperationSchema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ error: "Invalid offline operation", details: parsed.error.flatten() });
  const operation = parsed.data;
  try {
    const existing = await prisma.syncOperation.findUnique({ where: { id: operation.id } });
    if (existing) return response.json({ status: existing.status, error: existing.error });
    const result = await prisma.$transaction(async (tx) => {
      const repeated = await tx.syncOperation.findUnique({ where: { id: operation.id } });
      if (repeated) return { status: repeated.status, error: repeated.error };
      const conflict = async (message: string) => {
        await tx.syncOperation.create({ data: { id: operation.id, kind: operation.kind, status: "CONFLICT", request: operation as Prisma.InputJsonValue, error: message } });
        await recordAudit(tx, response.locals.user.id, "OFFLINE_SYNC_CONFLICT", "SyncOperation", operation.id, { kind: operation.kind, error: message });
        return { status: "CONFLICT" as const, error: message };
      };
      if (operation.kind === "TOURNAMENT_RESULT") {
        try {
          const match = await applyOfflineTournamentResult(tx, response.locals.user.id, operation.payload);
          await tx.syncOperation.create({ data: { id: operation.id, kind: operation.kind, status: "SYNCED", request: operation as Prisma.InputJsonValue, syncedAt: new Date() } });
          return { status: "SYNCED" as const, matchId: match.id };
        } catch (error) {
          return conflict(error instanceof Error ? error.message : "Tournament result could not be synchronized");
        }
      }
      const gameByRef = (gameRef: string) => tx.game.findFirst({ where: { OR: [{ id: gameRef }, { clientId: gameRef }] }, include: { table: true, players: true, tokenSales: { where: { reversedAt: null } }, complimentaryTokens: true, payments: true } });
      if (operation.kind === "START_GAME") {
        await tx.$queryRaw`SELECT id FROM \`BilliardTable\` WHERE id = ${operation.payload.tableId} FOR UPDATE`;
        const table = await tx.billiardTable.findUnique({ where: { id: operation.payload.tableId } });
        if (!table?.active) return conflict("The selected table is no longer available");
        if (await tx.game.findFirst({ where: { tableId: table.id, status: "ACTIVE" } })) return conflict("This table already has an active game on the server");
        const startedAt = new Date(operation.payload.startedAt);
        const settings = await currentSettings(tx);
        const expectedSnookerPrice = table.kind === TableKind.SNOOKER ? snookerPriceAt(startedAt, settings) : null;
        if (expectedSnookerPrice !== operation.payload.snookerPriceMinor) return conflict("The Snooker rate changed while this operation was offline");
        const memberIds = operation.payload.memberIds ?? [null, null];
        const selectedMemberIds = [...new Set(memberIds.filter((id): id is string => Boolean(id)))];
        if (operation.payload.isChallenge && (selectedMemberIds.length !== 2 || memberIds[0] === memberIds[1])) return conflict("A challenge requires two different registered player profiles");
        const linkedMembers = selectedMemberIds.length ? await tx.loyaltyMember.findMany({ where: { id: { in: selectedMemberIds }, status: "ACTIVE" } }) : [];
        if (linkedMembers.length !== selectedMemberIds.length) return conflict("One or more selected player profiles are unavailable");
        const memberById = new Map(linkedMembers.map(member => [member.id, member]));
        const game = await tx.game.create({ data: { clientId: operation.id, tableId: table.id, activeTableId: table.id, startedAt, snookerPriceMinor: expectedSnookerPrice, isChallenge: operation.payload.isChallenge ?? false, observations: operation.payload.observations || null, players: { create: operation.payload.players.map((name, index) => ({ name: (memberIds[index] && memberById.get(memberIds[index]!)?.fullName) || name, memberId: memberIds[index] || null })) }, ...(expectedSnookerPrice === null ? {} : { transactions: { create: { kind: "SNOOKER_GAME", unitPriceMinor: expectedSnookerPrice, amountMinor: expectedSnookerPrice, occurredAt: startedAt } } }) } });
        for (const memberId of selectedMemberIds) await tx.gameLoyaltyMember.create({ data: { gameId: game.id, memberId } });
        await tx.syncOperation.create({ data: { id: operation.id, kind: operation.kind, status: "SYNCED", request: operation as Prisma.InputJsonValue, syncedAt: new Date() } });
        await recordAudit(tx, response.locals.user.id, "OFFLINE_SYNC_APPLIED", "SyncOperation", operation.id, { kind: operation.kind, gameId: game.id, tableId: table.id });
        return { status: "SYNCED" as const, gameId: game.id };
      }
      const game = await gameByRef(operation.payload.gameRef);
      if (!game) return conflict("The game for this offline operation was not found");
      if (game.status !== "ACTIVE") return conflict("The game was already closed on the server");
      if (operation.kind === "REPLACE_PLAYERS") {
        const currentNames = game.players.map((player) => player.name);
        if (JSON.stringify(currentNames) !== JSON.stringify(operation.payload.expectedNames)) return conflict("The player list changed on the server; review it before replacing");
        const memberIds = operation.payload.memberIds ?? [null, null];
        const selectedMemberIds = [...new Set(memberIds.filter((id): id is string => Boolean(id)))];
        if (game.isChallenge && (selectedMemberIds.length !== 2 || memberIds[0] === memberIds[1])) return conflict("A challenge requires two different registered player profiles");
        const linkedMembers = selectedMemberIds.length ? await tx.loyaltyMember.findMany({ where: { id: { in: selectedMemberIds }, status: "ACTIVE" } }) : [];
        if (linkedMembers.length !== selectedMemberIds.length) return conflict("One or more selected player profiles are unavailable");
        const memberById = new Map(linkedMembers.map(member => [member.id, member]));
        await tx.player.deleteMany({ where: { gameId: game.id } });
        if (operation.payload.names.length) await tx.player.createMany({ data: operation.payload.names.map((name, index) => ({ gameId: game.id, name: (memberIds[index] && memberById.get(memberIds[index]!)?.fullName) || name, memberId: memberIds[index] || null })) });
        await tx.gameLoyaltyMember.deleteMany({ where: { gameId: game.id } });
        for (const memberId of selectedMemberIds) await tx.gameLoyaltyMember.create({ data: { gameId: game.id, memberId } });
      } else if (operation.kind === "TOKEN_SALE") {
        if (game.table.kind === TableKind.SNOOKER) return conflict("Token sales cannot be applied to Snooker");
        const occurredAt = new Date(operation.payload.occurredAt);
        const settings = await currentSettings(tx);
        const expectedUnitPriceMinor = englishTokenPriceAt(occurredAt, settings);
        const expectedTotalMinor = expectedUnitPriceMinor * operation.payload.quantity;
        if (expectedUnitPriceMinor !== operation.payload.unitPriceMinor || expectedTotalMinor !== operation.payload.totalMinor) return conflict("The saved token price does not match the current historical pricing rules");
        const member = operation.payload.memberPhone ? await tx.loyaltyMember.findUnique({ where: { phoneNumber: normalizePhone(operation.payload.memberPhone) } }) : null;
        if (operation.payload.memberPhone && (!member || member.status !== "ACTIVE")) return conflict("The loyalty member was not found or is inactive");
        const transaction = await tx.transaction.create({ data: { clientId: operation.id, gameId: game.id, kind: "TOKEN_SALE", quantity: operation.payload.quantity, unitPriceMinor: expectedUnitPriceMinor, amountMinor: expectedTotalMinor, occurredAt } });
        const sale = await tx.tokenSale.create({ data: { clientId: operation.id, gameId: game.id, quantity: operation.payload.quantity, unitPriceMinor: expectedUnitPriceMinor, totalMinor: expectedTotalMinor, soldAt: occurredAt, transactionId: transaction.id, loyaltyMemberId: member?.id ?? null } });
        if (member) {
          const settings = await currentSettings(tx);
          const pointsPerToken = await loyaltyPointsAt(tx, occurredAt, settings);
          await tx.loyaltyTransaction.create({ data: { memberId: member.id, type: "EARN", points: pointsForPurchasedTokens(sale.quantity, pointsPerToken, { tableKind: game.table.kind, paid: true }), tokenSaleId: sale.id, createdById: response.locals.user.id } });
          await tx.gameLoyaltyMember.upsert({ where: { gameId_memberId: { gameId: game.id, memberId: member.id } }, update: {}, create: { gameId: game.id, memberId: member.id } });
        }
      } else if (operation.kind === "COMPLIMENTARY_TOKENS") {
        if (game.table.kind === "SNOOKER") return conflict("Complimentary tokens cannot be applied to Snooker");
        const occurredAt = new Date(operation.payload.occurredAt);
        const transaction = await tx.transaction.create({ data: { clientId: operation.id, gameId: game.id, kind: "COMPLIMENTARY_TOKENS", quantity: operation.payload.quantity, amountMinor: 0, occurredAt } });
        await tx.complimentaryTokens.create({ data: { gameId: game.id, quantity: operation.payload.quantity, grantedAt: occurredAt, transactionId: transaction.id } });
      } else {
        const amountDue = calculateAmountDue(game.snookerPriceMinor, game.tokenSales);
        if (amountDue !== operation.payload.expectedAmountMinor) return conflict("The amount due changed while offline; review the current game before closing it");
        const playerMemberIds = game.players.map(player => player.memberId).filter((id): id is string => Boolean(id));
        if (game.isChallenge && (!operation.payload.winnerMemberId || !playerMemberIds.includes(operation.payload.winnerMemberId))) return conflict("Choose one of the two registered players as the challenge winner");
        if (!game.isChallenge && operation.payload.winnerMemberId) return conflict("A challenge winner can only be selected for a challenge game");
        const endedAt = new Date(operation.payload.endedAt);
        const transaction = await tx.transaction.create({ data: { clientId: operation.id, gameId: game.id, kind: "PAYMENT", amountMinor: amountDue, occurredAt: endedAt } });
        await tx.payment.create({ data: { gameId: game.id, amountMinor: amountDue, idempotencyKey: `game-close:${game.id}`, transactionId: transaction.id, paidAt: endedAt } });
        await tx.game.update({ where: { id: game.id }, data: { status: "COMPLETED", activeTableId: null, endedAt, challengeWinnerMemberId: operation.payload.winnerMemberId ?? null } });
        await awardGamePoints(tx, game.id, playerMemberIds, operation.payload.winnerMemberId, response.locals.user.id);
      }
      await tx.syncOperation.create({ data: { id: operation.id, kind: operation.kind, status: "SYNCED", request: operation as Prisma.InputJsonValue, syncedAt: new Date() } });
      await recordAudit(tx, response.locals.user.id, "OFFLINE_SYNC_APPLIED", "SyncOperation", operation.id, { kind: operation.kind, gameId: game.id });
      return { status: "SYNCED" as const };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    response.json(result);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const recorded = await prisma.syncOperation.findUnique({ where: { id: operation.id } }).catch(() => null);
      if (recorded) return response.json({ status: recorded.status, error: recorded.error });
      if (operation.kind === "START_GAME") {
        const message = "This table already has an active game on the server";
        const recordedConflict = await prisma.syncOperation.create({ data: { id: operation.id, kind: operation.kind, status: "CONFLICT", request: operation as Prisma.InputJsonValue, error: message } });
        await prisma.auditLog.create({ data: { actorUserId: response.locals.user.id, action: "OFFLINE_SYNC_CONFLICT", entityType: "SyncOperation", entityId: operation.id, details: { kind: operation.kind, error: message } } });
        return response.json({ status: recordedConflict.status, error: recordedConflict.error });
      }
    }
    next(error);
  }
});

app.post("/api/games", async (request, response, next) => {
  const parsed = startGameSchema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ error: "Invalid game details", details: parsed.error.flatten() });
  const input = parsed.data;
  try {
    const game = await prisma.$transaction(async (tx) => {
      const table = await tx.billiardTable.findUnique({ where: { id: input.tableId } });
      if (!table?.active) throw new RouteError(404, "Table not found or inactive");
      // Lock the table row so concurrent starts serialize before the active-game check.
      await tx.$queryRaw`SELECT id FROM \`BilliardTable\` WHERE id = ${input.tableId} FOR UPDATE`;
      const occupied = await tx.game.findFirst({ where: { tableId: input.tableId, status: "ACTIVE" } });
      if (occupied) throw new RouteError(409, "This table already has an active game");
      const memberIds = input.memberIds ?? [null, null];
      const selectedMemberIds = [...new Set(memberIds.filter((id): id is string => Boolean(id)))];
      if (input.isChallenge && (selectedMemberIds.length !== 2 || memberIds[0] === memberIds[1])) throw new RouteError(400, "A challenge requires two different registered player profiles");
      const linkedMembers = selectedMemberIds.length ? await tx.loyaltyMember.findMany({ where: { id: { in: selectedMemberIds }, status: "ACTIVE" } }) : [];
      if (linkedMembers.length !== selectedMemberIds.length) throw new RouteError(400, "One or more selected player profiles are unavailable");
      const memberById = new Map(linkedMembers.map(member => [member.id, member]));
      const settings = await currentSettings(tx);
      const startedAt = new Date();
      const snookerPriceMinor = table.kind === TableKind.SNOOKER ? snookerPriceAt(startedAt, settings) : null;
      const created = await tx.game.create({
        data: {
          tableId: input.tableId,
          activeTableId: input.tableId,
          startedAt,
          snookerPriceMinor,
          isChallenge: input.isChallenge ?? false,
          observations: input.observations || null,
          players: { create: input.players.map((name, index) => ({ name: (memberIds[index] && memberById.get(memberIds[index]!)?.fullName) || name, memberId: memberIds[index] || null })) },
          ...(snookerPriceMinor === null ? {} : { transactions: { create: { kind: "SNOOKER_GAME", unitPriceMinor: snookerPriceMinor, amountMinor: snookerPriceMinor, occurredAt: startedAt } } }),
        },
        include: { table: true, players: true },
      });
      for (const memberId of selectedMemberIds) await tx.gameLoyaltyMember.create({ data: { gameId: created.id, memberId } });
      await recordAudit(tx, response.locals.user.id, "GAME_STARTED", "Game", created.id, { tableId: input.tableId, playerCount: input.players.length, memberIds: selectedMemberIds, isChallenge: created.isChallenge });
      return created;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    response.status(201).json(game);
  } catch (error) {
    if (error instanceof RouteError) return response.status(error.status).json({ error: error.message });
    if (error instanceof Prisma.PrismaClientKnownRequestError && ["P2034", "P2002"].includes(error.code)) return response.status(409).json({ error: "This table already has an active game; refresh and try again" });
    next(error);
  }
});

app.put("/api/games/:id/players", async (request, response, next) => {
  const parsed = replacePlayersSchema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ error: "Invalid players", details: parsed.error.flatten() });
  try {
    const updated = await prisma.$transaction(async (tx) => {
      const game = await tx.game.findUnique({ where: { id: request.params.id } });
      if (!game) throw new RouteError(404, "Game not found");
      if (game.status !== "ACTIVE") throw new RouteError(409, "Completed games cannot be edited");
      const memberIds = parsed.data.memberIds ?? [null, null];
      const selectedMemberIds = [...new Set(memberIds.filter((id): id is string => Boolean(id)))];
      if (game.isChallenge && (selectedMemberIds.length !== 2 || memberIds[0] === memberIds[1])) throw new RouteError(400, "A challenge requires two different registered player profiles");
      const linkedMembers = selectedMemberIds.length ? await tx.loyaltyMember.findMany({ where: { id: { in: selectedMemberIds }, status: "ACTIVE" } }) : [];
      if (linkedMembers.length !== selectedMemberIds.length) throw new RouteError(400, "One or more selected player profiles are unavailable");
      const memberById = new Map(linkedMembers.map(member => [member.id, member]));
      await tx.player.deleteMany({ where: { gameId: game.id } });
      for (const [index, name] of parsed.data.players.entries()) await tx.player.create({ data: { gameId: game.id, name: (memberIds[index] && memberById.get(memberIds[index]!)?.fullName) || name, memberId: memberIds[index] || null } });
      await tx.gameLoyaltyMember.deleteMany({ where: { gameId: game.id } });
      for (const memberId of selectedMemberIds) await tx.gameLoyaltyMember.create({ data: { gameId: game.id, memberId } });
      const result = await tx.game.findUnique({ where: { id: game.id }, include: { table: true, players: true } });
      if (!result) throw new RouteError(404, "Game not found");
      await recordAudit(tx, response.locals.user.id, "PLAYERS_UPDATED", "Game", game.id, { playerCount: parsed.data.players.length });
      return result;
    });
    response.json(updated);
  } catch (error) {
    if (error instanceof RouteError) return response.status(error.status).json({ error: error.message });
    next(error);
  }
});

app.post("/api/games/:id/token-sales", async (request, response, next) => {
  const parsed = tokenSaleSchema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ error: "Quantity must be a positive integer", details: parsed.error.flatten() });
  try {
    const sale = await prisma.$transaction(async (tx) => {
      const repeated = await tx.tokenSale.findUnique({ where: { clientId: parsed.data.idempotencyKey } });
      if (repeated) return repeated;
      const game = await tx.game.findUnique({ where: { id: request.params.id }, include: { table: true } });
      if (!game) throw new RouteError(404, "Game not found");
      if (game.status !== "ACTIVE") throw new RouteError(409, "Tokens can only be sold during an active game");
      if (game.table.kind === TableKind.SNOOKER) throw new RouteError(400, "Token sales are only available for English pool tables");
      const settings = await currentSettings(tx);
      const soldAt = new Date();
      const unitPriceMinor = englishTokenPriceAt(soldAt, settings);
      if (parsed.data.expectedUnitPriceMinor !== undefined && parsed.data.expectedUnitPriceMinor !== unitPriceMinor) throw new RouteError(409, "Token price changed; review the updated quote", unitPriceMinor);
      const totalMinor = unitPriceMinor * parsed.data.quantity;
      const member = parsed.data.memberPhone ? await tx.loyaltyMember.findUnique({ where: { phoneNumber: normalizePhone(parsed.data.memberPhone) } }) : null;
      if (parsed.data.memberPhone && (!member || member.status !== "ACTIVE")) throw new RouteError(404, "The loyalty member was not found or is inactive");
      const transaction = await tx.transaction.create({ data: { clientId: parsed.data.idempotencyKey, gameId: game.id, kind: "TOKEN_SALE", quantity: parsed.data.quantity, unitPriceMinor, amountMinor: totalMinor, occurredAt: soldAt } });
      const sale = await tx.tokenSale.create({ data: { clientId: parsed.data.idempotencyKey, gameId: game.id, quantity: parsed.data.quantity, unitPriceMinor, totalMinor, soldAt, transactionId: transaction.id, loyaltyMemberId: member?.id ?? null } });
      if (member) {
        const pointsPerToken = await loyaltyPointsAt(tx, soldAt, settings);
        await tx.loyaltyTransaction.create({ data: { memberId: member.id, type: "EARN", points: pointsForPurchasedTokens(sale.quantity, pointsPerToken, { tableKind: game.table.kind, paid: true }), tokenSaleId: sale.id, createdById: response.locals.user.id } });
        await tx.gameLoyaltyMember.upsert({ where: { gameId_memberId: { gameId: game.id, memberId: member.id } }, update: {}, create: { gameId: game.id, memberId: member.id } });
      }
      await recordAudit(tx, response.locals.user.id, "TOKEN_SALE", "TokenSale", sale.id, { gameId: game.id, quantity: sale.quantity, unitPriceMinor, totalMinor });
      return sale;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    response.status(201).json(sale);
  } catch (error) {
    if (error instanceof RouteError) return response.status(error.status).json({ error: error.message, currentUnitPriceMinor: error.currentUnitPriceMinor });
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const repeated = await prisma.tokenSale.findUnique({ where: { clientId: parsed.data.idempotencyKey } }).catch(() => null);
      if (repeated) return response.json(repeated);
    }
    next(error);
  }
});

app.post("/api/token-sales/:id/reverse", async (request, response, next) => {
  if (response.locals.user?.role !== "ADMIN") return response.status(403).json({ error: "Administrator role required" });
  const parsed = z.object({ reason: z.string().trim().min(5).max(500) }).safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ error: "A reason for reversing the sale is required" });
  try {
    const sale = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM TokenSale WHERE id = ${request.params.id} FOR UPDATE`;
      const current = await tx.tokenSale.findUnique({ where: { id: request.params.id }, include: { loyaltyTransaction: true, game: true } });
      if (!current) throw new RouteError(404, "Token sale not found");
      if (current.reversedAt) throw new RouteError(409, "Token sale was already reversed");
      const reversedAt = new Date();
      const updated = await tx.tokenSale.update({ where: { id: current.id }, data: { reversedAt, reversalReason: parsed.data.reason, reversedById: response.locals.user.id } });
      if (current.loyaltyTransaction) {
        await tx.loyaltyTransaction.create({ data: { memberId: current.loyaltyTransaction.memberId, type: "REVERSAL", points: reversalPoints(current.loyaltyTransaction.points, false), reversalOfId: current.loyaltyTransaction.id, reason: parsed.data.reason, createdById: response.locals.user.id } });
      }
      await recordAudit(tx, response.locals.user.id, "TOKEN_SALE_REVERSED", "TokenSale", current.id, { quantity: current.quantity, pointsReversed: current.loyaltyTransaction?.points ?? 0, reason: parsed.data.reason });
      return updated;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    response.json(sale);
  } catch (error) { if (error instanceof RouteError) return response.status(error.status).json({ error: error.message }); next(error); }
});

app.post("/api/games/:id/complimentary-tokens", async (request, response, next) => {
  const parsed = quantitySchema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ error: "Quantity must be a positive integer", details: parsed.error.flatten() });
  try {
    const grant = await prisma.$transaction(async (tx) => {
      const game = await tx.game.findUnique({ where: { id: request.params.id }, include: { table: true } });
      if (!game) throw new RouteError(404, "Game not found");
      if (game.status !== "ACTIVE") throw new RouteError(409, "Complimentary tokens can only be added during an active game");
      if (game.table.kind === TableKind.SNOOKER) throw new RouteError(400, "Complimentary tokens are not used for Snooker");
      const transaction = await tx.transaction.create({ data: { gameId: game.id, kind: "COMPLIMENTARY_TOKENS", quantity: parsed.data.quantity, amountMinor: 0 } });
      const grant = await tx.complimentaryTokens.create({ data: { gameId: game.id, quantity: parsed.data.quantity, transactionId: transaction.id } });
      await recordAudit(tx, response.locals.user.id, "TOKENS_GIFTED", "ComplimentaryTokens", grant.id, { gameId: game.id, quantity: grant.quantity });
      return grant;
    });
    response.status(201).json(grant);
  } catch (error) {
    if (error instanceof RouteError) return response.status(error.status).json({ error: error.message });
    next(error);
  }
});

app.post("/api/games/:id/finish", async (request, response, next) => {
  const parsed = z.object({ endedAt: z.string().datetime().optional(), winnerMemberId: z.string().min(1).optional() }).safeParse(request.body ?? {});
  if (!parsed.success) return response.status(400).json({ error: "Invalid end time" });
  try {
    const game = await prisma.$transaction(async (tx) => {
      const current = await tx.game.findUnique({ where: { id: request.params.id }, include: { tokenSales: { where: { reversedAt: null } }, players: true } });
      if (!current) throw new RouteError(404, "Game not found");
      const idempotencyKey = `game-close:${current.id}`;
      const existingPayment = await tx.payment.findUnique({ where: { idempotencyKey } });
      if (current.status === "COMPLETED") {
        if (existingPayment) return tx.game.findUnique({ where: { id: current.id }, include: { table: true, players: true, tokenSales: { where: { reversedAt: null } }, complimentaryTokens: true, payments: true } });
        throw new RouteError(409, "Game is already completed");
      }
      const playerMemberIds = current.players.map(player => player.memberId).filter((id): id is string => Boolean(id));
      if (current.isChallenge && (!parsed.data.winnerMemberId || !playerMemberIds.includes(parsed.data.winnerMemberId))) throw new RouteError(400, "Choose one of the two registered players as the challenge winner");
      if (!current.isChallenge && parsed.data.winnerMemberId) throw new RouteError(400, "A challenge winner can only be selected for a challenge game");
      const totalDue = calculateAmountDue(current.snookerPriceMinor, current.tokenSales);
      const paymentTransaction = await tx.transaction.create({ data: { gameId: current.id, kind: "PAYMENT", amountMinor: totalDue } });
      await tx.payment.create({ data: { gameId: current.id, amountMinor: totalDue, idempotencyKey, transactionId: paymentTransaction.id } });
      const updated = await tx.game.update({
        where: { id: current.id },
        data: { status: "COMPLETED", activeTableId: null, endedAt: parsed.data.endedAt ? new Date(parsed.data.endedAt) : new Date(), challengeWinnerMemberId: parsed.data.winnerMemberId ?? null },
        include: { table: true, players: true, tokenSales: { where: { reversedAt: null } }, complimentaryTokens: true, payments: true },
      });
      await awardGamePoints(tx, current.id, playerMemberIds, parsed.data.winnerMemberId, response.locals.user.id);
      await recordAudit(tx, response.locals.user.id, "GAME_CLOSED", "Game", current.id, { amountMinor: totalDue, paymentId: paymentTransaction.id });
      return updated;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    response.json(game);
  } catch (error) {
    if (error instanceof RouteError) return response.status(error.status).json({ error: error.message });
    if (error instanceof Prisma.PrismaClientKnownRequestError && ["P2034", "P2002"].includes(error.code)) {
      const existingPayment = await prisma.payment.findUnique({ where: { idempotencyKey: `game-close:${request.params.id}` } }).catch(() => null);
      if (existingPayment) {
        const alreadyClosed = await prisma.game.findUnique({ where: { id: request.params.id }, include: { table: true, players: true, tokenSales: { where: { reversedAt: null } }, complimentaryTokens: true, payments: true } });
        if (alreadyClosed) return response.json(alreadyClosed);
      }
      return response.status(409).json({ error: "Concurrent game closure; refresh and try again" });
    }
    next(error);
  }
});

if (process.env.NODE_ENV === "production") {
  const webDist = resolve(dirname(fileURLToPath(import.meta.url)), "../../web/dist");
  app.use(express.static(webDist));
  app.use((request, response, next) => {
    if (request.method === "GET" && !request.path.startsWith("/api/")) {
      response.sendFile(resolve(webDist, "index.html"), (error) => { if (error) next(error); });
      return;
    }
    next();
  });
}

app.use((error: unknown, request: express.Request, response: express.Response, _next: express.NextFunction) => {
  console.error(`[API] ${request.method} ${request.originalUrl}`, error);
  const message = process.env.NODE_ENV === "production"
    ? "Internal server error"
    : error instanceof Error ? error.message : "Unknown server error";
  response.status(500).json({ error: message });
});

class RouteError extends Error {
  constructor(public readonly status: number, message: string, public readonly currentUnitPriceMinor?: number) { super(message); }
}

export { app };
