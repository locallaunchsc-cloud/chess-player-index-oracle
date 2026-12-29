// chess-index-v1. See README for the full spec.
export const FORMULA_VERSION = "chess-index-v1";
const DAY = 86400000;

export function expectedScore(r, o) {
  return 1 / (1 + Math.pow(10, -(r - o) / 400));
}

export function decayFor(idleDays) {
  if (idleDays <= 7) return 0;
  return Math.max(-150, -2 * (idleDays - 7));
}

function weightedForm(games, now, windowDays, halfLifeDays) {
  let num = 0, den = 0, count = 0;
  for (const g of games) {
    const ageDays = (now - g.endTime * 1000) / DAY;
    if (ageDays < 0 || ageDays > windowDays) continue;
    const w = Math.pow(0.5, ageDays / halfLifeDays);
    const d = g.score - expectedScore(g.playerRating, g.opponentRating);
    num += w * d; den += w; count++;
  }
  return { form: den ? num / den : 0, count };
}

// games: [{id,endTime(sec),opponent,opponentRating,playerRating,score}]
export function computeIndex({ rating, games, now = Date.now() }) {
  const sorted = [...games].sort((a, b) => a.endTime - b.endTime);
  const f30 = weightedForm(sorted, now, 30, 14);
  const f90 = weightedForm(sorted, now, 90, 45);
  const confidence = Math.min(1, f30.count / 30);
  const last = sorted.length ? sorted[sorted.length - 1].endTime * 1000 : now;
  const idleDays = Math.max(0, (now - last) / DAY);
  const decay = decayFor(idleDays);
  const deltas = sorted
    .filter(g => (now - g.endTime * 1000) / DAY <= 90)
    .map(g => g.score - expectedScore(g.playerRating, g.opponentRating));
  const mean = deltas.length ? deltas.reduce((a, b) => a + b, 0) / deltas.length : 0;
  const vol = deltas.length
    ? Math.sqrt(deltas.reduce((a, d) => a + (d - mean) ** 2, 0) / deltas.length)
    : 0;
  const base = rating * 0.5;
  const form = confidence * (240 * f30.form + 120 * f90.form);
  const round = (x, n = 4) => Math.round(x * 10 ** n) / 10 ** n;
  return {
    index: round(base + form + decay, 2),
    components: {
      base: round(base, 2), form: round(form, 2),
      form30: round(f30.form), form90: round(f90.form),
      confidence: round(confidence), decay: round(decay, 2),
      vol: round(vol), games_30d: f30.count, games_90d: f90.count,
      rating, idle_days: round(idleDays, 2),
    },
  };
}

export function canonicalGames(games) {
  return [...games]
    .sort((a, b) => a.endTime - b.endTime || String(a.id).localeCompare(String(b.id)))
    .map(g => [g.id, g.endTime, g.opponent, g.opponentRating, g.playerRating, g.score].join("|"))
    .join("\n");
}
