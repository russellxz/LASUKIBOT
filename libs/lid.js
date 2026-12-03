// libs/lid.js — Número real y LID de cada persona (Baileys 7, 2026-12-03)
//
// WhatsApp ya identifica a la gente por un "LID" (un número interno que no es el teléfono).
// En casi todos los casos todavía entrega también el número real:
//   • en cada mensaje (key.participantAlt en grupos, key.remoteJidAlt en privados);
//   • en la lista de miembros del grupo (participant.phoneNumber cuando su id es LID);
//   • en la libreta interna de Baileys (signalRepository.lidMapping) y en el evento
//     "lid-mapping.update".
// Quien usa nombre de usuario y oculta su número solo llega con LID: con esa persona el
// bot funciona igual, pero no puede mostrar su número.
//
// Cómo trabaja la Suki con esto:
//   1) HACIA LOS COMANDOS todo es número real cuando se conoce: el remitente
//      (msg.key.participant), los miembros del grupo (p.id / p.jid) y las menciones.
//      Así los comandos que comparan números (owner, admin, listas, ventas) siguen igual.
//   2) HACIA WHATSAPP se traduce solo a la forma que usa ESE grupo o chat (LID o número):
//      borrar, reaccionar, citar, mencionar y expulsar/promover/degradar. Antes el bot
//      mandaba el número a un grupo en LID y WhatsApp lo ignoraba sin dar error.
//   3) La libreta número ↔ LID se guarda en lidmap.json para no perderla al reiniciar.

import fs from "fs";
import path from "path";

const FILE = path.resolve("./lidmap.json");

export const DIGITS = (s = "") => String(s || "").replace(/\D/g, "");
/** La parte de usuario de un JID, sin el dispositivo (":12") ni el servidor. */
export const userOf = (jid = "") => String(jid || "").split("@")[0].split(":")[0];
export const isPn = (j) => typeof j === "string" && j.endsWith("@s.whatsapp.net");
export const isLid = (j) => typeof j === "string" && j.endsWith("@lid");
export const isGroup = (j) => typeof j === "string" && j.endsWith("@g.us");
export const pnJid = (j) => {
  const u = DIGITS(userOf(j));
  return u ? `${u}@s.whatsapp.net` : null;
};
export const lidJid = (j) => {
  const u = DIGITS(userOf(j));
  return u ? `${u}@lid` : null;
};

// ── La libreta número ↔ LID ─────────────────────────────────────────────────────────────
// Es el mismo Map que el index.js y los comandos ya usaban (global.lidMap): guarda las dos
// direcciones (lid → pn y pn → lid).
global.lidMap = global.lidMap instanceof Map ? global.lidMap : new Map();
const MAP = global.lidMap;

let saveTimer = null;
function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      const pairs = {};
      for (const [k, v] of MAP) if (isLid(k) && isPn(v)) pairs[k] = v;
      fs.writeFileSync(FILE + ".tmp", JSON.stringify(pairs));
      fs.renameSync(FILE + ".tmp", FILE);
    } catch (e) {
      console.error("[lid] no se pudo guardar lidmap.json:", e?.message || e);
    }
  }, 5000);
  saveTimer.unref?.();
}

export function loadMap() {
  try {
    if (!fs.existsSync(FILE)) return;
    const pairs = JSON.parse(fs.readFileSync(FILE, "utf-8")) || {};
    for (const [lid, pn] of Object.entries(pairs)) {
      if (isLid(lid) && isPn(pn)) {
        MAP.set(lid, pn);
        MAP.set(pn, lid);
      }
    }
  } catch (e) {
    console.error("[lid] lidmap.json no se pudo leer:", e?.message || e);
  }
}

/** Anota que [a] y [b] son la misma persona (uno LID y el otro número, en cualquier orden). */
export function learn(a, b) {
  let lid = isLid(a) ? lidJid(a) : isLid(b) ? lidJid(b) : null;
  let pn = isPn(a) ? pnJid(a) : isPn(b) ? pnJid(b) : null;
  if (!lid || !pn) return;
  if (MAP.get(lid) === pn && MAP.get(pn) === lid) return;
  // Si el LID tenía otro número (o al revés), se quita el par viejo.
  const oldPn = MAP.get(lid);
  if (oldPn && oldPn !== pn) MAP.delete(oldPn);
  const oldLid = MAP.get(pn);
  if (oldLid && oldLid !== lid) MAP.delete(oldLid);
  MAP.set(lid, pn);
  MAP.set(pn, lid);
  scheduleSave();
}

/** Número real (…@s.whatsapp.net) de un JID, si se conoce; si no, null. Sin consultar a WhatsApp. */
export function pnOf(jid) {
  if (!jid) return null;
  if (isPn(jid)) return pnJid(jid);
  if (isLid(jid)) return MAP.get(lidJid(jid)) || null;
  return null;
}

