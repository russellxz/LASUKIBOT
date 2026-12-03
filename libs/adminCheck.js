/**
 * adminCheck.js — ¿Es admin? ¿Es owner? Con número real o con LID (Baileys 7).
 * Uso: import { isAdminInGroup, isOwnerCheck } from '../libs/adminCheck.js';
 *
 * 2026-12-03: todo pasa por libs/lid.js. La metadata del grupo ya trae a cada miembro con
 * su número real (p.id / p.jid) y su LID (p.lid), así que un admin se reconoce por
 * cualquiera de los dos, también si oculta su número. Se quitó la comparación con un "0"
 * de más, que podía confundir a dos personas distintas.
 */
import { DIGITS, findMember, isAdminIn, numbersOf, userOf } from "./lid.js";

const isAdminFlag = (p) => p?.admin === "admin" || p?.admin === "superadmin" || p?.isAdmin === true || p?.isSuperAdmin === true;

/** Los números de México se escriben con y sin el 1 después del 52: las dos formas. */
function mexicanVariants(n) {
  const out = [n];
  if (n.startsWith("521") && n.length === 13) out.push(`52${n.slice(3)}`);
  else if (n.startsWith("52") && n.length === 12) out.push(`521${n.slice(2)}`);
  return out;
}

/**
 * ¿[senderJid] es admin del grupo [chatId]? (número, JID con número o JID con LID)
 * @returns {Promise<boolean>}
 */
export async function isAdminInGroup(conn, chatId, senderJid) {
  try {
    const meta = await conn.groupMetadata(chatId);
    if (isAdminIn(meta, senderJid)) return true;
    // México: 521… y 52… son el mismo número
    const d = DIGITS(userOf(senderJid));
    return mexicanVariants(d).slice(1).some((v) => isAdminIn(meta, `${v}@s.whatsapp.net`));
  } catch {
    return false;
  }
}

/**
 * ¿El NÚMERO (solo dígitos, o el LID en dígitos) es admin del grupo?
 * @returns {Promise<boolean>}
 */
export async function isAdminByNumber(conn, chatId, number) {
  try {
    const meta = await conn.groupMetadata(chatId);
    return adminNumsDeMeta(conn, meta).has(String(number));
  } catch (e) {
    console.error("[adminCheck] Error leyendo admins:", e);
    return false;
  }
}

/**
 * Números (solo dígitos) de los administradores de un grupo: el número real y el LID de
 * cada uno (y las dos formas de México).
 * @returns {Set<string>}
 */
export function adminNumsDeMeta(conn, meta) {
  const adminNums = new Set();
  for (const p of Array.isArray(meta?.participants) ? meta.participants : []) {
    if (!isAdminFlag(p)) continue;
    for (const id of [p.id, p.jid, p.lid, p.phoneNumber, p.pn, p.rawId]) {
      if (typeof id !== "string") continue;
      for (const n of numbersOf(id)) for (const v of mexicanVariants(n)) adminNums.add(v);
    }
  }
  return adminNums;
}

/**
 * El número del remitente (solo dígitos): el real si se conoce, si no su LID.
 * @returns {string}
 */
export function numeroDelRemitente(msg) {
  const senderId = msg?.realJid || msg?.key?.participant || msg?.key?.remoteJid || "";
  return String(msg?.realNumber || DIGITS(userOf(senderId)));
}

/**
 * ¿[senderJid] es owner del bot? (número o LID)
 * @returns {boolean}
 */
export function isOwnerCheck(senderJid) {
  try {
    if (!senderJid) return false;
    if (typeof global.isOwner === "function" && global.isOwner(String(senderJid))) return true;
    const nums = numbersOf(String(senderJid));
    for (const entry of global.owner || []) {
      for (const c of Array.isArray(entry) ? entry : [entry]) {
        const cn = DIGITS(userOf(String(c || "")));
        if (cn && nums.has(cn)) return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Helper completo para plugins: { isAdmin, isOwner, fromMe, senderJid }
 */
export async function getSenderPerms(conn, msg) {
  const fromMe = !!msg.key?.fromMe;
  const chatId = msg.key?.remoteJid || "";
  const isGroup = chatId.endsWith("@g.us");
  const senderJid = msg.realJid || msg.key?.participant || (fromMe ? conn.user?.id || "" : chatId);

  if (!isGroup) {
    return { isAdmin: false, isOwner: isOwnerCheck(senderJid) || fromMe, fromMe, senderJid };
  }

  const [isAdmin, isOwner] = await Promise.all([
    isAdminInGroup(conn, chatId, senderJid).then((a) => a || (!!msg.realLid && isAdminInGroup(conn, chatId, msg.realLid))),
    Promise.resolve(isOwnerCheck(senderJid) || (!!msg.realLid && isOwnerCheck(msg.realLid))),
  ]);

  return { isAdmin, isOwner, fromMe, senderJid };
}

/** El miembro del grupo que es [jid] (o null), para quien necesite su id/LID. */
export { findMember };
