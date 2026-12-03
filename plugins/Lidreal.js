import { isLid, isPn, lidOfAsync, pnOfAsync } from '../libs/lid.js';
const handler = async (msg, { conn }) => {
  const chatId = msg.key.remoteJid;
  const sender = msg.key.participant || msg.key.remoteJid;
  const senderNum = sender.replace(/[^0-9]/g, '');
  const isOwner = global.owner.some(([id]) => id === senderNum) ||
    global.isOwner(msg.realJid || msg.key.participant || msg.key.remoteJid) || (!!msg.realLid && global.isOwner(msg.realLid));

  if (!isOwner) {
    return conn.sendMessage(chatId, {
      text: '❌ Solo el *owner del bot* puede usar este comando.'
    }, { quoted: msg });
  }

  const context = msg.message?.extendedTextMessage?.contextInfo || {};
  const target = context.participant || (Array.isArray(context.mentionedJid) && context.mentionedJid[0]) || sender;

  await conn.sendMessage(chatId, { react: { text: '🔍', key: msg.key } });

  // Número real y LID con la libreta del bot (libs/lid.js). Antes se usaba conn.getName,
  // que Baileys no tiene: el comando siempre caía en el error.
  const real = isPn(target) ? target : await pnOfAsync(conn, target);
  const lid = isLid(target) ? target : await lidOfAsync(conn, target);
  const numero = real ? real.split('@')[0] : null;

  await conn.sendMessage(chatId, {
    text: `🔎 *Resultado de análisis:*\n\n🆔 ID: ${target}\n📱 Número: ${numero ? '+' + numero : 'Oculto (usa nombre de usuario)'}\n🧬 LID: ${lid || 'No disponible'}\n🔐 Estado: ${numero ? 'Número visible' : 'Solo LID'}`
  }, { quoted: msg });
};

handler.command = ['lidreal'];
export default handler;