/** LID (…@lid) de un JID, si se conoce; si no, null. */
export function lidOf(jid) {
  if (!jid) return null;
  if (isLid(jid)) return lidJid(jid);
  if (isPn(jid)) return MAP.get(pnJid(jid)) || null;
  return null;
}

/** Como pnOf, y si no está en la libreta se le pregunta a Baileys (que la guarda en sessions/). */
export async function pnOfAsync(sock, jid) {
  const known = pnOf(jid);
  if (known || !isLid(jid)) return known;
  try {
    const pn = await sock?.signalRepository?.lidMapping?.getPNForLID?.(lidJid(jid));
    if (isPn(pn)) {
      learn(jid, pn);
      return pnJid(pn);
    }
  } catch {}
  return null;
}

export async function lidOfAsync(sock, jid) {
  const known = lidOf(jid);
  if (known || !isPn(jid)) return known;
  try {
    const lid = await sock?.signalRepository?.lidMapping?.getLIDForPN?.(pnJid(jid));
    if (isLid(lid)) {
      learn(lid, jid);
      return lidJid(lid);
    }
  } catch {}
  return null;
}

/** Cómo verlo en los comandos: el número real si se conoce, si no el JID tal cual (sin dispositivo). */
export function toPublic(jid) {
  if (typeof jid !== "string") return jid;
  if (isPn(jid)) return pnJid(jid);
  if (isLid(jid)) return pnOf(jid) || lidJid(jid);
  return jid;
}

/** Todos los números con que se puede reconocer a alguien (número real y LID). */
export function numbersOf(jid) {
  const out = new Set();
  if (!jid) return out;
  const d = DIGITS(userOf(jid));
  if (d) out.add(d);
  const s = String(jid);
  const candidates = s.includes("@") ? [s] : [`${d}@s.whatsapp.net`, `${d}@lid`];
  for (const c of candidates) {
    const other = isLid(c) ? MAP.get(lidJid(c)) : isPn(c) ? MAP.get(pnJid(c)) : null;
    const od = DIGITS(userOf(other));
    if (od) out.add(od);
  }
  return out;
}

/** ¿[a] y [b] son la misma persona? (número o LID, con o sin @, con o sin dispositivo) */
export function samePerson(a, b) {
  if (!a || !b) return false;
  const na = numbersOf(a);
  for (const n of numbersOf(b)) if (na.has(n)) return true;
  return false;
}

// ── Grupos ──────────────────────────────────────────────────────────────────────────────
/** Aprende de la lista de miembros tal como la manda Baileys 7. */
export function learnFromMeta(meta) {
  for (const p of meta?.participants || []) {
    if (isLid(p?.id) && isPn(p?.phoneNumber)) learn(p.id, p.phoneNumber);
    else if (isPn(p?.id) && isLid(p?.lid)) learn(p.lid, p.id);
  }
  if (isLid(meta?.owner) && isPn(meta?.ownerPn)) learn(meta.owner, meta.ownerPn);
}

/**
 * La metadata que ven los comandos: una COPIA donde cada miembro tiene
 *   id / jid / phoneNumber / pn → su número real (si se conoce; si no, su LID)
 *   lid                         → su LID (si se conoce)
 *   rawId                       → el id original que usa WhatsApp en ESE grupo
 * El original no se toca: Baileys lo usa para cifrar los envíos al grupo.
 */
export function publicMeta(meta) {
  if (!meta || !Array.isArray(meta.participants)) return meta;
  learnFromMeta(meta);
  const participants = meta.participants.map((p) => {
    const rawId = p?.id;
    const lid = isLid(rawId) ? lidJid(rawId) : isLid(p?.lid) ? lidJid(p.lid) : lidOf(rawId);
    const pn = isPn(rawId)
      ? pnJid(rawId)
      : isPn(p?.phoneNumber)
        ? pnJid(p.phoneNumber)
        : isPn(p?.jid)
          ? pnJid(p.jid)
          : pnOf(lid);
    const shown = pn || rawId;
    return { ...p, id: shown, jid: shown, phoneNumber: pn || undefined, pn: pn || undefined, lid: lid || undefined, rawId };
  });
  return {
    ...meta,
    owner: (isLid(meta.owner) && (pnOf(meta.ownerPn) || pnOf(meta.owner))) || meta.owner,
    participants,
  };
}

/** El miembro de [meta] (cruda o pública) que es [jid], o null. */
export function findMember(meta, jid) {
  if (!jid) return null;
  for (const p of meta?.participants || []) {
    if ([p?.rawId, p?.id, p?.jid, p?.lid, p?.phoneNumber, p?.pn].some((x) => typeof x === "string" && samePerson(x, jid))) {
      return p;
    }
  }
  return null;
}

/** ¿[jid] es admin en [meta]? */
export function isAdminIn(meta, jid) {
  const p = findMember(meta, jid);
  return !!p && (p.admin === "admin" || p.admin === "superadmin" || p.isAdmin === true || p.isSuperAdmin === true);
}
