import { Router } from "express";
import { randomBytes, randomUUID } from "node:crypto";
import { Prisma } from "../generated/client-v4/index.js";
import { prisma } from "./prisma.js";
import { distributeGroups, doubleElimination, earlyRoundRobinOpponentCount, pairPlayersInFirstRound, protectedEarlyRoundPositions, rankStandings, roundRobinSchedule, separatePlayersInFirstRound, shuffleParticipants, shuffleParticipantsAvoidingFirstTwoRounds, singleElimination, validateSetScore } from "./tournaments.js";

type User = { id: string; role: "ADMIN" | "EMPLOYEE" };
const router = Router();
export const publicMatchScoreRouter = Router();
const tournamentInclude = {
  participants: { where: { status: { not: "WITHDRAWN" as const } }, include: { member: { select: { id: true, fullName: true, phoneNumber: true } }, payments: true }, orderBy: { joinedAt: "asc" as const } },
  groups: { include: { members: { include: { participant: true } } } },
  matches: { include: { table: true, scores: true }, orderBy: [{ round: "asc" as const }, { matchNumber: "asc" as const }] },
  prizesList: { include: { awards: { include: { participant: true } } }, orderBy: { place: "asc" as const } },
};
const formats = ["SINGLE_ELIMINATION", "DOUBLE_ELIMINATION", "ROUND_ROBIN", "GROUPS_KNOCKOUT", "LEAGUE"] as const;
function makeEarlyRoundsDraw(players: { id: string; displayName: string }[], format: string): string[] {
  const pairingFormat = format === "ROUND_ROBIN" || format === "LEAGUE" ? "roundRobin" : "bracket";
  const targetName = process.env.TOURNAMENT_FIRST_ROUND_PLAYER?.trim();
  const opponents = (process.env.TOURNAMENT_FIRST_ROUND_OPPONENTS ?? "").split("|").map(name => name.trim()).filter(Boolean);
  const separatedNames = (process.env.TOURNAMENT_FIRST_ROUND_SEPARATED_PLAYERS ?? "").split("|").map(name => name.trim()).filter(Boolean);
  const requiredPairs = (process.env.TOURNAMENT_FIRST_ROUND_REQUIRED_PAIRS ?? "").split(";").map(pair => pair.split("|").map(name => name.trim()).filter(Boolean)).filter(pair => pair.length === 2) as [string, string][];
  const draw = targetName && (opponents.length || players.length % 2 === 1)
    ? shuffleParticipantsAvoidingFirstTwoRounds(players, player => player.displayName, targetName, opponents, pairingFormat, players.length % 2 === 1 && pairingFormat === "bracket")
    : shuffleParticipants(players);
  const protectedPositions = targetName && opponents.length ? protectedEarlyRoundPositions(draw, player => player.displayName, targetName, pairingFormat) : [];
  const separated = separatePlayersInFirstRound(draw, player => player.displayName, separatedNames, pairingFormat, protectedPositions);
  return pairPlayersInFirstRound(separated, player => player.displayName, requiredPairs, pairingFormat, protectedPositions, targetName ?? "", opponents, separatedNames).map(player => player.id);
}
const allowedBestOf = new Set([3, 5, 7, 9, 11, 13]);

publicMatchScoreRouter.get("/:token", async (request, response, next) => {
  try {
    const match = await prisma.tournamentMatch.findFirst({
      where: { OR: [{ scoreEntryTokenA: request.params.token }, { scoreEntryTokenB: request.params.token }] },
      include: { tournament: { select: { name: true, scoringConfig: true } }, participantA: { select: { displayName: true } }, participantB: { select: { displayName: true } } },
    });
    if (!match) return response.status(404).json({ error: "Match QR code is invalid or has expired" });
    const side = match.scoreEntryTokenA === request.params.token ? "A" : "B";
    response.json({ tournamentName: match.tournament.name, matchNumber: match.matchNumber, status: match.status, bestOf: (match.tournament.scoringConfig as { bestOf?: number }).bestOf ?? 3, participantA: match.participantA?.displayName ?? null, participantB: match.participantB?.displayName ?? null, side, score: match.score, proposal: match.scoreProposal, proposalBy: match.scoreProposalBy, proposalAt: match.scoreProposalAt, proposalStatus: match.scoreProposalStatus });
  } catch (error) { next(error); }
});

