// Prueba de libs/lid.js y libs/lid-socket.js con un WhatsApp de mentira (datos inventados).
//   node tests/lid.test.mjs      (desde la carpeta del bot)
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// La libreta se guarda en la carpeta actual: la prueba trabaja en una carpeta temporal.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "suki-lid-"));
const root = process.cwd();
process.chdir(tmp);
const lid = await import(path.join(root, "libs/lid.js"));
const { installLidLayer, rememberIncoming, rememberDmAlias } = await import(path.join(root, "libs/lid-socket.js"));

const G = "120363000000000001@g.us";
const RAW = {
  id: G,
  subject: "Grupo de prueba",
  addressingMode: "lid",
  owner: "111@lid",
  ownerPn: "5070000111@s.whatsapp.net",
  participants: [
    { id: "111@lid", phoneNumber: "5070000111@s.whatsapp.net", admin: "superadmin" },
    { id: "222@lid", phoneNumber: "5070000222@s.whatsapp.net", admin: null },
    { id: "333@lid", admin: "admin" }, // oculta su número (nombre de usuario)
    { id: "999@lid", phoneNumber: "5070000999@s.whatsapp.net", admin: null }, // el bot
  ],
};

const calls = [];
const handlers = {};
const sock = {
  user: { id: "5070000999:4@s.whatsapp.net", lid: "999:4@lid" },
  groupMetadata: async (jid) => {
    assert.equal(jid, G);
    return structuredClone(RAW);
  },
  groupParticipantsUpdate: async (jid, list, action) => {
    calls.push({ fn: "update", jid, list, action });
    return list.map((j) => ({ jid: j, status: "200" }));
  },
  sendMessage: async (jid, content, options) => {
    calls.push({ fn: "send", jid, content, options });
    return { key: { id: "SENT" } };
  },
  signalRepository: { lidMapping: { getPNForLID: async () => null, getLIDForPN: async () => null } },
  ev: { on: (name, fn) => ((handlers[name] ||= []).push(fn)) },
};
global.groupMetaCache = new Map();
installLidLayer(sock);

// 1) Los comandos ven números reales; quien oculta su número queda con su LID.
const pub = await sock.groupMetadata(G);
assert.deepEqual(
  pub.participants.map((p) => p.id),
  ["5070000111@s.whatsapp.net", "5070000222@s.whatsapp.net", "333@lid", "5070000999@s.whatsapp.net"],
);
assert.equal(pub.participants[0].jid, "5070000111@s.whatsapp.net");
assert.equal(pub.participants[0].lid, "111@lid");
assert.equal(pub.participants[0].rawId, "111@lid");
assert.equal(pub.owner, "5070000111@s.whatsapp.net");
assert.equal(lid.pnOf("222@lid"), "5070000222@s.whatsapp.net");
assert.equal(lid.lidOf("5070000222@s.whatsapp.net"), "222@lid");
// lidParser (lo usaban comandos viejos) hace lo mismo
assert.equal(sock.lidParser(RAW.participants)[1].id, "5070000222@s.whatsapp.net");

// 2) Admin por número, por LID, con dispositivo, y el que oculta su número.
assert.equal(lid.isAdminIn(pub, "5070000111@s.whatsapp.net"), true);
assert.equal(lid.isAdminIn(pub, "111@lid"), true);
assert.equal(lid.isAdminIn(pub, "5070000111:7@s.whatsapp.net"), true);
assert.equal(lid.isAdminIn(RAW, "5070000111@s.whatsapp.net"), true);
assert.equal(lid.isAdminIn(pub, "333@lid"), true);
assert.equal(lid.isAdminIn(pub, "5070000222@s.whatsapp.net"), false);
assert.equal(lid.isAdminIn(pub, "50700002220@s.whatsapp.net"), false); // ya no hay truco del "0"

// 3) Expulsar con el número real → WhatsApp recibe el LID que usa el grupo.
await sock.groupParticipantsUpdate(G, ["5070000222@s.whatsapp.net", "333@lid"], "remove");
assert.deepEqual(calls.at(-1), { fn: "update", jid: G, list: ["222@lid", "333@lid"], action: "remove" });
// Agregar va con el número
await sock.groupParticipantsUpdate(G, ["222@lid"], "add");
assert.deepEqual(calls.at(-1).list, ["5070000222@s.whatsapp.net"]);

