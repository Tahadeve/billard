import type { OfflineOperation } from "./offline";
import { createIdempotencyKey } from "./idempotency";

export type Player = { id: string; name: string; memberId?: string | null };
export type ActiveGame = {
  id: string;
  tableId: string;
  status: "ACTIVE" | "COMPLETED";
  startedAt: string;
  endedAt: string | null;
  observations: string | null;
  snookerPriceMinor: number | null;
  players: Player[];
  isChallenge?: boolean;
  challengeWinnerMemberId?: string | null;
  tokenSales: { id?: string; quantity: number; unitPriceMinor: number; totalMinor: number; soldAt?: string }[];
  complimentaryTokens: { id?: string; quantity: number; grantedAt?: string }[];
  payments?: { amountMinor: number; paidAt: string }[];
  loyaltyMembers?: { id: string; fullName: string; phoneNumber: string; pointsBalance: number }[];
};
export type BilliardTable = {
  id: string;
  number: number;
  name: string;
  kind: "ENGLISH_CLASSIC" | "ARENA" | "SNOOKER";
  activeGame: ActiveGame | null;
};
export type GameRecord = ActiveGame & {
  table: BilliardTable;
};
export type Pricing = { currency: "MAD"; timezone: string; rateChangeAt: string; englishTokenUnitMinor: number; englishDayUnitMinor: number; englishEveningUnitMinor: number; snookerDayMinor: number; snookerEveningMinor: number; currentSnookerMinor: number; loyaltyPointsPerToken: number };
export type DailyReport = { date: string; tablesCount: number; activeGamesCount: number; tokensSold: number; complimentaryTokens: number; cashReceivedMinor: number; englishRevenueMinor: number; snookerRevenueMinor: number; englishGames: number; snookerGames: number; revenueByTable: { tableId: string; number: number; name: string; amountMinor: number }[] };
export type DailyStatsPoint = { date: string; cashReceivedMinor: number; englishRevenueMinor: number; snookerRevenueMinor: number; tokensSold: number; complimentaryTokens: number };
export type RangeReport = { from: string; to: string; daily: DailyStatsPoint[]; totals: Omit<DailyStatsPoint, "date"> };
export type TransactionRecord = { id: string; kind: "TOKEN_SALE" | "COMPLIMENTARY_TOKENS" | "SNOOKER_GAME" | "PAYMENT"; quantity: number | null; unitPriceMinor: number | null; amountMinor: number; occurredAt: string; game: { id: string; table: { name: string; number: number; kind: BilliardTable["kind"] } } };
export type SettingsRecord = { id: string; venueName: string; timezone: string; businessStartAt: string; rateChangeAt: string; closingAt: string; englishDayPriceMinor: number; englishEveningPriceMinor: number; snookerDayPriceMinor: number; snookerEveningPriceMinor: number; loyaltyPointsPerToken: number; loyaltyPointsPerGame: number; loyaltyChallengeBonus: number; tables: BilliardTable[] };
export type LoyaltySummary = { members: number; newMembers: number; pointsEarned: number; pointsUsed: number; rewardsGranted: number; rewardsAvailable: number; pointsBalance: number; pointsPerToken: number; pointsPerGame: number; challengeBonus: number; reward: LoyaltyReward | null };
export type LoyaltyReward = { id: string; name: string; requiredPoints: number; rewardTokens: number; isActive: boolean };
export type LoyaltyMemberRow = { id: string; fullName: string; phoneNumber: string; createdAt: string; pointsBalance: number; rewardsAvailable: number; rewardsObtained: number; lastActivity: string };
export type LoyaltyMemberDetail = LoyaltyMemberRow & { transactions: { id: string; type: "EARN" | "REDEEM" | "ADJUSTMENT" | "REVERSAL" | "GAME_EARN" | "CHALLENGE_WIN"; points: number; reason: string | null; createdAt: string; createdBy: { displayName: string } | null; tokenSale: { quantity: number; unitPriceMinor: number; totalMinor: number; game: { table: { name: string } } } | null; sourceGame?: { table: { name: string } } | null }[]; redemptions: { id: string; pointsUsed: number; freeTokensGranted: number; createdAt: string; reward: LoyaltyReward; game: { table: { name: string } }; createdBy: { displayName: string } | null }[]; tokenSales: { id: string; quantity: number; totalMinor: number; soldAt: string; reversedAt: string | null; reversalReason?: string | null; game: { status: "ACTIVE" | "COMPLETED"; table: { name: string } } }[] };
export type MonthlyPlayer = { rank: number; points: number; gamesPlayed: number; challengesWon: number; tournamentsWon: number; member: { id: string; fullName: string; phoneNumber: string } };
export type MonthlyLeaderboard = { month: string; playerOfMonth: MonthlyPlayer | null; ranking: MonthlyPlayer[] };
export type PlayerDirectoryEntry = {
  id: string;
  loyaltyMemberId: string | null;
  fullName: string;
  phoneNumber: string;
  photoUrl: string | null;
  createdAt: string;
  playerPoints: number;
  gamesPlayed: number;
  challengesWon: number;
  billiardGames: { id: string; game: { id: string; startedAt: string; endedAt: string | null; isChallenge: boolean; challengeWinnerMemberId: string | null; table: { name: string }; players: { name: string; memberId: string | null }[] } }[];
  tournamentParticipants: { id: string; tournamentId: string; status: string; tournament: { id: string; name: string; startsAt: string; status: string } }[];
  titles: { tournamentId: string; tournamentName: string; title: string; place: number; awardedAt: string }[];
};
export type AuthUser = { id: string; username: string; displayName: string; role: "ADMIN" | "EMPLOYEE" };
export type StaffUser = AuthUser & { active: boolean; createdAt: string };
export type AuditEntry = { id: string; action: string; entityType: string; entityId: string; details: unknown; occurredAt: string; actor: { id: string; username: string; displayName: string } | null };

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...options,
    headers: { "Content-Type": "application/json", ...options?.headers },
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error ?? `Request failed (${response.status})`);
  return result as T;
}

