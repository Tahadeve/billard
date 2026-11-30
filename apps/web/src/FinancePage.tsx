import React from "react";
import { api, type RangeReport, type TransactionRecord } from "./api";
import "./finance.css";

type Locale = "fr" | "en" | "ar";
const labels = {
  fr: { cash: "Caisse", stats: "Statistiques", cashDesc: "Encaissements et transactions enregistrés.", statsDesc: "Synthèse calculée à partir des ventes et paiements enregistrés.", today: "Aujourd’hui", week: "7 jours", month: "30 jours", received: "Recettes encaissées", english: "Billard anglais", snooker: "Snooker", tokens: "Jetons vendus", gifts: "Jetons offerts", time: "Date et heure", type: "Opération", table: "Table", quantity: "Quantité", amount: "Montant", empty: "Aucune transaction pour cette période.", loading: "Chargement…", sale: "Vente de jetons", gift: "Jetons offerts", game: "Partie Snooker", payment: "Encaissement espèces", byDay: "Recettes par jour", notAvailable: "Rapport indisponible" },
  en: { cash: "Cashier", stats: "Statistics", cashDesc: "Recorded payments and transactions.", statsDesc: "Summary based on saved sales and payments.", today: "Today", week: "7 days", month: "30 days", received: "Payments received", english: "English pool", snooker: "Snooker", tokens: "Tokens sold", gifts: "Complimentary tokens", time: "Date and time", type: "Transaction", table: "Table", quantity: "Quantity", amount: "Amount", empty: "No transactions for this period.", loading: "Loading…", sale: "Token sale", gift: "Complimentary tokens", game: "Snooker game", payment: "Cash payment", byDay: "Payments by day", notAvailable: "Report unavailable" },
  ar: { cash: "الصندوق", stats: "الإحصائيات", cashDesc: "المدفوعات والعمليات المسجلة.", statsDesc: "ملخص يعتمد على المبيعات والمدفوعات المحفوظة.", today: "اليوم", week: "7 أيام", month: "30 يوماً", received: "المبالغ المقبوضة", english: "البلياردو الإنجليزي", snooker: "السنوكر", tokens: "القطع المباعة", gifts: "القطع المجانية", time: "التاريخ والوقت", type: "العملية", table: "الطاولة", quantity: "الكمية", amount: "المبلغ", empty: "لا توجد معاملات في هذه الفترة.", loading: "جار التحميل…", sale: "بيع قطع", gift: "قطع مجانية", game: "مباراة سنوكر", payment: "دفع نقدي", byDay: "المدفوعات اليومية", notAvailable: "التقرير غير متاح" },
};

