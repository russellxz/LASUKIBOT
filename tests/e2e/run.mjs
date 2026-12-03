// La prueba del index.js completo (la corre tests/e2e/mock-baileys.mjs). Mensajes como los
// manda Baileys 7 en un grupo con LID: remitente en LID con su número en participantAlt.
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";

const G = "120363000000000001@g.us";
globalThis.__FAKE_GROUPS = {
  [G]: {
    id: G,
    subject: "Grupo de prueba",
    addressingMode: "lid",
    participants: [
      { id: "111@lid", phoneNumber: "5070000111@s.whatsapp.net", admin: "superadmin" }, // owner
      { id: "222@lid", phoneNumber: "5070000222@s.whatsapp.net", admin: null },
      { id: "333@lid", phoneNumber: "5070000333@s.whatsapp.net", admin: "admin" },
      { id: "999@lid", phoneNumber: "5070000999@s.whatsapp.net", admin: "admin" }, // el bot
    ],
  },
};

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let n = 0;
const now = () => Math.floor(Date.now() / 1000);

function enGrupo(fromLid, fromPn, message, extra = {}) {
  return {
    key: { remoteJid: G, id: `E2E${++n}`, fromMe: false, participant: fromLid, participantAlt: fromPn, addressingMode: "lid" },
    messageTimestamp: now(),
    pushName: "Prueba",
    message,
    ...extra,
  };
}
const texto = (t, ctx = {}) => ({ extendedTextMessage: { text: t, contextInfo: ctx } });

export default async function run(sock) {
  const { setConfig } = await import(pathToFileURL(path.resolve("db.js")).href);
  const emit = (messages) => sock.ev.emit("messages.upsert", { messages, type: "notify" });
  const desde = () => sock.sent.length;
  const nuevos = (i) => sock.sent.slice(i);
  const txt = (list) => list.map((s) => s.content?.text || s.content?.caption || "").join("\n");

  sock.ev.emit("connection.update", { connection: "open" });
  await wait(500);
  setConfig(G, "antilink", 1);
  setConfig(G, "antis", 1);

  // 1) Dos mensajes en la MISMA tanda: un link de un miembro y un .todos de un admin.
  let i = desde();
  emit([
    enGrupo("222@lid", "5070000222@s.whatsapp.net", texto("únanse https://chat.whatsapp.com/AbCdEf123")),
    enGrupo("333@lid", "5070000333@s.whatsapp.net", texto(".todos aviso")),
  ]);
  await wait(2500);
  let out = nuevos(i);
  const borrado = out.find((s) => s.content?.delete);
  assert.ok(borrado, "antilink borró el link");
  assert.equal(borrado.content.delete.participant, "222@lid", "el borrado va con el LID que usa el grupo");
  assert.match(txt(out), /invitaciones de WhatsApp no está permitido/);
  const tag = out.find((s) => s.content?.caption && (s.content?.mentions || []).length > 2);
  assert.ok(tag, "el .todos de la misma tanda también se respondió");
  console.log("✅ antilink (borra con LID) + dos mensajes en una tanda");

  // 2) .kick escrito con la mención como la manda WhatsApp en LID ("@222", mentionedJid LID)
  const u = sock.updates.length;
  emit([enGrupo("333@lid", "5070000333@s.whatsapp.net", texto(".kick @222", { mentionedJid: ["222@lid"] }))]);
  await wait(2000);
  assert.deepEqual(sock.updates.slice(u).at(-1), { jid: G, list: ["222@lid"], action: "remove" });
  console.log("✅ kick por mención LID");

  // 3) Stickers CON SONIDO: el anti-sticker los cuenta (aviso al 5°, borra desde el 6°)
  i = desde();
  for (let k = 0; k < 6; k++) {
    emit([
      enGrupo("222@lid", "5070000222@s.whatsapp.net", {
        audioStickerMessage: { message: { stickerMessage: { mimetype: "image/webp", isAnimated: true, audioMessage: { seconds: 3 } } } },
      }),
    ]);
    await wait(150);
  }
  await wait(1500);
  out = nuevos(i);
  assert.match(txt(out), /has enviado \*5 stickers\*/);
  const delSticker = out.find((s) => s.content?.delete);
  assert.ok(delSticker, "borró el sticker con sonido");
  assert.equal(delSticker.content.delete.participant, "222@lid");
  console.log("✅ anti-sticker con stickers con sonido");

  // 4) Privado del owner que WhatsApp abre en LID: se le responde en ese mismo chat
  i = desde();
  emit([
    {
      key: { remoteJid: "111@lid", remoteJidAlt: "5070000111@s.whatsapp.net", id: `E2E${++n}`, fromMe: false, addressingMode: "lid" },
      messageTimestamp: now(),
      message: { conversation: ".help" },
    },
  ]);
  await wait(2000);
  out = nuevos(i);
  assert.ok(out.length, "respondió el privado");
  assert.ok(out.every((s) => s.jid === "111@lid"), `respondió en el chat LID (${out.map((s) => s.jid)})`);
  console.log("✅ privado en LID");

  // 5) Un mensaje viejo (lo que llega de golpe al reconectar) no se responde
  i = desde();
  emit([{ ...enGrupo("333@lid", "5070000333@s.whatsapp.net", texto(".help")), messageTimestamp: now() - 3600 }]);
  await wait(1500);
  assert.equal(nuevos(i).length, 0, "no respondió el mensaje viejo");
  console.log("✅ mensajes viejos ignorados");

  // 6) Modo admins: un admin sí, un miembro no
  setConfig(G, "modoadmins", 1);
  i = desde();
  emit([enGrupo("222@lid", "5070000222@s.whatsapp.net", texto(".help"))]);
  await wait(1500);
  assert.equal(nuevos(i).length, 0, "con modoadmins un miembro no recibe respuesta");
  i = desde();
  emit([enGrupo("333@lid", "5070000333@s.whatsapp.net", texto(".help"))]);
  await wait(2000);
  assert.ok(nuevos(i).length > 0, "con modoadmins un admin sí");
  setConfig(G, "modoadmins", 0);
  console.log("✅ modoadmins reconoce al admin");

  // 7) La libreta número ↔ LID quedó aprendida
  assert.equal(global.lidMap.get("222@lid"), "5070000222@s.whatsapp.net");
  assert.equal(global.lidMap.get("5070000111@s.whatsapp.net"), "111@lid");
  console.log("✅ libreta número ↔ LID");
}
