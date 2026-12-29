// Percolator adapter: formats a signed chess index record as an oracle
// update a percolator-style engine can consume.
//
// Honest scope: this is the interface, formatter, and validation layer.
// It is NOT a deployed on-chain integration. The next step to wire it
// on-chain is named in the README: implement this payload in a Solana
// program (or percolator oracle module) that verifies the ed25519
// signature against the pinned signer key, rejects sequence <= last
// seen, enforces the freshness window, and writes index_price_scaled
// as the market reference price.
import crypto from "node:crypto";

export const PRICE_SCALE = 1_000_000; // index 1625.06 -> 1625060000
export const FRESH_WINDOW_SEC = 6 * 3600;

export function marketId(record) {
  // chesscom:magnuscarlsen:blitz -> CHESS-MAGNUSCARLSEN-BLITZ
  const [, username, timeClass] = record.player.split(":");
  return `CHESS-${username.toUpperCase()}-${timeClass.toUpperCase()}`;
}

export function toOracleUpdate(record) {
  if (!record?.player || typeof record.index !== "number" || !record.signature) {
    throw new Error("not a signed index record");
  }
  return {
    market_id: marketId(record),
    player: record.player,
    index_price_scaled: Math.round(record.index * PRICE_SCALE),
    price_scale: PRICE_SCALE,
    volatility_scaled: Math.round((record.components?.vol ?? 0) * PRICE_SCALE),
    timestamp_unix: Math.floor(Date.parse(record.timestamp_utc) / 1000),
    sequence: record.sequence,
    prev_record_hash: record.prev_record_hash,
    inputs_hash: record.inputs_hash,
    formula_version: record.formula_version,
    signer: record.signer,
    signature: record.signature,
    // The full signed record rides along so any consumer can recompute
    // the index from public games before trusting the scaled price.
    record,
  };
}

// Consumer-side checks an engine should run before accepting an update.
// lastSequence: highest sequence already accepted for this market.
export function validateOracleUpdate(update, { lastSequence = 0, now = Date.now() } = {}) {
  const checks = {};
  checks.price_positive = update.index_price_scaled > 0;
  checks.price_matches_record =
    update.index_price_scaled === Math.round(update.record.index * PRICE_SCALE);
  checks.sequence_advances = update.sequence > lastSequence;
  const ageSec = Math.floor(now / 1000) - update.timestamp_unix;
  checks.fresh = ageSec >= -60 && ageSec <= FRESH_WINDOW_SEC;
  checks.inputs_hash_present = /^[0-9a-f]{64}$/.test(update.inputs_hash);
  checks.all = Object.values(checks).every(Boolean);
  return checks;
}

export function updateDigest(update) {
  const { record, ...rest } = update;
  return crypto.createHash("sha256")
    .update(JSON.stringify(rest, Object.keys(rest).sort()))
    .digest("hex");
}
