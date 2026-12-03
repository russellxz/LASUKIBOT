// plugins/Lidall.js — .mylid / .lid: el número real y el LID de una persona (2026-12-03)
// Responde a un mensaje o menciona a alguien para ver los suyos; sin nada, los tuyos.
// Usa la libreta número ↔ LID del bot (libs/lid.js).
import { isLid, isPn, lidOfAsync, pnOfAsync } from "../libs/lid.js";

const DIGITS = (s = "") => String(s || "").replace(/\D/g, "");

const handler = async (msg, { conn }) => {
  const chatId = msg.key.remoteJid;
  try { await conn.sendMessage(chatId, { react: { text: "🛰️", key: msg.key } }); } catch {}

  const ctx = msg.message?.extendedTextMessage?.contextInfo || {};
  const mencionado = Array.isArray(ctx.mentionedJid) ? ctx.mentionedJid[0] : null;
  const esYo = !ctx.participant && !mencionado;
  const objetivo = ctx.participant || mencionado || msg.realJid || msg.key.participant || msg.key.remoteJid;

  // Lo que el bot sabe de esa persona
  let numero = isPn(objetivo) ? objetivo : await pnOfAsync(conn, objetivo);
  let lid = isLid(objetivo) ? objetivo : await lidOfAsync(conn, objetivo);
  if (esYo && !lid && isLid(msg.realLid)) lid = msg.realLid;

  const texto = `
📡 *Info de usuario*
👤 *Quién:* ${esYo ? "tú" : `@${DIGITS(String(objetivo).split("@")[0].split(":")[0])}`}
📱 *Número real:* ${numero ? `+${DIGITS(numero.split("@")[0])}` : "Oculto (usa nombre de usuario)"}
🧬 *LID:* ${lid ? `\`${lid.split(":")[0].replace(/@lid$/, "")}@lid\`` : "No disponible"}
`.trim();

  await conn.sendMessage(chatId, { text: texto, mentions: esYo ? [] : [objetivo] }, { quoted: msg });
  try { await conn.sendMessage(chatId, { react: { text: "✅", key: msg.key } }); } catch {}
};

handler.command = ["mylid", "lid", "mlid", "jidreal"];
export default handler;
