// libs/lid-socket.js — La conexión de la Suki con WhatsApp en LID (2026-12-03)
//
// Se instala una vez por conexión, ANTES de los comandos (index.js). Hace que los comandos
// vean números reales y que lo que el bot le manda a WhatsApp vaya en la forma que usa
// cada grupo o chat. Ver libs/lid.js.

import {
  findMember,
  isGroup,
  isLid,
  isPn,
  learn,
  learnFromMeta,
  lidJid,
  lidOf,
  loadMap,
  pnJid,
  pnOf,
  publicMeta,
  userOf,
} from "./lid.js";

loadMap();

// Las llaves ORIGINALES de los mensajes recibidos (el index.js cambia msg.key.participant
// al número real para los comandos). Con esto borrar, reaccionar y citar usan la llave
// que WhatsApp reconoce.
const KEYS = new Map();
const KEYS_MAX = 5000;
// Chats privados que WhatsApp abrió en LID: número real → LID (para responder en ese chat).
const DM_ALIAS = new Map();

/** Guarda la llave tal como llegó (llamar ANTES de cambiarla). */
export function rememberIncoming(m) {
  const k = m?.key;
  if (!k?.id) return;
  KEYS.set(k.id, { ...k });
  if (KEYS.size > KEYS_MAX) KEYS.delete(KEYS.keys().next().value);
  // Lo que WhatsApp ya dice en el mensaje mismo
  if (isLid(k.participant) && isPn(k.participantAlt)) learn(k.participant, k.participantAlt);
  if (isPn(k.participant) && isLid(k.participantAlt)) learn(k.participantAlt, k.participant);
  if (isLid(k.remoteJid) && isPn(k.remoteJidAlt)) learn(k.remoteJid, k.remoteJidAlt);
  if (isPn(k.remoteJid) && isLid(k.remoteJidAlt)) learn(k.remoteJidAlt, k.remoteJid);
}

/** Anota que el chat privado con [pn] WhatsApp lo lleva en [lid]. */
export function rememberDmAlias(pn, lid) {
  if (isPn(pn) && isLid(lid)) DM_ALIAS.set(pnJid(pn), lidJid(lid));
}

function cachedRaw(chatId) {
  const hit = global.groupMetaCache?.get?.(chatId);
  return hit?.meta || null;
}

function addressingOf(raw) {
  if (raw?.addressingMode === "lid" || raw?.addressingMode === "pn") return raw.addressingMode;
  const first = raw?.participants?.[0]?.id;
  return isLid(first) ? "lid" : "pn";
}

/** Cómo se llama a [jid] dentro del grupo [raw]: su id original si es miembro. */
function groupAddressOf(raw, jid) {
  if (!raw || typeof jid !== "string") return jid;
  const member = findMember(raw, jid);
  if (member?.id) return member.id;
  if (addressingOf(raw) === "lid") return lidOf(jid) || jid;
  return pnOf(jid) || jid;
}

/** La llave que reconoce WhatsApp para un mensaje que un comando quiere borrar/reaccionar/citar. */
function originalKey(key, groupRaw = null) {
  if (!key || typeof key !== "object") return key;
  const saved = key.id ? KEYS.get(key.id) : null;
  if (saved) return { ...key, remoteJid: saved.remoteJid, participant: saved.participant, fromMe: saved.fromMe };
  const out = { ...key };
  if (isPn(out.remoteJid) && DM_ALIAS.has(pnJid(out.remoteJid))) out.remoteJid = DM_ALIAS.get(pnJid(out.remoteJid));
  if (isGroup(out.remoteJid) && out.participant) {
    const raw = groupRaw || cachedRaw(out.remoteJid);
    if (raw) out.participant = groupAddressOf(raw, out.participant);
  }
  return out;
}