// 4) Un mensaje recibido: el index cambia el remitente al número real, pero borrar,
//    reaccionar y citar usan la llave original.
const m = {
  key: { remoteJid: G, id: "MSG1", fromMe: false, participant: "222@lid", participantAlt: "5070000222@s.whatsapp.net" },
  message: { conversation: "hola" },
};
rememberIncoming(m);
m.key.participant = "5070000222@s.whatsapp.net";
await sock.sendMessage(G, { delete: m.key });
assert.equal(calls.at(-1).content.delete.participant, "222@lid");
await sock.sendMessage(G, { react: { text: "🔄", key: m.key } });
assert.equal(calls.at(-1).content.react.key.participant, "222@lid");
await sock.sendMessage(G, { text: "ok" }, { quoted: m });
assert.equal(calls.at(-1).options.quoted.key.participant, "222@lid");
assert.equal(m.key.participant, "5070000222@s.whatsapp.net"); // el original del comando no cambia

// 5) Un mensaje que el bot no vio (no está guardado): se traduce por la lista del grupo.
global.groupMetaCache.set(G, { meta: RAW, ts: Date.now() });
await sock.sendMessage(G, { delete: { remoteJid: G, id: "OTRO", fromMe: false, participant: "5070000222@s.whatsapp.net" } });
assert.equal(calls.at(-1).content.delete.participant, "222@lid");

// 6) Menciones: el id del grupo y el @ del texto igual.
await sock.sendMessage(G, { text: "😘 @5070000111 besó a @5070000222", mentions: ["5070000111@s.whatsapp.net", "5070000222@s.whatsapp.net"] });
assert.equal(calls.at(-1).content.text, "😘 @111 besó a @222");
assert.deepEqual(calls.at(-1).content.mentions, ["111@lid", "222@lid"]);
await sock.sendMessage(G, { image: Buffer.from("x"), caption: "@5070000222", contextInfo: { mentionedJid: ["5070000222@s.whatsapp.net"] } });
assert.equal(calls.at(-1).content.caption, "@222");
assert.deepEqual(calls.at(-1).content.contextInfo.mentionedJid, ["222@lid"]);
// un número que empieza igual no se toca
await sock.sendMessage(G, { text: "@50700002229 y @5070000222", mentions: ["5070000222@s.whatsapp.net"] });
assert.equal(calls.at(-1).content.text, "@50700002229 y @222");

// 7) Grupo en números: las menciones con LID pasan a número.
const RAWPN = { id: "120363000000000002@g.us", addressingMode: "pn", participants: [{ id: "5070000222@s.whatsapp.net", lid: "222@lid" }] };
global.groupMetaCache.set(RAWPN.id, { meta: RAWPN, ts: Date.now() });
await sock.sendMessage(RAWPN.id, { text: "@222", mentions: ["222@lid"] });
assert.equal(calls.at(-1).content.text, "@5070000222");

// 8) Privado que WhatsApp abrió en LID: la respuesta va a ese chat.
rememberDmAlias("5070000444@s.whatsapp.net", "444@lid");
await sock.sendMessage("5070000444@s.whatsapp.net", { text: "hola" });
assert.equal(calls.at(-1).jid, "444@lid");

// 9) Lo que avisa WhatsApp alimenta la libreta, y se guarda en lidmap.json.
for (const fn of handlers["lid-mapping.update"]) fn({ lid: "555@lid", pn: "5070000555@s.whatsapp.net" });
for (const fn of handlers["contacts.upsert"]) fn([{ id: "666@lid", phoneNumber: "5070000666@s.whatsapp.net" }]);
assert.equal(lid.pnOf("555@lid"), "5070000555@s.whatsapp.net");
assert.equal(lid.pnOf("666:3@lid"), "5070000666@s.whatsapp.net");
assert.ok(lid.samePerson("555@lid", "5070000555"));
assert.ok(!lid.samePerson("555@lid", "5070000666"));
await new Promise((r) => setTimeout(r, 5600));
const saved = JSON.parse(fs.readFileSync(path.join(tmp, "lidmap.json"), "utf-8"));
assert.equal(saved["555@lid"], "5070000555@s.whatsapp.net");
assert.equal(saved["111@lid"], "5070000111@s.whatsapp.net");

console.log("✅ libs/lid.js y libs/lid-socket.js: todo bien");
process.exit(0);