export const api = {
  authSession: () => request<{ authenticated: boolean; setupRequired?: boolean; user?: AuthUser }>("/api/auth/session"),
  createAdmin: (data: { username: string; displayName: string; password: string }) => request<{ user: AuthUser }>("/api/auth/setup", { method: "POST", body: JSON.stringify(data) }),
  login: (data: { username: string; password: string }) => request<{ user: AuthUser }>("/api/auth/login", { method: "POST", body: JSON.stringify(data) }),
  logout: () => request<void>("/api/auth/logout", { method: "POST", body: "{}" }),
  staffUsers: () => request<StaffUser[]>("/api/users"),
  createStaffUser: (data: { username: string; displayName: string; password: string }) => request<StaffUser>("/api/users", { method: "POST", body: JSON.stringify(data) }),
  setStaffActive: (id: string, active: boolean) => request<StaffUser>(`/api/users/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ active }) }),
  auditLog: () => request<AuditEntry[]>("/api/audit?limit=100"),
  syncOperation: (operation: OfflineOperation) => request<{ status: "SYNCED" | "CONFLICT"; error?: string }>("/api/sync", { method: "POST", body: JSON.stringify(operation) }),
  health: () => request<{ status: string; database: string }>("/api/health"),
  pricing: () => request<Pricing>("/api/pricing"),
  settings: () => request<SettingsRecord>("/api/settings"),
  updateSettings: (data: Partial<Omit<SettingsRecord, "id" | "tables">>) => request<SettingsRecord>("/api/settings", { method: "PATCH", body: JSON.stringify(data) }),
  renameTable: (id: string, name: string) => request<BilliardTable>(`/api/tables/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ name }) }),
  dailyReport: () => request<DailyReport>("/api/reports/daily"),
  rangeReport: (from: string, to: string) => request<RangeReport>(`/api/reports/range?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`),
  transactions: (from: string, to: string) => request<TransactionRecord[]>(`/api/transactions?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`),
  tables: () => request<BilliardTable[]>("/api/tables"),
  games: (status?: "active" | "completed") => request<GameRecord[]>(`/api/games${status ? `?status=${status}` : ""}`),
  startGame: (data: { tableId: string; players: string[]; observations?: string }) => request<GameRecord>("/api/games", { method: "POST", body: JSON.stringify(data) }),
  replacePlayers: (id: string, players: string[]) => request<GameRecord>(`/api/games/${encodeURIComponent(id)}/players`, { method: "PUT", body: JSON.stringify({ players }) }),
  sellTokens: (id: string, quantity: number, expectedUnitPriceMinor: number, memberPhone?: string, idempotencyKey = createIdempotencyKey()) => request(`/api/games/${encodeURIComponent(id)}/token-sales`, { method: "POST", body: JSON.stringify({ quantity, expectedUnitPriceMinor, idempotencyKey, ...(memberPhone ? { memberPhone } : {}) }) }),
  grantTokens: (id: string, quantity: number) => request(`/api/games/${encodeURIComponent(id)}/complimentary-tokens`, { method: "POST", body: JSON.stringify({ quantity }) }),
  finishGame: (id: string) => request<GameRecord>(`/api/games/${encodeURIComponent(id)}/finish`, { method: "POST", body: "{}" }),
  loyaltySummary: () => request<LoyaltySummary>("/api/loyalty"),
  loyaltyRewards: () => request<LoyaltyReward[]>("/api/loyalty/rewards"),
  updateLoyaltyReward: (id: string, data: Partial<Pick<LoyaltyReward, "name" | "requiredPoints" | "rewardTokens" | "isActive">>) => request<LoyaltyReward>(`/api/loyalty/rewards/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(data) }),
  loyaltyMembers: (search = "", from = "", to = "") => request<LoyaltyMemberRow[]>(`/api/loyalty/members?search=${encodeURIComponent(search)}&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`),
  players: () => request<PlayerDirectoryEntry[]>("/api/players"),
  deletePlayer: (id: string) => request<void>(`/api/players/${encodeURIComponent(id)}`, { method: "DELETE" }),
  loyaltyLeaderboard: (month = "") => request<MonthlyLeaderboard>(`/api/loyalty/leaderboard${month ? `?month=${encodeURIComponent(month)}` : ""}`),
  createLoyaltyMember: (data: { fullName: string; phoneNumber: string }) => request<LoyaltyMemberRow>("/api/loyalty/members", { method: "POST", body: JSON.stringify(data) }),
  updateLoyaltyMember: (id: string, data: { fullName: string; phoneNumber: string }) => request<LoyaltyMemberRow>(`/api/loyalty/members/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(data) }),
  deleteLoyaltyMember: (id: string) => request<void>(`/api/loyalty/members/${encodeURIComponent(id)}`, { method: "DELETE" }),
  lookupLoyaltyMember: (phone: string) => request<{ id: string; fullName: string; phoneNumber: string; pointsBalance: number } | null>(`/api/loyalty/members/lookup?phone=${encodeURIComponent(phone)}`),
  loyaltyMember: (id: string) => request<LoyaltyMemberDetail>(`/api/loyalty/members/${encodeURIComponent(id)}`),
  adjustLoyaltyPoints: (id: string, data: { points: number; reason: string }) => request(`/api/loyalty/members/${encodeURIComponent(id)}/adjustments`, { method: "POST", body: JSON.stringify(data) }),
  redeemLoyaltyReward: (data: { idempotencyKey: string; memberId: string; rewardId: string; gameId: string }) => request(`/api/loyalty/redeem`, { method: "POST", body: JSON.stringify(data) }),
  reverseTokenSale: (id: string, reason: string) => request(`/api/token-sales/${encodeURIComponent(id)}/reverse`, { method: "POST", body: JSON.stringify({ reason }) }),
};

export function tableKindLabel(kind: BilliardTable["kind"], locale: "fr" | "en" | "ar") {
  const labels = {
    ENGLISH_CLASSIC: { fr: "Anglais classique", en: "English pool", ar: "بلياردو إنجليزي" },
    ARENA: { fr: "Arena", en: "Arena", ar: "أرينا" },
    SNOOKER: { fr: "Snooker", en: "Snooker", ar: "سنوكر" },
  };
  return labels[kind][locale];
}
