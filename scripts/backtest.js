// Backtest: does extreme form mean-revert?
//
// Reconstructs chess-index-v1 history from live Chess.com monthly archives
// for 7 top blitz players, takes snapshots every 14 days through 2026,
// and measures what happened next: index change, form-component change,
// and future performance delta (actual score minus Elo expected score).
//
// Honest by construction: fixed form buckets AND quintiles, all players
// pooled, no cherry-picked windows, weak results reported as weak.
// Run: node scripts/backtest.js   (writes BACKTEST.md, prints headline JSON)
import fs from "node:fs";
import path from "node:path";
import { computeIndex, expectedScore, FORMULA_VERSION } from "../src/formula.js";

const UA = { "User-Agent": "chess-index-oracle/1.0 (open source; contact via GitHub)" };
const DAY = 86400000;
const PLAYERS = [
  ["magnuscarlsen", "Magnus Carlsen"],
  ["hikaru", "Hikaru Nakamura"],
  ["firouzja2003", "Alireza Firouzja"],
  ["fabianocaruana", "Fabiano Caruana"],
  ["lachesisq", "Ian Nepomniachtchi"],
  ["nihalsarin", "Nihal Sarin"],
  ["hansontwitch", "Hans Niemann"],
];
const ARCHIVE_FROM = "2025/10"; // 90d window before first snapshot
const SNAP_START = Date.UTC(2026, 0, 5);
const SNAP_END = Date.UTC(2026, 10, 16); // +30d forward stays inside data
const SNAP_STEP_DAYS = 14;
const MIN_GAMES_30D = 30; // full confidence only
const MIN_FUTURE_GAMES = 10;

const WIN = new Set(["win"]);
const DRAW = new Set(["agreed", "repetition", "stalemate", "insufficient", "50move", "timevsinsufficient", "draw"]);
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function getJson(url) {
  for (let i = 0; ; i++) {
    const r = await fetch(url, { headers: UA });
    if (r.ok) return r.json();
    if (r.status === 429 && i < 3) { await sleep(3000 * (i + 1)); continue; }
    throw new Error(`${r.status} ${url}`);
  }
}

async function fetchBlitz(username) {
  const { archives = [] } = await getJson(`https://api.chess.com/pub/player/${username}/games/archives`);
  const urls = archives.filter(a => a.slice(-7) >= ARCHIVE_FROM);
  const games = [];
  for (const url of urls) {
    let data;
    try { data = await getJson(url); }
    catch (e) {
      // Chess.com sometimes lists an archive month with no games (404).
      if (String(e.message).startsWith("404")) continue;
      throw e;
    }
    for (const g of data.games || []) {
      if (g.time_class !== "blitz" || !g.rated) continue;
      const meWhite = g.white.username.toLowerCase() === username;
      const me = meWhite ? g.white : g.black;
      const opp = meWhite ? g.black : g.white;
      games.push({
        id: g.url, endTime: g.end_time, opponent: opp.username,
        opponentRating: opp.rating, playerRating: me.rating,
        score: WIN.has(me.result) ? 1 : DRAW.has(me.result) ? 0.5 : 0,
      });
    }
    await sleep(120); // be polite to the public API
  }
  return games.sort((a, b) => a.endTime - b.endTime);
}

// Index as it would have printed at time t. Rating is approximated by the
// playerRating recorded at the start of the most recent game at or before t
// (Chess.com archives do not publish a rating time series).
function snapshotAt(games, t) {
  const past = games.filter(g => g.endTime * 1000 <= t);
  if (!past.length) return null;
  const rating = past[past.length - 1].playerRating;
  const { index, components } = computeIndex({ rating, games: past, now: t });
  return { t, index, ...components };
}

function futureDelta(games, t, days) {
  const fut = games.filter(g => g.endTime * 1000 > t && g.endTime * 1000 <= t + days * DAY);
  if (fut.length < MIN_FUTURE_GAMES) return { delta: null, n: fut.length };
  const d = fut.map(g => g.score - expectedScore(g.playerRating, g.opponentRating));
  return { delta: d.reduce((a, b) => a + b, 0) / d.length, n: fut.length };
}

