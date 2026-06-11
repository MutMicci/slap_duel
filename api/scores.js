// ==============================================================
//  /api/scores  - Vercel Serverless Function (Node.js)
//  Leaderboard multi-juego sobre una MISMA base Vercel KV.
//  Cada juego envia su gameId y se aisla con un prefijo de clave,
//  por lo que varios juegos comparten la base sin mezclar puntajes.
//  Ademas soporta Top 20 POR GRUPO (clave por chatId) ademas del global.
// ==============================================================
//
//  Estructura en Redis (Vercel KV), por cada <gameId>:
//   - ZSET  <gameId>:scores            -> Top global (juego en privado)
//   - ZSET  <gameId>:scores:<groupId>  -> Top de un grupo
//   - HASH  <gameId>:names             -> field = userId, value = nombre (GLOBAL)
//
//  gameId se valida contra una lista blanca para impedir que un cliente
//  escriba claves arbitrarias en la base compartida.
//
//  Seguridad: el cliente envia `initData` (cadena firmada por Telegram). Se
//  valida con HMAC-SHA256(BOT_TOKEN); de ahi se extrae el id/nombre reales y
//  el `start_param` (que contiene el grupo), por lo que no se pueden falsificar.

import { kv } from "@vercel/kv";
import crypto from "node:crypto";

// Juego por defecto de ESTE despliegue (cada proyecto Vercel fija el suyo).
const DEFAULT_GAME_ID = "slap_duel";
// Lista blanca compartida por todos los juegos que usan esta misma base KV.
const ALLOWED_GAMES = new Set(["slap_duel", "black_cat_cross", "torre", "samurai"]);
const MAX_SCORE = 100000;
const MAX_INITDATA_AGE = 86400; // 24 h

// gameId valido o el por defecto.
function resolveGameId(raw) {
  const g = String(raw == null ? "" : raw).trim();
  return ALLOWED_GAMES.has(g) ? g : DEFAULT_GAME_ID;
}
const zbaseFor = (gameId) => `${gameId}:scores`;
const hkeyFor = (gameId) => `${gameId}:names`;

// --- Validacion de initData de Telegram ---------------------------
// Devuelve { user, startParam } si la firma es valida, o null.
function verifyTelegramInitData(initData, botToken) {
  if (!initData || !botToken) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash) return null;
  params.delete("hash");

  const dataCheckString = [...params.entries()]
    .map(([k, v]) => `${k}=${v}`)
    .sort()
    .join("\n");

  const secretKey = crypto.createHmac("sha256", "WebAppData").update(botToken).digest();
  const computed = crypto.createHmac("sha256", secretKey).update(dataCheckString).digest("hex");

  let a, b;
  try {
    a = Buffer.from(computed, "hex");
    b = Buffer.from(hash, "hex");
  } catch (_) {
    return null;
  }
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  const authDate = Number(params.get("auth_date") || 0);
  if (authDate && Date.now() / 1000 - authDate > MAX_INITDATA_AGE) return null;

  const userRaw = params.get("user");
  if (!userRaw) return null;
  try {
    return { user: JSON.parse(userRaw), startParam: params.get("start_param") };
  } catch (_) {
    return null;
  }
}

// Quita caracteres de control (codepoint < 32 o DEL) y acota a 32 chars.
function cleanName(raw) {
  const src = String(raw == null ? "" : raw);
  let out = "";
  for (const ch of src) {
    const code = ch.codePointAt(0);
    if (code >= 32 && code !== 127) out += ch;
  }
  out = out.trim().slice(0, 32);
  return out || "Noble";
}

// start_param "g<digitos>" -> groupId numerico negativo (-<digitos>).
function decodeGroupParam(startParam) {
  if (!startParam || typeof startParam !== "string") return null;
  const m = /^g(\d{4,20})$/.exec(startParam);
  if (!m) return null;
  return normalizeGroupId(Number("-" + m[1]));
}

// Valida que sea un id de grupo/canal (entero negativo y seguro).
function normalizeGroupId(v) {
  if (v == null || v === "") return null;
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n >= 0) return null;
  return n;
}

// Clave del ZSET segun contexto (grupo o global).
function zkeyFor(gameId, groupId) {
  const base = zbaseFor(gameId);
  return groupId ? `${base}:${groupId}` : base;
}

// --- Lectura del Top 20 (+ posicion del usuario) ------------------
async function getLeaderboard(gameId, userId, groupId) {
  const zkey = zkeyFor(gameId, groupId);
  const hkey = hkeyFor(gameId);
  const flat = await kv.zrange(zkey, 0, 19, { rev: true, withScores: true });
  const names = (await kv.hgetall(hkey)) || {};

  const top = [];
  for (let i = 0; i < flat.length; i += 2) {
    const id = String(flat[i]);
    top.push({ id, name: cleanName(names[id]), score: Number(flat[i + 1]) || 0 });
  }

  let you = null;
  if (userId != null) {
    const id = String(userId);
    const [rank, sc] = await Promise.all([kv.zrevrank(zkey, id), kv.zscore(zkey, id)]);
    if (rank != null && sc != null) {
      you = { id, name: cleanName(names[id]), score: Number(sc) || 0, rank: rank + 1 };
    }
  }
  return { top, you, scope: groupId ? "group" : "global" };
}

// --- Handler ------------------------------------------------------
export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  try {
    if (req.method === "GET") {
      const gameId = resolveGameId(req.query.gameId);
      const userId = req.query.userId || null;
      const groupId = normalizeGroupId(req.query.groupId);
      const board = await getLeaderboard(gameId, userId, groupId);
      return res.status(200).json({ ok: true, gameId, ...board });
    }

    if (req.method === "POST") {
      const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
      const gameId = resolveGameId(body.gameId);
      let score = Math.floor(Number(body.score));
      if (!Number.isFinite(score) || score < 0) {
        return res.status(400).json({ ok: false, error: "score invalido" });
      }
      score = Math.min(score, MAX_SCORE);

      const botToken = process.env.BOT_TOKEN;
      const allowInsecure = process.env.ALLOW_INSECURE_SCORES === "1";

      let userId = null;
      let name = "Noble";
      let groupId = null;

      const verified = verifyTelegramInitData(body.initData, botToken);
      if (verified && verified.user && verified.user.id) {
        userId = String(verified.user.id);
        name = cleanName(
          [verified.user.first_name, verified.user.last_name].filter(Boolean).join(" ") || verified.user.username,
        );
        groupId = decodeGroupParam(verified.startParam); // confiable: viene firmado
      } else if (allowInsecure && body.guest && body.guest.id) {
        userId = String(body.guest.id);
        name = cleanName(body.guest.name);
        groupId = normalizeGroupId(body.groupId);
      } else {
        return res.status(401).json({ ok: false, error: "firma de Telegram invalida" });
      }

      const zkey = zkeyFor(gameId, groupId);
      const prev = await kv.zscore(zkey, userId);
      await Promise.all([
        kv.zadd(zkey, { gt: true }, { score, member: userId }),
        kv.hset(hkeyFor(gameId), { [userId]: name }), // nombres globales del juego
      ]);
      const record = prev == null || score > Number(prev);

      const board = await getLeaderboard(gameId, userId, groupId);
      return res.status(200).json({
        ok: true,
        gameId,
        record,
        best: board.you ? board.you.score : score,
        ...board,
      });
    }

    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ ok: false, error: "metodo no permitido" });
  } catch (err) {
    console.error("scores error:", err);
    return res.status(500).json({ ok: false, error: "error interno" });
  }
}
