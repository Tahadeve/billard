import React from "react";
import { createRoot } from "react-dom/client";
import { api, tableKindLabel, type BilliardTable, type DailyReport, type Pricing } from "./api";
import { TablesPage } from "./TablesPage";
import { FinancePage } from "./FinancePage";
import { SettingsPage } from "./SettingsPage";
import { LoyaltyPage } from "./LoyaltyPage";
import { TournamentPage } from "./TournamentPage";
import { MobileMatchScorePage } from "./MobileMatchScorePage";
import { PlayersPage } from "./PlayersPage";
import { AuthPage } from "./AuthPage";
import type { AuthUser } from "./api";
import { enqueueOperation, overlayOutbox, readOutbox, readSnapshot, removeOutboxOperation, saveSnapshot, syncOutbox, type OfflineOperation, type OutboxItem } from "./offline";
import "./style.css";
import "./dashboard.css";
import "./design-system.css";

type Locale = "fr" | "en" | "ar";
const copy = {
  fr: { workspace: "Espace de travail", club: "Votre établissement", config: "Configuration initiale", menu: "MENU PRINCIPAL", nav: ["Dashboard", "Tables", "Parties", "Vente des jetons", "Snooker", "Caisse", "Historique", "Statistiques", "Fidélité", "Tournois", "Joueurs"], settings: "Paramètres", local: "API non connectée", dashboard: "Vue d’ensemble", welcome: "Bienvenue dans votre espace de gestion.", setup: "Configuration en cours", seeTables: "Voir les tables", noticeTitle: "Votre espace est prêt à être configuré", noticeText: "Les données d’activité s’afficheront ici après la connexion et la configuration de votre établissement.", metrics: ["Tables disponibles", "Parties en cours", "Jetons vendus", "Recettes encaissées", "Recettes anglais", "Recettes Snooker"], today: "Aujourd’hui", tableHeading: "État des tables", tableSub: "Vos six espaces de jeu", allTables: "Toutes les tables", configure: "À configurer", currentState: "État actuel", footer: "Espace prêt", pendingTitle: "Ce module arrive dans une prochaine phase", pendingText: "La navigation et l’interface sont en place. Les opérations de ce module seront connectées aux données enregistrées dans les phases suivantes.", back: "Retour au tableau de bord", lang: "Langue" },
  en: { workspace: "Workspace", club: "Your venue", config: "Initial setup", menu: "MAIN MENU", nav: ["Dashboard", "Tables", "Games", "Token sales", "Snooker", "Cashier", "History", "Statistics", "Loyalty", "Tournaments", "Players"], settings: "Settings", local: "API not connected", dashboard: "Overview", welcome: "Welcome to your management workspace.", setup: "Setup in progress", seeTables: "View tables", noticeTitle: "Your workspace is ready to configure", noticeText: "Activity will appear here once your venue is configured and connected.", metrics: ["Available tables", "Games in progress", "Tokens sold", "Payments received", "English pool revenue", "Snooker revenue"], today: "Today", tableHeading: "Table status", tableSub: "Your six playing areas", allTables: "All tables", configure: "Not configured", currentState: "Current status", footer: "Workspace ready", pendingTitle: "This module is coming in a later phase", pendingText: "Navigation and layout are in place. This module’s operations will be connected to saved data in the following phases.", back: "Back to dashboard", lang: "Language" },
  ar: { workspace: "مساحة العمل", club: "ناديك", config: "الإعداد الأولي", menu: "القائمة الرئيسية", nav: ["لوحة التحكم", "الطاولات", "المباريات", "بيع القطع", "السنوكر", "الصندوق", "السجل", "الإحصائيات", "الولاء", "البطولات", "اللاعبون"], settings: "الإعدادات", local: "واجهة البرمجة غير متصلة", dashboard: "نظرة عامة", welcome: "مرحباً بك في مساحة إدارة النادي.", setup: "الإعداد قيد التقدم", seeTables: "عرض الطاولات", noticeTitle: "مساحة العمل جاهزة للإعداد", noticeText: "ستظهر بيانات النشاط هنا بعد إعداد النادي وربطه.", metrics: ["الطاولات المتاحة", "المباريات الجارية", "القطع المباعة", "المبالغ المقبوضة", "إيرادات البلياردو", "إيرادات السنوكر"], today: "اليوم", tableHeading: "حالة الطاولات", tableSub: "مساحات اللعب الستة", allTables: "كل الطاولات", configure: "قيد الإعداد", currentState: "الحالة الحالية", footer: "مساحة العمل جاهزة", pendingTitle: "ستتوفر هذه الوحدة في مرحلة لاحقة", pendingText: "أصبحت القائمة والتصميم جاهزين. سيتم ربط عمليات هذه الوحدة بالبيانات المحفوظة في المراحل التالية.", back: "العودة إلى لوحة التحكم", lang: "اللغة" },
} satisfies Record<Locale, Record<string, string | string[]>>;

