import test from "node:test";
import assert from "node:assert";
import { WATCHLIST, buildFeed } from "../src/feed.js";
import { PRICE_SCALE } from "../src/percolator.js";

const recordFor = (username, index, sequence = 1) => ({
  player: `chesscom:${username}:blitz`, index,
  components: { vol: 0.3 }, inputs_hash: "a".repeat(64),
  formula_version: "chess-index-v1", sequence,
  prev_record_hash: "genesis",
  timestamp_utc: new Date().toISOString(),
  signer: "d32080e89be34949", signature: "c2ln",
});

test("watchlist is the five named blitz players", () => {
  assert.deepEqual(WATCHLIST.map(w => w.username),
    ["magnuscarlsen", "hikaru", "fabianocaruana", "lachesisq", "firouzja2003"]);
});

test("feed wraps signed records as validated percolator updates", () => {
  const feed = buildFeed(WATCHLIST.map((w, i) => recordFor(w.username, 1600 + i)));
  assert.equal(feed.count, 5);
  assert.equal(feed.errors.length, 0);
  assert.equal(feed.formula_version, "chess-index-v1");
  for (const m of feed.markets) {
    assert.match(m.market_id, /^CHESS-[A-Z0-9]+-BLITZ$/);
    assert.equal(m.index_price_scaled, Math.round(m.record.index * PRICE_SCALE));
    assert.equal(m.checks.all, true);
    assert.ok(m.player_name);
    assert.ok(m.signature && m.inputs_hash && m.sequence >= 1);
  }
  assert.equal(feed.markets[0].market_id, "CHESS-MAGNUSCARLSEN-BLITZ");
  assert.equal(feed.markets[3].player_name, "Ian Nepomniachtchi");
});

test("feed survives a failed player fetch", () => {
  const feed = buildFeed([recordFor("hikaru", 1692.37)],
    [{ username: "magnuscarlsen", error: "502 upstream" }]);
  assert.equal(feed.count, 1);
  assert.equal(feed.errors[0].username, "magnuscarlsen");
});
