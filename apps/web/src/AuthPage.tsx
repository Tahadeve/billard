import React from "react";
import { api, type AuthUser } from "./api";
import "./auth.css";

type Locale = "fr" | "en" | "ar";
const words = {
  fr: { brand: "Billiard Manager", welcome: "Bienvenue", setup: "Créer le compte administrateur", login: "Connexion", intro: "Connectez-vous pour gérer votre établissement.", name: "Nom affiché", username: "Identifiant", password: "Mot de passe", passwordHint: "12 caractères minimum", submit: "Continuer", enter: "Se connecter", db: "La base de données n’est pas disponible. Configurez DATABASE_URL puis relancez l’API.", retry: "Réessayer", locale: "Langue" },
  en: { brand: "Billiard Manager", welcome: "Welcome", setup: "Create administrator account", login: "Sign in", intro: "Sign in to manage your venue.", name: "Display name", username: "Username", password: "Password", passwordHint: "At least 12 characters", submit: "Continue", enter: "Sign in", db: "The database is unavailable. Configure DATABASE_URL and restart the API.", retry: "Retry", locale: "Language" },
  ar: { brand: "Billiard Manager", welcome: "مرحباً", setup: "إنشاء حساب المسؤول", login: "تسجيل الدخول", intro: "سجّل الدخول لإدارة النادي.", name: "الاسم المعروض", username: "اسم المستخدم", password: "كلمة المرور", passwordHint: "12 حرفاً على الأقل", submit: "متابعة", enter: "دخول", db: "قاعدة البيانات غير متاحة. اضبط DATABASE_URL ثم أعد تشغيل واجهة البرمجة.", retry: "إعادة المحاولة", locale: "اللغة" },
};

export function AuthPage({ mode, locale, onLocaleChange, onAuthenticated, onRetry }: { mode: "setup" | "login" | "database"; locale: Locale; onLocaleChange: (locale: Locale) => void; onAuthenticated: (user: AuthUser) => void; onRetry: () => void }) {
  const t = words[locale];
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setBusy(true); setError("");
    const form = new FormData(event.currentTarget);
    try {
      const result = mode === "setup"
        ? await api.createAdmin({ username: String(form.get("username")), displayName: String(form.get("displayName")), password: String(form.get("password")) })
        : await api.login({ username: String(form.get("username")), password: String(form.get("password")) });
      onAuthenticated(result.user);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Request failed"); }
    finally { setBusy(false); }
  };
  return <main className="auth-screen"><div className="auth-language"><label><span className="sr-only">{t.locale}</span><select value={locale} onChange={(e) => onLocaleChange(e.target.value as Locale)} aria-label={t.locale}><option value="fr">FR</option><option value="en">EN</option><option value="ar">ع</option></select></label></div><section className="auth-card"><div className="brand-mark auth-mark">B</div><div className="auth-eyebrow">{t.brand}</div><h1>{mode === "database" ? t.welcome : mode === "setup" ? t.setup : t.login}</h1><p>{mode === "database" ? t.db : t.intro}</p>{mode === "database" ? <button className="primary-button" onClick={onRetry}>{t.retry}</button> : <form onSubmit={submit}>{mode === "setup" && <label>{t.name}<input name="displayName" autoComplete="name" required minLength={1} maxLength={80}/></label>}<label>{t.username}<input name="username" autoComplete="username" required minLength={3} maxLength={32}/></label><label>{t.password}<input name="password" type="password" autoComplete={mode === "setup" ? "new-password" : "current-password"} required minLength={mode === "setup" ? 12 : 1}/>{mode === "setup" && <small>{t.passwordHint}</small>}</label>{error && <div className="auth-error">{error}</div>}<button className="primary-button" disabled={busy}>{busy ? "…" : mode === "setup" ? t.submit : t.enter}</button></form>}</section></main>;
}