function dateKey(date: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? "00";
  return `${get("year")}-${get("month")}-${get("day")}`;
}
function addDays(key: string, count: number) {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + count)).toISOString().slice(0, 10);
}
function formatMoney(amount: number, locale: Locale) {
  return new Intl.NumberFormat(locale === "ar" ? "ar-MA" : locale === "en" ? "en-GB" : "fr-FR", { style: "currency", currency: "MAD" }).format(amount / 100);
}
function formatDateTime(value: string, locale: Locale, timezone: string) {
  return new Intl.DateTimeFormat(locale === "ar" ? "ar-MA" : locale === "en" ? "en-GB" : "fr-FR", { timeZone: timezone, day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(value));
}

export function FinancePage({ locale, timezone, mode }: { locale: Locale; timezone: string; mode: "cash" | "stats" }) {
  const t = labels[locale];
  const [period, setPeriod] = React.useState<"today" | "week" | "month">("today");
  const [report, setReport] = React.useState<RangeReport | null>(null);
  const [transactions, setTransactions] = React.useState<TransactionRecord[]>([]);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  const today = dateKey(new Date(), timezone);
  const from = period === "today" ? today : addDays(today, period === "week" ? -6 : -29);
  React.useEffect(() => {
    let active = true;
    setLoading(true); setError(null);
    Promise.all([api.rangeReport(from, today), api.transactions(from, today)])
      .then(([range, items]) => { if (active) { setReport(range); setTransactions(items); } })
      .catch((reason: unknown) => { if (active) setError(reason instanceof Error ? reason.message : t.notAvailable); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [from, today, t.notAvailable]);
  const summary = report?.totals;
  const periods: [typeof period, string][] = [["today", t.today], ["week", t.week], ["month", t.month]];
  const chartMax = Math.max(1, ...(report?.daily.map((item) => item.cashReceivedMinor) ?? []));
  const transactionType: Record<TransactionRecord["kind"], string> = { TOKEN_SALE: t.sale, COMPLIMENTARY_TOKENS: t.gift, SNOOKER_GAME: t.game, PAYMENT: t.payment };

  return <section className="finance-page"><div className="operations-heading"><div><div className="eyebrow">BILLIARD MANAGER</div><h1>{mode === "cash" ? t.cash : t.stats}</h1><p>{mode === "cash" ? t.cashDesc : t.statsDesc}</p></div><div className="period-switch">{periods.map(([key, value]) => <button key={key} className={period === key ? "chosen" : ""} onClick={() => setPeriod(key)}>{value}</button>)}</div></div>
    {error && <div className="ops-alert"><span>i</span>{error}</div>}
    <div className="finance-metrics">{[{ title: t.received, value: summary?.cashReceivedMinor, icon: "▱" }, { title: t.english, value: summary?.englishRevenueMinor, icon: "▤" }, { title: t.snooker, value: summary?.snookerRevenueMinor, icon: "◎" }, { title: t.tokens, value: summary?.tokensSold, icon: "◉" }, { title: t.gifts, value: summary?.complimentaryTokens, icon: "✦" }].map((metric, index) => <article className="metric-card" key={metric.title}><div className="metric-top"><span>{metric.title}</span><span className="metric-icon">{metric.icon}</span></div><div className="metric-value">{loading ? "…" : metric.value === undefined ? "—" : index < 3 ? formatMoney(metric.value, locale) : metric.value}</div></article>)}</div>
    {mode === "stats" && <section className="chart-card"><div className="section-heading"><div><h2>{t.byDay}</h2><p>{period === "today" ? t.today : period === "week" ? t.week : t.month}</p></div></div><div className="bar-chart">{(report?.daily ?? []).map((day) => <div className="bar-column" key={day.date}><span>{formatMoney(day.cashReceivedMinor, locale)}</span><div className="bar-track"><i style={{ height: `${Math.max(day.cashReceivedMinor ? 6 : 0, day.cashReceivedMinor / chartMax * 100)}%` }}/></div><small>{new Intl.DateTimeFormat(locale === "ar" ? "ar-MA" : locale === "en" ? "en-GB" : "fr-FR", { timeZone: "UTC", day: "2-digit", month: "short" }).format(new Date(`${day.date}T12:00:00Z`))}</small></div>)}</div></section>}
    {mode === "cash" && <section className="transactions-section"><div className="section-heading"><div><h2>{t.cash}</h2><p>{period === "today" ? t.today : period === "week" ? t.week : t.month}</p></div></div><div className="transaction-table"><div className="transaction-head"><span>{t.time}</span><span>{t.type}</span><span>{t.table}</span><span>{t.quantity}</span><span>{t.amount}</span></div>{loading ? <div className="empty-state">{t.loading}</div> : transactions.length === 0 ? <div className="empty-state">{t.empty}</div> : transactions.map((item) => <div className="transaction-row" key={item.id}><span>{formatDateTime(item.occurredAt, locale, timezone)}</span><strong>{transactionType[item.kind]}</strong><span>{item.game.table.name}</span><span>{item.quantity ?? "—"}</span><span className={item.kind === "PAYMENT" ? "money-positive" : ""}>{formatMoney(item.amountMinor, locale)}</span></div>)}</div></section>}
  </section>;
}