function timeLabel(value: string, locale: Locale, timezone: string) {
  return new Intl.DateTimeFormat(locale === "ar" ? "ar-MA" : locale === "en" ? "en-GB" : "fr-FR", { timeZone: timezone, hour: "2-digit", minute: "2-digit" }).format(new Date(value));
}

function App() {
  const [authStatus, setAuthStatus] = React.useState<"checking" | "setup" | "login" | "database" | "ready">("checking");
  const [user, setUser] = React.useState<AuthUser | null>(null);
  const [active, setActive] = React.useState("Dashboard");
  const [locale, setLocale] = React.useState<Locale>(() => {
    const saved = localStorage.getItem("billiard-manager-locale");
    return saved === "en" || saved === "ar" ? saved : "fr";
  });
  const [timezone, setTimezone] = React.useState("Africa/Casablanca");
  const [tables, setTables] = React.useState<BilliardTable[]>([]);
  const [daily, setDaily] = React.useState<DailyReport | null>(null);
  const [pricing, setPricing] = React.useState<Pricing | null>(null);
  const [outbox, setOutbox] = React.useState<OutboxItem[]>([]);
  const [apiConnected, setApiConnected] = React.useState(false);
  const [apiError, setApiError] = React.useState<string | null>(null);
  const [snapshotSavedAt, setSnapshotSavedAt] = React.useState<string | null>(null);
  const t = copy[locale];
  const publicMatchToken = window.location.pathname.match(/^\/s\/([A-Za-z0-9_-]{24,})\/?$/)?.[1] ?? null;
  const nav = t.nav as string[];
  const routes = ["Dashboard", "Tables", "Parties", "Vente des jetons", "Snooker", "Caisse", "Historique", "Statistiques", "Fidélité", "Tournois", "Joueurs"];
  const formattedDate = new Intl.DateTimeFormat(locale === "ar" ? "ar-MA" : locale === "en" ? "en-GB" : "fr-FR", { timeZone: timezone, weekday: "long", day: "numeric", month: "long" }).format(new Date());
  React.useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = locale === "ar" ? "rtl" : "ltr";
    localStorage.setItem("billiard-manager-locale", locale);
  }, [locale]);
  const checkAuth = React.useCallback(async () => {
    setAuthStatus("checking");
    try {
      const session = await api.authSession();
      if (session.authenticated && session.user) {
        setUser(session.user); localStorage.setItem("billiard-manager-user", JSON.stringify(session.user)); setAuthStatus("ready");
      } else setAuthStatus(session.setupRequired ? "setup" : "login");
    } catch {
      try {
        const cached = localStorage.getItem("billiard-manager-user");
        if (cached) { const saved = JSON.parse(cached) as AuthUser; setUser(saved); setAuthStatus("ready"); }
        else setAuthStatus("database");
      } catch { setAuthStatus("database"); }
    }
  }, []);
  React.useEffect(() => { void checkAuth(); }, [checkAuth]);
  React.useEffect(() => { void readOutbox().then(setOutbox).catch((error) => console.error("Could not read offline queue", error)); }, []);
  React.useEffect(() => { if (authStatus === "ready") void api.settings().then((settings) => setTimezone(settings.timezone)).catch(() => undefined); }, [authStatus]);
  React.useEffect(() => {
    if (import.meta.env.PROD && "serviceWorker" in navigator) void navigator.serviceWorker.register("/sw.js").catch((error) => console.error("PWA service worker registration failed", error));
  }, []);
  const refresh = React.useCallback(async () => {
    try {
      const synced = await syncOutbox();
      setOutbox(synced);
      const [result, report, currentPricing] = await Promise.all([api.tables(), api.dailyReport(), api.pricing()]);
      const visibleTables = overlayOutbox(result, synced);
      setTables(visibleTables);
      setDaily(report);
      setPricing(currentPricing);
      setApiConnected(true);
      setApiError(null);
      const savedAt = new Date().toISOString();
      setSnapshotSavedAt(savedAt);
      void saveSnapshot({ tables: visibleTables, daily: report, pricing: currentPricing, savedAt }).catch((error) => console.error("Could not save offline snapshot", error));
    } catch (error) {
      setApiConnected(false);
      try {
        const snapshot = await readSnapshot();
        const pending = await readOutbox();
        setOutbox(pending);
        if (snapshot) { setTables(overlayOutbox(snapshot.tables, pending)); setDaily(snapshot.daily); setPricing(snapshot.pricing ?? null); setSnapshotSavedAt(snapshot.savedAt); }
      } catch { /* The API error remains visible when the local cache is unavailable. */ }
      setApiError(error instanceof Error ? error.message : "API unavailable");
    }
  }, []);
  React.useEffect(() => {
    if (authStatus !== "ready") return;
    void refresh();
    const timer = window.setInterval(() => void refresh(), 10_000);
    return () => window.clearInterval(timer);
  }, [refresh, authStatus]);
  React.useEffect(() => {
    const onOnline = () => { if (authStatus === "ready") void refresh(); };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [authStatus, refresh]);
  const queueOfflineOperation = React.useCallback(async (operation: OfflineOperation) => {
    const items = await enqueueOperation(operation);
    setOutbox(items);
    const snapshot = await readSnapshot();
    if (snapshot) {
      const visibleTables = overlayOutbox(snapshot.tables, items);
      setTables(visibleTables);
      void saveSnapshot({ ...snapshot, tables: visibleTables }).catch((error) => console.error("Could not save pending operation snapshot", error));
    }
  }, []);
  const discardQueuedOperation = React.useCallback(async (id: string) => { setOutbox(await removeOutboxOperation(id)); }, []);
  const routeIndex = routes.indexOf(active);
  const operationMode = active === "Tables" ? "tables" : active === "Parties" ? "active" : active === "Historique" ? "history" : active === "Vente des jetons" ? "sales" : active === "Snooker" ? "snooker" : null;
  const financeMode = active === "Caisse" ? "cash" : active === "Statistiques" ? "stats" : null;
  const settingsMode = active === "Paramètres";
  const pendingCount = outbox.filter((item) => item.status !== "SYNCED").length;
  const conflictCount = outbox.filter((item) => item.status === "CONFLICT").length;
  const syncStatus = pendingCount ? (locale === "fr" ? `${apiConnected ? "" : "Hors ligne · "}${pendingCount} en attente${conflictCount ? ` · ${conflictCount} conflit(s)` : ""}` : locale === "en" ? `${apiConnected ? "" : "Offline · "}${pendingCount} pending${conflictCount ? ` · ${conflictCount} conflict(s)` : ""}` : `${apiConnected ? "" : "غير متصل · "}${pendingCount} قيد الانتظار${conflictCount ? ` · ${conflictCount} تعارض` : ""}`) : apiConnected ? (locale === "fr" ? "Connecté" : locale === "en" ? "Connected" : "متصل") : snapshotSavedAt ? (locale === "fr" ? "Hors ligne · copie locale" : locale === "en" ? "Offline · cached copy" : "غير متصل · نسخة محفوظة") : t.local as string;
  const snapshotTime = snapshotSavedAt ? new Intl.DateTimeFormat(locale === "ar" ? "ar-MA" : locale === "en" ? "en-GB" : "fr-FR", { timeZone: timezone, hour: "2-digit", minute: "2-digit" }).format(new Date(snapshotSavedAt)) : null;
  const onAuthenticated = (authenticatedUser: AuthUser) => {
    setUser(authenticatedUser); localStorage.setItem("billiard-manager-user", JSON.stringify(authenticatedUser)); setAuthStatus("ready");
    void api.settings().then((settings) => setTimezone(settings.timezone)).catch(() => undefined);
  };
  const onLogout = () => {
    void api.logout().catch(() => undefined);
    localStorage.removeItem("billiard-manager-user"); setUser(null); setAuthStatus("login"); setActive("Dashboard");
  };

  if (publicMatchToken) return <MobileMatchScorePage token={publicMatchToken} locale={locale} />;
  if (authStatus === "checking") return <main className="auth-screen"><div className="auth-card">{locale === "fr" ? "Vérification de la session…" : locale === "ar" ? "جارٍ التحقق من الجلسة…" : "Checking session…"}</div></main>;
  if (authStatus !== "ready") return <AuthPage mode={authStatus} locale={locale} onLocaleChange={setLocale} onAuthenticated={onAuthenticated} onRetry={() => void checkAuth()} />;
  const availableCount = tables.filter((table) => !table.activeGame).length;
  const occupiedCount = tables.filter((table) => table.activeGame).length;

  return <div className="app-shell">
    <aside className="sidebar">
      <div className="brand"><div className="brand-mark">B</div><div><strong>Billiard<span>.</span></strong><small>MANAGER</small></div></div>
      <div className="club-label">{t.workspace as string}</div>
      <div className="club-card"><div className="club-icon">♧</div><div><strong>{t.club as string}</strong><small>{t.config as string}</small></div><span className="chevron">⌄</span></div>
      <div className="nav-label">{t.menu as string}</div>
      <nav>{routes.map((route, i) =>
        <button key={route} onClick={() => setActive(route)} className={`nav-item ${active === route ? "selected" : ""}`}>
          <span className="nav-icon" aria-hidden="true">{["▦", "▤", "◷", "◉", "◎", "▱", "↺", "▥", "♥", "🏆", "♟"][i]}</span>{nav[i]}
          {i === 1 && <span className="nav-count">6</span>}
        </button>)}
      </nav>
      <div className="sidebar-bottom"><button className={`nav-item ${active === "Paramètres" ? "selected" : ""}`} onClick={() => setActive("Paramètres")}><span className="nav-icon" aria-hidden="true">⚙</span>{t.settings as string}</button>
        <div className="profile"><div className="avatar">{user?.displayName.slice(0,2).toUpperCase() ?? "BM"}</div><div><strong>{user?.displayName ?? t.club as string}</strong><small>{user?.role === "ADMIN" ? "Admin" : user?.username}</small></div><button className="logout-button" onClick={onLogout} aria-label={locale === "fr" ? "Se déconnecter" : locale === "ar" ? "تسجيل الخروج" : "Sign out"}>↪</button></div></div>
    </aside>

    <main className="main-area">
      <header className="topbar"><div className="crumb">{t.workspace as string} <span>/</span> <strong>{active === "Dashboard" ? t.dashboard as string : nav[routeIndex] ?? t.settings as string}</strong></div><div className="top-actions"><div className={`connection ${apiConnected ? "connected" : ""}`}><i /> {syncStatus}</div><label className="language-picker"><span className="sr-only">{t.lang as string}</span><select value={locale} onChange={e => setLocale(e.target.value as Locale)} aria-label={t.lang as string}><option value="fr">FR</option><option value="en">EN</option><option value="ar">ع</option></select></label><div className="top-avatar">BM</div></div></header>
      <div className="content">
        {operationMode ? <TablesPage locale={locale} timezone={timezone} mode={operationMode} tables={tables} connected={apiConnected} hasLocalSnapshot={Boolean(snapshotSavedAt)} pricingSnapshot={pricing} queueOffline={queueOfflineOperation} queuedItems={outbox} discardQueued={discardQueuedOperation} queuedCount={pendingCount} error={apiError} refresh={refresh} /> : financeMode ? <FinancePage locale={locale} timezone={timezone} mode={financeMode} /> : settingsMode ? <SettingsPage locale={locale} onLocaleChange={setLocale} onTimezoneChange={setTimezone} canManageStaff={user?.role === "ADMIN"} currentUserId={user?.id ?? ""} /> : active === "Fidélité" ? <LoyaltyPage locale={locale} user={user} /> : active === "Tournois" ? <TournamentPage locale={locale} user={user} /> : active === "Joueurs" ? <PlayersPage locale={locale} user={user} /> : active !== "Dashboard" ? <section className="module-empty"><div className="module-symbol">◷</div><div className="eyebrow">{nav[routeIndex]}</div><h1>{t.pendingTitle as string}</h1><p>{t.pendingText as string}</p><button className="primary-button" onClick={() => setActive("Dashboard")}>← {t.back as string}</button></section> : <>
        <section className="welcome-row"><div><div className="eyebrow">{formattedDate}</div><h1>{t.dashboard as string}</h1><p className="subtitle">{t.welcome as string}</p></div>
          <div className="welcome-actions"><span className="setup-pill"><i /> {t.setup as string}</span><button className="primary-button" onClick={() => setActive("Tables")}><span>＋</span> {t.seeTables as string}</button></div></section>

        {!apiConnected && <div className="notice"><span className="notice-icon">i</span><div><strong>{snapshotSavedAt ? (pendingCount ? (locale === "fr" ? "Mode hors ligne · opérations en attente" : locale === "en" ? "Offline mode · operations pending" : "وضع غير متصل · عمليات معلقة") : (locale === "fr" ? "Mode hors ligne · copie locale" : locale === "en" ? "Offline mode · cached copy" : "وضع غير متصل · نسخة محفوظة")) : t.noticeTitle as string}</strong><p>{snapshotSavedAt ? `${locale === "fr" ? `Dernière synchronisation : ${snapshotTime}` : locale === "en" ? `Last synchronized: ${snapshotTime}` : `آخر مزامنة: ${snapshotTime}`}${pendingCount ? ` · ${locale === "fr" ? "opérations non confirmées sur le serveur" : locale === "en" ? "operations not confirmed on the server" : "عمليات غير مؤكدة على الخادم"}` : ""}` : apiError || t.noticeText as string}</p></div><button className="notice-retry" onClick={() => void refresh()}>{locale === "fr" ? "Réessayer" : locale === "en" ? "Retry" : "إعادة المحاولة"}</button></div>}

        <section className="metrics" aria-label="Indicateurs d’activité">
          {[{ icon: "▤", note: `${occupiedCount} ${locale === "fr" ? "occupée(s)" : locale === "en" ? "occupied" : "مشغولة"}` }, { icon: "◷", note: t.today as string }, { icon: "◉", note: t.today as string }, { icon: "▱", note: `MAD · ${t.today as string}` }, { icon: "▱", note: `MAD · ${t.today as string}` }, { icon: "◎", note: `MAD · ${t.today as string}` }].map((item, i) => {
            const values = daily ? [availableCount, daily.activeGamesCount, daily.tokensSold, daily.cashReceivedMinor / 100, daily.englishRevenueMinor / 100, daily.snookerRevenueMinor / 100] : [];
            const display = (!apiConnected && !snapshotSavedAt) || !daily ? "—" : i < 3 ? String(values[i]) : new Intl.NumberFormat(locale === "ar" ? "ar-MA" : locale === "en" ? "en-GB" : "fr-FR", { maximumFractionDigits: 2 }).format(values[i]);
            return <article className="metric-card" key={i}><div className="metric-top"><span>{(t.metrics as string[])[i]}</span><span className="metric-icon">{item.icon}</span></div><div className="metric-value">{display}</div><div className="metric-note">{apiConnected ? item.note : snapshotSavedAt ? `${locale === "fr" ? "Copie locale" : locale === "en" ? "Cached" : "نسخة محفوظة"} · ${snapshotTime}` : ""}</div></article>;
          })}
        </section>

        <section className="table-section"><div className="section-heading"><div><h2>{t.tableHeading as string}</h2><p>{t.tableSub as string}</p></div><button className="text-button" onClick={() => setActive("Tables")}>{t.allTables as string} <span>→</span></button></div>
          <div className="table-grid">{tables.map((table) => <button className="table-card dashboard-table-card" key={table.id} onClick={() => setActive("Tables")}>
            <div className="table-card-top"><div className="table-number">{String(table.number).padStart(2, "0")}</div><span className={`game-status ${table.activeGame ? "busy" : "free"}`}><i />{table.activeGame?.id.startsWith("local:") ? (locale === "fr" ? "En attente" : locale === "en" ? "Pending" : "معلق") : table.activeGame ? (locale === "fr" ? "Occupée" : locale === "en" ? "Occupied" : "مشغولة") : (locale === "fr" ? "Disponible" : locale === "en" ? "Available" : "متاحة")}</span></div>
            <div className="table-name">{table.name}</div><div className="table-kind">{tableKindLabel(table.kind, locale)}</div>
            <div className="table-divider"/><div className="table-foot"><span>{table.activeGame ? timeLabel(table.activeGame.startedAt, locale, timezone) : t.currentState as string}</span><span className="muted-dash">{table.activeGame ? `${table.activeGame.players.length} ${locale === "fr" ? "joueur(s)" : locale === "ar" ? "لاعب" : "players"}` : "—"}</span></div>
          </button>)}</div>
        </section>
        <footer className="page-footer"><span><b className="footer-dot"/> {t.footer as string}</span><span>Billiard Manager <b>·</b> MAD <b>·</b> {timezone}</span></footer>
        </>}
      </div>
    </main>
  </div>;
}

createRoot(document.getElementById("root")!).render(<React.StrictMode><App /></React.StrictMode>);