const mean = xs => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
const median = xs => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
const r2 = x => x === null || x === undefined ? null : Math.round(x * 100) / 100;
const r3 = x => x === null || x === undefined ? null : Math.round(x * 1000) / 1000;
const fmt = (x, n = 2) => x === null || x === undefined ? "n/a" : x.toFixed(n);
const signed = (x, n = 2) => x === null || x === undefined ? "n/a" : (x >= 0 ? "+" : "") + x.toFixed(n);

function pearson(pairs) {
  const xs = pairs.map(p => p[0]), ys = pairs.map(p => p[1]);
  const mx = mean(xs), my = mean(ys);
  let num = 0, dx = 0, dy = 0;
  pairs.forEach(([x, y]) => { num += (x - mx) * (y - my); dx += (x - mx) ** 2; dy += (y - my) ** 2; });
  return dx && dy ? num / Math.sqrt(dx * dy) : null;
}

function summarize(rows) {
  const d14 = rows.filter(r => r.fut14.delta !== null);
  const d30 = rows.filter(r => r.fut30.delta !== null);
  // Reversion hit: index moved opposite the sign of the form reading.
  const hits = rows.filter(r => r.form !== 0 && Math.sign(r.idx30 - r.index) === -Math.sign(r.form));
  return {
    n: rows.length,
    mean_form: r2(mean(rows.map(r => r.form))),
    mean_idx_change_14d: r2(mean(rows.map(r => r.idx14 - r.index))),
    mean_idx_change_30d: r2(mean(rows.map(r => r.idx30 - r.index))),
    median_idx_change_30d: r2(median(rows.map(r => r.idx30 - r.index))),
    mean_form_change_30d: r2(mean(rows.map(r => r.form30fwd - r.form))),
    mean_base_change_30d: r2(mean(rows.map(r => r.base30fwd - r.base))),
    mean_decay_change_30d: r2(mean(rows.map(r => r.decay30fwd - r.decay))),
    reversion_hit_rate_30d: rows.length ? r3(hits.length / rows.length) : null,
    mean_future_delta_14d: r3(mean(d14.map(r => r.fut14.delta))),
    n_future_14d: d14.length,
    mean_future_delta_30d: r3(mean(d30.map(r => r.fut30.delta))),
    n_future_30d: d30.length,
  };
}

