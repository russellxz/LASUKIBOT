// Carga TODOS los comandos y prueba los de grupo/owner/juego con un WhatsApp de mentira en un
// grupo con LID (datos inventados). Corre en una COPIA del bot con sus dependencias:
//   node tests/plugins.smoke.mjs
// Escribe owner.json y setwelcome.json de prueba: no correr en la carpeta del bot en uso.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

fs.writeFileSync("owner.json", JSON.stringify([["5070000111"]], null, 2));
global.owner = [["5070000111"]];
global.prefixes = [".", "#"];
await import(pathToFileURL(path.resolve("config.js")).href).catch(() => {});

const lid = await import(pathToFileURL(path.resolve("libs/lid.js")).href);
const { installLidLayer, rememberIncoming } = await import(pathToFileURL(path.resolve("libs/lid-socket.js")).href);

global.isOwner = function (jid) {
  if (!jid) return false;
  const nums = lid.numbersOf(String(jid));
  return (global.owner || []).some((e) => nums.has(String(Array.isArray(e) ? e[0] : e).replace(/\D/g, "")));
};

// ── 1) Todos los comandos cargan ──
const fallos = [];
const plugins = [];
const recorrer = async (dir) => {
  for (const it of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, it.name);
    if (it.isDirectory()) await recorrer(full);
    else if (it.name.endsWith(".js")) {
      try {
        const mod = await import(pathToFileURL(path.resolve(full)).href);
        plugins.push({ file: full, plugin: mod.default || mod });
      } catch (e) {
        fallos.push(`${full}: ${e.message}`);
      }
    }
  }
};
await recorrer("plugins");
console.log(`comandos cargados: ${plugins.length}, con error: ${fallos.length}`);
for (const f of fallos) console.log("  ❌", f);

const byCmd = (c) => plugins.find((p) => Array.isArray(p.plugin?.command) && p.plugin.command.includes(c))?.plugin;

// ── 2) Un WhatsApp de mentira: grupo en LID ──
const G = "120363000000000001@g.us";
const RAW = {
  id: G,
  subject: "Grupo de prueba",
  addressingMode: "lid",
  participants: [
    { id: "111@lid", phoneNumber: "5070000111@s.whatsapp.net", admin: "superadmin" }, // owner
    { id: "222@lid", phoneNumber: "5070000222@s.whatsapp.net", admin: null },
    { id: "333@lid", phoneNumber: "5070000333@s.whatsapp.net", admin: "admin" },
    { id: "999@lid", phoneNumber: "5070000999@s.whatsapp.net", admin: "admin" }, // el bot
  ],
};
const sent = [];
const updates = [];
const emitter = new EventEmitter();
global.groupMetaCache = new Map();
const sock = {
  user: { id: "5070000999:4@s.whatsapp.net", lid: "999:4@lid", name: "Suki" },
  ev: { on: (n, f) => emitter.on(n, f), off: (n, f) => emitter.off(n, f), emit: (n, d) => emitter.emit(n, d) },
  groupMetadata: async (jid) => {
    const meta = structuredClone(RAW);
    global.groupMetaCache.set(jid, { meta, ts: Date.now() });
    return meta;
  },
  groupParticipantsUpdate: async (jid, list, action) => {
    updates.push({ jid, list, action });
    return list.map((j) => ({ jid: j, status: "200" }));
  },
  sendMessage: async (jid, content, options) => {
    sent.push({ jid, content, options });
    return { key: { id: `S${sent.length}`, remoteJid: jid, fromMe: true } };
  },
  profilePictureUrl: async () => {
    throw new Error("sin foto");
  },
  signalRepository: { lidMapping: { getPNForLID: async () => null, getLIDForPN: async () => null } },
};
installLidLayer(sock);
sock.sendMessage2 = (chat, content, m, options = {}) => sock.sendMessage(chat, content, { quoted: m, ...options });
emitter.emit("connection.update", { connection: "open" });
await sock.groupMetadata(G); // aprende la libreta

