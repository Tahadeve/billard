import React from "react";
import { api, type AuditEntry, type SettingsRecord, type StaffUser } from "./api";
import { ActionMenu } from "./ActionMenu";
import "./settings.css";

type Locale = "fr" | "en" | "ar";
const words = {
  fr: { title: "Paramètres", intro: "Configurez votre établissement, ses horaires et ses tarifs.", venue: "Nom de l’établissement", timezone: "Fuseau horaire", start: "Début d’activité", change: "Changement de tarif", close: "Heure de fermeture", pricing: "Tarification", englishDay: "Jeton anglais · journée", englishNight: "Jeton anglais · soir", snookerDay: "Snooker · journée", snookerNight: "Snooker · soir", tableNames: "Noms des tables", save: "Enregistrer", saved: "Modifications enregistrées.", error: "Impossible de charger les paramètres.", dh: "DH", language: "Langue de l’interface", staff: "Personnel", staffIntro: "Créez un accès employé ou suspendez un compte.", displayName: "Nom affiché", username: "Identifiant", password: "Mot de passe (12 caractères minimum)", addEmployee: "Ajouter l’employé", employeeAdded: "Compte employé créé.", active: "Actif", inactive: "Suspendu", deactivate: "Suspendre", activate: "Réactiver", duplicate: "Cet identifiant est déjà utilisé.", audit: "Journal d’activité", auditIntro: "Les opérations importantes sont conservées avec leur auteur et leur date.", noAudit: "Aucune opération enregistrée." },
  en: { title: "Settings", intro: "Configure your venue, opening hours, and prices.", venue: "Venue name", timezone: "Time zone", start: "Business starts", change: "Rate change", close: "Closing time", pricing: "Pricing", englishDay: "English pool token · day", englishNight: "English pool token · evening", snookerDay: "Snooker · day", snookerNight: "Snooker · evening", tableNames: "Table names", save: "Save changes", saved: "Changes saved.", error: "Could not load settings.", dh: "MAD", language: "Interface language", staff: "Staff accounts", staffIntro: "Create an employee login or suspend an account.", displayName: "Display name", username: "Username", password: "Password (at least 12 characters)", addEmployee: "Add employee", employeeAdded: "Employee account created.", active: "Active", inactive: "Suspended", deactivate: "Suspend", activate: "Reactivate", duplicate: "That username is already in use.", audit: "Activity log", auditIntro: "Important actions are stored with their actor and timestamp.", noAudit: "No activity recorded yet." },
  ar: { title: "الإعدادات", intro: "إعداد النادي وساعات العمل والأسعار.", venue: "اسم النادي", timezone: "المنطقة الزمنية", start: "بداية العمل", change: "تغيير السعر", close: "وقت الإغلاق", pricing: "التسعير", englishDay: "قطعة البلياردو · نهاراً", englishNight: "قطعة البلياردو · مساءً", snookerDay: "السنوكر · نهاراً", snookerNight: "السنوكر · مساءً", tableNames: "أسماء الطاولات", save: "حفظ التغييرات", saved: "تم حفظ التغييرات.", error: "تعذر تحميل الإعدادات.", dh: "درهم", language: "لغة الواجهة", staff: "حسابات الموظفين", staffIntro: "أنشئ دخولاً لموظف أو أوقف حساباً.", displayName: "الاسم المعروض", username: "اسم المستخدم", password: "كلمة المرور (12 حرفاً على الأقل)", addEmployee: "إضافة موظف", employeeAdded: "تم إنشاء حساب الموظف.", active: "نشط", inactive: "موقوف", deactivate: "إيقاف", activate: "إعادة التفعيل", duplicate: "اسم المستخدم مستخدم بالفعل.", audit: "سجل النشاط", auditIntro: "يتم حفظ الإجراءات المهمة مع المستخدم والتاريخ.", noAudit: "لا توجد أنشطة مسجلة." },
};
const priceFields = ["englishDayPriceMinor", "englishEveningPriceMinor", "snookerDayPriceMinor", "snookerEveningPriceMinor"] as const;

