// Serveur de test local pour les comptes et les équipes (sans Cloudflare) :
// base D1 simulée en mémoire, mode test (le code de connexion est renvoyé dans la réponse).
// Usage : node site/serveur-local.mjs [port]   → http://localhost:8787/admin/ (mot de passe : admin)
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { extname, join, normalize } from "node:path";
import * as compte from "./functions/api/compte/[[chemin]].js";
import * as equipe from "./functions/api/equipe/[[chemin]].js";
import * as admin from "./functions/api/admin/[[chemin]].js";
import * as fichier from "./functions/api/fichier-equipe/[[chemin]].js";
import * as stats from "./functions/api/stats.js";
import { daysAgo, ensureStatsTables } from "./lib/stats.js";
import { checkAdmin } from "./lib/onde.js";

const sqlite = new DatabaseSync(":memory:");
const stmt = (sql, args = []) => ({
  bind: (...a) => stmt(sql, a),
  run: async () => { sqlite.prepare(sql).run(...args); return { success: true }; },
  first: async () => sqlite.prepare(sql).get(...args) ?? null,
  all: async () => ({ results: sqlite.prepare(sql).all(...args) }),
});
// Stockage privé des équipes simulé en mémoire (R2)
const files = new Map();
const EQUIPES = {
  put: async (k, v, o) => { files.set(k, { data: Buffer.from(v), meta: o?.httpMetadata }); },
  get: async (k, o) => { const x = files.get(k); if (!x) return null; return { body: o?.range ? x.data.subarray(o.range.offset, o.range.offset + o.range.length) : x.data, httpMetadata: x.meta }; },
  head: async (k) => { const x = files.get(k); return x ? { httpMetadata: x.meta } : null; },
  delete: async (k) => { files.delete(k); },
};
const env = { EQUIPES, DB: { prepare: (sql) => stmt(sql), batch: async (l) => { for (const s of l) await s.run(); } }, ONDE_DEV: "1", ADMIN_MOT_DE_PASSE: "admin" };
const ROOT = new URL("./public/", import.meta.url).pathname;
const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".woff2": "font/woff2", ".svg": "image/svg+xml", ".png": "image/png" };
const port = Number(process.argv.find((a) => /^\d+$/.test(a)) || 8787);

// --demo : 30 jours de statistiques fictives, pour voir la page /admin (jamais en production)
if (process.argv.includes("--demo")) {
  await ensureStatsTables(env.DB);
  let n = 0;
  for (let d = 29; d >= 0; d--) {
    const users = Math.round(8 + (29 - d) * 1.6 + Math.sin(d) * 4);
    for (let u = 0; u < users; u++) {
      const id = `demo-${u}`, os = u % 3 ? "Windows" : "Mac", lang = u % 4 ? "fr" : "en", v = u % 5 ? "0.5.1" : "0.5.0";
      sqlite.prepare("INSERT OR IGNORE INTO stats_jours VALUES (?, ?, ?, ?, ?)").run(daysAgo(d), id, v, os, lang);
      if (sqlite.prepare("INSERT OR IGNORE INTO stats_installations VALUES (?, ?, ?, ?, ?, ?)").run(id, daysAgo(d), daysAgo(d), v, os, lang).changes) n++;
    }
  }
  console.log(`Statistiques de démonstration : ${n} installations fictives`);
}

createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${port}`);
  const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Authorization, Content-Type, X-Onde-Langue, X-Onde-Meta, Range", "Access-Control-Expose-Headers": "Content-Range, Content-Length", "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS" };
  if (req.method === "OPTIONS") { res.writeHead(204, cors); res.end(); return; }
  const chunks = []; for await (const c of req) chunks.push(c);
  const body = chunks.length ? Buffer.concat(chunks) : undefined;
  const request = new Request(url, { method: req.method, headers: { ...req.headers, "CF-Connecting-IP": "127.0.0.1" }, body: ["GET", "HEAD"].includes(req.method) ? undefined : body });
  const m = /^\/api\/(compte|equipe|admin|fichier-equipe)(?:\/(.*))?$/.exec(url.pathname);
  if (url.pathname === "/api/stats" && req.method === "POST") { const r = await stats.onRequestPost({ request, env }); res.writeHead(r.status, cors); res.end(await r.text()); return; }
  let response;
  if (m) {
    const params = { chemin: (m[2] || "").split("/").filter(Boolean) };
    if (m[1] === "fichier-equipe") response = await (req.method === "HEAD" ? fichier.onRequestHead : fichier.onRequestGet)({ request, env, params });
    else response = await { compte, equipe, admin }[m[1]].onRequest({ request, env, params });
  } else {
    if (url.pathname.startsWith("/admin")) response = checkAdmin(request, env);
    if (!response) {
      let p = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, "");
      if (p.endsWith("/")) p += "index.html";
      try { response = new Response(await readFile(join(ROOT, p)), { headers: { "Content-Type": TYPES[extname(p)] || "application/octet-stream" } }); }
      catch { response = new Response("introuvable", { status: 404 }); }
    }
  }
  res.writeHead(response.status, { ...Object.fromEntries(response.headers), ...cors });
  res.end(Buffer.from(await response.arrayBuffer()));
}).listen(port, () => console.log(`Serveur local : http://localhost:${port}/admin/ (mot de passe « admin »)`));
