// Signed, chained, recomputable proof records. ed25519, SHA-256 inputs hash.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { canonicalGames, computeIndex, FORMULA_VERSION } from "./formula.js";

const root = path.resolve(import.meta.dirname, "..");
const keyDir = path.join(root, "keys");
const privPath = path.join(keyDir, "private.pem");
const pubPath = path.join(keyDir, "public.pem");
const logPath = path.join(root, "data", "records.jsonl");

export function ensureKeys() {
  fs.mkdirSync(keyDir, { recursive: true });
  if (!fs.existsSync(privPath)) {
    const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
    fs.writeFileSync(privPath, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
    fs.writeFileSync(pubPath, publicKey.export({ type: "spki", format: "pem" }));
  }
  return {
    privateKey: crypto.createPrivateKey(fs.readFileSync(privPath)),
    publicKeyPem: fs.readFileSync(pubPath, "utf8"),
  };
}

export const sha256 = s => crypto.createHash("sha256").update(s).digest("hex");
export const inputsHash = games => sha256(canonicalGames(games));

function signable(record) {
  const { signature, ...rest } = record;
  return JSON.stringify(rest, Object.keys(rest).sort());
}

export function readLog() {
  if (!fs.existsSync(logPath)) return [];
  return fs.readFileSync(logPath, "utf8").split("\n").filter(Boolean).map(l => JSON.parse(l));
}

export function makeRecord(playerData, now = Date.now()) {
  const { privateKey, publicKeyPem } = ensureKeys();
  const player = `${playerData.platform}:${playerData.username}:${playerData.timeClass}`;
  const windowGames = playerData.games.filter(g => (now - g.endTime * 1000) / 86400000 <= 90);
  const { index, components } = computeIndex({ rating: playerData.rating, games: windowGames, now });
  const prev = readLog().filter(r => r.player === player).at(-1);
  const record = {
    player, index, components,
    inputs_hash: inputsHash(windowGames),
    game_ids: windowGames.map(g => g.id),
    formula_version: FORMULA_VERSION,
    sequence: prev ? prev.sequence + 1 : 1,
    prev_record_hash: prev ? sha256(signable(prev)) : "genesis",
    timestamp_utc: new Date(now).toISOString(),
    signer: sha256(publicKeyPem).slice(0, 16),
  };
  record.signature = crypto.sign(null, Buffer.from(signable(record)), privateKey).toString("base64");
  fs.mkdirSync(path.dirname(logPath), { recursive: true });
  fs.appendFileSync(logPath, JSON.stringify(record) + "\n");
  return record;
}

// Recompute from fresh public games and check every field.
export function verifyRecord(record, playerData, publicKeyPem) {
  const checks = {};
  const now = Date.parse(record.timestamp_utc);
  const windowGames = playerData.games.filter(g => record.game_ids.includes(g.id));
  checks.inputs_hash = inputsHash(windowGames) === record.inputs_hash;
  const { index } = computeIndex({ rating: record.components.rating, games: windowGames, now });
  checks.index = Math.abs(index - record.index) < 0.011;
  checks.formula_version = record.formula_version === FORMULA_VERSION;
  try {
    checks.signature = crypto.verify(
      null, Buffer.from(signable(record)),
      crypto.createPublicKey(publicKeyPem),
      Buffer.from(record.signature, "base64"));
  } catch { checks.signature = false; }
  const log = readLog().filter(r => r.player === record.player && r.sequence < record.sequence);
  const prev = log.at(-1);
  checks.chain = record.sequence === 1
    ? record.prev_record_hash === "genesis"
    : !!prev && record.prev_record_hash === sha256(signable(prev));
  checks.all = Object.values(checks).every(Boolean);
  return checks;
}