export function SettingsPage({ locale, onLocaleChange, onTimezoneChange, canManageStaff, currentUserId }: { locale: Locale; onLocaleChange: (locale: Locale) => void; onTimezoneChange: (timezone: string) => void; canManageStaff: boolean; currentUserId: string }) {
  const t = words[locale];
  const [settings, setSettings] = React.useState<SettingsRecord | null>(null);
  const [form, setForm] = React.useState({ venueName: "", timezone: "Africa/Casablanca", businessStartAt: "09:00", rateChangeAt: "17:00", closingAt: "02:00", englishDayPriceMinor: "5", englishEveningPriceMinor: "6", snookerDayPriceMinor: "25", snookerEveningPriceMinor: "30" });
  const [names, setNames] = React.useState<Record<string, string>>({});
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState("");
  const [error, setError] = React.useState("");
  const [staff, setStaff] = React.useState<StaffUser[]>([]);
  const [auditEntries, setAuditEntries] = React.useState<AuditEntry[]>([]);
  const [staffBusy, setStaffBusy] = React.useState(false);
  const [staffMessage, setStaffMessage] = React.useState("");
  const [staffError, setStaffError] = React.useState("");
  React.useEffect(() => {
    api.settings().then((data) => {
      setSettings(data);
      setForm({ venueName: data.venueName, timezone: data.timezone, businessStartAt: data.businessStartAt, rateChangeAt: data.rateChangeAt, closingAt: data.closingAt,
        englishDayPriceMinor: String(data.englishDayPriceMinor / 100), englishEveningPriceMinor: String(data.englishEveningPriceMinor / 100), snookerDayPriceMinor: String(data.snookerDayPriceMinor / 100), snookerEveningPriceMinor: String(data.snookerEveningPriceMinor / 100) });
      setNames(Object.fromEntries(data.tables.map((table) => [table.id, table.name])));
    }).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : t.error));
  }, [t.error]);
  React.useEffect(() => { if (canManageStaff) void api.staffUsers().then(setStaff).catch((reason: unknown) => setStaffError(reason instanceof Error ? reason.message : t.error)); }, [canManageStaff, t.error]);
  React.useEffect(() => { if (canManageStaff) void api.auditLog().then(setAuditEntries).catch((reason: unknown) => setStaffError(reason instanceof Error ? reason.message : t.error)); }, [canManageStaff, t.error]);
  async function saveSettings(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setMessage(""); setError("");
    try {
      const data = await api.updateSettings({ venueName: form.venueName, timezone: form.timezone, businessStartAt: form.businessStartAt, rateChangeAt: form.rateChangeAt, closingAt: form.closingAt,
        englishDayPriceMinor: Math.round(Number(form.englishDayPriceMinor) * 100), englishEveningPriceMinor: Math.round(Number(form.englishEveningPriceMinor) * 100), snookerDayPriceMinor: Math.round(Number(form.snookerDayPriceMinor) * 100), snookerEveningPriceMinor: Math.round(Number(form.snookerEveningPriceMinor) * 100) });
      setSettings((current) => current ? { ...current, ...data } : current); onTimezoneChange(data.timezone); setMessage(t.saved);
    } catch (reason) { setError(reason instanceof Error ? reason.message : t.error); }
    finally { setBusy(false); }
  }
  async function saveTable(id: string) {
    setBusy(true); setMessage(""); setError("");
    try { const updated = await api.renameTable(id, names[id].trim()); setSettings((current) => current ? { ...current, tables: current.tables.map((table) => table.id === id ? { ...table, name: updated.name } : table) } : current); setMessage(t.saved); }
    catch (reason) { setError(reason instanceof Error ? reason.message : t.error); }
    finally { setBusy(false); }
  }
  async function addStaff(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setStaffBusy(true); setStaffMessage(""); setStaffError("");
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    try {
      const created = await api.createStaffUser({ displayName: String(form.get("displayName") ?? ""), username: String(form.get("username") ?? ""), password: String(form.get("password") ?? "") });
      setStaff((current) => [...current, created].sort((a,b) => a.displayName.localeCompare(b.displayName)));
      formElement.reset(); setStaffMessage(t.employeeAdded);
    } catch (reason) { setStaffError(reason instanceof Error ? reason.message : t.error); }
    finally { setStaffBusy(false); }
  }
  async function toggleStaff(user: StaffUser) {
    setStaffBusy(true); setStaffMessage(""); setStaffError("");
    try { const updated = await api.setStaffActive(user.id, !user.active); setStaff((current) => current.map((item) => item.id === updated.id ? updated : item)); }
    catch (reason) { setStaffError(reason instanceof Error ? reason.message : t.error); }
    finally { setStaffBusy(false); }
  }
  function priceInput(key: typeof priceFields[number]) {
    const label = key === priceFields[0] ? t.englishDay : key === priceFields[1] ? t.englishNight : key === priceFields[2] ? t.snookerDay : t.snookerNight;
    return <label className="setting-control" key={key}>{label}<div className="number-suffix"><input type="number" min="0" step="0.01" required value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })}/><span>{t.dh}</span></div></label>;
  }
  const zones = [...new Set(["Africa/Casablanca", "Europe/Paris", "Europe/London", "UTC", form.timezone])];
  return <section className="settings-page"><div className="operations-heading"><div><div className="eyebrow">BILLIARD MANAGER</div><h1>{t.title}</h1><p>{t.intro}</p></div></div>{error && <div className="ops-alert"><span>!</span>{error}</div>}{message && <div className="settings-success">{message}</div>}
    <form onSubmit={saveSettings} className="settings-card"><h2>{t.title}</h2><div className="settings-grid"><label className="setting-control">{t.venue}<input required maxLength={100} value={form.venueName} onChange={(e) => setForm({ ...form, venueName: e.target.value })}/></label><label className="setting-control">{t.timezone}<select value={form.timezone} onChange={(e) => setForm({ ...form, timezone: e.target.value })}>{zones.map((zone) => <option key={zone} value={zone}>{zone}</option>)}</select></label><label className="setting-control">{t.start}<input type="time" required value={form.businessStartAt} onChange={(e) => setForm({ ...form, businessStartAt: e.target.value })}/></label><label className="setting-control">{t.change}<input type="time" required value={form.rateChangeAt} onChange={(e) => setForm({ ...form, rateChangeAt: e.target.value })}/></label><label className="setting-control">{t.close}<input type="time" required value={form.closingAt} onChange={(e) => setForm({ ...form, closingAt: e.target.value })}/></label><label className="setting-control">{t.language}<select value={locale} onChange={(e) => onLocaleChange(e.target.value as Locale)}><option value="fr">Français</option><option value="en">English</option><option value="ar">العربية</option></select></label></div><h3>{t.pricing}</h3><div className="settings-grid">{priceFields.map(priceInput)}</div><div className="settings-actions"><button className="primary-button" disabled={busy}>{busy ? "…" : t.save}</button></div></form>
    <section className="settings-card"><h2>{t.tableNames}</h2><div className="table-name-list">{settings?.tables.map((table) => <div className="table-name-row" key={table.id}><label><span>{String(table.number).padStart(2,"0")}</span><input maxLength={40} value={names[table.id] ?? table.name} onChange={(e) => setNames({ ...names, [table.id]: e.target.value })}/></label><button className="secondary-button" disabled={busy || names[table.id] === table.name} onClick={() => void saveTable(table.id)}>{t.save}</button></div>)}</div></section>
    {canManageStaff && <section className="settings-card staff-card"><h2>{t.staff}</h2><p className="staff-intro">{t.staffIntro}</p>{staffError && <div className="ops-alert"><span>!</span>{staffError}</div>}{staffMessage && <div className="settings-success">{staffMessage}</div>}
      <form className="staff-form" onSubmit={(event) => void addStaff(event)}><label className="setting-control">{t.displayName}<input name="displayName" required maxLength={80}/></label><label className="setting-control">{t.username}<input name="username" required minLength={3} maxLength={32} pattern="[a-zA-Z0-9._-]+" autoComplete="off"/></label><label className="setting-control">{t.password}<input name="password" type="password" required minLength={12} maxLength={200} autoComplete="new-password"/></label><button className="primary-button" disabled={staffBusy}>{staffBusy ? "…" : t.addEmployee}</button></form>
      <div className="staff-list">{staff.map((person) => <div className="staff-row" key={person.id}><div className="staff-identity"><strong>{person.displayName}</strong><span>{person.username} · {person.role === "ADMIN" ? "Admin" : "Employé"}</span></div><span className={`staff-status ${person.active ? "is-active" : "is-inactive"}`}>{person.active ? t.active : t.inactive}</span><ActionMenu label={`${t.staff} · ${person.displayName}`}><button className="secondary-button" disabled={staffBusy || (person.id === currentUserId && person.active)} onClick={() => void toggleStaff(person)}>{person.active ? t.deactivate : t.activate}</button></ActionMenu></div>)}</div>
    </section>}
    {canManageStaff && <section className="settings-card"><h2>{t.audit}</h2><p className="staff-intro">{t.auditIntro}</p>{auditEntries.length ? <div className="audit-list">{auditEntries.map((entry) => <article className="audit-row" key={entry.id}><div className="audit-main"><strong>{entry.action.replaceAll("_", " ")}</strong><span>{entry.entityType} · {entry.entityId.slice(-8)}</span><small>{entry.actor?.displayName ?? "System"} · {new Intl.DateTimeFormat(locale === "ar" ? "ar-MA" : locale === "en" ? "en-GB" : "fr-FR", { dateStyle: "medium", timeStyle: "short" }).format(new Date(entry.occurredAt))}</small></div>{entry.details !== null && <code>{JSON.stringify(entry.details)}</code>}</article>)}</div> : <div className="staff-empty">{t.noAudit}</div>}</section>}
  </section>;
}
