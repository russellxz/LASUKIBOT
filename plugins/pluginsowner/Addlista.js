import fs from 'fs';
import path from 'path';
import { lidOfAsync, pnOfAsync } from '../../libs/lid.js';

const handler = async (msg, { conn, args }) => {
  const chatId = msg.key.remoteJid;
  const senderId = msg.key.participant || msg.key.remoteJid;
  const senderNum = senderId.replace(/[^0-9]/g, "");
  const fromMe = msg.key.fromMe;
  const botNumber = conn.user.id.split(":")[0];
  const isBot = fromMe || senderNum === botNumber;
  const isOwner = global.isOwner(senderId);

  function onlyDigits(s) {
    return String(s || "").replace(/[^0-9]/g, "");
  }

  function isUserJid(j) {
    return typeof j === "string" && j.endsWith("@s.whatsapp.net");
  }

  function isLidJid(j) {
    return typeof j === "string" && j.endsWith("@lid");
  }

  // Antes se guardaba también el número con un "0" de más (podía meter a otra persona).
  function addZero() {
    return "";
  }

  function getContextInfo() {
    var mm = msg.message || {};
    return (
      (mm.extendedTextMessage && mm.extendedTextMessage.contextInfo) ||
      (mm.imageMessage && mm.imageMessage.contextInfo) ||
      (mm.videoMessage && mm.videoMessage.contextInfo) ||
      (mm.documentMessage && mm.documentMessage.contextInfo) ||
      (mm.audioMessage && mm.audioMessage.contextInfo) ||
      (mm.stickerMessage && mm.stickerMessage.contextInfo) ||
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
          if (onlyDigits(String(p.id).split("@")[0]) === onlyDigits(pnJid.split("@")[0]) && isLidJid(p.lid)) return p.lid;
        }
      }
    } catch (e) {}
    return null;
  }

  async function resolvePnFromLid(lidJid) {
    return await pnOfAsync(conn, lidJid);
  }

  if (!isBot && !isOwner) {
    return conn.sendMessage(chatId, {
      text: "⛔ Este comando solo lo puede usar el *bot* o su *dueño*."
    }, { quoted: msg });
  }

  var baseNumber = args[0] ? onlyDigits(args[0]) : "";
  var zeroNumber = baseNumber ? addZero(baseNumber) : "";
  var lidNumber = "";

  var quotedParticipant = getQuotedParticipant();
  // También mencionando: .addlista @persona
  if (!quotedParticipant) {
    var ctxM = getContextInfo();
    if (ctxM && Array.isArray(ctxM.mentionedJid) && ctxM.mentionedJid[0]) quotedParticipant = ctxM.mentionedJid[0];
  }

  if (!baseNumber && quotedParticipant) {
    if (isLidJid(quotedParticipant)) {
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
    return conn.sendMessage(chatId, {
      text: "⚠️ *Debes escribir el número o responder al mensaje del usuario a agregar.*"
    }, { quoted: msg });
  }

  var porGuardar = [];
  if (baseNumber) porGuardar.push(baseNumber);
  if (zeroNumber && zeroNumber !== baseNumber) porGuardar.push(zeroNumber);
  if (lidNumber && lidNumber !== baseNumber && lidNumber !== zeroNumber) porGuardar.push(lidNumber);

  var filePath = path.resolve("setwelcome.json");
  var data = fs.existsSync(filePath) ? JSON.parse(fs.readFileSync(filePath, "utf-8")) : {};
  data.lista = Array.isArray(data.lista) ? data.lista : [];

  var agregados = [];
  var yaExistian = [];
  var mentions = [];

  for (var k = 0; k < porGuardar.length; k++) {
    var num = porGuardar[k];
    var jid = num + "@s.whatsapp.net";
    if (data.lista.indexOf(jid) === -1) {
      data.lista.push(jid);
      agregados.push(num);
      mentions.push(jid);
    } else {
      yaExistian.push(num);
    }
  }

  if (agregados.length === 0) {
    return conn.sendMessage(chatId, {
      text: "⚠️ Todos los números ya están en la lista.\n\n" +
        "📌 Detectados:\n" +
        porGuardar.map(function(v) { return "• " + v; }).join("\n")
    }, { quoted: msg });
  }

  fs.writeFileSync(filePath, JSON.stringify(data, null, 2));

  var texto = "✅ Agregado a la lista correctamente.\n\n" +
    "📌 Guardados nuevos:\n" +
    agregados.map(function(v) { return "• @" + v; }).join("\n");

  if (yaExistian.length > 0) {
    texto += "\n\nℹ️ Ya existían:\n" +
      yaExistian.map(function(v) { return "• " + v; }).join("\n");
  }

  return conn.sendMessage(chatId, {
    text: texto,
    mentions: mentions
  }, { quoted: msg });
};

handler.command = ["addlista"];
export default handler;
