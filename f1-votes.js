// F1: trend votes on 4H candles (run with Strategy timeframe = 4 hours).
// @timeframe 240
// At every 4H close, compare the close with the close 36, 84, 168 and 360 candles back
// (6, 14, 28 and 60 days). Higher = UP vote, otherwise DOWN.
// Position as a share of equity: 4 UP = 100% long, 3 UP = 50% long, 2-2 = flat,
// 1 UP = 25% short, 0 UP = 50% short. Changes trade at the next candle's open, only the difference.
// After an order, no new order for COOLDOWN candles (3 x 4H = 12 hours); if the votes still
// differ after that, the position follows them. No fixed stop loss or target.
//
// @param LB1 = 36  candles back for vote 1 (6 days)
// @param LB2 = 84  candles back for vote 2 (14 days)
// @param LB3 = 168  candles back for vote 3 (28 days)
// @param LB4 = 360  candles back for vote 4 (60 days)
// @param W4 = 1  position with 4 UP votes (1 = 100% long)
// @param W3 = 0.5  position with 3 UP votes
// @param W2 = 0  position with 2 UP votes
// @param W1 = -0.25  position with 1 UP vote (negative = short)
// @param W0 = -0.5  position with 0 UP votes
// @param COOLDOWN = 3  candles to wait after an order before the next one

const lbs = [params.LB1, params.LB2, params.LB3, params.LB4];
const W = [params.W0, params.W1, params.W2, params.W3, params.W4];
const maxLb = Math.max(...lbs);

const target = new Array(bars.length).fill(0);
let cur = 0, lastOrder = -Infinity;
for (let i = 0; i < bars.length; i++) {
  if (i >= maxLb) {
    let up = 0;
    for (const lb of lbs) if (bars[i].close > bars[i - lb].close) up++;
    const want = W[up];
    // an order placed after candle `lastOrder` fills at its next open; wait COOLDOWN candles from there
    if (want !== cur && i - lastOrder >= params.COOLDOWN) { cur = want; lastOrder = i; }
  }
  target[i] = cur;
}
return { target };
