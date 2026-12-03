import fs from 'fs';
import path from 'path';
import { lidOfAsync, pnOfAsync } from '../../libs/lid.js';

const handler = async (msg, { conn, args }) => {
  const sender = msg.realJid || msg.key.participant || msg.key.remoteJid;
  const numero = String(sender).split("@")[0].split(":")[0].replace(/[^0-9]/g, "");
  const fromMe = msg.key.fromMe;
  const botID = String(conn.user && conn.user.id ? conn.user.id : "").split(":")[0].replace(/[^0-9]/g, "");
  const chatId = msg.key.remoteJid;

  function onlyDigits(s) {
    return String(s || "").replace(/[^0-9]/g, "");
  }

  function isUser(j) {
    return typeof j === "string" && j.endsWith("@s.whatsapp.net");
  }

  function isLid(j) {
    return typeof j === "string" && j.endsWith("@lid");
  }

  // Antes se guardaba también el número con un "0" de más: eso podía hacer owner a otra
  // persona (507…456 y 507…4560). Ahora se guardan el número y su LID.
  function addZero() {
    return "";
  }

  function getContextInfo() {
    var msg2 = msg.message || {};
    return (
      (msg2.extendedTextMessage && msg2.extendedTextMessage.contextInfo) ||
      (msg2.imageMessage && msg2.imageMessage.contextInfo) ||
      (msg2.videoMessage && msg2.videoMessage.contextInfo) ||
      (msg2.documentMessage && msg2.documentMessage.contextInfo) ||
      (msg2.audioMessage && msg2.audioMessage.contextInfo) ||
      (msg2.stickerMessage && msg2.stickerMessage.contextInfo) ||
      null
    );
  }

  function getQuotedParticipant() {
    var ctx = getContextInfo();
    return ctx && typeof ctx.participant === "string" ? ctx.participant : "";
  }

  async function resolveLidFromPn(pnJid) {
    // libreta número ↔ LID (libs/lid.js), Baileys y la lista del grupo
    var lid = await lidOfAsync(conn, pnJid);
    if (lid) return lid;
    try {
      if (chatId.endsWith("@g.us")) {
        var meta = await conn.groupMetadata(chatId);
        for (var p of (meta && meta.participants) || []) {
          if (onlyDigits(String(p.id).split("@")[0]) === onlyDigits(pnJid.split("@")[0]) && isLid(p.lid)) return p.lid;
        }
      }
    } catch (e) {}
    return null;
  }

  async function resolvePnFromLid(lidJid) {
    return await pnOfAsync(conn, lidJid);
  }

  await conn.sendMessage(chatId, { react: { text: "⏳", key: msg.key } });

  if (!global.isOwner(numero) && !fromMe && numero !== botID) {
    await conn.sendMessage(chatId, { react: { text: "❌", key: msg.key } });
    return conn.sendMessage(chatId, {
      text: "🚫 Solo los owners o el mismo bot pueden usar este comando."
    }, { quoted: msg });
  }

  var baseNumber = args[0] ? onlyDigits(args[0]) : "";
  var zeroNumber = baseNumber ? addZero(baseNumber) : "";
  var lidNumber = "";

  var quotedParticipant = getQuotedParticipant();
  // También mencionando: .addowner @persona
  if (!quotedParticipant) {
    var ctxM = getContextInfo();
    if (ctxM && Array.isArray(ctxM.mentionedJid) && ctxM.mentionedJid[0]) quotedParticipant = ctxM.mentionedJid[0];
  }

  if (!baseNumber && quotedParticipant) {
    if (isLid(quotedParticipant)) {
      lidNumber = onlyDigits(quotedParticipant.split("@")[0].split(":")[0]);
      var pnResolved = await resolvePnFromLid(quotedParticipant);
      if (pnResolved) {
        baseNumber = onlyDigits(pnResolved.split("@")[0].split(":")[0]);
        zeroNumber = addZero(baseNumber);
      }
    } else {
      baseNumber = onlyDigits(quotedParticipant.split("@")[0].split(":")[0]);
      zeroNumber = addZero(baseNumber);
    }
  }

  if (!lidNumber && baseNumber) {
    var tryJids = [];
    if (baseNumber) tryJids.push(baseNumber + "@s.whatsapp.net");
    if (zeroNumber && zeroNumber !== baseNumber) tryJids.push(zeroNumber + "@s.whatsapp.net");

    for (var j = 0; j < tryJids.length; j++) {
      var foundLid = await resolveLidFromPn(tryJids[j]);
      if (foundLid) {
        lidNumber = onlyDigits(foundLid.split("@")[0].split(":")[0]);
        break;
      }
    }
  }

  if (!baseNumber && !zeroNumber && !lidNumber) {
    await conn.sendMessage(chatId, { react: { text: "❌", key: msg.key } });
    return conn.sendMessage(chatId, {
      text: "⚠️ Usa:\n.addowner 507xxxxxxx, menciona a la persona o cita su mensaje.\n\nℹ️ Se guardan su número y su LID (si se conoce)."
    }, { quoted: msg });
  }

  var ruta = "./owner.json";
  var lista = [];

  try {
    if (!fs.existsSync(ruta)) {
      fs.writeFileSync(ruta, JSON.stringify([], null, 2));
    }
    lista = JSON.parse(fs.readFileSync(ruta, "utf-8"));
    if (!Array.isArray(lista)) lista = [];
  } catch (e) {
    lista = [];
  }

  var existentes = new Set();
  for (var k = 0; k < lista.length; k++) {
    var item = lista[k];
    if (Array.isArray(item)) {
      for (var l = 0; l < item.length; l++) {
        var d = onlyDigits(item[l]);
        if (d) existentes.add(d);
      }
    } else {
      var d2 = onlyDigits(item);
      if (d2) existentes.add(d2);
    }
  }

  var porGuardar = [];
  if (baseNumber) porGuardar.push(baseNumber);
  if (zeroNumber && zeroNumber !== baseNumber) porGuardar.push(zeroNumber);
  if (lidNumber && lidNumber !== baseNumber && lidNumber !== zeroNumber) porGuardar.push(lidNumber);

  var agregados = [];
  for (var m2 = 0; m2 < porGuardar.length; m2++) {
    var n = porGuardar[m2];
    if (!existentes.has(n)) {
      lista.push([n]);
      existentes.add(n);
      agregados.push(n);
    }
  }

  if (!agregados.length) {
    await conn.sendMessage(chatId, { react: { text: "❌", key: msg.key } });
    return conn.sendMessage(chatId, {
      text: "⚠️ Todos los numeros ya estaban guardados como owner.\n" +
        "➤ Número: " + (baseNumber || "—") + "\n" +
        "➤ LID: " + (lidNumber || "No disponible")
    }, { quoted: msg });
  }

  fs.writeFileSync(ruta, JSON.stringify(lista, null, 2));
  global.owner = lista;

  await conn.sendMessage(chatId, { react: { text: "✅", key: msg.key } });

  var textoFinal = "✅ Owner agregado correctamente.\n" +
    "➤ Número: " + (baseNumber || "—") + "\n" +
    "➤ LID: " + (lidNumber || "No disponible") + "\n\n" +
    "📌 Guardados nuevos:\n";

  for (var ag = 0; ag < agregados.length; ag++) {
    textoFinal += "• " + agregados[ag] + "\n";
  }

  return conn.sendMessage(chatId, { text: textoFinal.trim() }, { quoted: msg });
};

handler.command = ["addowner"];
export default handler;
