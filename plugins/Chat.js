import fs from 'fs';
import path from 'path';
import { getConfig, setConfig, deleteConfig } from '../db.js';

// ✅ Patrón seguro para extraer solo números
const DIGITS = (s = "") => String(s || "").replace(/[^0-9]/g, "");

/** Verifica admin por NÚMERO usando la lógica robusta (LID y no-LID) */
async function isAdminByNumber(conn, chatId, number) {
  try {
    const meta = await conn.groupMetadata(chatId);
    const rawParts = Array.isArray(meta?.participants) ? meta.participants : [];

    const adminNums = new Set();
    for (let i = 0; i < rawParts.length; i++) {
      let p = rawParts[i];
      let flagAdmin = p.admin === "admin" || p.admin === "superadmin";
      if (!flagAdmin) continue;

      let pid  = String(p.id  || "");
      let pjid = String(p.jid || "");

      // 1) Extracción directa de @s.whatsapp.net
      if (pid.endsWith("@s.whatsapp.net")) adminNums.add(pid.split(":")[0].replace(/[^0-9]/g, ""));
      if (pjid.endsWith("@s.whatsapp.net")) adminNums.add(pjid.split(":")[0].replace(/[^0-9]/g, ""));

      // 2) Resolución a través del lidMap
      if (pid.endsWith("@lid") && global.lidMap instanceof Map) {
        let resolved = global.lidMap.get(pid);
        if (resolved && resolved.endsWith("@s.whatsapp.net")) adminNums.add(resolved.split(":")[0].replace(/[^0-9]/g, ""));
      }
      if (pjid.endsWith("@lid") && global.lidMap instanceof Map) {
        let resolved2 = global.lidMap.get(pjid);
        if (resolved2 && resolved2.endsWith("@s.whatsapp.net")) adminNums.add(resolved2.split(":")[0].replace(/[^0-9]/g, ""));
      }

      // 3) Fallback usando conn.lidParser (si existe)
      if (typeof conn.lidParser === "function") {
        let normed = conn.lidParser([p]);
        if (normed && normed[0]) {
          let nid = String(normed[0].id || "");
          if (nid.endsWith("@s.whatsapp.net")) adminNums.add(nid.split(":")[0].replace(/[^0-9]/g, ""));
        }
      }
    }
    return adminNums.has(number);
  } catch (e) {
    console.error("[chat] Error reading admins:", e);
    return false;
  }
}

const handler = async (msg, { conn }) => {
  try {
    const chatId   = msg.key.remoteJid;
    const isGroup  = chatId.endsWith("@g.us");
    
    // ✅ Obtener senderNo de forma robusta
    const senderId = msg.realJid || msg.key.participant || msg.key.remoteJid;
    const senderNo = String(msg.realNumber || DIGITS(senderId.split(":")[0]));
    
    const isBotMsg = !!msg.key.fromMe;

    if (!isGroup) {
      await conn.sendMessage(chatId, { text: "❌ Este comando solo se puede usar en grupos." }, { quoted: msg });
      return;
    }

    // Permisos: admin (LID-aware robusto)
    const isAdmin = await isAdminByNumber(conn, chatId, senderNo);

    // Owners desde owner.json (fallback a global.owner) + validación robusta
    const ownerPath = path.resolve("owner.json");
    let owners = [];
    try { owners = JSON.parse(fs.readFileSync(ownerPath, "utf-8")); }
    catch { owners = global.owner || []; }
    
    const isOwner = Array.isArray(owners) && owners.some(function(entry) {
      let n = Array.isArray(entry) ? entry[0] : entry;
      return String(n).replace(/[^0-9]/g, "") === senderNo;
    }) ||
    global.isOwner(msg.realJid || msg.key.participant || msg.key.remoteJid) || (!!msg.realLid && global.isOwner(msg.realLid));

    if (!isAdmin && !isOwner && !isBotMsg) {
      await conn.sendMessage(chatId, { text: "🚫 Solo los administradores u owners pueden usar este comando." }, { quoted: msg });
      return;
    }

    const body =
      msg.message?.conversation ||
      msg.message?.extendedTextMessage?.text ||
      "";
    const args   = body.trim().split(/\s+/).slice(1);
    const estado = (args[0] || "").toLowerCase();

    if (!["on", "off"].includes(estado)) {
      await conn.sendMessage(chatId, { text: "✳️ Usa correctamente:\n\n.chat on / off" }, { quoted: msg });
      return;
    }

    if (estado === "on") {
      setConfig(chatId, "chatgpt", 1);
    } else {
      deleteConfig(chatId, "chatgpt");
    }

    // Se envían separados para evitar crasheos de estructura en Baileys
    await conn.sendMessage(chatId, {
      text: `🤖 *ChatGPT* ha sido *${estado === "on" ? "activado" : "desactivado"}* en este grupo.`
    }, { quoted: msg });
    
    await conn.sendMessage(chatId, { react: { text: "✅", key: msg.key } }).catch(() => {});

  } catch (err) {
    console.error("❌ Error en comando .chat:", err);
    await conn.sendMessage(msg.key.remoteJid, {
      text: "❌ Ocurrió un error al cambiar el estado de ChatGPT."
    }, { quoted: msg });
    
    await conn.sendMessage(msg.key.remoteJid, { react: { text: "❌", key: msg.key } }).catch(() => {});
  }
};

handler.command = ["chat"];
export default handler;
