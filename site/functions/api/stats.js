// /api/stats : signal d'utilisation anonyme envoyé par l'application, au plus une fois par jour.
// Corps : { id (identifiant aléatoire de l'installation), version, os, lang }. Rien d'autre n'est reçu ni gardé.
// L'utilisateur peut couper cet envoi dans Réglages → Mises à jour → Statistiques anonymes.
import { json } from "../../lib/onde.js";
import { RETENTION_DAYS, daysAgo, ensureStatsTables, installHash, osName, today } from "../../lib/stats.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VERSION = /^\d{1,3}\.\d{1,3}\.\d{1,4}$/;

export async function onRequestPost({ request, env }) {
  if (!env.DB) return json({ ok: false }, 503);
  let b;
  try { b = await request.json(); } catch { return json({ ok: false }, 400); }
  if (!UUID.test(String(b?.id ?? "")) || !VERSION.test(String(b?.version ?? ""))) return json({ ok: false }, 400);
  await ensureStatsTables(env.DB);
  const id = await installHash(b.id.toLowerCase());
  const day = today();
  const os = osName(b.os);
  const lang = b.lang === "en" ? "en" : b.lang === "fr" ? "fr" : "autre";
  await env.DB.batch([
    env.DB.prepare("INSERT OR IGNORE INTO stats_jours (day, id_hash, version, os, lang) VALUES (?1, ?2, ?3, ?4, ?5)").bind(day, id, b.version, os, lang),
    env.DB.prepare(
      `INSERT INTO stats_installations (id_hash, first_day, last_day, version, os, lang) VALUES (?1, ?2, ?2, ?3, ?4, ?5)
       ON CONFLICT (id_hash) DO UPDATE SET last_day = ?2, version = ?3, os = ?4, lang = ?5`,
    ).bind(id, day, b.version, os, lang),
  ]);
  // De temps en temps, on efface les jours d'activité trop anciens.
  if (Math.random() < 0.02) {
    await env.DB.prepare("DELETE FROM stats_jours WHERE day < ?1").bind(daysAgo(RETENTION_DAYS)).run();
    await env.DB.prepare("DELETE FROM stats_installations WHERE last_day < ?1").bind(daysAgo(RETENTION_DAYS)).run();
  }
  return json({ ok: true });
}
