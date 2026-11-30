import React from "react";
import "./mobile-match-score.css";

type Locale = "fr" | "en" | "ar";
type SetScore = { a: number; b: number };
type MatchInfo = { tournamentName: string; matchNumber: number; status: string; bestOf: number; participantA: string | null; participantB: string | null; side: "A" | "B"; score: unknown; proposal: unknown; proposalBy: string | null; proposalAt: string | null; proposalStatus: string | null };
const copy = {
  fr: { title: "Résultat du match", subtitle: "Saisissez le score depuis votre téléphone. Le responsable du tournoi le validera ensuite.", match: "Match", player: "Vous êtes", opponent: "Adversaire", set: "Manche", addSet: "Ajouter une manche", remove: "Retirer", send: "Envoyer le score", dispute: "Signaler une erreur", edit: "Modifier le score", waiting: "Score envoyé. Il apparaîtra dans l’application après validation par le responsable.", disputed: "Le score a été signalé. Le responsable doit le vérifier.", rejected: "Le responsable a refusé ce score. Corrigez-le puis renvoyez-le.", completed: "Résultat validé", loading: "Chargement du match…", error: "Impossible d’ouvrir ce match", retry: "Réessayer", sets: "Sets", bye: "Un résultat peut être saisi uniquement pour un match avec deux joueurs." },
  en: { title: "Match result", subtitle: "Enter the score on your phone. The tournament manager will validate it.", match: "Match", player: "You are", opponent: "Opponent", set: "Set", addSet: "Add a set", remove: "Remove", send: "Send score", dispute: "Report an issue", edit: "Edit score", waiting: "Score submitted. It will appear in the app after the manager validates it.", disputed: "The score was flagged. The manager needs to review it.", rejected: "The manager rejected this score. Correct it and submit it again.", completed: "Result validated", loading: "Loading match…", error: "Could not open this match", retry: "Retry", sets: "Sets", bye: "A score can only be entered for a match with two players." },
  ar: { title: "نتيجة المباراة", subtitle: "أدخل النتيجة من هاتفك. سيقوم مسؤول البطولة بالتحقق منها.", match: "المباراة", player: "أنت", opponent: "الخصم", set: "الشوط", addSet: "إضافة شوط", remove: "حذف", send: "إرسال النتيجة", dispute: "الإبلاغ عن خطأ", edit: "تعديل النتيجة", waiting: "تم إرسال النتيجة. ستظهر في التطبيق بعد اعتماد المسؤول لها.", disputed: "تم الإبلاغ عن النتيجة. على المسؤول مراجعتها.", rejected: "رفض المسؤول هذه النتيجة. صححها ثم أرسلها من جديد.", completed: "تم اعتماد النتيجة", loading: "جار تحميل المباراة…", error: "تعذر فتح المباراة", retry: "إعادة المحاولة", sets: "الأشواط", bye: "يمكن إدخال نتيجة لمباراة بين لاعبين فقط." },
};

