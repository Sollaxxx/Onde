// Statistiques d'utilisation anonymes : combien de personnes utilisent Onde.
// Chaque application envoie au plus un signal par jour : un identifiant aléatoire créé à l'installation
// (jamais relié à un nom, un e-mail ou un compte), la version, le système et la langue.
// Le serveur ne garde qu'une empreinte de l'identifiant. Les jours d'activité sont effacés après 13 mois.
import { sha } from "./onde.js";

const ready = new WeakSet();
export const RETENTION_DAYS = 395; // environ 13 mois (recommandation de la CNIL pour la mesure d'audience)

export async function ensureStatsTables(db) {
  if (ready.has(db)) return;
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS stats_installations (
      id_hash TEXT PRIMARY KEY, first_day TEXT NOT NULL, last_day TEXT NOT NULL, version TEXT, os TEXT, lang TEXT)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS stats_jours (
      day TEXT NOT NULL, id_hash TEXT NOT NULL, version TEXT, os TEXT, lang TEXT, PRIMARY KEY (day, id_hash))`),
    db.prepare("CREATE INDEX IF NOT EXISTS stats_jours_day ON stats_jours (day)"),
  ]);
  ready.add(db);
}

export const today = (t = Date.now()) => new Date(t).toISOString().slice(0, 10);
export const daysAgo = (n) => today(Date.now() - n * 86400e3);

export const installHash = async (id) => (await sha(`installation:${id}`)).slice(0, 32);

/** « windows x86_64 » → « Windows », « macos aarch64 » → « Mac » */
export function osName(os) {
  const s = String(os || "").toLowerCase();
  if (s.startsWith("windows")) return "Windows";
  if (s.startsWith("macos") || s.startsWith("darwin")) return "Mac";
  if (s.startsWith("linux")) return "Linux";
  return "Autre";
}

/** Chiffres pour la page d'administration : utilisateurs actifs, nouveaux, répartition. */
export async function summary(db, days = 30) {
  const one = async (sql, ...args) => (await db.prepare(sql).bind(...args).first())?.n ?? 0;
  const from = daysAgo(days - 1);
  const series = [];
  const actives = new Map((await db.prepare("SELECT day, COUNT(*) AS n FROM stats_jours WHERE day >= ?1 GROUP BY day").bind(from).all()).results.map((r) => [r.day, r.n]));
  const news = new Map((await db.prepare("SELECT first_day AS day, COUNT(*) AS n FROM stats_installations WHERE first_day >= ?1 GROUP BY first_day").bind(from).all()).results.map((r) => [r.day, r.n]));
  for (let i = days - 1; i >= 0; i--) {
    const d = daysAgo(i);
    series.push({ day: d, actives: actives.get(d) ?? 0, news: news.get(d) ?? 0 });
  }
  const split = async (col) => (await db.prepare(
    `SELECT ${col} AS key, COUNT(DISTINCT id_hash) AS n FROM stats_jours WHERE day >= ?1 GROUP BY ${col} ORDER BY n DESC`,
  ).bind(from).all()).results;
  return {
    today: await one("SELECT COUNT(*) AS n FROM stats_jours WHERE day = ?1", today()),
    last7: await one("SELECT COUNT(DISTINCT id_hash) AS n FROM stats_jours WHERE day >= ?1", daysAgo(6)),
    last30: await one("SELECT COUNT(DISTINCT id_hash) AS n FROM stats_jours WHERE day >= ?1", daysAgo(29)),
    total: await one("SELECT COUNT(*) AS n FROM stats_installations"),
    newLast7: await one("SELECT COUNT(*) AS n FROM stats_installations WHERE first_day >= ?1", daysAgo(6)),
    series,
    versions: await split("version"),
    systems: await split("os"),
    languages: await split("lang"),
  };
}
