# Chess Player Index Oracle

One index per chess player. Long a player in form, short a player fading.

Toly told QuantPerp: "Build your own oracle module for percolator." They shipped a trader index, one number per trader, and Toly quote-posted it: "always ask for proofs."

This is the same primitive for chess. Rating, recent form against expected score, and activity decay collapse into one continuously updated index per player. No betting a single game. No copying moves. You trade the trajectory.

Live data from the Chess.com Published-Data API and the Lichess API. No API keys. No fake data. Every index record is signed, chained, and recomputable by anyone from public games.

## Run it

```bash
npm start            # terminal UI on http://localhost:3000
npm test             # unit tests
npm run index -- chesscom magnuscarlsen blitz
npm run verify -- chesscom hikaru blitz
npm run index -- lichess DrNykterstein blitz
```

Zero dependencies. Node 18 or newer. Magnus Carlsen, Hikaru Nakamura, and GothamChess preload in the UI. Search any Chess.com or Lichess username.

## The formula: chess-index-v1

```
Index = Base + Form + Decay
Base  = rating * 0.5
Form  = confidence * (240 * Form30 + 120 * Form90)
Decay = 0 for 7 idle days, then -2 points per day, capped at -150
```

For each rated game, performance delta is actual score minus Elo expected score:

```
E = 1 / (1 + 10^(-(playerRating - opponentRating) / 400))
d = score - E
```

Beating a stronger player pays more than beating a weaker one, automatically. Farming weak accounts pays near zero. Form30 is the weighted mean of `d` over 30 days with a 14 day half life. Form90 uses 90 days and a 45 day half life. Confidence is `min(1, games_30d / 30)`, so three lucky games do not move a market. Volatility, the standard deviation of `d` over 90 days, is published alongside the index for market parameters like leverage caps. It is not baked into the index.

Worked example: 2100 blitz, hot month, Form30 +0.12, Form90 +0.05, full confidence. Base 1050, Form +34.8, Decay 0, Index 1084.8. If form mean-reverts to zero, the index gives back about 35 points even if rating holds. That mean reversion is the short thesis, stated plainly.

Formula changes bump the version. Old records stay verifiable under their own version. No silent tweaks.

## Proofs

Every update is a signed record in an append-only JSONL log:

```json
{
  "player": "chesscom:magnuscarlsen:blitz",
  "index": 1638.42,
  "components": {"base": 1638, "form": 0.42, "form30": 0.001, "rating": 3276},
  "inputs_hash": "sha256 of the canonical game list",
  "game_ids": ["every game in the 90 day window"],
  "formula_version": "chess-index-v1",
  "sequence": 1,
  "prev_record_hash": "genesis",
  "timestamp_utc": "2026-12-29T06:50:00Z",
  "signer": "public key id",
  "signature": "ed25519 over all fields above"
}
```

- Inputs hash: SHA-256 over the canonical sorted game list. Change one input, the hash changes.
- Replay protection: per-player monotonic sequence plus a prev-record hash chain. A replayed record breaks the chain head.
- Recompute path: fetch the same public games, run the published formula, check index, hash, chain, and signature. The web UI has a Verify proof button. The CLI does the same and exits nonzero on mismatch.
- The signer private key is generated locally and gitignored. The public key is served at `/api/pubkey`.

## Honest trust boundaries

Proven:
- The index was computed from exactly the inputs in the record, by the stated formula version.
- Records are ordered, chained, and signed. Tampering and replay are detectable.
- Published history cannot be quietly rewritten without breaking every later hash.

Trusted, not proven:
- Data source truth. Chess.com and Lichess report the games and ratings. If a game is later annulled for cheating, the index inherits it until the next update.
- Identity. The oracle tracks accounts, not humans. It cannot prove who held the mouse.
- No Lean proofs. QuantPerp proved their scoring code correct in Lean 4. We have not. Our claim is weaker and stated as such: open formula, open inputs, signed outputs, public recompute. A verified implementation is the v3 goal, not a launch claim.
- Signer custody is a single key in the MVP. Compromise means forged future records until rotation. Multisig is v2.

Data source is trusted. The formula is not. That is the whole pitch.

## Percolator adapter

Percolator, plainly: Toly's open-source, permissionless perps risk engine on Solana. Anyone can launch a perp market on it. The engine handles margin, liquidation, and funding. What it needs from you is an oracle module that supplies the reference price, the number the market settles against. QuantPerp built one where the reference price is a trader's performance. This repo builds one where the reference price is a chess player's index.

`src/percolator.js` formats a signed index record as the oracle update an engine consumes:

```json
{
  "market_id": "CHESS-MAGNUSCARLSEN-BLITZ",
  "index_price_scaled": 1625060000,
  "price_scale": 1000000,
  "volatility_scaled": 380000,
  "timestamp_unix": 1798522284,
  "sequence": 1,
  "prev_record_hash": "genesis",
  "inputs_hash": "sha256 of the canonical game list",
  "formula_version": "chess-index-v1",
  "signer": "public key id",
  "signature": "ed25519 over the record"
}
```

The full signed record rides along in the payload, so any consumer can recompute the index from public games before trusting the scaled price. `validateOracleUpdate` runs the consumer-side checks: price matches the record, sequence advances past the last accepted update, timestamp inside the 6 hour freshness window, inputs hash present. Stale updates fail validation. Never liquidate on a stale index.

