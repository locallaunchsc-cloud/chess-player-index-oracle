// Live public data. No API keys. Chess.com Published-Data API + Lichess API.
const UA = { "User-Agent": "chess-index-oracle/1.0 (open source; contact via GitHub)" };
const DAY = 86400000;

async function getJson(url, headers = {}, tries = 3) {
  for (let i = 0; ; i++) {
    const r = await fetch(url, { headers: { ...UA, ...headers } });
    if (r.ok) return r.json();
    if (r.status === 429 && i < tries - 1) {
      await new Promise(res => setTimeout(res, 2000 * (i + 1)));
      continue;
    }
    throw new Error(`${r.status} ${url}`);
  }
}

const WIN = new Set(["win"]);
const DRAW = new Set(["agreed", "repetition", "stalemate", "insufficient", "50move", "timevsinsufficient", "draw"]);

export async function chesscomPlayer(username, timeClass = "blitz") {
  const u = username.toLowerCase();
  const stats = await getJson(`https://api.chess.com/pub/player/${u}/stats`);
  const key = `chess_${timeClass}`;
  const rating = stats[key]?.last?.rating;
  if (!rating) throw new Error(`no ${timeClass} rating for ${username} on Chess.com`);
  const archives = (await getJson(`https://api.chess.com/pub/player/${u}/games/archives`)).archives || [];
  const cutoff = Date.now() - 95 * DAY;
  const recent = archives.slice(-4); // enough months to cover 90 days
  const games = [];
  for (const url of recent) {
    const data = await getJson(url);
    for (const g of data.games || []) {
      if (g.time_class !== timeClass || !g.rated || g.end_time * 1000 < cutoff) continue;
      const meWhite = g.white.username.toLowerCase() === u;
      const me = meWhite ? g.white : g.black;
      const opp = meWhite ? g.black : g.white;
      const score = WIN.has(me.result) ? 1 : DRAW.has(me.result) ? 0.5 : 0;
      games.push({
        id: g.url, endTime: g.end_time, opponent: opp.username,
        opponentRating: opp.rating, playerRating: me.rating, score,
      });
    }
  }
  return { platform: "chesscom", username: u, timeClass, rating, games };
}

export async function lichessPlayer(username, timeClass = "blitz") {
  const u = username.toLowerCase();
  const user = await getJson(`https://lichess.org/api/user/${u}`);
  const rating = user.perfs?.[timeClass]?.rating;
  if (!rating) throw new Error(`no ${timeClass} rating for ${username} on Lichess`);
  const since = Date.now() - 95 * DAY;
  const url = `https://lichess.org/api/games/user/${u}?since=${since}&rated=true&perfType=${timeClass}&max=1000`;
  const r = await fetch(url, { headers: { ...UA, Accept: "application/x-ndjson" } });
  if (!r.ok) throw new Error(`${r.status} lichess games export`);
  const text = await r.text();
  const games = [];
  for (const line of text.split("\n").filter(Boolean)) {
    const g = JSON.parse(line);
    if (g.status === "aborted" || g.status === "noStart") continue;
    const meWhite = g.players.white.user?.name?.toLowerCase() === u;
    const me = meWhite ? g.players.white : g.players.black;
    const opp = meWhite ? g.players.black : g.players.white;
    if (!me.rating || !opp.rating) continue;
    const score = !g.winner ? 0.5 : (g.winner === "white") === meWhite ? 1 : 0;
    games.push({
      id: g.id, endTime: Math.floor(g.lastMoveAt / 1000),
      opponent: opp.user?.name || "anonymous",
      opponentRating: opp.rating, playerRating: me.rating, score,
    });
  }
  return { platform: "lichess", username: u, timeClass, rating, games };
}

export async function fetchPlayer(platform, username, timeClass = "blitz") {
  return platform === "lichess"
    ? lichessPlayer(username, timeClass)
    : chesscomPlayer(username, timeClass);
}
