// Public oracle feed: signed percolator-format updates for a fixed
// watchlist of top blitz players. Anyone can poll GET /api/feed and
// verify every update against public games before trusting the price.
import { toOracleUpdate, validateOracleUpdate } from "./percolator.js";
import { FORMULA_VERSION } from "./formula.js";

// Chess.com usernames, verified against the public profile API.
// lachesisq is Ian Nepomniachtchi, firouzja2003 is Alireza Firouzja.
export const WATCHLIST = [
  { username: "magnuscarlsen", name: "Magnus Carlsen" },
  { username: "hikaru", name: "Hikaru Nakamura" },
  { username: "fabianocaruana", name: "Fabiano Caruana" },
  { username: "lachesisq", name: "Ian Nepomniachtchi" },
  { username: "firouzja2003", name: "Alireza Firouzja" },
];
export const FEED_PLATFORM = "chesscom";
export const FEED_TIME_CLASS = "blitz";

// records: signed index records (src/proof.js makeRecord output).
// errors: [{username, error}] for players whose fetch failed, so one
// upstream failure never takes the whole feed down.
export function buildFeed(records, errors = [], now = Date.now()) {
  const markets = records.map(record => {
    const update = toOracleUpdate(record);
    const name = WATCHLIST.find(w => record.player === `${FEED_PLATFORM}:${w.username}:${FEED_TIME_CLASS}`)?.name;
    return { ...update, player_name: name ?? null, checks: validateOracleUpdate(update, { now }) };
  });
  return {
    feed: "chess-player-index-oracle",
    formula_version: FORMULA_VERSION,
    generated_at_utc: new Date(now).toISOString(),
    platform: FEED_PLATFORM,
    time_class: FEED_TIME_CLASS,
    count: markets.length,
    markets,
    errors,
  };
}
