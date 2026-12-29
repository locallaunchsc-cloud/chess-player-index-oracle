import { test } from "node:test";
import assert from "node:assert/strict";
import {
  STARTING_BALANCE, unrealizedPnl, realizedPnl, validateOpen,
  openPosition, closePosition, equity, freshState, playerKey,
} from "../src/paper.js";

const long = { side: "long", size: 1000, leverage: 2, entry: 1600 };
const short = { side: "short", size: 1000, leverage: 2, entry: 1600 };

test("long PnL: size * leverage * move", () => {
  assert.equal(unrealizedPnl(long, 1680), 100);   // +5% * 2x on $1000
  assert.equal(unrealizedPnl(long, 1520), -100);  // -5%
  assert.equal(unrealizedPnl(long, 1600), 0);
});

test("short PnL is the inverse", () => {
  assert.equal(unrealizedPnl(short, 1520), 100);
  assert.equal(unrealizedPnl(short, 1680), -100);
});

test("loss is capped at margin on close", () => {
  const wild = { side: "long", size: 500, leverage: 5, entry: 1600 };
  assert.equal(realizedPnl(wild, 800), -500); // raw would be -1250
  assert.equal(realizedPnl(wild, 2400), 1250); // gains uncapped
});

test("validateOpen rejects bad size, leverage, side", () => {
  assert.ok(validateOpen({ balance: 100, size: 200, leverage: 1, side: "long" }));
  assert.ok(validateOpen({ balance: 10000, size: 0, leverage: 1, side: "long" }));
  assert.ok(validateOpen({ balance: 10000, size: 100, leverage: 10, side: "long" }));
  assert.ok(validateOpen({ balance: 10000, size: 100, leverage: 1, side: "up" }));
  assert.equal(validateOpen({ balance: 10000, size: 100, leverage: 5, side: "short" }), null);
});

test("open locks margin, close returns margin plus PnL", () => {
  let s = freshState();
  assert.equal(s.balance, STARTING_BALANCE);
  const opened = openPosition(s, {
    username: "magnuscarlsen", platform: "chesscom", timeClass: "blitz",
    side: "long", size: 1000, leverage: 2, entry: 1600, now: 1,
  });
  s = opened.state;
  assert.equal(s.balance, 9000);
  assert.equal(s.positions.length, 1);
  const closed = closePosition(s, opened.position.id, 1680, 2);
  s = closed.state;
  assert.equal(closed.trade.pnl, 100);
  assert.equal(s.balance, 10100);
  assert.equal(s.positions.length, 0);
  assert.equal(s.history.length, 1);
});

test("equity counts cash, margin, and unrealized", () => {
  const opened = openPosition(freshState(), {
    username: "hikaru", platform: "chesscom", timeClass: "blitz",
    side: "short", size: 2000, leverage: 1, entry: 1700, now: 1,
  });
  const key = playerKey(opened.position);
  assert.equal(equity(opened.state, { [key]: 1700 }), 10000);
  assert.equal(equity(opened.state, { [key]: 1615 }), 10100); // short, -5%
  assert.equal(equity(opened.state, {}), 10000); // no quote yet, margin only
});
