import test from "node:test";
import assert from "node:assert";
import { toOracleUpdate, validateOracleUpdate, marketId, PRICE_SCALE } from "../src/percolator.js";

const record = {
  player: "chesscom:magnuscarlsen:blitz", index: 1625.06,
  components: { vol: 0.38 }, inputs_hash: "a".repeat(64),
  formula_version: "chess-index-v1", sequence: 3,
  prev_record_hash: "b".repeat(64),
  timestamp_utc: new Date().toISOString(),
  signer: "d32080e89be34949", signature: "c2ln",
};

test("market id and scaled price", () => {
  assert.equal(marketId(record), "CHESS-MAGNUSCARLSEN-BLITZ");
  const u = toOracleUpdate(record);
  assert.equal(u.index_price_scaled, Math.round(1625.06 * PRICE_SCALE));
  assert.equal(u.sequence, 3);
});

test("valid update passes, replay and stale fail", () => {
  const u = toOracleUpdate(record);
  assert.equal(validateOracleUpdate(u, { lastSequence: 2 }).all, true);
  assert.equal(validateOracleUpdate(u, { lastSequence: 3 }).sequence_advances, false);
  const stale = { ...u, timestamp_unix: u.timestamp_unix - 7 * 3600 };
  assert.equal(validateOracleUpdate(stale, { lastSequence: 2 }).fresh, false);
});

test("tampered scaled price fails match check", () => {
  const u = toOracleUpdate(record);
  u.index_price_scaled += PRICE_SCALE;
  assert.equal(validateOracleUpdate(u).price_matches_record, false);
});
