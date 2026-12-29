import test from "node:test";
import assert from "node:assert";
import { expectedScore, decayFor, computeIndex, canonicalGames } from "../src/formula.js";
import { inputsHash, makeRecord, verifyRecord, ensureKeys } from "../src/proof.js";

const now = Date.parse("2026-12-29T06:00:00Z");
const game = (daysAgo, score, opp = 2100, id = String(daysAgo)) => ({
  id, endTime: Math.floor((now - daysAgo * 86400000) / 1000),
  opponent: "opp", opponentRating: opp, playerRating: 2100, score,
});

test("expected score: equal ratings 0.5, +400 is ~0.909", () => {
  assert.equal(expectedScore(2100, 2100), 0.5);
  assert.ok(Math.abs(expectedScore(2500, 2100) - 0.909) < 0.001);
});

test("decay: grace 7 days, then -2/day, cap -150", () => {
  assert.equal(decayFor(7), 0);
  assert.equal(decayFor(17), -20);
  assert.equal(decayFor(500), -150);
});

test("worked example shape: hot 2100 player above base", () => {
  const games = Array.from({ length: 42 }, (_, i) => game(i % 28, i % 4 === 3 ? 0 : 1, 2100, "g" + i));
  const { index, components } = computeIndex({ rating: 2100, games, now });
  assert.equal(components.base, 1050);
  assert.ok(index > 1050, `index ${index}`);
  assert.equal(components.confidence, 1);
});

test("beating stronger pays more than beating weaker", () => {
  const strong = computeIndex({ rating: 2100, games: [game(1, 1, 2500)], now });
  const weak = computeIndex({ rating: 2100, games: [game(1, 1, 1700)], now });
  assert.ok(strong.index > weak.index);
});

test("hash canonicalization is order independent, tamper changes hash", () => {
  const a = [game(1, 1, 2100, "a"), game(2, 0, 2200, "b")];
  assert.equal(canonicalGames(a), canonicalGames([...a].reverse()));
  assert.notEqual(inputsHash(a), inputsHash([game(1, 0, 2100, "a"), a[1]]));
});

test("signed record verifies, tampered index fails", () => {
  const data = {
    platform: "chesscom", username: "testplayer", timeClass: "blitz", rating: 2100,
    games: Array.from({ length: 35 }, (_, i) => game(i % 25, i % 3 === 2 ? 0 : 1, 2050, "t" + i)),
  };
  const record = makeRecord(data, now);
  const { publicKeyPem } = ensureKeys();
  assert.equal(verifyRecord(record, data, publicKeyPem).all, true);
  const tampered = { ...record, index: record.index + 50 };
  assert.equal(verifyRecord(tampered, data, publicKeyPem).signature, false);
});
