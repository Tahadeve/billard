import React from "react";
import { api, type AuthUser, type PlayerDirectoryEntry } from "./api";
import { ActionMenu } from "./ActionMenu";
import "./players.css";

type Locale = "fr" | "en" | "ar";
const labels = {
  fr: { title: "Joueurs", subtitle: "Profils, activité et palmarès des joueurs du club.", scoring: "Barème sportif : partie amicale 0,25 pt · défi gagné 1 pt · tournoi gagné 5 pts. Les points fidélité restent dédiés aux récompenses.", search: "Rechercher un joueur", directory: "Annuaire des joueurs", players: "joueurs", points: "points", games: "Parties jouées", challenges: "Défis gagnés", tournaments: "Tournois", titles: "Titres remportés", history: "Historique récent", tournamentsPlayed: "Tournois disputés", noGames: "Aucune partie terminée enregistrée.", noTournaments: "Aucun tournoi enregistré.", noTitles: "Aucun titre pour le moment.", loading: "Chargement des joueurs…", error: "Impossible de charger les joueurs.", date: "Date", table: "Table", opponent: "Adversaire", result: "Résultat", win: "Victoire", played: "Joué", challenge: "Défi", joined: "Inscrit", empty: "Aucun joueur trouvé." },
  en: { title: "Players", subtitle: "Player profiles, activity and club honours.", scoring: "Player score: friendly game 0.25 pts · challenge win 1 pt · tournament win 5 pts. Loyalty points remain reserved for rewards.", search: "Search players", directory: "Player directory", players: "players", points: "points", games: "Games played", challenges: "Challenges won", tournaments: "Tournaments", titles: "Titles won", history: "Recent history", tournamentsPlayed: "Tournaments played", noGames: "No completed games recorded.", noTournaments: "No tournaments recorded.", noTitles: "No titles yet.", loading: "Loading players…", error: "Could not load players.", date: "Date", table: "Table", opponent: "Opponent", result: "Result", win: "Won", played: "Played", challenge: "Challenge", joined: "Registered", empty: "No players found." },
  ar: { title: "اللاعبون", subtitle: "ملفات اللاعبين ونشاطهم وألقاب النادي.", scoring: "النقاط الرياضية: مباراة ودية 0.25 · الفوز بالتحدي 1 · الفوز بالبطولة 5. نقاط الولاء مخصصة للمكافآت.", search: "البحث عن لاعب", directory: "دليل اللاعبين", players: "لاعبين", points: "نقاط", games: "المباريات", challenges: "التحديات الفائزة", tournaments: "البطولات", titles: "الألقاب", history: "آخر النشاطات", tournamentsPlayed: "البطولات المشاركة", noGames: "لا توجد مباريات مكتملة.", noTournaments: "لا توجد بطولات مسجلة.", noTitles: "لا توجد ألقاب بعد.", loading: "جار تحميل اللاعبين…", error: "تعذر تحميل اللاعبين.", date: "التاريخ", table: "الطاولة", opponent: "الخصم", result: "النتيجة", win: "فوز", played: "لعب", challenge: "تحدٍ", joined: "مسجل", empty: "لم يتم العثور على لاعبين." },
} satisfies Record<Locale, Record<string, string>>;

const dateLabel = (value: string, locale: Locale) => new Intl.DateTimeFormat(locale === "ar" ? "ar-MA" : locale === "en" ? "en-GB" : "fr-FR", { day: "numeric", month: "short", year: "numeric" }).format(new Date(value));

