// Super CPR: entry rules only.
// Size, stop moves, partial booking and targets are set in Trade Management,
// so the same rules can be tested with different settings.
//
// Each new 4h block (UTC grid, 05:30 IST = 00:00 UTC):
//   CPR from the block that just finished; signal from this block's open.
//   BUY above the upper CPR, SELL below the lower CPR; inside the CPR,
//   BUY if this CPR's pivot is above the previous one, else SELL.
// Two entry orders per block, valid only in the first ENTRY_WINDOW_H hours:
//   Primary   = upper CPR (BUY) / lower CPR (SELL), stop at S1 - buffer / R1 + buffer
//   Secondary = R1 (BUY) / S1 (SELL), stop at lower CPR - buffer / upper CPR + buffer
// Whichever price is touched first fills, exactly at that level; the other is cancelled.
//
// @param BLOCK_H = 4  CPR block length in hours
// @param ENTRY_WINDOW_H = 2  hours at the start of a block when entries are allowed
// @param SL_BUFFER = 2  points beyond S1/R1 (primary) or the CPR (secondary)
// @param SECONDARY = true  also place the R1/S1 order

const BLOCK_MS = params.BLOCK_H * 3600000;
const WIN_MS = params.ENTRY_WINDOW_H * 3600000;
const buf = params.SL_BUFFER;

// group candles into blocks
const blocks = [];
for (let i = 0; i < bars.length; i++) {
  const b = bars[i], k = Math.floor(b.t / BLOCK_MS) * BLOCK_MS, B = blocks[blocks.length - 1];
  if (B && B.t === k) { B.high = Math.max(B.high, b.high); B.low = Math.min(B.low, b.low); B.close = b.close; B.last = i; }
  else blocks.push({ t: k, open: b.open, high: b.high, low: b.low, close: b.close, first: i, last: i });
}

const orders = [];
let prevCpr = null;
for (let n = 1; n < blocks.length; n++) {
  const done = blocks[n - 1], blk = blocks[n];
  const C = ta.cpr(done.high, done.low, done.close);
  const o = blk.open;
  const side = o > C.upper ? 1 : o < C.lower ? -1 : (!prevCpr ? 1 : C.pp > prevCpr.pp ? 1 : -1);
  prevCpr = C;

  // last candle inside the entry window
  let until = blk.first;
  while (until + 1 <= blk.last && bars[until + 1].t < blk.t + WIN_MS) until++;
  if (bars[blk.first].t >= blk.t + WIN_MS) continue;

  const group = "block-" + n;
  orders.push({
    side, type: "touch", from: blk.first, until, group, tag: "Primary",
    price: side > 0 ? C.upper : C.lower,
    sl: side > 0 ? C.s1 - buf : C.r1 + buf,
  });
  if (params.SECONDARY) orders.push({
    side, type: "touch", from: blk.first, until, group, tag: "Secondary",
    price: side > 0 ? C.r1 : C.s1,
    sl: side > 0 ? C.lower - buf : C.upper + buf,
  });
}
return { orders };