export function installLidLayer(sock) {
  if (sock.__lidLayer) return;
  sock.__lidLayer = true;

  // ── Metadata: cruda para Baileys, con números reales para los comandos ──
  const rawGroupMetadata = sock.groupMetadata.bind(sock);
  sock.groupMetadataRaw = async (jid, ...rest) => {
    const meta = await rawGroupMetadata(jid, ...rest);
    learnFromMeta(meta);
    return meta;
  };
  sock.groupMetadata = async (jid, ...rest) => publicMeta(await sock.groupMetadataRaw(jid, ...rest));

  const rawFetchAll = sock.groupFetchAllParticipating?.bind(sock);
  if (rawFetchAll) {
    sock.groupFetchAllParticipating = async (...args) => {
      const all = await rawFetchAll(...args);
      const out = {};
      for (const [id, meta] of Object.entries(all || {})) out[id] = publicMeta(meta);
      return out;
    };
  }

  // Lo que hacían los comandos viejos con "lidParser": ahora ya viene hecho.
  sock.lidParser = (participants = []) => publicMeta({ participants }).participants;

  async function rawMetaOf(chatId) {
    return cachedRaw(chatId) || (await sock.groupMetadataRaw(chatId).catch(() => null));
  }

  // ── Expulsar / promover / degradar con el id que usa el grupo ──
  const rawParticipantsUpdate = sock.groupParticipantsUpdate.bind(sock);
  sock.groupParticipantsUpdate = async (chatId, participants, action) => {
    let list = Array.isArray(participants) ? participants : [participants];
    if (action !== "add") {
      const raw = await rawMetaOf(chatId);
      list = list.map((j) => groupAddressOf(raw, j));
    } else {
      // Para agregar, WhatsApp necesita el número.
      list = list.map((j) => pnOf(j) || j);
    }
    const res = await rawParticipantsUpdate(chatId, list, action);
    for (const r of res || []) {
      if (r?.status && String(r.status) !== "200") {
        console.log(`[lid] ${action} en ${chatId} → ${r.jid}: WhatsApp respondió ${r.status}`);
      }
    }
    global.groupMetaCache?.delete?.(chatId);
    return res;
  };

  // ── Envíos: destino, llaves y menciones en la forma del chat ──
  const rawSendMessage = sock.sendMessage.bind(sock);
  sock.sendMessage = async (jid, content, options = {}) => {
    let to = jid;
    if (isPn(to) && DM_ALIAS.has(pnJid(to))) to = DM_ALIAS.get(pnJid(to));

    let c = content;
    let raw = null;
    if (c && typeof c === "object" && !Buffer.isBuffer(c)) {
      c = { ...c };
      // Para traducir la llave de un mensaje que el bot no guardó hace falta la lista del grupo.
      raw = isGroup(to) && (c.delete || c.react?.key || (c.pin && c.pin.id) || options?.quoted) ? await rawMetaOf(to) : null;
      if (c.delete && typeof c.delete === "object") c.delete = originalKey(c.delete, raw);
      if (c.react?.key) c.react = { ...c.react, key: originalKey(c.react.key, raw) };
      if (c.pin && typeof c.pin === "object" && c.pin.id) c.pin = originalKey(c.pin, raw);
      if (isGroup(to)) await fixMentions(to, c);
    }

    let o = options;
    if (o?.quoted?.key?.id) o = { ...o, quoted: { ...o.quoted, key: originalKey(o.quoted.key, raw) } };

    return rawSendMessage(to, c, o);
  };

  /** Menciones: el id que usa el grupo, y el @ del texto igual que el id mencionado. */
  async function fixMentions(chatId, c) {
    const lists = [];
    if (Array.isArray(c.mentions)) lists.push("mentions");
    if (Array.isArray(c.contextInfo?.mentionedJid)) lists.push("ctx");
    if (!lists.length) return;
    const raw = await rawMetaOf(chatId);
    if (!raw) return;
    const changed = new Map();
    const conv = (j) => {
      if (typeof j !== "string") return j;
      const g = groupAddressOf(raw, j);
      if (g && g !== j) changed.set(userOf(j), userOf(g));
      return g || j;
    };
    if (lists.includes("mentions")) c.mentions = c.mentions.map(conv);
    if (lists.includes("ctx")) c.contextInfo = { ...c.contextInfo, mentionedJid: c.contextInfo.mentionedJid.map(conv) };
    if (!changed.size) return;
    const swap = (t) => {
      let out = t;
      for (const [from, toU] of changed) {
        if (from && toU && from !== toU) out = out.replace(new RegExp(`@${from}(?!\\d)`, "g"), `@${toU}`);
      }
      return out;
    };
    if (typeof c.text === "string") c.text = swap(c.text);
    if (typeof c.caption === "string") c.caption = swap(c.caption);
  }

  // ── Aprender la libreta de todo lo que WhatsApp avisa ──
  const learnPairs = (list) => {
    for (const x of Array.isArray(list) ? list : [list]) if (x) learn(x.lid, x.pn);
  };
  sock.ev.on("lid-mapping.update", learnPairs);
  sock.ev.on("messaging-history.set", ({ lidPnMappings }) => learnPairs(lidPnMappings || []));
  const learnContacts = (contacts) => {
    for (const ct of contacts || []) {
      if (isLid(ct?.id) && isPn(ct?.phoneNumber)) learn(ct.id, ct.phoneNumber);
      else if (isPn(ct?.id) && isLid(ct?.lid)) learn(ct.lid, ct.id);
    }
  };
  sock.ev.on("contacts.upsert", learnContacts);
  sock.ev.on("contacts.update", learnContacts);
  sock.ev.on("group-participants.update", (u) => {
    learnFromMeta({ participants: (u?.participants || []).filter((p) => p && typeof p === "object") });
    if (isLid(u?.author) && isPn(u?.authorPn)) learn(u.author, u.authorPn);
    // admins y miembros cambiaron: la próxima consulta trae la lista nueva
    global.groupMetaCache?.delete?.(u?.id);
  });
  sock.ev.on("groups.update", (list) => {
    for (const g of list || []) if (g?.id) global.groupMetaCache?.delete?.(g.id);
  });
  sock.ev.on("connection.update", ({ connection }) => {
    if (connection === "open" && sock.user) {
      if (isLid(sock.user.lid) && sock.user.id) learn(sock.user.lid, pnJid(sock.user.id));
    }
  });
}