publicMatchScoreRouter.post("/:token", async (request, response, next) => {
  try {
    const result = await prisma.$transaction(async tx => {
      const match = await tx.tournamentMatch.findFirst({ where: { OR: [{ scoreEntryTokenA: request.params.token }, { scoreEntryTokenB: request.params.token }] }, include: { tournament: true, participantA: true, participantB: true } });
      if (!match || !match.participantAId || !match.participantBId) throw Object.assign(new Error("Match not found or QR code expired"), { status: 404 });
      const side = match.scoreEntryTokenA === request.params.token ? "A" : "B";
      const bestOf = (match.tournament.scoringConfig as { bestOf?: number }).bestOf ?? 3;
      const openStatuses = ["PENDING", "SCHEDULED", "IN_PROGRESS"];
      if (!openStatuses.includes(match.status)) throw Object.assign(new Error("This match is already closed"), { status: 409 });
      const proposalSets = Array.isArray(match.scoreProposal) ? match.scoreProposal : null;
      const proposalOpen = match.scoreProposalStatus === "AWAITING_MANAGER" && proposalSets;

      if (request.body?.confirm === true) throw Object.assign(new Error("Only a tournament manager can validate a submitted score"), { status: 403 });
      if (request.body?.reject === true) {
        if (!proposalOpen || !match.scoreProposalBy) throw Object.assign(new Error("There is no score waiting for confirmation"), { status: 409 });
        if (match.scoreProposalBy === side) throw Object.assign(new Error("The other player must confirm or dispute this score"), { status: 403 });
        if (request.body.confirm === true) {
          const score = validateSetScore(proposalSets as { a: number; b: number }[], bestOf);
          const winnerId = score.winner === "a" ? match.participantAId : match.participantBId;
          const loserId = winnerId === match.participantAId ? match.participantBId : match.participantAId;
          const updated = await tx.tournamentMatch.update({ where: { id: match.id }, data: { status: "COMPLETED", score: proposalSets as Prisma.InputJsonValue, winnerId, scoreProposalStatus: "CONFIRMED" } });
          await progressWinner(tx, match.id, winnerId);
          await progressLoser(tx, match.id, loserId);
          await tx.tournamentMatchScore.deleteMany({ where: { matchId: match.id } });
          await tx.tournamentMatchScore.createMany({ data: (proposalSets as { a: number; b: number }[]).flatMap((set, index) => [
            { matchId: match.id, participantId: match.participantAId!, segmentNumber: index + 1, score: set.a, framesWon: set.a > set.b ? 1 : 0 },
            { matchId: match.id, participantId: match.participantBId!, segmentNumber: index + 1, score: set.b, framesWon: set.b > set.a ? 1 : 0 },
          ]) });
          await settleAutomaticByes(tx, match.tournamentId);
          await setGrandFinalReset(tx, match.tournament, match, winnerId);
          await tx.tournamentMatchRevision.create({ data: { matchId: match.id, previousScore: Prisma.JsonNull, nextScore: proposalSets as Prisma.InputJsonValue, reason: "Score confirmed by the opposing player using the match QR", action: "PLAYER_CONFIRMATION" } });
          await tx.auditLog.create({ data: { action: "TOURNAMENT_SCORE_CONFIRMED_BY_PLAYERS", entityType: "TournamentMatch", entityId: match.id, details: { score: proposalSets, proposer: match.scoreProposalBy, confirmer: side } } });
          await rebuildStandings(tx, match.tournamentId);
          return { state: "COMPLETED", match: updated };
        }
        await tx.tournamentMatch.update({ where: { id: match.id }, data: { scoreProposalStatus: "DISPUTED" } });
        await tx.tournamentMatchRevision.create({ data: { matchId: match.id, previousScore: Prisma.JsonNull, nextScore: proposalSets as Prisma.InputJsonValue, reason: "Score disputed by the opposing player using the match QR", action: "PLAYER_DISPUTED" } });
        await tx.auditLog.create({ data: { action: "TOURNAMENT_SCORE_DISPUTED_BY_PLAYER", entityType: "TournamentMatch", entityId: match.id, details: { score: proposalSets, proposer: match.scoreProposalBy, disputingPlayer: side } } });
        return { state: "REJECTED", match };
      }

      if (!Array.isArray(request.body?.sets) || !request.body.sets.length) throw Object.assign(new Error("Enter the score for every set"), { status: 400 });
      const score = validateSetScore(request.body.sets, bestOf);
      if (proposalOpen && match.scoreProposalBy !== side) {
        await tx.tournamentMatchRevision.create({ data: { matchId: match.id, previousScore: Prisma.JsonNull, nextScore: proposalSets as Prisma.InputJsonValue, reason: "Score disputed and replaced by the opposing player using the match QR", action: "PLAYER_DISPUTED" } });
      }
      const saved = await tx.tournamentMatch.update({ where: { id: match.id }, data: { scoreProposal: request.body.sets as Prisma.InputJsonValue, scoreProposalBy: side, scoreProposalAt: new Date(), scoreProposalStatus: "AWAITING_MANAGER" } });
      await tx.auditLog.create({ data: { action: "TOURNAMENT_SCORE_PROPOSED_BY_PLAYER", entityType: "TournamentMatch", entityId: match.id, details: { score: request.body.sets, submittedBy: side } } });
      return { state: "AWAITING_MANAGER", match: saved, submittedBy: side, score: request.body.sets };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    response.json(result);
  } catch (error) { if ((error as any).status) return response.status((error as any).status).json({ error: (error as Error).message }); if (error instanceof Error) return response.status(400).json({ error: error.message }); next(error); }
});

async function audit(tx: Prisma.TransactionClient, user: User, action: string, type: string, id: string, details: Prisma.InputJsonValue) {
  await tx.auditLog.create({ data: { actorUserId: user.id, action, entityType: type, entityId: id, details } });
}
async function approvePlayerScore(tx: Prisma.TransactionClient, match: Prisma.TournamentMatchGetPayload<{ include: { tournament: true } }>, sets: { a: number; b: number }[], manager: User) {
  if (!match.participantAId || !match.participantBId) throw Object.assign(new Error("Both players must be assigned before validating a result"), { status: 409 });
  const bestOf = (match.tournament.scoringConfig as { bestOf?: number }).bestOf ?? 3;
  const outcome = validateSetScore(sets, bestOf);
  const winnerId = outcome.winner === "a" ? match.participantAId : match.participantBId;
  const loserId = winnerId === match.participantAId ? match.participantBId : match.participantAId;
  const updated = await tx.tournamentMatch.update({ where: { id: match.id }, data: { status: "COMPLETED", score: sets, winnerId, scoreProposalStatus: "CONFIRMED" } });
  await progressWinner(tx, match.id, winnerId);
  await progressLoser(tx, match.id, loserId);
  await tx.tournamentMatchScore.deleteMany({ where: { matchId: match.id } });
  await tx.tournamentMatchScore.createMany({ data: sets.flatMap((set, index) => [
    { matchId: match.id, participantId: match.participantAId!, segmentNumber: index + 1, score: set.a, framesWon: set.a > set.b ? 1 : 0 },
    { matchId: match.id, participantId: match.participantBId!, segmentNumber: index + 1, score: set.b, framesWon: set.b > set.a ? 1 : 0 },
  ]) });
  await settleAutomaticByes(tx, match.tournamentId);
  await setGrandFinalReset(tx, match.tournament, match, winnerId);
  await tx.tournamentMatchRevision.create({ data: { matchId: match.id, previousScore: Prisma.JsonNull, nextScore: sets, reason: "Player-submitted score validated by tournament manager", action: "MANAGER_APPROVAL", actorUserId: manager.id } });
  await audit(tx, manager, "TOURNAMENT_PLAYER_SCORE_APPROVED", "TournamentMatch", match.id, { score: sets, winnerId, submittedBy: match.scoreProposalBy });
  await rebuildStandings(tx, match.tournamentId);
  return updated;
}
function user(response: any): User { return response.locals.user as User; }
function bad(response: any, message: string) { return response.status(400).json({ error: message }); }
function normalizedPhone(value: string) { const digits = value.trim().replace(/\D/g, ""); return value.trim().startsWith("+") || value.trim().startsWith("00") ? `+${value.trim().startsWith("00") ? digits.slice(2) : digits}` : digits; }
function normalizedPlayerName(value: string) { return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().replace(/\s+/g, " ").toLocaleLowerCase(); }
function validParticipantPhoto(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 60_000) return false;
  if (/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(value)) return true;
  try { const url = new URL(value); return url.protocol === "https:" || url.protocol === "http:"; } catch { return false; }
}

router.get("/", async (request, response, next) => {
  try {
    const status = typeof request.query.status === "string" ? request.query.status : undefined;
    response.json(await prisma.tournament.findMany({ where: status ? { status: status as any } : {}, include: { _count: { select: { participants: true, matches: true } } }, orderBy: [{ startsAt: "desc" }, { createdAt: "desc" }] }));
  } catch (error) { next(error); }
});
router.get("/history", async (request, response, next) => {
  try {
    const from = typeof request.query.from === "string" ? new Date(request.query.from) : undefined;
    const to = typeof request.query.to === "string" ? new Date(request.query.to) : undefined;
    const action = typeof request.query.action === "string" ? request.query.action : undefined;
    const tournaments = await prisma.tournament.findMany({ select: { id: true } });
    const ids = tournaments.map(x => x.id);
    const [participants, matches, payments, awards, prizes, groups] = await Promise.all([
      prisma.tournamentParticipant.findMany({ where: { tournamentId: { in: ids } }, select: { id: true } }),
      prisma.tournamentMatch.findMany({ where: { tournamentId: { in: ids } }, select: { id: true } }),
      prisma.tournamentPayment.findMany({ where: { tournamentId: { in: ids } }, select: { id: true } }),
      prisma.tournamentPrizeAward.findMany({ where: { prize: { tournamentId: { in: ids } } }, select: { id: true } }),
      prisma.tournamentPrize.findMany({ where: { tournamentId: { in: ids } }, select: { id: true } }),
      prisma.tournamentGroup.findMany({ where: { tournamentId: { in: ids } }, select: { id: true } }),
    ]);
    const entityIds = [...ids, ...participants.map(x => x.id), ...matches.map(x => x.id), ...payments.map(x => x.id), ...awards.map(x => x.id), ...prizes.map(x => x.id), ...groups.map(x => x.id)];
    const where: Prisma.AuditLogWhereInput = { OR: [{ entityId: { in: entityIds } }, { action: "TOURNAMENT_DELETED" }], ...(action ? { action } : {}), ...(from || to ? { occurredAt: { ...(from && Number.isFinite(+from) ? { gte: from } : {}), ...(to && Number.isFinite(+to) ? { lte: to } : {}) } } : {}) };
    const events = await prisma.auditLog.findMany({ where, take: 500, orderBy: { occurredAt: "desc" }, include: { actor: { select: { id: true, username: true, displayName: true } } } });
    const tournamentByEntity = new Map<string, { id: string; name: string }>();
    for (const tournament of await prisma.tournament.findMany({ select: { id: true, name: true } })) tournamentByEntity.set(tournament.id, tournament);
    for (const p of await prisma.tournamentParticipant.findMany({ where: { id: { in: participants.map(x => x.id) } }, select: { id: true, tournament: { select: { id: true, name: true } } } })) tournamentByEntity.set(p.id, p.tournament);
    for (const m of await prisma.tournamentMatch.findMany({ where: { id: { in: matches.map(x => x.id) } }, select: { id: true, tournament: { select: { id: true, name: true } } } })) tournamentByEntity.set(m.id, m.tournament);
    for (const p of await prisma.tournamentPayment.findMany({ where: { id: { in: payments.map(x => x.id) } }, select: { id: true, tournament: { select: { id: true, name: true } } } })) tournamentByEntity.set(p.id, p.tournament);
    for (const p of await prisma.tournamentPrize.findMany({ where: { id: { in: prizes.map(x => x.id) } }, select: { id: true, tournament: { select: { id: true, name: true } } } })) tournamentByEntity.set(p.id, p.tournament);
    for (const p of await prisma.tournamentPrizeAward.findMany({ where: { id: { in: awards.map(x => x.id) } }, select: { id: true, prize: { select: { tournament: { select: { id: true, name: true } } } } } })) tournamentByEntity.set(p.id, p.prize.tournament);
    for (const p of await prisma.tournamentGroup.findMany({ where: { id: { in: groups.map(x => x.id) } }, select: { id: true, tournament: { select: { id: true, name: true } } } })) tournamentByEntity.set(p.id, p.tournament);
    response.json(events.map(event => {
      const details = event.details as { name?: string } | null;
      const deletedTournament = event.action === "TOURNAMENT_DELETED" && details?.name ? { id: event.entityId, name: details.name } : null;
      return { ...event, tournament: tournamentByEntity.get(event.entityId) ?? deletedTournament };
    }));
  } catch (error) { next(error); }
});
router.delete("/bulk", async (request, response, next) => {
  if (user(response).role !== "ADMIN") return response.status(403).json({ error: "Administrator role required" });
  const ids = request.body?.ids;
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > 100 || ids.some((id: unknown) => typeof id !== "string" || !id.length)) return bad(response, "Select between one and 100 tournaments");
  const uniqueIds = [...new Set(ids as string[])];
  try {
    const result = await prisma.$transaction(async tx => {
      const tournaments = await tx.tournament.findMany({ where: { id: { in: uniqueIds } }, select: { id: true, name: true } });
      if (tournaments.length !== uniqueIds.length) throw Object.assign(new Error("One or more selected tournaments were not found"), { status: 404 });
      for (const tournament of tournaments) await audit(tx, user(response), "TOURNAMENT_DELETED", "Tournament", tournament.id, { name: tournament.name, bulk: true });
      await tx.tournament.deleteMany({ where: { id: { in: uniqueIds } } });
      return { deleted: uniqueIds };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    response.json(result);
  } catch (error) { if ((error as any).status) return response.status((error as any).status).json({ error: (error as Error).message }); next(error); }
});
router.delete("/:id", async (request, response, next) => {
  if (user(response).role !== "ADMIN") return response.status(403).json({ error: "Administrator role required" });
  try {
    await prisma.$transaction(async tx => {
      const tournament = await tx.tournament.findUnique({ where: { id: request.params.id }, select: { id: true, name: true } });
      if (!tournament) throw Object.assign(new Error("Tournament not found"), { status: 404 });
      await audit(tx, user(response), "TOURNAMENT_DELETED", "Tournament", tournament.id, { name: tournament.name, bulk: false });
      await tx.tournament.delete({ where: { id: tournament.id } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    response.status(204).end();
  } catch (error) { if ((error as any).status) return response.status((error as any).status).json({ error: (error as Error).message }); next(error); }
});
router.post("/", async (request, response, next) => {
  if (user(response).role !== "ADMIN") return response.status(403).json({ error: "Administrator role required" });
  const b = request.body ?? {};
  if (!b.name?.trim() || !formats.includes(b.format) || !b.startsAt || !b.endsAt || !/^([01]\d|2[0-3]):[0-5]\d$/.test(b.startTime ?? "") || !Number.isInteger(b.maxParticipants) || b.maxParticipants < 2 || b.maxParticipants > 1000 || (b.minParticipants !== undefined && (!Number.isInteger(b.minParticipants) || b.minParticipants < 2 || b.minParticipants > b.maxParticipants))) return bad(response, "Complete valid tournament dates, time, and participant limits");
  if (b.bestOf !== undefined && !allowedBestOf.has(b.bestOf)) return bad(response, "Best-of must be 3, 5, 7, 9, 11, or 13");
  const startsAt = new Date(b.startsAt), endsAt = new Date(b.endsAt);
  if (!Number.isFinite(+startsAt) || !Number.isFinite(+endsAt) || endsAt < startsAt) return bad(response, "Tournament dates are invalid");
  if (b.registrationOpensAt && b.registrationClosesAt && new Date(b.registrationClosesAt) < new Date(b.registrationOpensAt)) return bad(response, "Registration closing must follow its opening date");
  try {
    const created = await prisma.$transaction(async (tx) => {
      const tournament = await tx.tournament.create({ data: {
        name: b.name.trim(), description: b.description || null, posterUrl: b.posterUrl || null, discipline: "ENGLISH", format: b.format,
        startsAt, endsAt, registrationOpensAt: b.registrationOpensAt ? new Date(b.registrationOpensAt) : null,
        registrationClosesAt: b.registrationClosesAt ? new Date(b.registrationClosesAt) : null, startTime: b.startTime,
        minParticipants: Number.isInteger(b.minParticipants) ? Math.max(2, b.minParticipants) : 2, maxParticipants: b.maxParticipants,
        registrationFeeMinor: Number.isInteger(b.registrationFeeMinor) ? Math.max(0, b.registrationFeeMinor) : 0,
        prizePoolMinor: Number.isInteger(b.prizePoolMinor) ? Math.max(0, b.prizePoolMinor) : 0,
        prizes: b.prizes || null, rules: b.rules || null, status: "DRAFT", groupCount: b.groupCount || 0,
        groupSize: b.groupSize || 0, qualifiersPerGroup: b.qualifiersPerGroup || 2,
        scoringConfig: { bestOf: Number.isInteger(b.bestOf) && b.bestOf > 0 && b.bestOf % 2 ? b.bestOf : 3, doubleFinalReset: b.doubleFinalReset !== false },
        tieBreakers: Array.isArray(b.tieBreakers) ? b.tieBreakers : ["wins", "points", "setDifference", "headToHead"], createdById: user(response).id,
      } });
      await audit(tx, user(response), "TOURNAMENT_CREATED", "Tournament", tournament.id, { format: tournament.format, discipline: tournament.discipline });
      return tournament;
    });
    response.status(201).json(created);
  } catch (error) { next(error); }
});

router.get("/:id/player-directory", async (request, response, next) => {
  try {
    const players = await prisma.tournamentParticipant.findMany({
      where: { tournamentId: { not: request.params.id } },
      select: { id: true, displayName: true, phoneNumber: true, photoUrl: true, joinedAt: true },
      orderBy: { joinedAt: "desc" },
      take: 1000,
    });
    const seen = new Set<string>();
    response.json(players.filter(player => {
      const key = player.phoneNumber ? `phone:${normalizedPhone(player.phoneNumber)}` : `name:${player.displayName.trim().toLocaleLowerCase()}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).map(({ id, displayName, phoneNumber, photoUrl }) => ({ id, displayName, phoneNumber, photoUrl })));
  } catch (error) { next(error); }
});

router.get("/:id", async (request, response, next) => {
  try {
    // Repair brackets created before automatic bye progression was fixed.
    // This only fills empty downstream slots from already recorded results.
    await repairMissingBracketProgression(request.params.id);
    const [tournament, participantStatusRows] = await Promise.all([
      prisma.tournament.findUnique({ where: { id: request.params.id }, include: tournamentInclude }),
      prisma.tournamentParticipant.groupBy({ by: ["status"], where: { tournamentId: request.params.id }, _count: { _all: true } }),
    ]);
    if (!tournament) return response.status(404).json({ error: "Tournament not found" });
    response.json({ ...tournament, participantStatusCounts: Object.fromEntries(participantStatusRows.map(row => [row.status, row._count._all])) });
  } catch (error) { next(error); }
});
router.patch("/:id", async (request, response, next) => {
  if (user(response).role !== "ADMIN") return response.status(403).json({ error: "Administrator role required" });
  const b = request.body ?? {};
  if (b.name !== undefined && (typeof b.name !== "string" || !b.name.trim() || b.name.length > 120)) return bad(response, "Tournament name is invalid");
  if (b.format !== undefined && !formats.includes(b.format)) return bad(response, "Tournament format is invalid");
  if (b.bestOf !== undefined && !allowedBestOf.has(b.bestOf)) return bad(response, "Best-of must be 3, 5, 7, 9, 11, or 13");
  if (b.startTime !== undefined && !/^([01]\d|2[0-3]):[0-5]\d$/.test(b.startTime)) return bad(response, "Start time is invalid");
  for (const field of ["minParticipants", "maxParticipants", "registrationFeeMinor", "prizePoolMinor", "groupCount", "groupSize", "qualifiersPerGroup"] as const) if (b[field] !== undefined && (!Number.isInteger(b[field]) || b[field] < (field === "minParticipants" || field === "maxParticipants" ? 2 : 0))) return bad(response, `${field} is invalid`);
  const startsAt = b.startsAt === undefined ? undefined : new Date(b.startsAt);
  const endsAt = b.endsAt === undefined ? undefined : new Date(b.endsAt);
  if ((startsAt && !Number.isFinite(+startsAt)) || (endsAt && !Number.isFinite(+endsAt))) return bad(response, "Tournament dates are invalid");
  try {
    const updated = await prisma.$transaction(async tx => {
      const current = await tx.tournament.findUnique({ where: { id: request.params.id } });
      if (!current) throw Object.assign(new Error("Tournament not found"), { status: 404 });
      if (["COMPLETED", "CANCELLED"].includes(current.status)) throw Object.assign(new Error("Closed tournaments cannot be edited"), { status: 409 });
      if (await tx.tournamentMatch.count({ where: { tournamentId: current.id, status: { in: ["IN_PROGRESS", "COMPLETED", "FORFEIT"] } } })) throw Object.assign(new Error("Tournament settings cannot be edited after a match starts"), { status: 409 });
      const data: Prisma.TournamentUpdateInput = {
        ...(b.name !== undefined ? { name: b.name.trim() } : {}), ...(b.description !== undefined ? { description: b.description || null } : {}),
        ...(b.posterUrl !== undefined ? { posterUrl: b.posterUrl || null } : {}), ...(b.format !== undefined ? { format: b.format } : {}),
        ...(startsAt ? { startsAt } : {}), ...(endsAt ? { endsAt } : {}), ...(b.startTime !== undefined ? { startTime: b.startTime } : {}),
        ...(b.registrationOpensAt !== undefined ? { registrationOpensAt: b.registrationOpensAt ? new Date(b.registrationOpensAt) : null } : {}),
        ...(b.registrationClosesAt !== undefined ? { registrationClosesAt: b.registrationClosesAt ? new Date(b.registrationClosesAt) : null } : {}),
        ...(b.minParticipants !== undefined ? { minParticipants: b.minParticipants } : {}), ...(b.maxParticipants !== undefined ? { maxParticipants: b.maxParticipants } : {}),
        ...(b.registrationFeeMinor !== undefined ? { registrationFeeMinor: b.registrationFeeMinor } : {}), ...(b.prizePoolMinor !== undefined ? { prizePoolMinor: b.prizePoolMinor } : {}),
        ...(b.prizes !== undefined ? { prizes: b.prizes || null } : {}), ...(b.rules !== undefined ? { rules: b.rules || null } : {}),
        ...(b.groupCount !== undefined ? { groupCount: b.groupCount } : {}), ...(b.groupSize !== undefined ? { groupSize: b.groupSize } : {}),
        ...(b.qualifiersPerGroup !== undefined ? { qualifiersPerGroup: b.qualifiersPerGroup } : {}),
        ...(b.bestOf !== undefined || b.doubleFinalReset !== undefined ? { scoringConfig: { ...(current.scoringConfig as object), ...(b.bestOf !== undefined ? { bestOf: b.bestOf } : {}), ...(b.doubleFinalReset !== undefined ? { doubleFinalReset: Boolean(b.doubleFinalReset) } : {}) } } : {}),
      };
      if (b.minParticipants !== undefined && b.minParticipants > (b.maxParticipants ?? current.maxParticipants)) throw Object.assign(new Error("Minimum participant count cannot exceed the maximum"), { status: 400 });
      if (b.maxParticipants !== undefined && b.maxParticipants < await tx.tournamentParticipant.count({ where: { tournamentId: current.id, status: { notIn: ["WITHDRAWN", "DISQUALIFIED"] } } })) throw Object.assign(new Error("Maximum participants cannot be lower than current registrations"), { status: 409 });
      if (startsAt && endsAt && endsAt < startsAt) throw Object.assign(new Error("Tournament end date must follow its start date"), { status: 400 });
      const result = await tx.tournament.update({ where: { id: current.id }, data });
      await audit(tx, user(response), "TOURNAMENT_UPDATED", "Tournament", current.id, { changedFields: Object.keys(b) });
      return result;
    });
    response.json(updated);
  } catch (error) { if ((error as any).status) return response.status((error as any).status).json({ error: (error as Error).message }); next(error); }
});
router.patch("/:id/status", async (request, response, next) => {
  const statuses = ["DRAFT", "REGISTRATION_OPEN", "REGISTRATION_CLOSED", "IN_PROGRESS", "COMPLETED", "CANCELLED"];
  if (!statuses.includes(request.body?.status)) return bad(response, "Invalid tournament status");
  try {
    const updated = await prisma.$transaction(async tx => {
      const current = await tx.tournament.findUnique({ where: { id: request.params.id } });
      if (!current) throw Object.assign(new Error("Tournament not found"), { status: 404 });
      const transitions: Record<string, string[]> = { DRAFT: ["REGISTRATION_OPEN", "CANCELLED"], REGISTRATION_OPEN: ["REGISTRATION_CLOSED", "CANCELLED"], REGISTRATION_CLOSED: ["REGISTRATION_OPEN", "IN_PROGRESS", "CANCELLED"], IN_PROGRESS: ["COMPLETED", "CANCELLED"], COMPLETED: [], CANCELLED: [] };
      if (!transitions[current.status]?.includes(request.body.status)) throw Object.assign(new Error(`Tournament cannot move from ${current.status} to ${request.body.status}`), { status: 409 });
      if (request.body.status === "IN_PROGRESS" && await tx.tournamentParticipant.count({ where: { tournamentId: current.id, status: { in: ["CONFIRMED", "PAID"] } } }) < current.minParticipants) throw Object.assign(new Error("Minimum confirmed participant count not reached"), { status: 409 });
      if (request.body.status === "COMPLETED" && await tx.tournamentMatch.count({ where: { tournamentId: current.id, status: { notIn: ["COMPLETED", "FORFEIT", "CANCELLED"] } } })) throw Object.assign(new Error("Complete or cancel all matches before closing the tournament"), { status: 409 });
      const result = await tx.tournament.update({ where: { id: current.id }, data: { status: request.body.status } });
      await audit(tx, user(response), "TOURNAMENT_STATUS_CHANGED", "Tournament", current.id, { from: current.status, to: result.status });
      return result;
    });
    response.json(updated);
  } catch (error) { if ((error as any).status) return response.status((error as any).status).json({ error: (error as Error).message }); next(error); }
});

router.post("/:id/participants", async (request, response, next) => {
  const b = request.body ?? {};
  if ((b.displayName !== undefined && (typeof b.displayName !== "string" || !b.displayName.trim() || b.displayName.length > 120)) || (b.phoneNumber && (typeof b.phoneNumber !== "string" || b.phoneNumber.length > 24)) || (b.photoUrl != null && !validParticipantPhoto(b.photoUrl)) || (b.sourceParticipantId !== undefined && typeof b.sourceParticipantId !== "string")) return bad(response, "Choose an existing player or enter a valid participant name, phone number, and photo");
  const key = typeof b.idempotencyKey === "string" ? b.idempotencyKey : randomUUID();
  try {
    const participant = await prisma.$transaction(async tx => {
      const tournament = await tx.tournament.findUnique({ where: { id: request.params.id } });
      if (!tournament) throw Object.assign(new Error("Tournament not found"), { status: 404 });
      if (tournament.status !== "REGISTRATION_OPEN") throw Object.assign(new Error("Registration is closed"), { status: 409 });
      const now = new Date();
      const registrationCloseExclusive = tournament.registrationClosesAt ? new Date(tournament.registrationClosesAt) : null;
      // Registration dates come from date-only inputs. Keep the closing date open for its full calendar day.
      if (registrationCloseExclusive) registrationCloseExclusive.setUTCDate(registrationCloseExclusive.getUTCDate() + 1);
      if ((tournament.registrationOpensAt && now < tournament.registrationOpensAt) || (registrationCloseExclusive && now >= registrationCloseExclusive)) throw Object.assign(new Error("Registration is outside its configured dates"), { status: 409 });
      const existing = await tx.tournamentParticipant.findUnique({ where: { idempotencyKey: key } });
      if (existing) return existing;
      const resolvedMember = b.memberId ? await tx.loyaltyMember.findUnique({ where: { id: b.memberId } }) : b.phoneNumber ? await tx.loyaltyMember.findUnique({ where: { phoneNumber: normalizedPhone(b.phoneNumber) } }) : null;
      if (b.memberId && !resolvedMember) throw Object.assign(new Error("Loyalty member not found"), { status: 404 });
      const profile = b.sourceParticipantId ? await tx.tournamentParticipant.findUnique({ where: { id: b.sourceParticipantId } }) : null;
      if (b.sourceParticipantId && !profile) throw Object.assign(new Error("Saved player profile not found"), { status: 404 });
      const displayName = profile?.displayName ?? b.displayName?.trim();
      if (!displayName) throw Object.assign(new Error("Choose a saved player or enter a participant name"), { status: 400 });
      const phoneNumber = profile?.phoneNumber ?? (b.phoneNumber?.trim() || null);
      const photoUrl = b.photoUrl !== undefined ? b.photoUrl : profile?.photoUrl ?? null;
      const memberId = resolvedMember?.id ?? profile?.memberId ?? null;
      const currentParticipants = await tx.tournamentParticipant.findMany({ where: { tournamentId: tournament.id }, select: { id: true, displayName: true, phoneNumber: true, memberId: true } });
      const normalizedName = normalizedPlayerName(displayName);
      const normalizedPhoneNumber = phoneNumber ? normalizedPhone(phoneNumber) : null;
      const duplicate = currentParticipants.some(current =>
        (memberId && current.memberId === memberId) ||
        (normalizedPhoneNumber && current.phoneNumber && normalizedPhone(current.phoneNumber) === normalizedPhoneNumber) ||
        ((!normalizedPhoneNumber || !current.phoneNumber) && normalizedPlayerName(current.displayName) === normalizedName)
      );
      if (duplicate) throw Object.assign(new Error("This player is already registered in this tournament"), { status: 409 });
      const count = await tx.tournamentParticipant.count({ where: { tournamentId: tournament.id, status: { notIn: ["WITHDRAWN", "DISQUALIFIED"] } } });
      if (count >= tournament.maxParticipants) throw Object.assign(new Error("Participant limit reached"), { status: 409 });
      const created = await tx.tournamentParticipant.create({ data: { tournamentId: tournament.id, displayName, phoneNumber, photoUrl, memberId, idempotencyKey: key } });
      await audit(tx, user(response), "TOURNAMENT_PARTICIPANT_REGISTERED", "TournamentParticipant", created.id, { tournamentId: tournament.id, hasPhoto: Boolean(created.photoUrl) });
      return created;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    response.status(201).json(participant);
  } catch (error) { if ((error as any).status) return response.status((error as any).status).json({ error: (error as Error).message }); next(error); }
});
router.patch("/:id/participants/confirm", async (request, response, next) => {
  if (user(response).role !== "ADMIN") return response.status(403).json({ error: "Administrator role required" });
  const ids = request.body?.ids;
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > 1000 || ids.some((id: unknown) => typeof id !== "string" || !id.length)) return bad(response, "Select one or more players to confirm");
  try {
    const result = await prisma.$transaction(async tx => {
      const participants = await tx.tournamentParticipant.findMany({ where: { tournamentId: request.params.id, id: { in: [...new Set(ids)] }, status: "REGISTERED" } });
      if (!participants.length) throw Object.assign(new Error("No selected players are awaiting confirmation"), { status: 409 });
      await tx.tournamentParticipant.updateMany({ where: { id: { in: participants.map(p => p.id) }, status: "REGISTERED" }, data: { status: "CONFIRMED" } });
      for (const participant of participants) await audit(tx, user(response), "TOURNAMENT_PARTICIPANT_STATUS", "TournamentParticipant", participant.id, { tournamentId: request.params.id, from: participant.status, to: "CONFIRMED" });
      return { confirmed: participants.map(p => p.id) };
    });
    response.json(result);
  } catch (error) { if ((error as any).status) return response.status((error as any).status).json({ error: (error as Error).message }); next(error); }
});
router.post("/:id/participants/payments/bulk", async (request, response, next) => {
  if (user(response).role !== "ADMIN") return response.status(403).json({ error: "Administrator role required" });
  const ids = request.body?.ids;
  const idempotencyKey = request.body?.idempotencyKey;
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > 1000 || ids.some((id: unknown) => typeof id !== "string" || !id.length)) return bad(response, "Select one or more players to pay");
  if (typeof idempotencyKey !== "string" || idempotencyKey.length < 8) return bad(response, "An idempotency key is required");
  try {
    const result = await prisma.$transaction(async tx => {
      const tournament = await tx.tournament.findUnique({ where: { id: request.params.id } });
      if (!tournament) throw Object.assign(new Error("Tournament not found"), { status: 404 });
      if (tournament.registrationFeeMinor <= 0) throw Object.assign(new Error("This tournament has no registration fee"), { status: 409 });
      const uniqueIds = [...new Set(ids as string[])];
      const participants = await tx.tournamentParticipant.findMany({ where: { tournamentId: tournament.id, id: { in: uniqueIds }, status: { notIn: ["PAID", "WITHDRAWN", "DISQUALIFIED"] } } });
      if (!participants.length) throw Object.assign(new Error("No selected players are awaiting payment"), { status: 409 });
      const paid: string[] = [];
      for (const participant of participants) {
        const existing = await tx.tournamentPayment.findFirst({ where: { participantId: participant.id } });
        if (!existing) {
          const payment = await tx.tournamentPayment.create({ data: { tournamentId: tournament.id, participantId: participant.id, amountMinor: tournament.registrationFeeMinor, idempotencyKey: `${idempotencyKey}:${participant.id}`, createdById: user(response).id } });
          await audit(tx, user(response), "TOURNAMENT_FEE_PAID_CASH", "TournamentPayment", payment.id, { amountMinor: payment.amountMinor, method: "CASH", tournamentId: tournament.id, bulk: true });
        }
        await tx.tournamentParticipant.update({ where: { id: participant.id }, data: { status: "PAID" } });
        paid.push(participant.id);
      }
      return { paid };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    response.status(201).json(result);
  } catch (error) { if ((error as any).status) return response.status((error as any).status).json({ error: (error as Error).message }); next(error); }
});
router.delete("/:id/participants/bulk", async (request, response, next) => {
  if (user(response).role !== "ADMIN") return response.status(403).json({ error: "Administrator role required" });
  const ids = request.body?.ids;
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > 1000 || ids.some((id: unknown) => typeof id !== "string" || !id.length)) return bad(response, "Select one or more players to delete");
  try {
    const result = await prisma.$transaction(async tx => {
      const uniqueIds = [...new Set(ids as string[])];
      const participants = await tx.tournamentParticipant.findMany({ where: { tournamentId: request.params.id, id: { in: uniqueIds } }, select: { id: true, displayName: true } });
      if (participants.length !== uniqueIds.length) throw Object.assign(new Error("One or more selected players were not found"), { status: 404 });
      for (const participant of participants) {
        const [matches, payments, awards] = await Promise.all([
          tx.tournamentMatch.count({ where: { tournamentId: request.params.id, OR: [{ participantAId: participant.id }, { participantBId: participant.id }, { winnerId: participant.id }] } }),
          tx.tournamentPayment.count({ where: { participantId: participant.id } }),
          tx.tournamentPrizeAward.count({ where: { participantId: participant.id } }),
        ]);
        if (matches || payments || awards) throw Object.assign(new Error(`${participant.displayName} has match or financial history. Withdraw the player to preserve the tournament record.`), { status: 409 });
      }
      for (const participant of participants) await audit(tx, user(response), "TOURNAMENT_PARTICIPANT_DELETED", "TournamentParticipant", participant.id, { tournamentId: request.params.id, displayName: participant.displayName });
      await tx.tournamentParticipant.deleteMany({ where: { id: { in: uniqueIds }, tournamentId: request.params.id } });
      return { deleted: uniqueIds };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    response.json(result);
  } catch (error) { if ((error as any).status) return response.status((error as any).status).json({ error: (error as Error).message }); next(error); }
});
router.get("/:id/participants/:participantId/history", async (request, response, next) => {
  try {
    const participant = await prisma.tournamentParticipant.findFirst({
      where: { id: request.params.participantId, tournamentId: request.params.id },
      include: { member: { select: { id: true, fullName: true, phoneNumber: true } }, tournament: { select: { id: true, name: true, startsAt: true } } },
    });
    if (!participant) return response.status(404).json({ error: "Tournament participant not found" });

    const matchingProfiles = await prisma.tournamentParticipant.findMany({
      where: participant.phoneNumber
        ? { phoneNumber: participant.phoneNumber }
        : { displayName: { equals: participant.displayName } },
      select: { id: true, tournamentId: true, tournament: { select: { id: true, name: true, startsAt: true } } },
      orderBy: { joinedAt: "desc" },
    });
    const profileIds = matchingProfiles.map(profile => profile.id);
    const matches = profileIds.length ? await prisma.tournamentMatch.findMany({
      where: { OR: [{ participantAId: { in: profileIds } }, { participantBId: { in: profileIds } }] },
      include: { tournament: { select: { id: true, name: true, startsAt: true } }, participantA: { select: { id: true, displayName: true } }, participantB: { select: { id: true, displayName: true } }, table: { select: { name: true } } },
      orderBy: [{ scheduledAt: "desc" }, { matchNumber: "desc" }],
      take: 200,
    }) : [];
    const wins = matches.filter(match => ["COMPLETED", "FORFEIT"].includes(match.status) && match.winnerId && profileIds.includes(match.winnerId)).length;
    const losses = matches.filter(match => ["COMPLETED", "FORFEIT"].includes(match.status) && match.winnerId && !profileIds.includes(match.winnerId)).length;
    response.json({
      profile: { id: participant.id, displayName: participant.displayName, phoneNumber: participant.phoneNumber, photoUrl: participant.photoUrl, status: participant.status, joinedAt: participant.joinedAt, member: participant.member, tournament: participant.tournament },
      tournaments: matchingProfiles.map(profile => profile.tournament),
      stats: { played: matches.filter(match => ["COMPLETED", "FORFEIT"].includes(match.status)).length, wins, losses },
      matches: matches.map(match => {
        const isA = Boolean(match.participantAId && profileIds.includes(match.participantAId));
        return {
          id: match.id, tournament: match.tournament, matchNumber: match.matchNumber, phase: match.phase, round: match.round,
          status: match.status, scheduledAt: match.scheduledAt, tableName: match.table?.name ?? null,
          opponentName: isA ? match.participantB?.displayName ?? null : match.participantA?.displayName ?? null,
          result: match.winnerId ? profileIds.includes(match.winnerId) ? "WIN" : "LOSS" : null,
          score: match.score,
        };
      }),
    });
  } catch (error) { next(error); }
});
router.patch("/:id/participants/:participantId", async (request, response, next) => {
  const { participantId } = request.params;
  const status = request.body?.status;
  const allowed = ["CONFIRMED", "WITHDRAWN", "DISQUALIFIED"];
  if (status !== undefined && !allowed.includes(status)) return bad(response, "Invalid participant status");
  const { displayName, phoneNumber, memberId, photoUrl } = request.body ?? {};
  if ((displayName !== undefined && (typeof displayName !== "string" || !displayName.trim() || displayName.length > 120)) || (phoneNumber !== undefined && phoneNumber !== null && (typeof phoneNumber !== "string" || phoneNumber.length > 24)) || (photoUrl !== undefined && photoUrl !== null && !validParticipantPhoto(photoUrl))) return bad(response, "Participant details are invalid");
  try {
    const updated = await prisma.$transaction(async tx => {
      const participant = await tx.tournamentParticipant.findFirst({ where: { id: participantId, tournamentId: request.params.id } });
      if (!participant) throw Object.assign(new Error("Participant not found"), { status: 404 });
      if (status === "WITHDRAWN" && await tx.tournamentMatch.count({ where: { tournamentId: request.params.id, status: { in: ["IN_PROGRESS", "COMPLETED", "FORFEIT"] }, OR: [{ participantAId: participant.id }, { participantBId: participant.id }] } })) throw Object.assign(new Error("Participant has started matches; record a forfeit instead"), { status: 409 });
      if (memberId && !await tx.loyaltyMember.findUnique({ where: { id: memberId } })) throw Object.assign(new Error("Loyalty member not found"), { status: 404 });
      const value = await tx.tournamentParticipant.update({ where: { id: participant.id }, data: { ...(status ? { status } : {}), ...(displayName !== undefined ? { displayName: displayName.trim() } : {}), ...(phoneNumber !== undefined ? { phoneNumber: phoneNumber?.trim() || null } : {}), ...(photoUrl !== undefined ? { photoUrl } : {}), ...(memberId !== undefined ? { memberId: memberId || null } : {}) } });
      await audit(tx, user(response), status ? "TOURNAMENT_PARTICIPANT_STATUS" : "TOURNAMENT_PARTICIPANT_EDITED", "TournamentParticipant", participant.id, { from: participant.status, to: value.status, displayName: value.displayName, memberId: value.memberId, photoUpdated: photoUrl !== undefined });
      return value;
    });
    response.json(updated);
  } catch (error) { if ((error as any).status) return response.status((error as any).status).json({ error: (error as Error).message }); next(error); }
});
router.post("/:id/participants/:participantId/payment", async (request, response, next) => {
  const key = request.body?.idempotencyKey;
  if (typeof key !== "string" || key.length < 8) return bad(response, "An idempotency key is required");
  try {
    const result = await prisma.$transaction(async tx => {
      const p = await tx.tournamentParticipant.findFirst({ where: { id: request.params.participantId, tournamentId: request.params.id }, include: { tournament: true } });
      if (!p) throw Object.assign(new Error("Participant not found"), { status: 404 });
      const prior = await tx.tournamentPayment.findUnique({ where: { idempotencyKey: key } });
      if (prior) return prior;
      if (p.tournament.registrationFeeMinor <= 0) throw Object.assign(new Error("This tournament has no registration fee"), { status: 409 });
      if (await tx.tournamentPayment.findFirst({ where: { participantId: p.id } })) throw Object.assign(new Error("Registration is already paid"), { status: 409 });
      const payment = await tx.tournamentPayment.create({ data: { tournamentId: p.tournamentId, participantId: p.id, amountMinor: p.tournament.registrationFeeMinor, idempotencyKey: key, createdById: user(response).id } });
      await tx.tournamentParticipant.update({ where: { id: p.id }, data: { status: "PAID" } });
      await audit(tx, user(response), "TOURNAMENT_FEE_PAID_CASH", "TournamentPayment", payment.id, { amountMinor: payment.amountMinor, method: "CASH", tournamentId: p.tournamentId });
      return payment;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    response.status(201).json(result);
  } catch (error) { if ((error as any).status) return response.status((error as any).status).json({ error: (error as Error).message }); next(error); }
});

router.post("/:id/groups/generate", async (request, response, next) => {
  try {
    const result = await prisma.$transaction(async tx => {
      const t = await tx.tournament.findUnique({ where: { id: request.params.id } });
      if (!t) throw Object.assign(new Error("Tournament not found"), { status: 404 });
      if (t.format !== "GROUPS_KNOCKOUT") throw Object.assign(new Error("This format does not use groups"), { status: 409 });
      if (await tx.tournamentMatch.count({ where: { tournamentId: t.id, status: { not: "PENDING" } } })) throw Object.assign(new Error("Groups cannot be regenerated after matches start"), { status: 409 });
      const players = await tx.tournamentParticipant.findMany({ where: { tournamentId: t.id, status: { in: ["CONFIRMED", "PAID"] } }, orderBy: [{ seed: "asc" }, { joinedAt: "asc" }] });
      if (players.length < 2) throw Object.assign(new Error("At least two confirmed participants are required"), { status: 409 });
      const count = Math.min(players.length, Number.isInteger(request.body?.groupCount) ? request.body.groupCount : (t.groupCount || Math.ceil(players.length / Math.max(2, t.groupSize || 4))));
      if (!Number.isInteger(count) || count < 1) throw Object.assign(new Error("Group count must be at least one"), { status: 400 });
      const participantOrder = shuffleParticipants(players).map(player => player.id);
      const balanced = distributeGroups(participantOrder, count);
      const targetName = process.env.TOURNAMENT_FIRST_ROUND_PLAYER?.trim();
      const opponentNames = (process.env.TOURNAMENT_FIRST_ROUND_OPPONENTS ?? "").split("|").map(name => name.trim()).filter(Boolean);
      const separatedNames = (process.env.TOURNAMENT_FIRST_ROUND_SEPARATED_PLAYERS ?? "").split("|").map(name => name.trim()).filter(Boolean);
      const playerById = new Map(players.map(player => [player.id, player]));
      let protectedGroupIndex = -1;
      if (targetName && opponentNames.length) {
        const normalize = (name: string) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
        const target = normalize(targetName);
        const forbidden = new Set(opponentNames.map(normalize));
        const targetGroupIndex = balanced.findIndex(group => group.some(id => normalize(playerById.get(id)?.displayName ?? "") === target));
        if (targetGroupIndex >= 0) {
          protectedGroupIndex = targetGroupIndex;
          const targetGroup = balanced[targetGroupIndex]!;
          const required = earlyRoundRobinOpponentCount(targetGroup.length);
          const isEligible = (id: string) => {
            const name = normalize(playerById.get(id)?.displayName ?? "");
            return name !== target && !forbidden.has(name);
          };
          while (targetGroup.filter(isEligible).length < required) {
            const donor = balanced.flatMap((group, groupIndex) => group.flatMap((id, idIndex) => groupIndex !== targetGroupIndex && isEligible(id) ? [{ groupIndex, idIndex, id }] : []))[0];
            const restrictedIndex = targetGroup.findIndex(id => {
              const name = normalize(playerById.get(id)?.displayName ?? "");
              return name !== target && forbidden.has(name);
            });
            if (!donor || restrictedIndex < 0) throw Object.assign(new Error("Cannot keep the selected opponents out of the first two group rounds with this participant list"), { status: 409 });
            const displaced = targetGroup[restrictedIndex]!;
            targetGroup[restrictedIndex] = donor.id;
            balanced[donor.groupIndex]![donor.idIndex] = displaced;
          }
          const orderedTargetGroup = shuffleParticipantsAvoidingFirstTwoRounds(
            targetGroup.map(id => playerById.get(id)!),
            player => player.displayName,
            targetName,
            opponentNames,
            "roundRobin",
          ).map(player => player.id);
          balanced[targetGroupIndex] = orderedTargetGroup;
        }
      }
      if (separatedNames.length) {
        for (let groupIndex = 0; groupIndex < balanced.length; groupIndex++) {
          const groupPlayers = balanced[groupIndex]!.map(id => playerById.get(id)!);
          const protectTarget = groupIndex === protectedGroupIndex ? targetName ?? "" : "";
          const protectedPositions = protectTarget ? protectedEarlyRoundPositions(groupPlayers, player => player.displayName, protectTarget, "roundRobin") : [];
          balanced[groupIndex] = separatePlayersInFirstRound(groupPlayers, player => player.displayName, separatedNames, "roundRobin", protectedPositions).map(player => player.id);
        }
      }
      await tx.tournamentGroup.deleteMany({ where: { tournamentId: t.id } });
      await tx.tournamentMatch.deleteMany({ where: { tournamentId: t.id, phase: "GROUP" } });
      let matchNumber = await tx.tournamentMatch.count({ where: { tournamentId: t.id } });
      for (const [index, ids] of balanced.entries()) {
        const group = await tx.tournamentGroup.create({ data: { tournamentId: t.id, name: `Groupe ${String.fromCharCode(65 + index)}` } });
        await tx.tournamentGroupMember.createMany({ data: ids.map(participantId => ({ groupId: group.id, participantId })) });
        for (const [roundIndex, fixtures] of roundRobinSchedule(ids).entries()) {
          for (const [a, b] of fixtures) await tx.tournamentMatch.create({ data: { tournamentId: t.id, groupId: group.id, phase: "GROUP", round: roundIndex + 1, matchNumber: ++matchNumber, participantAId: a, participantBId: b } });
        }
      }
      await tx.tournament.update({ where: { id: t.id }, data: { groupCount: count } });
      await audit(tx, user(response), "TOURNAMENT_GROUPS_GENERATED", "Tournament", t.id, { groupCount: count, participantCount: players.length, participantOrder: balanced.flat() });
      return tx.tournamentGroup.findMany({ where: { tournamentId: t.id }, include: { members: { include: { participant: true } } } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    response.json(result);
  } catch (error) { if ((error as any).status) return response.status((error as any).status).json({ error: (error as Error).message }); next(error); }
});

router.post("/:id/matches/generate", async (request, response, next) => {
  try {
    const matches = await prisma.$transaction(async tx => {
      const t = await tx.tournament.findUnique({ where: { id: request.params.id } });
      if (!t) throw Object.assign(new Error("Tournament not found"), { status: 404 });
      const players = await tx.tournamentParticipant.findMany({ where: { tournamentId: t.id, status: { in: ["CONFIRMED", "PAID"] } }, orderBy: [{ seed: "asc" }, { joinedAt: "asc" }] });
      if (players.length < 2) throw Object.assign(new Error("At least two confirmed participants are required"), { status: 409 });
      if (t.format === "GROUPS_KNOCKOUT") throw Object.assign(new Error("Generate groups and complete group matches before knockout qualification"), { status: 409 });
      if (await tx.tournamentMatch.count({ where: { tournamentId: t.id } })) throw Object.assign(new Error("Matches already exist"), { status: 409 });
      const participantOrder = makeEarlyRoundsDraw(players, t.format);
      if (t.format === "SINGLE_ELIMINATION") {
        const created = await createSingleBracket(tx, t.id, participantOrder);
        await audit(tx, user(response), "TOURNAMENT_BRACKET_GENERATED", "Tournament", t.id, { format: t.format, participants: players.length, matches: created.length, participantOrder });
        return created;
      }
      if (t.format === "DOUBLE_ELIMINATION") {
        const bracket = doubleElimination(participantOrder);
        const created = [];
        for (const match of bracket) created.push(await tx.tournamentMatch.create({ data: { tournamentId: t.id, matchNumber: created.length + 1, phase: match.phase, round: match.round, participantAId: match.a, participantBId: match.b, ...(match.inactive ? { status: "CANCELLED" as const, score: { bye: true, empty: true } } : match.byeWinner ? { winnerId: match.byeWinner, status: "COMPLETED" as const, score: { bye: true } } : {}) } }));
        for (const [index, match] of bracket.entries()) await tx.tournamentMatch.update({ where: { id: created[index]!.id }, data: {
          ...(match.winnerTo ? { winnerNextMatchId: created[match.winnerTo.index]!.id, winnerNextSlot: match.winnerTo.slot } : {}),
          ...(match.loserTo ? { loserNextMatchId: created[match.loserTo.index]!.id, loserNextSlot: match.loserTo.slot } : {}),
        } });
        for (const [index, match] of bracket.entries()) if (match.byeWinner) await progressWinner(tx, created[index]!.id, match.byeWinner);
        await settleAutomaticByes(tx, t.id);
        await audit(tx, user(response), "TOURNAMENT_DOUBLE_BRACKET_GENERATED", "Tournament", t.id, { participants: players.length, matches: created.length, participantOrder });
        return tx.tournamentMatch.findMany({ where: { tournamentId: t.id }, orderBy: { matchNumber: "asc" } });
      }
      const rounds = roundRobinSchedule(participantOrder);
      let matchNumber = 0;
      const data = rounds.flatMap((fixtures, roundIndex) => fixtures.map(([participantAId, participantBId]) => ({ tournamentId: t.id, phase: t.format === "LEAGUE" ? "LEAGUE" : "ROUND_ROBIN", round: roundIndex + 1, matchNumber: ++matchNumber, participantAId, participantBId })));
      const created = await tx.tournamentMatch.createMany({ data });
      await audit(tx, user(response), "TOURNAMENT_MATCHES_GENERATED", "Tournament", t.id, { format: t.format, participants: players.length, matches: created.count, participantOrder });
      return tx.tournamentMatch.findMany({ where: { tournamentId: t.id }, orderBy: { matchNumber: "asc" } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    response.status(201).json(matches);
  } catch (error) { if ((error as any).status) return response.status((error as any).status).json({ error: (error as Error).message }); next(error); }
});

router.post("/:id/matches/regenerate", async (request, response, next) => {
  if (user(response).role !== "ADMIN") return response.status(403).json({ error: "Administrator role required" });
  try {
    const matches = await prisma.$transaction(async tx => {
      const tournament = await tx.tournament.findUnique({ where: { id: request.params.id } });
      if (!tournament) throw Object.assign(new Error("Tournament not found"), { status: 404 });
      if (tournament.format === "GROUPS_KNOCKOUT") throw Object.assign(new Error("Regenerate groups from the groups page; group qualification cannot be reset here"), { status: 409 });
      const existing = await tx.tournamentMatch.findMany({ where: { tournamentId: tournament.id }, select: { status: true, scheduledAt: true, scheduledEndAt: true, tableId: true, score: true, winnerId: true } });
      const canDiscard = existing.every(match => {
        const score = match.score && typeof match.score === "object" && !Array.isArray(match.score) ? match.score as Record<string, unknown> : null;
        const pending = match.status === "PENDING" && !match.scheduledAt && !match.scheduledEndAt && !match.tableId && match.score === null;
        const bye = match.status === "COMPLETED" && Boolean(match.winnerId) && !match.scheduledAt && !match.scheduledEndAt && !match.tableId && score?.bye === true;
        const empty = match.status === "CANCELLED" && !match.scheduledAt && !match.scheduledEndAt && !match.tableId && score?.empty === true;
        return pending || bye || empty;
      });
      if (!canDiscard) throw Object.assign(new Error("Matches can only be regenerated before scheduling or recording real results"), { status: 409 });
      const players = await tx.tournamentParticipant.findMany({ where: { tournamentId: tournament.id, status: { in: ["CONFIRMED", "PAID"] } }, orderBy: [{ seed: "asc" }, { joinedAt: "asc" }] });
      if (players.length < 2) throw Object.assign(new Error("At least two confirmed participants are required"), { status: 409 });
      const participantOrder = makeEarlyRoundsDraw(players, tournament.format);
      await tx.tournamentMatch.deleteMany({ where: { tournamentId: tournament.id } });
      await tx.tournamentStanding.deleteMany({ where: { tournamentId: tournament.id } });
      let generated;
      if (tournament.format === "SINGLE_ELIMINATION") generated = await createSingleBracket(tx, tournament.id, participantOrder);
      else if (tournament.format === "DOUBLE_ELIMINATION") {
        const bracket = doubleElimination(participantOrder);
        const created = [];
        for (const match of bracket) created.push(await tx.tournamentMatch.create({ data: { tournamentId: tournament.id, matchNumber: created.length + 1, phase: match.phase, round: match.round, participantAId: match.a, participantBId: match.b, ...(match.inactive ? { status: "CANCELLED" as const, score: { bye: true, empty: true } } : match.byeWinner ? { winnerId: match.byeWinner, status: "COMPLETED" as const, score: { bye: true } } : {}) } }));
        for (const [index, match] of bracket.entries()) await tx.tournamentMatch.update({ where: { id: created[index]!.id }, data: {
          ...(match.winnerTo ? { winnerNextMatchId: created[match.winnerTo.index]!.id, winnerNextSlot: match.winnerTo.slot } : {}),
          ...(match.loserTo ? { loserNextMatchId: created[match.loserTo.index]!.id, loserNextSlot: match.loserTo.slot } : {}),
        } });
        for (const [index, match] of bracket.entries()) if (match.byeWinner) await progressWinner(tx, created[index]!.id, match.byeWinner);
        await settleAutomaticByes(tx, tournament.id);
        generated = await tx.tournamentMatch.findMany({ where: { tournamentId: tournament.id }, orderBy: { matchNumber: "asc" } });
      } else {
        let matchNumber = 0;
        const data = roundRobinSchedule(participantOrder).flatMap((fixtures, roundIndex) => fixtures.map(([participantAId, participantBId]) => ({ tournamentId: tournament.id, phase: tournament.format === "LEAGUE" ? "LEAGUE" : "ROUND_ROBIN", round: roundIndex + 1, matchNumber: ++matchNumber, participantAId, participantBId })));
        await tx.tournamentMatch.createMany({ data });
        generated = await tx.tournamentMatch.findMany({ where: { tournamentId: tournament.id }, orderBy: { matchNumber: "asc" } });
      }
      await audit(tx, user(response), "TOURNAMENT_MATCHES_REGENERATED", "Tournament", tournament.id, { format: tournament.format, removedMatches: existing.length, generatedMatches: generated.length, participantOrder });
      return generated;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    response.status(201).json(matches);
  } catch (error) { if ((error as any).status) return response.status((error as any).status).json({ error: (error as Error).message }); next(error); }
});

router.post("/:id/groups/qualify", async (request, response, next) => {
  try {
    const result = await prisma.$transaction(async tx => {
      const t = await tx.tournament.findUnique({ where: { id: request.params.id } });
      if (!t || t.format !== "GROUPS_KNOCKOUT") throw Object.assign(new Error("Groups knockout tournament not found"), { status: 404 });
      const remaining = await tx.tournamentMatch.count({ where: { tournamentId: t.id, phase: "GROUP", status: { notIn: ["COMPLETED", "FORFEIT"] } } });
      if (remaining) throw Object.assign(new Error("All group matches must finish before qualification"), { status: 409 });
      if (await tx.tournamentMatch.count({ where: { tournamentId: t.id, phase: "KNOCKOUT" } })) throw Object.assign(new Error("Knockout matches have already been generated"), { status: 409 });
      const groups = await tx.tournamentGroup.findMany({ where: { tournamentId: t.id }, orderBy: { name: "asc" } });
      const qualified: string[] = [];
      for (const group of groups) {
        const standings = await tx.tournamentStanding.findMany({ where: { tournamentId: t.id, groupName: group.name }, orderBy: { position: "asc" }, take: t.qualifiersPerGroup });
        qualified.push(...standings.map(s => s.participantId));
      }
      if (qualified.length < 2) throw Object.assign(new Error("At least two qualified participants are required"), { status: 409 });
      const offset = await tx.tournamentMatch.count({ where: { tournamentId: t.id } });
      const drawOrder = shuffleParticipants(qualified);
      const created = await createSingleBracket(tx, t.id, drawOrder, offset);
      await audit(tx, user(response), "TOURNAMENT_GROUP_QUALIFIERS_GENERATED", "Tournament", t.id, { qualified, drawOrder });
      return created;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    response.status(201).json(result);
  } catch (error) { if ((error as any).status) return response.status((error as any).status).json({ error: (error as Error).message }); next(error); }
});

router.patch("/:id/matches/:matchId/schedule", async (request, response, next) => {
  const at = new Date(request.body?.scheduledAt);
  if (!Number.isFinite(+at) || typeof request.body?.tableId !== "string") return bad(response, "A valid match time and table are required");
  try {
    const match = await prisma.$transaction(async tx => {
      const current = await tx.tournamentMatch.findFirst({ where: { id: request.params.matchId, tournamentId: request.params.id }, include: { tournament: true } });
      if (!current) throw Object.assign(new Error("Match not found"), { status: 404 });
      if (!["PENDING", "SCHEDULED"].includes(current.status)) throw Object.assign(new Error("Only pending or scheduled matches can be rescheduled"), { status: 409 });
      if (!current.participantAId || !current.participantBId) throw Object.assign(new Error("This match is waiting for both opponents before it can be scheduled"), { status: 409 });
      const table = await tx.billiardTable.findUnique({ where: { id: request.body.tableId } });
      if (!table || !table.active || table.kind === "SNOOKER") throw Object.assign(new Error("Tournament matches require an active English pool or Arena table"), { status: 400 });
      await tx.$queryRaw`SELECT id FROM BilliardTable WHERE id = ${table.id} FOR UPDATE`;
      const end = new Date(+at + 60 * 60_000);
      const collision = await tx.tournamentMatch.findFirst({ where: { id: { not: current.id }, tableId: table.id, status: { notIn: ["CANCELLED", "COMPLETED", "FORFEIT"] }, scheduledAt: { lt: end }, scheduledEndAt: { gt: at } } });
      if (collision) throw Object.assign(new Error("This table is already assigned to an overlapping tournament match"), { status: 409 });
      const ordinaryGame = await tx.game.findFirst({ where: { tableId: table.id, status: "ACTIVE" } });
      if (ordinaryGame && +at <= Date.now() && +end > Date.now()) throw Object.assign(new Error("This table currently has an active ordinary game"), { status: 409 });
      const updated = await tx.tournamentMatch.update({ where: { id: current.id }, data: { tableId: table.id, scheduledAt: at, scheduledEndAt: end, status: "SCHEDULED" } });
      await audit(tx, user(response), "TOURNAMENT_MATCH_SCHEDULED", "TournamentMatch", updated.id, { tableId: table.id, scheduledAt: at.toISOString() });
      return updated;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    response.json(match);
  } catch (error) { if ((error as any).status) return response.status((error as any).status).json({ error: (error as Error).message }); next(error); }
});
router.post("/:id/matches/:matchId/start", async (request, response, next) => {
  try {
    const match = await prisma.$transaction(async tx => {
      const m = await tx.tournamentMatch.findFirst({ where: { id: request.params.matchId, tournamentId: request.params.id } });
      if (!m) throw Object.assign(new Error("Match not found"), { status: 404 });
      if (!m.participantAId || !m.participantBId) throw Object.assign(new Error("This match cannot start until both opponents are known"), { status: 409 });
      if (m.status !== "SCHEDULED") throw Object.assign(new Error("Only scheduled matches can start"), { status: 409 });
      if (m.tableId && await tx.game.findFirst({ where: { tableId: m.tableId, status: "ACTIVE" } })) throw Object.assign(new Error("The assigned table has an active ordinary game"), { status: 409 });
      if (m.tableId && await tx.tournamentMatch.findFirst({ where: { id: { not: m.id }, tableId: m.tableId, status: "IN_PROGRESS" } })) throw Object.assign(new Error("Another tournament match is already using this table"), { status: 409 });
      const result = await tx.tournamentMatch.update({ where: { id: m.id }, data: { status: "IN_PROGRESS", startedAt: new Date() } });
      await tx.tournament.update({ where: { id: request.params.id }, data: { status: "IN_PROGRESS" } });
      await audit(tx, user(response), "TOURNAMENT_MATCH_STARTED", "TournamentMatch", m.id, {});
      return result;
    });
    response.json(match);
  } catch (error) { if ((error as any).status) return response.status((error as any).status).json({ error: (error as Error).message }); next(error); }
});
router.post("/:id/matches/:matchId/score-links", async (request, response, next) => {
  try {
    const result = await prisma.$transaction(async tx => {
      const match = await tx.tournamentMatch.findFirst({ where: { id: request.params.matchId, tournamentId: request.params.id }, include: { participantA: true, participantB: true } });
      if (!match || !match.participantAId || !match.participantBId || !match.participantA || !match.participantB) throw Object.assign(new Error("Both players must be assigned before creating score QR codes"), { status: 409 });
      if (!["PENDING", "SCHEDULED", "IN_PROGRESS"].includes(match.status)) throw Object.assign(new Error("Score QR codes are available while the match is open"), { status: 409 });
      const tokenA = randomBytes(24).toString("base64url");
      const tokenB = randomBytes(24).toString("base64url");
      await tx.tournamentMatch.update({ where: { id: match.id }, data: { scoreEntryTokenA: tokenA, scoreEntryTokenB: tokenB } });
      await audit(tx, user(response), "TOURNAMENT_SCORE_QR_CREATED", "TournamentMatch", match.id, { matchNumber: match.matchNumber });
      return { matchNumber: match.matchNumber, participantA: match.participantA.displayName, participantB: match.participantB.displayName, tokenA, tokenB };
    });
    response.status(201).json(result);
  } catch (error) { if ((error as any).status) return response.status((error as any).status).json({ error: (error as Error).message }); next(error); }
});
router.post("/:id/matches/:matchId/score-approval", async (request, response, next) => {
  if (user(response).role !== "ADMIN") return response.status(403).json({ error: "Tournament manager role required to validate player scores" });
  const decision = request.body?.decision;
  if (decision !== "APPROVE" && decision !== "REJECT") return bad(response, "Choose whether to approve or reject the player-submitted score");
  try {
    const result = await prisma.$transaction(async tx => {
      const match = await tx.tournamentMatch.findFirst({ where: { id: request.params.matchId, tournamentId: request.params.id }, include: { tournament: true } });
      if (!match || !["AWAITING_MANAGER", "DISPUTED"].includes(match.scoreProposalStatus ?? "") || !Array.isArray(match.scoreProposal)) throw Object.assign(new Error("There is no player score waiting for manager review"), { status: 409 });
      if (!["PENDING", "SCHEDULED", "IN_PROGRESS"].includes(match.status)) throw Object.assign(new Error("This match is already closed"), { status: 409 });
      const sets = match.scoreProposal as { a: number; b: number }[];
      if (decision === "APPROVE") return approvePlayerScore(tx, match, sets, user(response));
      const reason = typeof request.body?.reason === "string" && request.body.reason.trim().length >= 5 ? request.body.reason.trim() : "Score rejected by tournament manager";
      const rejected = await tx.tournamentMatch.update({ where: { id: match.id }, data: { scoreProposalStatus: "REJECTED" } });
      await tx.tournamentMatchRevision.create({ data: { matchId: match.id, previousScore: Prisma.JsonNull, nextScore: sets, reason, action: "MANAGER_REJECTION", actorUserId: user(response).id } });
      await audit(tx, user(response), "TOURNAMENT_PLAYER_SCORE_REJECTED", "TournamentMatch", match.id, { score: sets, reason });
      return rejected;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    response.json(result);
  } catch (error) { if ((error as any).status) return response.status((error as any).status).json({ error: (error as Error).message }); if (error instanceof Error) return response.status(400).json({ error: error.message }); next(error); }
});
router.post("/:id/matches/:matchId/result", async (request, response, next) => {
  const b = request.body ?? {};
  if (!Array.isArray(b.sets) || !b.sets.length) return bad(response, "Enter the set score");
  try {
    const result = await prisma.$transaction(async tx => {
      const match = await tx.tournamentMatch.findFirst({ where: { id: request.params.matchId, tournamentId: request.params.id }, include: { tournament: true } });
      if (!match || !match.participantAId || !match.participantBId) throw Object.assign(new Error("Match is not ready for a result"), { status: 409 });
      const isCorrection = match.status === "COMPLETED" || match.status === "FORFEIT";
      if (isCorrection && (user(response).role !== "ADMIN" || typeof b.reason !== "string" || b.reason.trim().length < 5)) throw Object.assign(new Error("Correcting a result requires administrator access and a reason"), { status: 403 });
      if (!isCorrection && user(response).role !== "ADMIN") throw Object.assign(new Error("Only the tournament manager can enter a score manually"), { status: 403 });
      if (!isCorrection && !["PENDING", "SCHEDULED", "IN_PROGRESS"].includes(match.status)) throw Object.assign(new Error("Match must be pending, scheduled, or in progress before score entry"), { status: 409 });
      const bestOf = (match.tournament.scoringConfig as { bestOf?: number }).bestOf ?? 3;
      const score = validateSetScore(b.sets, bestOf);
      const winnerId = score.winner === "a" ? match.participantAId : match.participantBId;
      const loserId = winnerId === match.participantAId ? match.participantBId : match.participantAId;
      if (isCorrection) await tx.tournamentMatchRevision.create({ data: { matchId: match.id, previousScore: match.score ?? Prisma.JsonNull, nextScore: b.sets, reason: b.reason.trim(), action: "CORRECTION", actorUserId: user(response).id } });
      const updated = await tx.tournamentMatch.update({ where: { id: match.id }, data: { status: "COMPLETED", score: b.sets, winnerId, ...(["AWAITING_MANAGER", "DISPUTED"].includes(match.scoreProposalStatus ?? "") ? { scoreProposalStatus: "CONFIRMED" } : {}) } });
      await progressWinner(tx, match.id, winnerId);
      await progressLoser(tx, match.id, loserId);
      await tx.tournamentMatchScore.deleteMany({ where: { matchId: match.id } });
      await tx.tournamentMatchScore.createMany({ data: (b.sets as { a: number; b: number }[]).flatMap((set, index) => [
        { matchId: match.id, participantId: match.participantAId!, segmentNumber: index + 1, score: set.a, framesWon: set.a > set.b ? 1 : 0 },
        { matchId: match.id, participantId: match.participantBId!, segmentNumber: index + 1, score: set.b, framesWon: set.b > set.a ? 1 : 0 },
      ]) });
      await settleAutomaticByes(tx, match.tournamentId);
      await setGrandFinalReset(tx, match.tournament, match, winnerId);
      await audit(tx, user(response), isCorrection ? "TOURNAMENT_RESULT_CORRECTED" : "TOURNAMENT_RESULT_VALIDATED", "TournamentMatch", match.id, { winnerId, score: b.sets, ...(isCorrection ? { reason: b.reason.trim() } : {}) });
      await rebuildStandings(tx, match.tournamentId);
      return updated;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    response.json(result);
  } catch (error) { if ((error as any).status) return response.status((error as any).status).json({ error: (error as Error).message }); if (error instanceof Error) return response.status(400).json({ error: error.message }); next(error); }
});
router.post("/:id/matches/:matchId/forfeit", async (request, response, next) => {
  const { winnerId, reason } = request.body ?? {};
  if (typeof winnerId !== "string" || typeof reason !== "string" || reason.trim().length < 5) return bad(response, "A winner and forfeit reason are required");
  try {
    const match = await prisma.$transaction(async tx => {
      const m = await tx.tournamentMatch.findFirst({ where: { id: request.params.matchId, tournamentId: request.params.id } });
      if (!m || !m.participantAId || !m.participantBId || ![m.participantAId, m.participantBId].includes(winnerId)) throw Object.assign(new Error("A forfeit requires two known opponents and one of them as the winner"), { status: 400 });
      if (["COMPLETED", "FORFEIT", "CANCELLED"].includes(m.status)) throw Object.assign(new Error("Match is already closed"), { status: 409 });
      const appearances = await tx.tournamentMatch.findMany({ where: { tournamentId: m.tournamentId, OR: [{ participantAId: winnerId }, { participantBId: winnerId }, { winnerId }] }, select: { phase: true, round: true, status: true, winnerId: true, score: true } });
      const existingNoPlayWins = appearances.filter(previous => {
        return previous.winnerId === winnerId && previous.status === "FORFEIT";
      }).length;
      if (existingNoPlayWins >= 1) throw Object.assign(new Error("A player can advance by forfeit only once per tournament"), { status: 409 });
      const updated = await tx.tournamentMatch.update({ where: { id: m.id }, data: { status: "FORFEIT", winnerId, score: { forfeit: reason.trim() } } });
      await progressWinner(tx, m.id, winnerId);
      await progressLoser(tx, m.id, winnerId === m.participantAId ? m.participantBId! : m.participantAId!);
      await settleAutomaticByes(tx, m.tournamentId);
      await tx.tournamentMatchRevision.create({ data: { matchId: m.id, previousScore: m.score ?? Prisma.JsonNull, nextScore: { forfeit: reason.trim() }, reason: reason.trim(), action: "FORFEIT", actorUserId: user(response).id } });
      await audit(tx, user(response), "TOURNAMENT_MATCH_FORFEIT", "TournamentMatch", m.id, { winnerId, reason: reason.trim() });
      await rebuildStandings(tx, m.tournamentId);
      return updated;
    });
    response.json(match);
  } catch (error) { if ((error as any).status) return response.status((error as any).status).json({ error: (error as Error).message }); next(error); }
});
router.post("/:id/matches/:matchId/cancel", async (request, response, next) => {
  if (user(response).role !== "ADMIN") return response.status(403).json({ error: "Administrator role required" });
  const reason = request.body?.reason;
  if (typeof reason !== "string" || reason.trim().length < 5) return bad(response, "A cancellation reason is required");
  try {
    const match = await prisma.$transaction(async tx => {
      const current = await tx.tournamentMatch.findFirst({ where: { id: request.params.matchId, tournamentId: request.params.id } });
      if (!current) throw Object.assign(new Error("Match not found"), { status: 404 });
      if (["COMPLETED", "FORFEIT", "CANCELLED"].includes(current.status)) throw Object.assign(new Error("Closed matches cannot be cancelled"), { status: 409 });
      const updated = await tx.tournamentMatch.update({ where: { id: current.id }, data: { status: "CANCELLED", score: { cancellation: reason.trim() } } });
      await tx.tournamentMatchRevision.create({ data: { matchId: current.id, previousScore: current.score ?? Prisma.JsonNull, nextScore: { cancellation: reason.trim() }, reason: reason.trim(), action: "CANCELLED", actorUserId: user(response).id } });
      await audit(tx, user(response), "TOURNAMENT_MATCH_CANCELLED", "TournamentMatch", current.id, { reason: reason.trim() });
      return updated;
    });
    response.json(match);
  } catch (error) { if ((error as any).status) return response.status((error as any).status).json({ error: (error as Error).message }); next(error); }
});

async function rebuildStandings(tx: Prisma.TransactionClient, tournamentId: string) {
  const tournament = await tx.tournament.findUnique({ where: { id: tournamentId } });
  if (!tournament) return;
  const participants = await tx.tournamentParticipant.findMany({ where: { tournamentId, status: { notIn: ["WITHDRAWN", "DISQUALIFIED"] } }, include: { groupMemberships: { include: { group: true } } } });
  const matches = await tx.tournamentMatch.findMany({ where: { tournamentId, status: { in: ["COMPLETED", "FORFEIT"] }, participantAId: { not: null }, participantBId: { not: null } } });
  const map = new Map(participants.map(p => [p.id, { p, played: 0, won: 0, lost: 0, points: 0, frameDifference: 0 }]));
  for (const m of matches) {
    const a = map.get(m.participantAId!), b = map.get(m.participantBId!); if (!a || !b) continue;
    a.played++; b.played++; const raw = Array.isArray(m.score) ? m.score as unknown as { a: number; b: number }[] : [];
    const setsA = raw.filter(s => s.a > s.b).length, setsB = raw.filter(s => s.b > s.a).length;
    a.frameDifference += setsA - setsB; b.frameDifference += setsB - setsA;
    const winner = m.winnerId === a.p.id ? a : b; const loser = winner === a ? b : a; winner.won++; winner.points += 3; loser.lost++;
  }
  await tx.tournamentStanding.deleteMany({ where: { tournamentId } });
  const byGroup = new Map<string, typeof map extends Map<string, infer V> ? V[] : never>();
  for (const row of map.values()) {
    const groups = row.p.groupMemberships.length ? row.p.groupMemberships.map(g => g.group.name) : [""];
    for (const group of groups) { const bucket = byGroup.get(group) ?? []; bucket.push(row); byGroup.set(group, bucket); }
  }
  for (const [groupName, rows] of byGroup) {
    const configured: ("wins" | "points" | "setDifference" | "headToHead")[] = Array.isArray(tournament.tieBreakers) ? tournament.tieBreakers.filter((value): value is "wins" | "points" | "setDifference" | "headToHead" => ["wins", "points", "setDifference", "headToHead"].includes(String(value))) : ["wins", "points", "setDifference", "headToHead"];
    const headToHead = new Map<string, string>();
    for (const match of matches.filter(m => m.groupId && rows.some(r => r.p.id === m.participantAId) && rows.some(r => r.p.id === m.participantBId))) {
      if (match.winnerId && match.participantAId && match.participantBId) headToHead.set(`${match.winnerId}:${match.winnerId === match.participantAId ? match.participantBId : match.participantAId}`, "win");
    }
    const ordered = rankStandings(rows.map(r => ({ id: r.p.id, wins: r.won, points: r.points, setDifference: r.frameDifference })), configured, headToHead).map((ranked, index) => ({ ...rows.find(r => r.p.id === ranked.id)!, position: index + 1 }));
    await tx.tournamentStanding.createMany({ data: ordered.map(r => ({ tournamentId, participantId: r.p.id, groupName: groupName || null, played: r.played, won: r.won, lost: r.lost, points: r.points, frameDifference: r.frameDifference, position: r.position })) });
  }
}

async function progressWinner(tx: Prisma.TransactionClient, matchId: string, winnerId: string) {
  const source = await tx.tournamentMatch.findUnique({ where: { id: matchId }, select: { status: true, winnerId: true, winnerNextMatchId: true, winnerNextSlot: true } });
  if (!source || !["COMPLETED", "FORFEIT"].includes(source.status) || source.winnerId !== winnerId) throw Object.assign(new Error("Only the recorded match winner can advance to the next round"), { status: 409 });
  if (!source?.winnerNextMatchId || !source.winnerNextSlot) return;
  const next = await tx.tournamentMatch.findUnique({ where: { id: source.winnerNextMatchId } });
  if (!next) return;
  await progressParticipant(tx, next.id, source.winnerNextSlot, winnerId);
}
async function progressLoser(tx: Prisma.TransactionClient, matchId: string, loserId: string) {
  const source = await tx.tournamentMatch.findUnique({ where: { id: matchId }, select: { status: true, winnerId: true, loserNextMatchId: true, loserNextSlot: true } });
  if (!source || !["COMPLETED", "FORFEIT"].includes(source.status) || source.winnerId === loserId) throw Object.assign(new Error("Only the defeated player can enter the losers bracket"), { status: 409 });
  if (!source?.loserNextMatchId || !source.loserNextSlot) return;
  await progressParticipant(tx, source.loserNextMatchId, source.loserNextSlot, loserId);
}
async function progressParticipant(tx: Prisma.TransactionClient, targetId: string, slot: string, participantId: string) {
  await checkProgressParticipant(tx, targetId, slot, participantId);
  const next = await tx.tournamentMatch.findUnique({ where: { id: targetId } });
  if (!next) return;
  const field = slot === "A" ? "participantAId" : "participantBId";
  const present = next[field];
  if (present === participantId) return;
  const autoBye = next.status === "COMPLETED" && Boolean(next.score && typeof next.score === "object" && "bye" in next.score && next.score.bye === true);
  if (present && ["IN_PROGRESS", "COMPLETED", "FORFEIT"].includes(next.status) && !autoBye) throw Object.assign(new Error("A downstream match has started; correct it first"), { status: 409 });
  await tx.tournamentMatch.update({ where: { id: next.id }, data: { [field]: participantId, ...(autoBye ? { status: "PENDING", winnerId: null, score: Prisma.DbNull } : {}) } });
}
async function setGrandFinalReset(tx: Prisma.TransactionClient, tournament: { id: string; format: string; scoringConfig: Prisma.JsonValue }, match: { phase: string; round: number; participantAId: string | null; participantBId: string | null }, winnerId: string) {
  if (match.phase !== "GRAND_FINAL" || tournament.format !== "DOUBLE_ELIMINATION") return;
  const scoring = tournament.scoringConfig as { doubleFinalReset?: boolean };
  const reset = await tx.tournamentMatch.findFirst({ where: { tournamentId: tournament.id, phase: "GRAND_FINAL_RESET" } });
  if (scoring.doubleFinalReset !== false && winnerId === match.participantBId) {
    if (reset && !["PENDING", "SCHEDULED"].includes(reset.status)) throw Object.assign(new Error("Correct the reset final before changing the grand final result"), { status: 409 });
    if (reset) await tx.tournamentMatch.update({ where: { id: reset.id }, data: { participantAId: match.participantAId, participantBId: match.participantBId, status: "PENDING", winnerId: null, score: Prisma.DbNull } });
    else await tx.tournamentMatch.create({ data: { tournamentId: tournament.id, matchNumber: (await tx.tournamentMatch.count({ where: { tournamentId: tournament.id } })) + 1, phase: "GRAND_FINAL_RESET", round: match.round + 1, participantAId: match.participantAId, participantBId: match.participantBId } });
  } else if (reset) {
    if (!["PENDING", "SCHEDULED"].includes(reset.status)) throw Object.assign(new Error("Correct the reset final before changing the grand final result"), { status: 409 });
    await tx.tournamentMatch.update({ where: { id: reset.id }, data: { status: "CANCELLED", score: { bye: true, empty: true }, participantAId: null, participantBId: null } });
  }
}
async function checkProgressParticipant(tx: Prisma.TransactionClient, targetId: string | null, slot: string | null, participantId: string) {
  if (!targetId || !slot) return;
  const next = await tx.tournamentMatch.findUnique({ where: { id: targetId } });
  if (!next) return;
  const present = slot === "A" ? next.participantAId : next.participantBId;
  const autoBye = next.status === "COMPLETED" && Boolean(next.score && typeof next.score === "object" && "bye" in next.score && next.score.bye === true);
  if (present && present !== participantId && ["IN_PROGRESS", "COMPLETED", "FORFEIT"].includes(next.status) && !autoBye) throw Object.assign(new Error("A downstream match has started; correct it first"), { status: 409 });
}
async function settleAutomaticByes(tx: Prisma.TransactionClient, tournamentId: string) {
  let advanced = true;
  while (advanced) {
    advanced = false;
    const pending = await tx.tournamentMatch.findMany({ where: { tournamentId, phase: { in: ["WINNERS", "LOSERS", "GRAND_FINAL", "KNOCKOUT"] }, status: "PENDING" } });
    for (const match of pending) {
      const incoming = await tx.tournamentMatch.findMany({ where: { OR: [{ winnerNextMatchId: match.id }, { loserNextMatchId: match.id }] } });
      if (!incoming.length || incoming.some(source => !["COMPLETED", "FORFEIT", "CANCELLED"].includes(source.status))) continue;
      const entrant = match.participantAId ?? match.participantBId;
      if (match.participantAId && match.participantBId) continue;
      if (!entrant) {
        await tx.tournamentMatch.update({ where: { id: match.id }, data: { status: "CANCELLED", score: { bye: true, empty: true } } });
        advanced = true;
        continue;
      }
      await tx.tournamentMatch.update({ where: { id: match.id }, data: { status: "COMPLETED", winnerId: entrant, score: { bye: true } } });
      await progressWinner(tx, match.id, entrant);
      advanced = true;
    }
  }
}

async function repairMissingBracketProgression(tournamentId: string) {
  const hasMatches = await prisma.tournamentMatch.count({ where: { tournamentId } });
  if (!hasMatches) return;
  await prisma.$transaction(async tx => {
    const decided = await tx.tournamentMatch.findMany({
      where: { tournamentId, status: { in: ["COMPLETED", "FORFEIT"] }, winnerId: { not: null } },
      orderBy: { matchNumber: "asc" },
      select: { id: true, winnerId: true, participantAId: true, participantBId: true, winnerNextMatchId: true, winnerNextSlot: true, loserNextMatchId: true, loserNextSlot: true },
    });
    for (const source of decided) {
      const fillSlot = async (targetId: string | null, slot: string | null, participantId: string | null) => {
        if (!targetId || !slot || !participantId) return;
        const target = await tx.tournamentMatch.findUnique({ where: { id: targetId }, select: { participantAId: true, participantBId: true } });
        if (!target) return;
        const field = slot === "A" ? "participantAId" : "participantBId";
        if (target[field] === null) await tx.tournamentMatch.update({ where: { id: targetId }, data: { [field]: participantId } });
      };
      await fillSlot(source.winnerNextMatchId, source.winnerNextSlot, source.winnerId);
      const loserId = source.winnerId === source.participantAId ? source.participantBId : source.participantAId;
      await fillSlot(source.loserNextMatchId, source.loserNextSlot, loserId);
    }
    await settleAutomaticByes(tx, tournamentId);
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

async function createSingleBracket(tx: Prisma.TransactionClient, tournamentId: string, participantIds: string[], matchOffset = 0) {
  const bracket = singleElimination(participantIds);
  const created = [];
  for (const match of bracket) created.push(await tx.tournamentMatch.create({ data: { tournamentId, matchNumber: matchOffset + created.length + 1, phase: "KNOCKOUT", round: match.round, participantAId: match.a, participantBId: match.b, ...(match.inactive ? { status: "CANCELLED" as const, score: { bye: true, empty: true } } : match.byeWinner ? { winnerId: match.byeWinner, status: "COMPLETED" as const, score: { bye: true } } : {}) } }));
  for (const [index, match] of bracket.entries()) {
    if (match.winnerTo) await tx.tournamentMatch.update({ where: { id: created[index]!.id }, data: { winnerNextMatchId: created[match.winnerTo.index]!.id, winnerNextSlot: match.winnerTo.slot } });
  }
  return tx.tournamentMatch.findMany({ where: { tournamentId }, orderBy: { matchNumber: "asc" } });
}

router.get("/:id/finance", async (request, response, next) => {
  try {
    const [payments, prizes, counts] = await Promise.all([
      prisma.tournamentPayment.findMany({ where: { tournamentId: request.params.id }, include: { participant: true }, orderBy: { paidAt: "desc" } }),
      prisma.tournamentPrizeAward.findMany({ where: { prize: { tournamentId: request.params.id } }, include: { participant: true, prize: true }, orderBy: { awardedAt: "desc" } }),
      prisma.tournamentParticipant.groupBy({ by: ["status"], where: { tournamentId: request.params.id }, _count: true }),
    ]);
    response.json({ payments, prizes, entryIncomeMinor: payments.reduce((sum, x) => sum + x.amountMinor, 0), prizesPaidMinor: prizes.filter(x => x.paidAt).reduce((sum, x) => sum + x.amountMinor, 0), prizeOutstandingMinor: prizes.filter(x => !x.paidAt).reduce((sum, x) => sum + x.amountMinor, 0), participants: counts });
  } catch (error) { next(error); }
});
router.patch("/:id/prizes", async (request, response, next) => {
  if (user(response).role !== "ADMIN") return response.status(403).json({ error: "Administrator role required" });
  const prizes = request.body?.prizes;
  if (!Array.isArray(prizes) || prizes.length > 20 || prizes.some((p: any) => !Number.isInteger(p.place) || p.place < 1 || !p.name?.trim() || !Number.isInteger(p.valueMinor) || p.valueMinor < 0)) return bad(response, "Prize places and cash amounts are invalid");
  try {
    const result = await prisma.$transaction(async tx => {
      const tournament = await tx.tournament.findUnique({ where: { id: request.params.id } });
      if (!tournament) throw Object.assign(new Error("Tournament not found"), { status: 404 });
      if (prizes.reduce((sum: number, item: any) => sum + item.valueMinor, 0) > tournament.prizePoolMinor) throw Object.assign(new Error("Prize distribution exceeds the configured cash prize pool"), { status: 409 });
      const existingAwards = await tx.tournamentPrizeAward.count({ where: { prize: { tournamentId: tournament.id } } });
      if (existingAwards) throw Object.assign(new Error("Prize distribution cannot change after awards have been recorded"), { status: 409 });
      await tx.tournamentPrize.deleteMany({ where: { tournamentId: tournament.id } });
      const saved = [];
      for (const prize of prizes) saved.push(await tx.tournamentPrize.create({ data: { tournamentId: tournament.id, place: prize.place, name: prize.name.trim(), valueMinor: prize.valueMinor } }));
      await audit(tx, user(response), "TOURNAMENT_PRIZES_CONFIGURED", "Tournament", tournament.id, { prizes: prizes.map((p: any) => ({ place: p.place, valueMinor: p.valueMinor })) });
      return saved;
    });
    response.json(result);
  } catch (error) { if ((error as any).status) return response.status((error as any).status).json({ error: (error as Error).message }); next(error); }
});
router.post("/:id/prizes/:prizeId/awards", async (request, response, next) => {
  const participantId = request.body?.participantId;
  const idempotencyKey = request.body?.idempotencyKey;
  if (typeof participantId !== "string" || typeof idempotencyKey !== "string" || idempotencyKey.length < 8) return bad(response, "Participant and idempotency key are required");
  try {
    const award = await prisma.$transaction(async tx => {
      const prize = await tx.tournamentPrize.findFirst({ where: { id: request.params.prizeId, tournamentId: request.params.id } });
      const participant = await tx.tournamentParticipant.findFirst({ where: { id: participantId, tournamentId: request.params.id } });
      if (!prize || !participant) throw Object.assign(new Error("Prize or tournament participant not found"), { status: 404 });
      const repeated = await tx.tournamentPrizeAward.findUnique({ where: { idempotencyKey } });
      if (repeated) return repeated;
      const paidAndPending = await tx.tournamentPrizeAward.aggregate({ where: { prize: { tournamentId: request.params.id } }, _sum: { amountMinor: true } });
      if ((paidAndPending._sum.amountMinor ?? 0) + prize.valueMinor > (await tx.tournament.findUniqueOrThrow({ where: { id: request.params.id } })).prizePoolMinor) throw Object.assign(new Error("Prize awards exceed the tournament prize pool"), { status: 409 });
      const created = await tx.tournamentPrizeAward.create({ data: { prizeId: prize.id, participantId, amountMinor: prize.valueMinor, idempotencyKey } });
      await audit(tx, user(response), "TOURNAMENT_CASH_PRIZE_AWARDED", "TournamentPrizeAward", created.id, { participantId, place: prize.place, amountMinor: created.amountMinor, method: "CASH" });
      return created;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    response.status(201).json(award);
  } catch (error) { if ((error as any).status) return response.status((error as any).status).json({ error: (error as Error).message }); next(error); }
});
router.post("/:id/prize-awards/:awardId/pay", async (request, response, next) => {
  if (user(response).role !== "ADMIN") return response.status(403).json({ error: "Administrator role required" });
  try {
    const award = await prisma.$transaction(async tx => {
      const current = await tx.tournamentPrizeAward.findFirst({ where: { id: request.params.awardId, prize: { tournamentId: request.params.id } } });
      if (!current) throw Object.assign(new Error("Prize award not found"), { status: 404 });
      if (current.paidAt) return current;
      const result = await tx.tournamentPrizeAward.update({ where: { id: current.id }, data: { paidAt: new Date(), paidById: user(response).id } });
      await audit(tx, user(response), "TOURNAMENT_CASH_PRIZE_PAID", "TournamentPrizeAward", result.id, { participantId: result.participantId, amountMinor: result.amountMinor, method: "CASH" });
      return result;
    });
    response.json(award);
  } catch (error) { if ((error as any).status) return response.status((error as any).status).json({ error: (error as Error).message }); next(error); }
});
router.get("/:id/standings", async (request, response, next) => {
  try { response.json(await prisma.tournamentStanding.findMany({ where: { tournamentId: request.params.id }, include: { participant: true }, orderBy: [{ groupName: "asc" }, { position: "asc" }] })); }
  catch (error) { next(error); }
});
router.get("/:id/available-tables", async (_request, response, next) => {
  try { response.json(await prisma.billiardTable.findMany({ where: { active: true, kind: { in: ["ENGLISH_CLASSIC", "ARENA"] } }, orderBy: { number: "asc" } })); }
  catch (error) { next(error); }
});
export { router as tournamentRouter };

export async function applyOfflineTournamentResult(tx: Prisma.TransactionClient, actorUserId: string, input: { tournamentId: string; matchId: string; expectedStatus: "PENDING" | "SCHEDULED" | "IN_PROGRESS"; sets: { a: number; b: number }[] }) {
  const match = await tx.tournamentMatch.findFirst({ where: { id: input.matchId, tournamentId: input.tournamentId }, include: { tournament: true } });
  if (!match || !match.participantAId || !match.participantBId) throw new Error("The tournament match is not available on the server");
  if (match.status !== input.expectedStatus) throw new Error("The match changed on the server; the offline result needs review");
  const bestOf = (match.tournament.scoringConfig as { bestOf?: number }).bestOf ?? 3;
  const score = validateSetScore(input.sets, bestOf);
  const winnerId = score.winner === "a" ? match.participantAId : match.participantBId;
  const loserId = winnerId === match.participantAId ? match.participantBId : match.participantAId;
  const progression = await tx.tournamentMatch.findUnique({ where: { id: match.id }, select: { winnerNextMatchId: true, winnerNextSlot: true, loserNextMatchId: true, loserNextSlot: true } });
  await checkProgressParticipant(tx, progression?.winnerNextMatchId ?? null, progression?.winnerNextSlot ?? null, winnerId);
  await checkProgressParticipant(tx, progression?.loserNextMatchId ?? null, progression?.loserNextSlot ?? null, loserId);
  await setGrandFinalReset(tx, match.tournament, match, winnerId);
  const updated = await tx.tournamentMatch.update({ where: { id: match.id }, data: { status: "COMPLETED", score: input.sets, winnerId } });
  await progressWinner(tx, match.id, winnerId);
  await progressLoser(tx, match.id, loserId);
  await tx.tournamentMatchScore.deleteMany({ where: { matchId: match.id } });
  await tx.tournamentMatchScore.createMany({ data: input.sets.flatMap((set, index) => [
    { matchId: match.id, participantId: match.participantAId!, segmentNumber: index + 1, score: set.a, framesWon: set.a > set.b ? 1 : 0 },
    { matchId: match.id, participantId: match.participantBId!, segmentNumber: index + 1, score: set.b, framesWon: set.b > set.a ? 1 : 0 },
  ]) });
  await settleAutomaticByes(tx, match.tournamentId);
  await audit(tx, { id: actorUserId, role: "EMPLOYEE" }, "TOURNAMENT_RESULT_SYNCED", "TournamentMatch", match.id, { winnerId, score: input.sets });
  await rebuildStandings(tx, match.tournamentId);
  return updated;
}

