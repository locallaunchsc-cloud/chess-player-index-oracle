// Paper trading math. Pure functions, shared by the browser UI
// (served at /paper.js) and the unit tests. No real money anywhere.
//
// Model: opening a position locks `size` dollars of margin from the
// cash balance. Closing returns the margin plus PnL. Loss is capped
// at the margin, like a liquidated perp: you cannot lose more than
// you put up, and the paper balance can never go negative from a
// single trade.
//
//   PnL = size * leverage * (current - entry) / entry   (long)
//   PnL = size * leverage * (entry - current) / entry   (short)

export const STARTING_BALANCE = 10000;
export const LEVERAGES = [1, 2, 5];

export function unrealizedPnl(position, currentIndex) {
  const { side, size, leverage, entry } = position;
  if (!entry || entry <= 0 || !Number.isFinite(currentIndex)) return 0;
  const move = (currentIndex - entry) / entry;
  return size * leverage * (side === "short" ? -move : move);
}

// What actually settles on close: raw PnL floored at -size (margin).
export function realizedPnl(position, exitIndex) {
  return Math.max(-position.size, unrealizedPnl(position, exitIndex));
}

export function validateOpen({ balance, size, leverage, side }) {
  if (side !== "long" && side !== "short") return "Pick long or short.";
  if (!LEVERAGES.includes(leverage)) return "Leverage must be 1x, 2x, or 5x.";
  if (!Number.isFinite(size) || size <= 0) return "Size must be more than $0.";
  if (size > balance) return "Size is more than your available balance.";
  return null;
}

export function openPosition(state, { username, platform, timeClass, side, size, leverage, entry, now }) {
  const error = validateOpen({ balance: state.balance, size, leverage, side });
  if (error) return { error };
  if (!entry || entry <= 0) return { error: "No live index for that player yet." };
  const position = {
    id: `${now}-${Math.random().toString(36).slice(2, 8)}`,
    username, platform, timeClass, side, size, leverage, entry,
    openedAt: now,
  };
  return {
    state: { ...state, balance: state.balance - size, positions: [position, ...state.positions] },
    position,
  };
}

export function closePosition(state, id, exitIndex, now) {
  const position = state.positions.find(p => p.id === id);
  if (!position) return { error: "Position not found." };
  const pnl = realizedPnl(position, exitIndex);
  const trade = { ...position, exit: exitIndex, pnl, closedAt: now };
  return {
    state: {
      balance: state.balance + position.size + pnl,
      positions: state.positions.filter(p => p.id !== id),
      history: [trade, ...state.history].slice(0, 50),
    },
    trade,
  };
}

// Equity = cash + locked margin + unrealized PnL (floored per position).
export function equity(state, currentByKey) {
  let total = state.balance;
  for (const p of state.positions) {
    const current = currentByKey[playerKey(p)];
    total += p.size + (Number.isFinite(current) ? realizedPnl(p, current) : 0);
  }
  return total;
}

export function playerKey(p) {
  return `${p.platform}:${String(p.username).toLowerCase()}:${p.timeClass}`;
}

export function freshState() {
  return { balance: STARTING_BALANCE, positions: [], history: [] };
}
