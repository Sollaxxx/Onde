// Test local des statistiques d'utilisation anonymes. Usage : node site/test-stats.mjs
import { DatabaseSync } from "node:sqlite";
import * as stats from "./functions/api/stats.js";
import * as admin from "./functions/api/admin/[[chemin]].js";
import { daysAgo } from "./lib/stats.js";

const sqlite = new DatabaseSync(":memory:");
const stmt = (sql, args = []) => ({
  bind: (...a) => stmt(sql, a),
  run: async () => { sqlite.prepare(sql).run(...args); return { success: true }; },
  first: async () => sqlite.prepare(sql).get(...args) ?? null,
  all: async () => ({ results: sqlite.prepare(sql).all(...args) }),
});
const env = { DB: { prepare: (sql) => stmt(sql), batch: async (l) => { for (const s of l) await s.run(); } }, ADMIN_MOT_DE_PASSE: "pw" };
let fails = 0;
const check = (label, cond, info) => { console.log(`${cond ? "✓" : "✗"} ${label}`, cond ? "" : JSON.stringify(info)); if (!cond) fails++; };
const ping = async (body) => (await stats.onRequestPost({ request: new Request("https://x/api/stats", { method: "POST", body: JSON.stringify(body) }), env })).status;
const getStats = async (pass = "pw") => {
  const r = await admin.onRequest({ request: new Request("https://x/api/admin/stats", { headers: { Authorization: "Basic " + Buffer.from("x:" + pass).toString("base64") } }), env, params: { chemin: ["stats"] } });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const A = "11111111-2222-4333-8444-555555555555", B = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

check("signal accepté", (await ping({ id: A, version: "0.5.1", os: "windows x86_64", lang: "fr" })) === 200);
check("deuxième signal du jour : compté une seule fois", (await ping({ id: A, version: "0.5.1", os: "windows x86_64", lang: "fr" })) === 200);
check("autre installation", (await ping({ id: B, version: "0.5.1", os: "macos aarch64", lang: "en" })) === 200);
check("identifiant invalide refusé", (await ping({ id: "moi@exemple.fr", version: "0.5.1" })) === 400);
check("version invalide refusée", (await ping({ id: A, version: "<script>" })) === 400);
check("rien d'identifiant en clair dans la base", !JSON.stringify(sqlite.prepare("SELECT * FROM stats_installations").all()).includes(A));

// Historique : A utilisait déjà Onde il y a 3 et 10 jours, une 3e installation il y a 20 jours seulement
for (const d of [3, 10]) sqlite.prepare("INSERT INTO stats_jours VALUES (?, ?, '0.5.0', 'Windows', 'fr')").run(daysAgo(d), sqlite.prepare("SELECT id_hash FROM stats_installations WHERE os = 'Windows'").get().id_hash);
sqlite.prepare("UPDATE stats_installations SET first_day = ? WHERE os = 'Windows'").run(daysAgo(10));
sqlite.prepare("INSERT INTO stats_installations VALUES ('ancien', ?, ?, '0.4.0', 'Mac', 'fr')").run(daysAgo(20), daysAgo(20));
sqlite.prepare("INSERT INTO stats_jours VALUES (?, 'ancien', '0.4.0', 'Mac', 'fr')").run(daysAgo(20));

let r = await getStats("mauvais");
check("chiffres réservés à l'admin", r.status === 401, r.status);
r = await getStats();
const s = r.body.stats;
check("aujourd'hui : 2 personnes", s.today === 2, s);
check("7 derniers jours : 2", s.last7 === 2, s);
check("30 derniers jours : 3", s.last30 === 3, s);
check("total des installations : 3", s.total === 3, s);
check("nouvelles cette semaine : 1", s.newLast7 === 1, s);
check("courbe de 30 jours", s.series.length === 30 && s.series.at(-1).actives === 2 && s.series.at(-4).actives === 1, s.series.slice(-4));
check("répartition par système", JSON.stringify(s.systems.map((x) => x.key).sort()) === JSON.stringify(["Mac", "Windows"]), s.systems);
console.log(fails ? `\n${fails} échec(s)` : "\nTout est bon.");
process.exit(fails ? 1 : 0);