Honest scope: this adapter is the interface, formatter, and validation layer, with tests. It is not a deployed on-chain integration yet. The exact next step to wire it on-chain: implement this payload in a Solana program, or as a percolator oracle module against their custom oracle interface, that verifies the ed25519 signature against the pinned signer public key, rejects sequence less than or equal to last seen, enforces the freshness window and the 8 percent jump guard, and writes `index_price_scaled` as the market reference price. Then launch a CHESS-MAGNUSCARLSEN-BLITZ market against it with position limits sized from published volatility.

## Live oracle feed

One endpoint, five markets, signed updates in percolator adapter format.
Poll it, verify every record against public games, then trust the price.

```bash
npm start
curl http://localhost:3000/api/feed
# deployed host serves the same path: curl https://<your-host>/api/feed
```

Watchlist, Chess.com blitz, usernames verified against the public profile API:

| Market | Player | Username |
|---|---|---|
| CHESS-MAGNUSCARLSEN-BLITZ | Magnus Carlsen | magnuscarlsen |
| CHESS-HIKARU-BLITZ | Hikaru Nakamura | hikaru |
| CHESS-FABIANOCARUANA-BLITZ | Fabiano Caruana | fabianocaruana |
| CHESS-LACHESISQ-BLITZ | Ian Nepomniachtchi | lachesisq |
| CHESS-FIROUZJA2003-BLITZ | Alireza Firouzja | firouzja2003 |

Response shape: `{feed, formula_version, generated_at_utc, count, markets[], errors[]}`.
Each market is a full oracle update: `market_id`, `index_price_scaled`
(index times 1,000,000), `volatility_scaled`, `timestamp_unix`, `sequence`,
`prev_record_hash`, `inputs_hash`, `signer`, `signature`, the full signed
`record` riding along for recompute, and consumer-side `checks` from
`validateOracleUpdate`. Records are cached 5 minutes per player, so polling
does not hammer Chess.com. If one player fetch fails upstream, that player
lands in `errors` and the rest of the feed still serves.

Verified live Dec 29, 2026: all 5 markets returned, every check true.
Magnus 1625.06 (form -12.94), Hikaru 1692.37 (form -8.13), Alireza 1654.37
(form -9.63), Fabiano 1626.53 (form -1.47), Nepo 1600.95 (form -3.55).
Every top player was below base that night. The feed is the proof, not a
screenshot of the feed.

## Paper trading

The web UI ships a paper trading account: $10,000 fake balance per
visitor, stored in browser localStorage, long or short any player's
index at 1x, 2x, or 5x leverage. PnL settles against the live signed
index from `/api/index`:

```
PnL = size * leverage * (current - entry) / entry   (long, inverse for short)
```

Opening locks the size as margin. Closing returns margin plus PnL,
with loss capped at the margin. Open positions refresh every minute,
trade history and reset are built in. Paper trading only, no real
money. The math lives in `src/paper.js`, shared by the page and the
tests, so what you trade on is what is tested.

## Backtest: does extreme form mean-revert?

Full method, tables, and caveats in [BACKTEST.md](BACKTEST.md).
Reproduce it: `node scripts/backtest.js` fetches live Chess.com archives
and rewrites the report. Headline from the Dec 29, 2026 run:

- 7 top blitz players (Magnus, Hikaru, Alireza, Fabiano, Nepo, Nihal, Hans),
  13,542 rated blitz games, 128 qualifying snapshots every 14 days through
  2026, full confidence only (30+ games in prior 30 days).
- Extreme readings, |form| >= 10, n=42: index reverted toward base by
  +25.20 points signed over 14 days and +18.49 over 30 days, hit rate 74%
  (31 of 42).
- Cold readings (form <= -10, n=22): index +32.80 mean over 30 days, median
  +42.04, hit rate 82%. Future performance delta +0.022 per game, so cold
  players then outscored Elo expectation. Not only window arithmetic.
- Hot readings (form >= 10, n=20): index -40.35 in 14 days, only -2.74 over
  30 (median -9.73), hit rate 65%. Form gave back -22.57 points while base
  rose +20.15. Rating catch-up eats the short over a month.
- Correlation of form with future performance delta: -0.219 at 14 days,
  -0.370 at 30 days. Performance itself reverted, beyond mechanical decay.
- Asymmetry, plainly: long the cold player reverted stronger and longer
  than short the hot player in this sample. Overlapping windows, 7 players,
  one year. Descriptive, not predictive proof, and no market exists yet.
  The script prints whatever the archives say, weak or strong.

## Manipulation risks

- Tanking your own index while short: form moves slowly by design, one thrown game is a small weighted delta, jump guard and position limits cap the payout. A subtle tank over weeks is hard to prove, and we say so.
- Alt farming: expected-score math pays near zero for beating much weaker opponents. Opponent diversity caps are v1.5.
- Collusion: statistical detection, not proof. Position limits bound the damage.
- Engine cheating: on platform ban or annulment, freeze the market and publish a correction record. Never rewrite history.
- Signer compromise: chained log makes forgery visible against published history. Key rotation records and multisig are v2.

## Roadmap

- MVP: formula v1, Chess.com and Lichess sources, signed chained records, verifier CLI and web button. No market, no money. Proof first.
- v1.5: player self-claim and opt-in, opponent diversity caps, annulment handling. Public feed API shipped: GET /api/feed, see Live oracle feed above.
- v2: percolator adapter, stale and jump guard rules in market params, multisig signer, player vs player spread markets.
- v3: verified implementation of the scoring function, threshold signing, cross-platform merged index.

## License

MIT. Built by Jalen, YapChess. Dec 29, 2026.