export function PlayersPage({ locale, user }: { locale: Locale; user: AuthUser | null }) {
  const t = labels[locale];
  const [players, setPlayers] = React.useState<PlayerDirectoryEntry[]>([]);
  const [selectedId, setSelectedId] = React.useState("");
  const [query, setQuery] = React.useState("");
  const [loading, setLoading] = React.useState(true);
  const [deleting, setDeleting] = React.useState(false);
  const [error, setError] = React.useState("");

  const load = React.useCallback(async () => {
    setLoading(true); setError("");
    try {
      const result = await api.players();
      setPlayers(result);
      setSelectedId(current => current && result.some(player => player.id === current) ? current : result[0]?.id ?? "");
    } catch { setError(t.error); }
    finally { setLoading(false); }
  }, [t.error]);
  React.useEffect(() => { void load(); }, [load]);
  const filtered = players.filter(player => `${player.fullName} ${player.phoneNumber}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const selected = players.find(player => player.id === selectedId) ?? null;
  const challengeWins = selected?.challengesWon ?? 0;
  const playerPointsLabel = (points: number) => points.toLocaleString(locale === "ar" ? "ar-MA" : locale === "en" ? "en-GB" : "fr-FR", { maximumFractionDigits: 2 });
  const removeSelected = async () => {
    if (!selected) return;
    const confirmation = locale === "fr" ? `Retirer ${selected.fullName} de la liste des joueurs ? Son historique et ses résultats de tournoi seront conservés.` : locale === "ar" ? `إزالة ${selected.fullName} من قائمة اللاعبين؟ سيظل سجل المباريات والبطولات محفوظاً.` : `Remove ${selected.fullName} from the player list? Their game and tournament history will be preserved.`;
    if (!window.confirm(confirmation)) return;
    setDeleting(true); setError("");
    try {
      await api.deletePlayer(selected.id);
      const remaining = players.filter(player => player.id !== selected.id);
      setPlayers(remaining); setSelectedId(remaining[0]?.id ?? "");
    } catch (cause) { setError(cause instanceof Error ? cause.message : t.error); }
    finally { setDeleting(false); }
  };

  return <section className="players-page" dir={locale === "ar" ? "rtl" : "ltr"}>
    <header className="players-heading"><div><div className="eyebrow">{locale === "fr" ? "ESPACE CLUB" : locale === "ar" ? "مساحة النادي" : "CLUB AREA"}</div><h1>{t.title}</h1><p>{t.subtitle}</p></div><button className="secondary-button" onClick={() => void load()} disabled={loading}>↻ <span>{locale === "fr" ? "Actualiser" : locale === "ar" ? "تحديث" : "Refresh"}</span></button></header>
    <div className="players-summary"><article><span>{t.directory}</span><strong>{players.length}</strong><small>{t.players}</small></article><article><span>{t.points}</span><strong>{playerPointsLabel(players.reduce((sum, player) => sum + player.playerPoints, 0))}</strong><small>{locale === "fr" ? "points sportifs cumulés" : locale === "ar" ? "مجموع النقاط الرياضية" : "combined player score"}</small></article><article><span>{t.titles}</span><strong>{players.reduce((sum, player) => sum + player.titles.length, 0)}</strong><small>{locale === "fr" ? "récompenses de tournoi" : locale === "ar" ? "جوائز البطولات" : "tournament honours"}</small></article></div>
    <p className="players-scoring-note">{t.scoring}</p>
    {error && <div className="players-error">{error} <button onClick={() => void load()}>{locale === "fr" ? "Réessayer" : locale === "ar" ? "إعادة المحاولة" : "Retry"}</button></div>}
    <div className="players-layout"><section className="players-directory"><div className="players-directory-heading"><div><h2>{t.directory}</h2><span>{filtered.length} {t.players}</span></div><input value={query} onChange={event => setQuery(event.target.value)} placeholder={t.search} aria-label={t.search}/></div><div className="players-list">{loading ? <p className="players-empty">{t.loading}</p> : filtered.length ? filtered.map((player, index) => <button key={player.id} className={`player-list-item ${selectedId === player.id ? "active" : ""}`} onClick={() => setSelectedId(player.id)}><PlayerAvatar name={player.fullName} photoUrl={player.photoUrl}/><span className="player-list-main"><strong>{player.fullName}</strong><small>{player.phoneNumber || (locale === "fr" ? "Joueur tournoi" : locale === "ar" ? "لاعب بطولة" : "Tournament player")} · {player.gamesPlayed} {t.games.toLocaleLowerCase()}</small></span>{player.titles.length > 0 && <span className="player-honour-mini" title={player.titles.map(title => title.title).join(", ")}>♛ {player.titles.length}</span>}<b>{playerPointsLabel(player.playerPoints)}<small> {t.points}</small></b><span className="player-list-rank">{String(index + 1).padStart(2, "0")}</span></button>) : <p className="players-empty">{t.empty}</p>}</div></section>
    {selected && <section className="player-profile-panel"><header className="player-profile-head"><PlayerAvatar name={selected.fullName} photoUrl={selected.photoUrl} large/><div><div className="eyebrow">{locale === "fr" ? "PROFIL JOUEUR" : locale === "ar" ? "ملف اللاعب" : "PLAYER PROFILE"}</div><h2>{selected.fullName}</h2><span>{selected.phoneNumber || (locale === "fr" ? "Profil issu d’une inscription tournoi" : locale === "ar" ? "ملف لاعب البطولة" : "Tournament registration profile")}</span></div><div className="player-balance"><strong>{playerPointsLabel(selected.playerPoints)}</strong><small>{t.points}</small></div>{user?.role === "ADMIN" && <ActionMenu label={locale === "fr" ? "Actions du joueur" : locale === "ar" ? "إجراءات اللاعب" : "Player actions"}><button className="danger-button" disabled={deleting} onClick={() => void removeSelected()}>{deleting ? "…" : locale === "fr" ? "Supprimer de la liste" : locale === "ar" ? "إزالة من القائمة" : "Remove from list"}</button></ActionMenu>}</header>
      <div className="player-stat-grid"><article><strong>{selected.billiardGames.length}</strong><span>{t.games}</span></article><article><strong>{challengeWins}</strong><span>{t.challenges}</span></article><article><strong>{selected.tournamentParticipants.length}</strong><span>{t.tournaments}</span></article></div>
      <section className="player-section"><div className="player-section-title"><h3>🏆 {t.titles}</h3><span>{selected.titles.length}</span></div>{selected.titles.length ? <div className="player-title-list">{selected.titles.map((title, index) => <article key={`${title.tournamentId}-${title.title}-${index}`}><span>♛</span><div><strong>{title.title}</strong><small>{title.tournamentName} · {dateLabel(title.awardedAt, locale)}</small></div><b className="player-event-points">+5 {t.points}</b></article>)}</div> : <p className="players-muted">{t.noTitles}</p>}</section>
      <section className="player-section"><div className="player-section-title"><h3>{t.tournamentsPlayed}</h3></div>{selected.tournamentParticipants.length ? <div className="player-tournament-list">{selected.tournamentParticipants.map(item => <article key={item.id}><strong>{item.tournament.name}</strong><span>{dateLabel(item.tournament.startsAt, locale)} · {item.status === "PAID" ? (locale === "fr" ? "Payé" : locale === "ar" ? "مدفوع" : "Paid") : t.joined}</span></article>)}</div> : <p className="players-muted">{t.noTournaments}</p>}</section>
      <section className="player-section"><div className="player-section-title"><h3>{t.history}</h3><span>{selected.gamesPlayed}</span></div>{selected.billiardGames.length ? <div className="player-game-list">{selected.billiardGames.slice(0, 8).map(link => { const game = link.game; const opponent = game.players.find(player => player.memberId !== selected.loyaltyMemberId)?.name ?? game.players.find(player => player.name !== selected.fullName)?.name ?? "—"; const won = game.challengeWinnerMemberId === selected.loyaltyMemberId; const points = game.isChallenge && won ? 1 : 0.25; return <article key={game.id}><div className="game-history-date">{dateLabel(game.endedAt ?? game.startedAt, locale)}</div><div className="game-history-main"><strong>{game.table.name}{game.isChallenge && <i>{t.challenge}</i>}</strong><small>{t.opponent}: {opponent}</small></div><span className={`game-history-result ${won ? "win" : ""}`}>{game.isChallenge ? won ? t.win : t.played : t.played}</span><b className="player-event-points">+{playerPointsLabel(points)}</b></article>; })}</div> : <p className="players-muted">{t.noGames}</p>}</section>
      <footer className="player-profile-foot">{selected.loyaltyMemberId ? (locale === "fr" ? "Profil fidélité lié au compte du joueur" : locale === "ar" ? "ملف الولاء مرتبط باللاعب" : "Player linked to their loyalty profile") : (locale === "fr" ? "Profil issu des inscriptions et parties du club" : locale === "ar" ? "ملف من تسجيلات النادي ومبارياته" : "Profile built from club registrations and games")}{user?.role === "ADMIN" ? " · Admin" : ""}</footer>
    </section>}</div>
  </section>;
}

function playerInitials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return (parts.length > 1 ? parts.slice(0, 2).map(part => Array.from(part)[0] ?? "").join("") : Array.from(parts[0] ?? "?").slice(0, 2).join("")).toLocaleUpperCase();
}

function PlayerAvatar({ name, photoUrl, large = false }: { name: string; photoUrl?: string | null; large?: boolean }) {
  const [imageFailed, setImageFailed] = React.useState(false);
  React.useEffect(() => setImageFailed(false), [photoUrl]);
  return <span className={`player-avatar${large ? " large" : ""}${photoUrl && !imageFailed ? " has-photo" : ""}`} aria-label={name}>
    {photoUrl && !imageFailed ? <img src={photoUrl} alt="" onError={() => setImageFailed(true)}/> : <span className="player-avatar-initials" aria-hidden="true">{playerInitials(name)}</span>}
  </span>;
}
