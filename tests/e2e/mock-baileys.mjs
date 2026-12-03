// Baileys de mentira para probar el index.js completo SIN conectarse a WhatsApp (tests/e2e).
// Reexporta todo lo de la librería real (que se mueve a ../../.real-baileys) y cambia solo la
// conexión: makeWASocket devuelve un socket falso y, a los pocos segundos, corre la prueba
// (tests/e2e/run.mjs) contra él.
import { EventEmitter } from "node:events";
import path from "node:path";
import { pathToFileURL } from "node:url";

export * from "../../.real-baileys/lib/index.js";

export const useMultiFileAuthState = async () => ({
  state: { creds: { registered: true, me: { id: "5070000999:4@s.whatsapp.net" } }, keys: { get: async () => ({}), set: async () => {} } },
  saveCreds: async () => {},
});

let started = false;

export default function makeWASocket(config) {
  const emitter = new EventEmitter();
  emitter.setMaxListeners(200);
  const sock = {
    __config: config,
    user: { id: "5070000999:4@s.whatsapp.net", lid: "999:4@lid", name: "Suki" },
    ev: {
      on: (n, f) => emitter.on(n, f),
      off: (n, f) => emitter.off(n, f),
      removeAllListeners: (n) => emitter.removeAllListeners(n),
      emit: (n, d) => emitter.emit(n, d),
    },
    ws: { on() {}, close() {} },
    sent: [],
    updates: [],
    groupMetadata: async (jid) => structuredClone(globalThis.__FAKE_GROUPS?.[jid] || { id: jid, participants: [] }),
    groupFetchAllParticipating: async () => structuredClone(globalThis.__FAKE_GROUPS || {}),
    groupParticipantsUpdate: async (jid, list, action) => {
      sock.updates.push({ jid, list, action });
      return list.map((j) => ({ jid: j, status: "200" }));
    },
    sendMessage: async (jid, content, options) => {
      sock.sent.push({ jid, content, options });
      return { key: { id: `S${sock.sent.length}`, remoteJid: jid, fromMe: true } };
    },
    sendPresenceUpdate: async () => {},
    readMessages: async () => {},
    profilePictureUrl: async () => {
      throw new Error("sin foto");
    },
    requestPairingCode: async () => "ABCD1234",
    signalRepository: { lidMapping: { getPNForLID: async () => null, getLIDForPN: async () => null } },
    end() {},
  };
  if (!started) {
    started = true;
    setTimeout(async () => {
      try {
        const run = await import(pathToFileURL(path.resolve("tests/e2e/run.mjs")).href);
        await run.default(sock);
        console.log("E2E_OK");
        process.exit(0);
      } catch (e) {
        console.error("E2E_FAIL", e);
        process.exit(1);
      }
    }, 4000);
  }
  return sock;
}