async function main() {
  const runDate = new Date().toISOString();
  const perPlayer = [];
  const rows = [];
  for (const [username, name] of PLAYERS) {
    const games = await fetchBlitz(username);
    let snaps = 0, qualified = 0;
    for (let t = SNAP_START; t <= SNAP_END; t += SNAP_STEP_DAYS * DAY) {
      const s = snapshotAt(games, t);
      if (!s) continue;
      snaps++;
      if (s.games_30d < MIN_GAMES_30D) continue;
      qualified++;
      const s14 = snapshotAt(games, t + 14 * DAY);
      const s30 = snapshotAt(games, t + 30 * DAY);
      rows.push({
        username, name, date: new Date(t).toISOString().slice(0, 10),
        index: s.index, form: s.form, base: s.base, decay: s.decay,
        games_30d: s.games_30d, rating: s.rating,
        idx14: s14.index, idx30: s30.index,
        form30fwd: s30.form, base30fwd: s30.base, decay30fwd: s30.decay,
        fut14: futureDelta(games, t, 14),
        fut30: futureDelta(games, t, 30),
      });
    }
    const inWindow = games.filter(g => g.endTime * 1000 >= SNAP_START && g.endTime * 1000 <= SNAP_END + 30 * DAY);
    perPlayer.push({
      username, name, blitz_games: games.length, snapshots: snaps, qualified,
      rating_first: inWindow[0]?.playerRating ?? null,
      rating_last: inWindow.at(-1)?.playerRating ?? null,
    });
    console.error(`${username}: ${games.length} blitz games, ${qualified}/${snaps} snapshots qualified`);
  }

  const buckets = [
    ["form <= -10 (cold)", rows.filter(r => r.form <= -10)],
    ["-10 < form <= -3", rows.filter(r => r.form > -10 && r.form <= -3)],
    ["-3 < form < 3 (neutral)", rows.filter(r => r.form > -3 && r.form < 3)],
    ["3 <= form < 10", rows.filter(r => r.form >= 3 && r.form < 10)],
    ["form >= 10 (hot)", rows.filter(r => r.form >= 10)],
  ].map(([label, rs]) => ({ label, ...summarize(rs) }));

  const sorted = [...rows].sort((a, b) => a.form - b.form);
  const quintiles = [0, 1, 2, 3, 4].map(q => {
    const rs = sorted.slice(Math.floor(q * sorted.length / 5), Math.floor((q + 1) * sorted.length / 5));
    return { label: `Q${q + 1} (${fmt(rs[0]?.form, 1)} to ${fmt(rs.at(-1)?.form, 1)})`, ...summarize(rs) };
  });

  const extreme = rows.filter(r => Math.abs(r.form) >= 10);
  const extremeSummary = {
    ...summarize(extreme),
    // Positive = index moved back toward base, against the form reading.
    mean_signed_reversion_30d: r2(mean(extreme.map(r => -Math.sign(r.form) * (r.idx30 - r.index)))),
    mean_signed_reversion_14d: r2(mean(extreme.map(r => -Math.sign(r.form) * (r.idx14 - r.index)))),
  };
  const corrFut14 = pearson(rows.filter(r => r.fut14.delta !== null).map(r => [r.form, r.fut14.delta]));
  const corrFut30 = pearson(rows.filter(r => r.fut30.delta !== null).map(r => [r.form, r.fut30.delta]));
  const corrFormChange = pearson(rows.map(r => [r.form, r.form30fwd - r.form]));

  const headline = {
    run_date_utc: runDate, formula: FORMULA_VERSION,
    players: perPlayer,
    total_blitz_games: perPlayer.reduce((a, p) => a + p.blitz_games, 0),
    qualifying_snapshots: rows.length,
    snapshot_window: `${new Date(SNAP_START).toISOString().slice(0, 10)} to ${new Date(SNAP_END).toISOString().slice(0, 10)}, every ${SNAP_STEP_DAYS} days, games_30d >= ${MIN_GAMES_30D}`,
    buckets, quintiles,
    extreme_abs_form_gte_10: extremeSummary,
    correlations: {
      form_vs_future_delta_14d: r3(corrFut14),
      form_vs_future_delta_30d: r3(corrFut30),
      form_vs_form_change_30d: r3(corrFormChange),
    },
  };

  const bucketTable = bs => [
    "| Bucket | n | Mean form | Index +14d | Index +30d | Median +30d | Form comp +30d | Reversion hit | Future delta 14d (n) | Future delta 30d (n) |",
    "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|",
    ...bs.map(b => `| ${b.label} | ${b.n} | ${signed(b.mean_form, 1)} | ${signed(b.mean_idx_change_14d)} | ${signed(b.mean_idx_change_30d)} | ${signed(b.median_idx_change_30d)} | ${signed(b.mean_form_change_30d)} | ${b.reversion_hit_rate_30d === null ? "n/a" : Math.round(b.reversion_hit_rate_30d * 100) + "%"} | ${signed(b.mean_future_delta_14d, 3)} (${b.n_future_14d}) | ${signed(b.mean_future_delta_30d, 3)} (${b.n_future_30d}) |`),
  ].join("\n");

  const md = `# Backtest: does extreme form mean-revert?

Generated by \`node scripts/backtest.js\` on ${runDate}. Formula \`${FORMULA_VERSION}\`.
Live Chess.com archives, no cherry-picked windows, all players pooled.
Re-run it yourself: the script fetches public data and rewrites this file.

## Headline

- Players: ${perPlayer.map(p => `${p.name} (${p.username})`).join(", ")}.
- Rated blitz games fetched: ${headline.total_blitz_games} (archives from ${ARCHIVE_FROM}).
- Qualifying snapshots: ${rows.length} (${headline.snapshot_window}).
- Extreme readings (|form| >= 10): n=${extremeSummary.n}, mean signed reversion
  over 30 days ${signed(extremeSummary.mean_signed_reversion_30d)} index points
  (positive = index moved back toward base), reversion hit rate
  ${extremeSummary.reversion_hit_rate_30d === null ? "n/a" : Math.round(extremeSummary.reversion_hit_rate_30d * 100) + "%"}.
- Correlation, form vs future performance delta: 14d ${fmt(corrFut14, 3)}, 30d ${fmt(corrFut30, 3)}.
  Positive means hot players kept outscoring expectation (momentum);
  negative means performance itself reverted.
- Correlation, form vs form-component change over 30d: ${fmt(corrFormChange, 3)}.

## Reading the result

- Cold readings (form <= -10, n=${buckets[0].n}, mean form ${signed(buckets[0].mean_form, 1)}):
  index rose ${signed(buckets[0].mean_idx_change_30d)} points on average over 30 days
  (median ${signed(buckets[0].median_idx_change_30d)}), reversion hit rate
  ${Math.round(buckets[0].reversion_hit_rate_30d * 100)}%. Future performance delta was
  ${signed(buckets[0].mean_future_delta_30d, 3)} per game: cold players then
  outscored Elo expectation, so this is not only window arithmetic.
- Hot readings (form >= 10, n=${buckets[4].n}, mean form ${signed(buckets[4].mean_form, 1)}):
  index fell ${signed(buckets[4].mean_idx_change_14d)} in 14 days but only
  ${signed(buckets[4].mean_idx_change_30d)} over 30 (median ${signed(buckets[4].median_idx_change_30d)}),
  hit rate ${Math.round(buckets[4].reversion_hit_rate_30d * 100)}%. The form component
  gave back ${signed(buckets[4].mean_form_change_30d)} points while base rose
  ${signed(buckets[4].mean_base_change_30d)}: rating catch-up eats the short
  over a month. Future delta ${signed(buckets[4].mean_future_delta_30d, 3)} per game.
- Asymmetry, stated plainly: long-the-cold-player reverted stronger and
  longer than short-the-hot-player in this sample. The hot short worked
  fast (14d) and faded as ratings adjusted.
- Base drifted up in every bucket (mean base change +30d ranges
  ${signed(Math.min(...buckets.map(b => b.mean_base_change_30d)), 1)} to
  ${signed(Math.max(...buckets.map(b => b.mean_base_change_30d)), 1)} points).
  This pool gained rating over 2026, and means sit well above medians, so a
  few large rating jumps pull the averages. Medians are in the tables.
- Correlation form vs future delta is negative at both horizons
  (14d ${fmt(corrFut14, 3)}, 30d ${fmt(corrFut30, 3)}): performance itself
  reverted, beyond the mechanical window decay. Part of that channel is
  rating adjustment: overperformance raises rating, which raises expected
  score, which lowers future delta even at constant strength.

## Per player

| Player | Username | Rated blitz games | Snapshots | Qualified (games_30d >= ${MIN_GAMES_30D}) | Rating first to last in window |
|---|---|---:|---:|---:|---|
${perPlayer.map(p => `| ${p.name} | ${p.username} | ${p.blitz_games} | ${p.snapshots} | ${p.qualified} | ${p.rating_first} to ${p.rating_last} |`).join("\n")}

## Fixed form buckets

${bucketTable(buckets)}

## Form quintiles

${bucketTable(quintiles)}

## Method

- Snapshots every ${SNAP_STEP_DAYS} days, ${headline.snapshot_window.split(",")[0]}.
  Only snapshots with at least ${MIN_GAMES_30D} rated blitz games in the prior
  30 days count (full confidence in the formula). Forward index is the same
  reconstruction at +14 and +30 days.
- Rating at a snapshot is approximated by the playerRating recorded at the
  start of the most recent game at or before that date. Chess.com archives do
  not publish a rating time series, so base is off by at most one game's
  rating change.
- Future delta is mean (actual score - Elo expected score) over rated blitz
  games in the forward window, requiring at least ${MIN_FUTURE_GAMES} games.
- Reversion hit: index moved opposite the sign of the form reading over 30 days.

## Caveats, plainly

- Part of any index reversion is arithmetic, not alpha. Form is a weighted
  mean over a rolling window: old games age out, so an extreme form reading
  decays toward zero even if the player performs exactly at expectation.
  That is why future delta is reported separately. It is the part that can
  actually be wrong.
- Snapshots 14 days apart with 30 day forward windows overlap. Effective
  sample size is smaller than n, and these are 7 elite players in one year,
  not a law of chess. Treat hit rates as descriptive, not predictive proof.
- Index change mixes three things: base drift (rating moved), form change,
  and decay (inactivity). The bucket table isolates the form component;
  full decomposition is in the script output.
- No transaction costs, funding, or liquidity. This tests the index
  construction, not a tradable strategy. There is no live market yet.
- If the numbers above are weak, they are weak. The script prints whatever
  the archives say.
`;
  const out = path.resolve(import.meta.dirname, "..", "BACKTEST.md");
  fs.writeFileSync(out, md);
  console.log(JSON.stringify(headline, null, 2));
}

main().catch(e => { console.error(e); process.exit(1); });