export function MobileMatchScorePage({ token, locale }: { token: string; locale: Locale }) {
  const t = copy[locale];
  const [match, setMatch] = React.useState<MatchInfo | null>(null);
  const [sets, setSets] = React.useState<SetScore[]>([{ a: 0, b: 0 }]);
  const [editing, setEditing] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const load = React.useCallback(async () => {
    try {
      const response = await fetch(`/api/public/match-score/${encodeURIComponent(token)}`, { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error ?? t.error);
      setMatch(payload as MatchInfo); setError("");
    } catch (reason) { setError(reason instanceof Error ? reason.message : t.error); }
    finally { setLoading(false); }
  }, [token, t.error]);
  React.useEffect(() => { void load(); const timer = window.setInterval(() => void load(), 4000); return () => window.clearInterval(timer); }, [load]);
  const send = async (body: { sets?: SetScore[]; confirm?: boolean; reject?: boolean }) => {
    setBusy(true); setError("");
    try {
      const response = await fetch(`/api/public/match-score/${encodeURIComponent(token)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error ?? t.error);
      setEditing(false); await load();
    } catch (reason) { setError(reason instanceof Error ? reason.message : t.error); }
    finally { setBusy(false); }
  };
  const proposalSets = Array.isArray(match?.proposal) ? match.proposal as SetScore[] : [];
  const proposalPending = ["AWAITING_MANAGER", "DISPUTED"].includes(match?.proposalStatus ?? "") && proposalSets.length > 0;
  const completed = match?.status === "COMPLETED" || match?.proposalStatus === "CONFIRMED";
  const formatScore = (values: SetScore[]) => values.map(set => `${set.a}-${set.b}`).join(" · ");

  return <main className="mobile-score-page" dir={locale === "ar" ? "rtl" : "ltr"}><section className="mobile-score-card"><div className="mobile-score-brand"><span>B</span><small>BILLIARD MANAGER</small></div>{loading && !match ? <p className="mobile-score-message">{t.loading}</p> : error && !match ? <div className="mobile-score-error"><p>{t.error}: {error}</p><button onClick={() => { setLoading(true); void load(); }}>{t.retry}</button></div> : match && <>
    <header><span className="mobile-score-kicker">{t.match} #{match.matchNumber} · {match.tournamentName}</span><h1>{completed ? t.completed : t.title}</h1><p>{t.subtitle}</p></header>
    <div className="mobile-score-players"><article className={match.side === "A" ? "is-you" : ""}><small>{match.side === "A" ? t.player : t.opponent}</small><strong>{match.participantA ?? "—"}</strong></article><i>VS</i><article className={match.side === "B" ? "is-you" : ""}><small>{match.side === "B" ? t.player : t.opponent}</small><strong>{match.participantB ?? "—"}</strong></article></div>
    {error && <div className="mobile-score-error-inline" role="alert">{error}</div>}
    {completed ? <section className="mobile-score-result"><span>{t.sets}</span><strong>{Array.isArray(match.score) ? formatScore(match.score as SetScore[]) : formatScore(proposalSets)}</strong></section>
      : proposalPending && !editing ? <section className="mobile-score-proposal"><small>{t.sets} · {match.proposalBy === match.side ? t.player : t.opponent}</small><strong>{formatScore(proposalSets)}</strong><p>{match.proposalStatus === "DISPUTED" ? t.disputed : t.waiting}</p>{match.proposalBy === match.side ? <button className="mobile-score-secondary" onClick={() => { setEditing(true); setSets(proposalSets.map(set => ({ ...set }))); }}>{t.edit}</button> : match.proposalStatus === "AWAITING_MANAGER" ? <button className="mobile-score-secondary" disabled={busy} onClick={() => void send({ reject: true })}>{t.dispute}</button> : null}</section>
      : match.participantA && match.participantB && <form className="mobile-score-form" onSubmit={event => { event.preventDefault(); void send({ sets }); }}><h2>{match.proposalStatus === "REJECTED" ? t.rejected : t.sets}</h2>{sets.map((set, index) => <div className="mobile-score-set" key={index}><label>{t.set} {index + 1}<input aria-label={`${t.set} ${index + 1}, ${match.participantA}`} type="number" min="0" max="99" value={set.a} onChange={event => setSets(current => current.map((value, row) => row === index ? { ...value, a: Number(event.target.value) } : value))}/></label><span>:</span><label><span>{match.participantB}</span><input aria-label={`${t.set} ${index + 1}, ${match.participantB}`} type="number" min="0" max="99" value={set.b} onChange={event => setSets(current => current.map((value, row) => row === index ? { ...value, b: Number(event.target.value) } : value))}/></label>{sets.length > 1 && <button className="mobile-score-remove" type="button" onClick={() => setSets(current => current.filter((_, row) => row !== index))} aria-label={t.remove}>×</button>}</div>)}{sets.length < match.bestOf && <button type="button" className="mobile-score-add" onClick={() => setSets(current => [...current, { a: 0, b: 0 }])}>＋ {t.addSet}</button>}<button className="mobile-score-primary" disabled={busy}>{busy ? "…" : t.send}</button></form>
    }
    {match.status !== "COMPLETED" && match.status !== "FORFEIT" && !match.participantA && <p className="mobile-score-message">{t.bye}</p>}
  </>}</section></main>;
}