/** Un mensaje como lo deja el index.js: remitente con número real, llave original guardada. */
function mensaje({ from, text, mentions = [], quoted = null, id }) {
  const fromLid = lid.lidOf(from) || from;
  const m = {
    key: { remoteJid: G, id: id || `M${Math.random()}`, fromMe: false, participant: fromLid, participantAlt: from },
    message: {
      extendedTextMessage: {
        text,
        contextInfo: { mentionedJid: mentions, ...(quoted ? { participant: quoted, stanzaId: "Q1" } : {}) },
      },
    },
  };
  rememberIncoming(m);
  m.key.participant = from;
  m.realJid = from;
  m.realNumber = from.split("@")[0];
  m.realLid = fromLid;
  return m;
}
const run = async (cmd, m, args = []) => {
  const plugin = byCmd(cmd);
  assert.ok(plugin, `no existe el comando ${cmd}`);
  const start = sent.length;
  await plugin(m, { conn: sock, text: args.join(" "), args, command: cmd, wa: {} });
  return sent.slice(start);
};
const textos = (list) => list.map((s) => s.content?.text || s.content?.caption || "").join("\n");

// ── 3) kick: un admin expulsa por mención → WhatsApp recibe el LID ──
let out = await run("kick", mensaje({ from: "5070000333@s.whatsapp.net", text: ".kick @5070000222", mentions: ["5070000222@s.whatsapp.net"] }), ["@5070000222"]);
assert.deepEqual(updates.at(-1), { jid: G, list: ["222@lid"], action: "remove" });
assert.match(textos(out), /expulsado/);
assert.ok(out.some((s) => (s.content?.mentions || []).includes("222@lid")), "la mención del resumen va en LID");
// …un miembro normal no puede
const antes = updates.length;
out = await run("kick", mensaje({ from: "5070000222@s.whatsapp.net", text: ".kick @5070000333", mentions: ["5070000333@s.whatsapp.net"] }), ["@5070000333"]);
assert.equal(updates.length, antes);
assert.match(textos(out), /Solo administradores/);
// …y no se puede expulsar al owner
out = await run("kick", mensaje({ from: "5070000333@s.whatsapp.net", text: ".kick", quoted: "5070000111@s.whatsapp.net" }));
assert.match(textos(out), /Owner/);
console.log("✅ kick");

// ── 4) todos: menciona a todos en la forma del grupo ──
out = await run("todos", mensaje({ from: "5070000333@s.whatsapp.net", text: ".todos hola" }), ["hola"]);
const tag = out.find((s) => s.content?.caption);
assert.ok(tag, "mandó el tagall");
assert.deepEqual([...tag.content.mentions].sort(), ["111@lid", "222@lid", "333@lid", "999@lid"]);
assert.ok(tag.content.caption.includes("@222") && !tag.content.caption.includes("@5070000222"));
console.log("✅ todos");

// ── 5) kiss: menciona a quien besa y a quien recibe ──
out = await run("kiss", mensaje({ from: "5070000222@s.whatsapp.net", text: ".kiss", quoted: "5070000333@s.whatsapp.net" }));
const beso = out.find((s) => (s.content?.mentions || []).length);
assert.ok(beso, "mandó el beso con menciones");
assert.deepEqual([...beso.content.mentions].sort(), ["222@lid", "333@lid"]);
console.log("✅ kiss");

// ── 6) addowner: solo el owner, y guarda número y LID ──
out = await run("addowner", mensaje({ from: "5070000222@s.whatsapp.net", text: ".addowner", quoted: "5070000333@s.whatsapp.net" }));
assert.match(textos(out), /Solo los owners/);
out = await run("addowner", mensaje({ from: "5070000111@s.whatsapp.net", text: ".addowner", quoted: "5070000333@s.whatsapp.net" }));
const owners = JSON.parse(fs.readFileSync("owner.json", "utf-8")).map((e) => e[0]);
assert.ok(owners.includes("5070000333") && owners.includes("333"), `owner.json: ${owners}`);
assert.ok(!owners.includes("50700003330"), "ya no guarda el número con un 0 de más");
console.log("✅ addowner");

// ── 7) un owner que solo llega con LID sigue siendo owner ──
assert.equal(global.isOwner("111@lid"), true);
assert.equal(global.isOwner("5070000222@s.whatsapp.net"), false);
console.log("✅ owner por LID");

if (fallos.length) process.exit(1);
console.log("✅ todo bien");
process.exit(0);
