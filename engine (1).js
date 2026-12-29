/* Backtest Bench engine: indicators, resampling, strategy output, trade management, metrics.
   Works in the browser (window.BBEngine) and in Node (require). No DOM access here. */
(function (root, factory) {
  const m = factory();
  if (typeof module === "object" && module.exports) module.exports = m;
  else root.BBEngine = m;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  /* ------------------------------------------------------------------ */
  /* Indicators                                                          */
  /* ------------------------------------------------------------------ */
  const ta = {
    sma(a, n) { const o = new Array(a.length).fill(NaN); let s = 0; for (let i = 0; i < a.length; i++) { s += a[i]; if (i >= n) s -= a[i - n]; if (i >= n - 1) o[i] = s / n; } return o; },
    ema(a, n) { const o = new Array(a.length).fill(NaN); const k = 2 / (n + 1); let e = NaN, s = 0; for (let i = 0; i < a.length; i++) { if (i < n - 1) { s += a[i]; continue; } if (i === n - 1) { s += a[i]; e = s / n; } else e = a[i] * k + e * (1 - k); o[i] = e; } return o; },
    wma(a, n) { const o = new Array(a.length).fill(NaN); const d = n * (n + 1) / 2; for (let i = n - 1; i < a.length; i++) { let s = 0; for (let j = 0; j < n; j++) s += a[i - j] * (n - j); o[i] = s / d; } return o; },
    stdev(a, n) { const o = new Array(a.length).fill(NaN); for (let i = n - 1; i < a.length; i++) { let m = 0; for (let j = i - n + 1; j <= i; j++) m += a[j]; m /= n; let v = 0; for (let j = i - n + 1; j <= i; j++) v += (a[j] - m) ** 2; o[i] = Math.sqrt(v / n); } return o; },
    rsi(a, n) { const o = new Array(a.length).fill(NaN); let g = 0, l = 0; for (let i = 1; i < a.length; i++) { const d = a[i] - a[i - 1], up = Math.max(d, 0), dn = Math.max(-d, 0); if (i <= n) { g += up; l += dn; if (i === n) { g /= n; l /= n; o[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l); } } else { g = (g * (n - 1) + up) / n; l = (l * (n - 1) + dn) / n; o[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l); } } return o; },
    roc(a, n) { return a.map((v, i) => (i >= n && a[i - n] ? (v / a[i - n] - 1) * 100 : NaN)); },
    bb(a, n, k) { const m = ta.sma(a, n), sd = ta.stdev(a, n); return { mid: m, upper: m.map((v, i) => v + k * sd[i]), lower: m.map((v, i) => v - k * sd[i]) }; },
    macd(a, f, s, g) { const ef = ta.ema(a, f), es = ta.ema(a, s); const m = ef.map((v, i) => v - es[i]); const first = m.findIndex(Number.isFinite); const sig = new Array(a.length).fill(NaN); if (first >= 0) { const e = ta.ema(m.slice(first), g); for (let i = 0; i < e.length; i++) sig[first + i] = e[i]; } return { macd: m, signal: sig, hist: m.map((v, i) => v - sig[i]) }; },
    atr(bars, n) { const tr = bars.map((b, i) => (i === 0 ? b.high - b.low : Math.max(b.high - b.low, Math.abs(b.high - bars[i - 1].close), Math.abs(b.low - bars[i - 1].close)))); const o = new Array(bars.length).fill(NaN); let a = 0; for (let i = 0; i < tr.length; i++) { if (i < n) { a += tr[i]; if (i === n - 1) { a /= n; o[i] = a; } } else { a = (a * (n - 1) + tr[i]) / n; o[i] = a; } } return o; },
    highest(a, n) { const o = new Array(a.length).fill(NaN); for (let i = n - 1; i < a.length; i++) { let m = -Infinity; for (let j = i - n + 1; j <= i; j++) if (a[j] > m) m = a[j]; o[i] = m; } return o; },
    lowest(a, n) { const o = new Array(a.length).fill(NaN); for (let i = n - 1; i < a.length; i++) { let m = Infinity; for (let j = i - n + 1; j <= i; j++) if (a[j] < m) m = a[j]; o[i] = m; } return o; },
    crossAbove(a, b, i) { const B = j => (typeof b === "number" ? b : b[j]); return i > 0 && a[i] > B(i) && a[i - 1] <= B(i - 1); },
    crossBelow(a, b, i) { const B = j => (typeof b === "number" ? b : b[j]); return i > 0 && a[i] < B(i) && a[i - 1] >= B(i - 1); },
    /** Central Pivot Range from one period's high, low and close. */
    cpr(h, l, c) { const pp = (h + l + c) / 3, bc = (h + l) / 2, tc = 2 * pp - bc; return { pp, bc, tc, upper: Math.max(tc, bc), lower: Math.min(tc, bc), r1: 2 * pp - l, s1: 2 * pp - h, r2: pp + (h - l), s2: pp - (h - l) }; },
  };

  /* ------------------------------------------------------------------ */
  /* Resampling: strategy timeframe built from the stored (base) data    */
  /* ------------------------------------------------------------------ */
  /* Candles are kept as columns (typed arrays): {n, t, o, h, l, c, v}. Arrays of objects are converted. */
  function asCols(x) {
    if (x && x.n != null && x.t) return x;
    const n = x.length, B = { n, t: new Float64Array(n), o: new Float64Array(n), h: new Float64Array(n), l: new Float64Array(n), c: new Float64Array(n), v: new Float64Array(n) };
    for (let i = 0; i < n; i++) { const r = x[i]; B.t[i] = r.t; B.o[i] = r.open; B.h[i] = r.high; B.l[i] = r.low; B.c[i] = r.close; B.v[i] = r.volume || 0; }
    return B;
  }
  function baseStepMs(bars) {
    const B = asCols(bars), d = [];
    for (let i = 1; i < Math.min(B.n, 400); i++) d.push(B.t[i] - B.t[i - 1]);
    d.sort((a, b) => a - b);
    return d.length ? d[Math.floor(d.length / 2)] : 60000;
  }
  /** Strategy candles from the stored candles, as columns plus i0/i1 (the stored rows each one covers). */
  function resample(bars, minutes) {
    const B = asCols(bars), ms = (minutes || 0) * 60000, n = B.n;
    if (!ms || ms <= baseStepMs(B)) {
      const i0 = new Int32Array(n); for (let i = 0; i < n; i++) i0[i] = i;
      return Object.assign({}, B, { i0, i1: i0 });
    }
    // count groups first
    let m = 0, last = NaN;
    for (let i = 0; i < n; i++) { const k = Math.floor(B.t[i] / ms) * ms; if (k !== last) { m++; last = k; } }
    const S = { n: m, t: new Float64Array(m), o: new Float64Array(m), h: new Float64Array(m), l: new Float64Array(m), c: new Float64Array(m), v: new Float64Array(m), i0: new Int32Array(m), i1: new Int32Array(m) };
    let g = -1; last = NaN;
    for (let i = 0; i < n; i++) {
      const k = Math.floor(B.t[i] / ms) * ms;
      if (k !== last) { g++; last = k; S.t[g] = k; S.o[g] = B.o[i]; S.h[g] = B.h[i]; S.l[g] = B.l[i]; S.c[g] = B.c[i]; S.v[g] = B.v[i]; S.i0[g] = i; S.i1[g] = i; }
      else { if (B.h[i] > S.h[g]) S.h[g] = B.h[i]; if (B.l[i] < S.l[g]) S.l[g] = B.l[i]; S.c[g] = B.c[i]; S.v[g] += B.v[i]; S.i1[g] = i; }
    }
    return S;
  }
  /** What a strategy sees: an array of {t, open, high, low, close, volume}. Large sets are read through a light view. */
  function barsView(S) {
    const n = S.n, mk = i => ({ t: S.t[i], open: S.o[i], high: S.h[i], low: S.l[i], close: S.c[i], volume: S.v[i] });
    if (n <= 400000) { const a = new Array(n); for (let i = 0; i < n; i++) a[i] = mk(i); return a; }
    const isIdx = p => typeof p === "string" && p.length < 10 && /^\d+$/.test(p);
    return new Proxy(new Array(n), {
      get(tg, p, r) { if (isIdx(p)) { const i = +p; return i < n ? mk(i) : undefined; } return Reflect.get(tg, p, r); },
      has(tg, p) { if (isIdx(p)) return +p < n; return Reflect.has(tg, p); },
      set() { return true; },
    });
  }

  /* ------------------------------------------------------------------ */
  /* Strategy parameters: lines like  // @param SL_BUFFER = 2  points    */
  /* ------------------------------------------------------------------ */
  function parseParams(code) {
    const out = [];
    const re = /^\s*\/\/\s*@param\s+([A-Za-z_]\w*)\s*=\s*("[^"]*"|\S+)\s*(.*)$/gm;
    let m;
    while ((m = re.exec(code))) {
      let v = m[2];
      if (/^".*"$/.test(v)) v = v.slice(1, -1);
      else if (v === "true" || v === "false") v = v === "true";
      else if (Number.isFinite(+v)) v = +v;
      out.push({ name: m[1], value: v, desc: m[3].trim() });
    }
    return out;
  }

  /* ------------------------------------------------------------------ */
  /* Normalise what a strategy returns                                   */
  /* ------------------------------------------------------------------ */
  const fin = x => (x == null || x === "" ? undefined : Number.isFinite(+x) ? +x : undefined);
  function sideOf(v) {
    if (typeof v === "string") return /^(long|buy)/i.test(v) ? 1 : /^(short|sell)/i.test(v) ? -1 : 0;
    if (v === true) return 1;
    return +v > 0 ? 1 : +v < 0 ? -1 : 0;
  }
  const ORDER_FIELDS = ["sl", "tp", "slPct", "tpPct", "slPoints", "tpPoints", "qty", "size", "risk"];

  function normalize(out, n) {
    if (out && !Array.isArray(out) && !ArrayBuffer.isView(out) && typeof out === "object") {
      if (Array.isArray(out.trades)) return { mode: "trades", trades: out.trades, orders: [], exits: [] };
      if (Array.isArray(out.target) || ArrayBuffer.isView(out.target)) {
        if (out.target.length !== n) throw new Error(`target has ${out.target.length} values but there are ${n} bars.`);
        const target = Array.from(out.target, (v, i) => { const x = v == null || v === "" ? 0 : +v; if (!Number.isFinite(x)) throw new Error(`target[${i}] is not a number.`); return x; });
        return { mode: "target", target, orders: [], exits: [] };
      }
      if (Array.isArray(out.orders) || Array.isArray(out.exits)) {
        const orders = (out.orders || []).map((o, k) => normOrder(o, k, n));
        const exits = (out.exits || []).map((e, k) => {
          const at = e.at ?? e.index ?? e.from;
          if (!Number.isInteger(at) || at < 0 || at >= n) throw new Error(`Exit ${k + 1}: "at" must be a bar number from 0 to ${n - 1}.`);
          return { at, side: e.side != null ? sideOf(e.side) : 0, tag: e.tag, id: e.id, reason: e.reason || "Strategy exit" };
        });
        return { mode: "orders", orders, exits };
      }
    }
    if (Array.isArray(out) || ArrayBuffer.isView(out)) {
      if (out.length !== n) throw new Error(`The strategy returned ${out.length} values but there are ${n} bars.`);
      const orders = [], exits = [];
      let cur = 0;
      for (let i = 0; i < n; i++) {
        const v = out[i];
        let d, spec = null;
        if (v && typeof v === "object") {
          const raw = v.side ?? v.pos ?? v.signal ?? v.dir;
          if (raw === undefined) throw new Error(`Bar ${i}: the object has no "side". Add side: 1 (long), -1 (short) or 0 (flat).`);
          d = sideOf(raw); spec = v;
        } else d = sideOf(v || 0);
        if (d !== cur) {
          if (i + 1 < n) {
            if (cur !== 0) exits.push({ at: i + 1, side: cur, reason: "Signal" });
            if (d !== 0) {
              const o = { side: d, type: "market", from: i + 1, until: i + 1, tag: spec && spec.tag ? String(spec.tag) : "" };
              if (spec) for (const f of ORDER_FIELDS) { const x = fin(spec[f]); if (x !== undefined) o[f] = x; }
              orders.push(o);
            }
          }
          cur = d;
        }
      }
      return { mode: "orders", orders, exits };
    }
    throw new Error("The strategy must return an array (1 long, -1 short, 0 flat), { orders: [...] }, or { trades: [...] }.");
  }

  function normOrder(o, k, n) {
    const where = `Order ${k + 1}`;
    if (!o || typeof o !== "object") throw new Error(`${where}: each order must be an object.`);
    const side = sideOf(o.side);
    if (!side) throw new Error(`${where}: side must be 1 (long) or -1 (short).`);
    const from = o.from ?? o.index ?? o.at;
    if (!Number.isInteger(from) || from < 0 || from >= n) throw new Error(`${where}: "from" must be a bar number from 0 to ${n - 1}.`);
    const price = fin(o.price);
    let type = String(o.type || (price !== undefined ? "touch" : "market")).toLowerCase();
    if (!["market", "limit", "stop", "touch"].includes(type)) throw new Error(`${where}: type must be market, limit, stop or touch.`);
    if (type !== "market" && price === undefined) throw new Error(`${where}: a ${type} order needs a price.`);
    let until = o.until ?? from;
    if (type === "market") until = from;
    if (!Number.isInteger(until) || until < from) throw new Error(`${where}: "until" must be a bar number not before "from".`);
    until = Math.min(until, n - 1);
    const r = { side, type, from, until, price, group: o.group != null ? String(o.group) : null, tag: o.tag != null ? String(o.tag) : "", id: o.id };
    for (const f of ORDER_FIELDS) { const x = fin(o[f]); if (x !== undefined) r[f] = x; }
    return r;
  }

  /* ------------------------------------------------------------------ */
  /* Trade management config: every field optional                       */
  /* ------------------------------------------------------------------ */
  function defaults(cfg) {
    const c = Object.assign({}, cfg);
    c.capital = fin(c.capital) ?? 100000;
    c.feeIn = fin(c.feeIn) ?? 0;
    c.feeOut = fin(c.feeOut) ?? c.feeIn;
    c.slip = fin(c.slip) ?? 0;
    c.size = Object.assign({ mode: "strategy" }, c.size);
    c.sl = Object.assign({ mode: "strategy" }, c.sl);
    c.tp = Object.assign({ mode: "strategy" }, c.tp);
    c.trail = (c.trail || []).filter(Boolean);
    c.partials = (c.partials || []).filter(p => fin(p.at) !== undefined && fin(p.pct) > 0);
    c.maxBars = fin(c.maxBars);
    c.maxOpen = fin(c.maxOpen);
    c.maxPerSide = fin(c.maxPerSide);
    c.minSlPct = fin(c.minSlPct);
    c.skipHours = Array.isArray(c.skipHours) && c.skipHours.length ? new Set(c.skipHours) : null;
    c.skipDays = Array.isArray(c.skipDays) && c.skipDays.length ? new Set(c.skipDays) : null;
    c.tzShift = fin(c.tzShift) ?? 0; // ms added to UTC before reading hour / weekday
    c.direction = c.direction || "both";
    c.qtyStep = fin(c.qtyStep);
    c.minQty = fin(c.minQty);
    c.tick = fin(c.tick);
    c.qtyRound = c.qtyRound || "down";
    c.funding = fin(c.funding) ?? 0; // % per 8 hours on position value; longs pay, shorts receive
    return c;
  }

  const decimalsOf = x => { const s = String(x); if (/e-/i.test(s)) return +s.split(/e-/i)[1]; const p = s.split(".")[1]; return p ? p.length : 0; };

  /* ------------------------------------------------------------------ */
  /* The simulator                                                        */
  /* ------------------------------------------------------------------ */
  /**
   * base: stored bars (finest data; every fill is checked on these)
   * sb:   strategy bars from resample(base, tf); each has i0..i1
   * norm: normalize(strategyOutput, sb.n)
   * cfg:  trade management (see defaults)
   */
  function run(base, sb, norm, cfgIn) {
    const cfg = defaults(cfgIn);
    if (norm.mode === "trades") return runTradeList(base, sb, norm.trades, cfg);
    if (norm.mode === "target") return runTarget(base, sb, norm.target, cfg);

    const B = asCols(base), n = B.n;
    const slip = cfg.slip / 100, feeIn = cfg.feeIn / 100, feeOut = cfg.feeOut / 100;
    const tickDec = cfg.tick ? decimalsOf(cfg.tick) : null;
    const roundPx = x => (cfg.tick ? +(Math.round(x / cfg.tick) * cfg.tick).toFixed(tickDec) : x);
    const qDec = cfg.qtyStep ? decimalsOf(cfg.qtyStep) : null;
    const roundQty = q => {
      if (!cfg.qtyStep) return q;
      const k = q / cfg.qtyStep;
      const steps = cfg.qtyRound === "nearest" ? Math.round(k + 1e-9) : Math.floor(k + 1e-9);
      return +(steps * cfg.qtyStep).toFixed(qDec);
    };

    // orders in base-bar terms
    const orders = norm.orders.map((o, k) => Object.assign({}, o, { k, f0: sb.i0[o.from], f1: sb.i1[o.until] }))
      .sort((a, b) => a.f0 - b.f0 || a.k - b.k);
    const exitsAt = new Map();
    for (const e of norm.exits) { const j = sb.i0[e.at]; if (!exitsAt.has(j)) exitsAt.set(j, []); exitsAt.get(j).push(e); }

    const fundK = cfg.funding ? cfg.funding / 100 * baseStepMs(B) / 288e5 : 0;
    let cash = cfg.capital, lastEq = cfg.capital, ptr = 0, nextId = 1;
    const b = { t: 0, open: 0, high: 0, low: 0, close: 0 };
    let active = [], open = [];
    const trades = [], eq = new Float64Array(n), inPos = new Uint8Array(n);
    const diag = { skippedMaxOpen: 0, skippedMaxSide: 0, skippedTime: 0, skippedDirection: 0, skippedNoStop: 0, skippedTooSmall: 0, badStop: 0, expired: 0, filled: 0 };

    const toPts = (v, unit, p, refPx) => {
      v = fin(v); if (v === undefined) return null;
      switch (unit) {
        case "R": return p.risk ? v * p.risk : null;
        case "pct": return (refPx ?? p.entry) * v / 100;
        case "money": return p.qty0 ? v / p.qty0 : null;
        default: return v; // points
      }
    };

    function finish(p) {
      const gross = p.exits.reduce((a, x) => a + p.side * x.qty * (x.price - p.entry), 0);
      const fees = p.fees;
      const exitVal = p.exits.reduce((a, x) => a + x.qty * x.price, 0);
      const last = p.exits[p.exits.length - 1];
      trades.push({
        id: p.id, dir: p.side, tag: p.tag, ei: p.ei, xi: last.j, entry: p.entry, exit: exitVal / p.qty0,
        qty: p.qty0, sl: p.initSl, tp: p.tp0, exits: p.exits, pnl: gross - fees, gross, fees,
        ret: (gross - fees) / (p.qty0 * p.entry), r: p.risk ? gross / (p.qty0 * p.risk) : null,
        bars: last.j - p.ei, reason: last.reason, mfe: p.mfe, mae: p.mae,
      });
    }

    function exitPart(p, q, px, j, reason) {
      q = Math.min(q, p.qty);
      if (!(q > 0)) return;
      const fee = q * px * feeOut;
      cash += p.side * q * (px - p.entry) - fee;
      p.fees += fee;
      p.qty = +(p.qty - q).toFixed(12);
      p.exits.push({ j, price: px, qty: q, reason });
      if (p.qty <= 1e-12 || (cfg.minQty && p.qty < cfg.minQty - 1e-12 && p.qty > 0 && reason !== "End of data")) {
        if (p.qty > 1e-12) { const r = p.qty; p.qty = 0; const f2 = r * px * feeOut; cash += p.side * r * (px - p.entry) - f2; p.fees += f2; p.exits.push({ j, price: px, qty: r, reason }); }
        p.closed = true; finish(p);
      }
    }

    const slReason = p => (p.sl === p.initSl ? "Stop loss" : p.side * (p.sl - p.entry) > 0 ? "Trailing SL (profit)" : "Trailing SL");

    function updateTrail(p) {
      if (!cfg.trail.length) return;
      const s = p.side, move = s * (p.ext - p.entry);
      let best = p.sl;
      const consider = c => { if (c == null || !Number.isFinite(c)) return; c = roundPx(c); if (best == null || s * (c - best) > 0) best = c; };
      for (const r of cfg.trail) {
        if (r.type === "be") {
          const at = toPts(r.at, r.atUnit || "R", p); if (at == null || move < at) continue;
          const off = toPts(r.offset || 0, r.offsetUnit || "R", p) || 0;
          consider(p.entry + s * off);
        } else if (r.type === "step") {
          const every = toPts(r.every, r.unit || "R", p); if (!every || every <= 0) continue;
          const k = Math.floor(move / every);
          if (k >= (fin(r.start) ?? 1)) consider(p.entry + s * (k - 1) * every);
        } else if (r.type === "dist") {
          const after = toPts(r.after || 0, r.afterUnit || "R", p);
          if (after == null || move < after) continue;
          const d = toPts(r.dist, r.unit || "points", p, p.ext); if (!d || d <= 0) continue;
          consider(p.ext - s * d);
        }
      }
      p.sl = best;
    }

    // one base bar for one open position; full = position existed at the bar's open
    function manage(p, b, j, full) {
      const s = p.side;
      if (p.sl != null) {
        if (full && (s > 0 ? b.open <= p.sl : b.open >= p.sl)) { exitPart(p, p.qty, b.open * (1 - s * slip), j, slReason(p)); return; }
        if (s > 0 ? b.low <= p.sl : b.high >= p.sl) { exitPart(p, p.qty, p.sl * (1 - s * slip), j, slReason(p)); return; }
      }
      if (!full) return; // entry inside the bar: only the stop is checked, order of moves is unknown
      // excursion stats
      const fav = s > 0 ? b.high : b.low, adv = s > 0 ? b.low : b.high;
      p.mfe = Math.max(p.mfe, s * (fav - p.entry)); p.mae = Math.min(p.mae, s * (adv - p.entry));
      // targets: partial steps then final take profit
      for (const t of p.targets) {
        if (t.done || p.closed) continue;
        const L = t.price;
        if (s > 0 ? b.high >= L : b.low <= L) {
          const px = (s > 0 ? b.open >= L : b.open <= L) ? b.open : L;
          t.done = true;
          if (t.final) { exitPart(p, p.qty, px, j, "Take profit"); break; }
          let q = roundQty(p.qty0 * t.pct / 100);
          if (!(q > 0)) continue;
          exitPart(p, Math.min(q, p.qty), px, j, `Partial ${t.n}`);
          if (!p.closed && t.moveSl && t.moveSl !== "none") {
            const lvl = t.moveSl === "be" ? p.entry : t.prev;
            if (p.sl == null || s * (lvl - p.sl) > 0) p.sl = lvl;
          }
        }
      }
      if (p.closed) return;
      if (cfg.maxBars && j - p.ei >= cfg.maxBars) { exitPart(p, p.qty, b.close * (1 - s * slip), j, "Time exit"); return; }
      p.ext = s > 0 ? Math.max(p.ext, b.high) : Math.min(p.ext, b.low);
      updateTrail(p);
    }

    function openPos(o, px, j) {
      if ((cfg.direction === "long" && o.side < 0) || (cfg.direction === "short" && o.side > 0)) { diag.skippedDirection++; return null; }
      if (cfg.maxOpen && open.length >= cfg.maxOpen) { diag.skippedMaxOpen++; return null; }
      if (cfg.maxPerSide && open.filter(p => !p.closed && p.side === o.side).length >= cfg.maxPerSide) { diag.skippedMaxSide++; return null; }
      if (cfg.skipHours || cfg.skipDays) { const d = new Date(base.t[j] + cfg.tzShift); if ((cfg.skipHours && cfg.skipHours.has(d.getUTCHours())) || (cfg.skipDays && cfg.skipDays.has(d.getUTCDay()))) { diag.skippedTime++; return null; } }
      const s = o.side;
      let sl = null;
      const sm = cfg.sl.mode, sv = fin(cfg.sl.value);
      if (sm === "pct" && sv) sl = px * (1 - s * sv / 100);
      else if (sm === "points" && sv) sl = px - s * sv;
      else if (sm === "strategy") sl = o.sl ?? (o.slPct != null ? px * (1 - s * o.slPct / 100) : o.slPoints != null ? px - s * o.slPoints : null);
      if (sl != null && !Number.isFinite(sl)) sl = null;
      if (sl != null && cfg.minSlPct && Math.abs(px - sl) < px * cfg.minSlPct / 100) sl = px * (1 - s * cfg.minSlPct / 100);
      const risk = sl != null ? Math.abs(px - sl) : null;
      const eqNow = lastEq;
      let qty;
      const zm = cfg.size.mode, zv = fin(cfg.size.value);
      if (zm === "pct" && zv) qty = eqNow * zv / 100 / px;
      else if (zm === "riskAmt" && zv) { if (!risk) { diag.skippedNoStop++; return null; } qty = zv / risk; }
      else if (zm === "riskPct" && zv) { if (!risk) { diag.skippedNoStop++; return null; } qty = eqNow * zv / 100 / risk; }
      else if (zm === "qty" && zv) qty = zv;
      else {
        if (o.qty != null) qty = o.qty;
        else if (o.risk != null && risk) qty = eqNow * o.risk / 100 / risk;
        else if (o.size != null) qty = eqNow * o.size / 100 / px;
        else qty = eqNow / px;
      }
      qty = roundQty(qty);
      if (!(qty > 0) || (cfg.minQty && qty < cfg.minQty)) { diag.skippedTooSmall++; return null; }
      let tp = null;
      const tm = cfg.tp.mode, tv = fin(cfg.tp.value);
      if (tm === "pct" && tv) tp = px * (1 + s * tv / 100);
      else if (tm === "points" && tv) tp = px + s * tv;
      else if (tm === "R" && tv) tp = risk ? px + s * tv * risk : null;
      else if (tm === "strategy") tp = o.tp ?? (o.tpPct != null ? px * (1 + s * o.tpPct / 100) : o.tpPoints != null ? px + s * o.tpPoints : null);
      const fee = qty * px * feeIn;
      cash -= fee;
      const p = { id: nextId++, side: s, tag: o.tag || "", entry: px, ei: j, qty0: qty, qty, sl, initSl: sl, risk, tp0: tp, fees: fee, exits: [], ext: px, mfe: 0, mae: 0, closed: false, targets: [] };
      // partial steps (sorted by distance) and final target
      const steps = [];
      cfg.partials.forEach((ps, k) => { const d = toPts(ps.at, ps.unit || "R", p); if (d != null && d > 0) steps.push({ d, pct: +ps.pct, moveSl: ps.moveSl || "none", n: k + 1 }); });
      steps.sort((a, b) => a.d - b.d);
      let prev = px;
      for (const st of steps) { const price = px + s * st.d; p.targets.push({ price, pct: st.pct, moveSl: st.moveSl, prev, n: st.n }); prev = price; }
      if (tp != null) p.targets.push({ price: tp, final: true });
      p.targets.sort((a, b) => s * (a.price - b.price));
      if (sl != null && (s > 0 ? sl >= px : sl <= px)) diag.badStop++;
      open.push(p);
      diag.filled++;
      return p;
    }

    function fillAt(o, b, j) {
      const s = o.side, P = o.price;
      if (o.type === "market") return j === o.f0 ? { px: b.open * (1 + s * slip), atOpen: true } : null;
      if (o.type === "limit") {
        if (s > 0 ? b.open <= P : b.open >= P) return { px: b.open, atOpen: true };
        if (s > 0 ? b.low <= P : b.high >= P) return { px: P };
        return null;
      }
      if (o.type === "stop") {
        if (s > 0 ? b.open >= P : b.open <= P) return { px: b.open * (1 + s * slip), atOpen: true };
        if (s > 0 ? b.high >= P : b.low <= P) return { px: P * (1 + s * slip) };
        return null;
      }
      // touch: filled exactly at the level when the candle's range includes it
      if (b.low <= P && P <= b.high) return { px: P, atOpen: b.open === P };
      return null;
    }

    for (let j = 0; j < n; j++) {
      b.t = B.t[j]; b.open = B.o[j]; b.high = B.h[j]; b.low = B.l[j]; b.close = B.c[j];
      // 1. strategy exits at this candle's open
      const ex = exitsAt.get(j);
      if (ex) for (const e of ex) for (const p of open) {
        if (p.closed) continue;
        if (e.side && p.side !== e.side) continue;
        if (e.tag != null && e.tag !== "" && p.tag !== String(e.tag)) continue;
        exitPart(p, p.qty, b.open * (1 - p.side * slip), j, e.reason);
      }
      open = open.filter(p => !p.closed);
      // 2. positions that were open before this candle
      for (const p of open) manage(p, b, j, true);
      open = open.filter(p => !p.closed);
      // 3. pending orders
      while (ptr < orders.length && orders[ptr].f0 <= j) active.push(orders[ptr++]);
      if (active.length) {
        const fills = [];
        for (const o of active) { const f = fillAt(o, b, j); if (f) fills.push({ o, f }); }
        if (fills.length) {
          fills.sort((a, c) => Math.abs(a.f.px - b.open) - Math.abs(c.f.px - b.open) || a.o.k - c.o.k);
          const usedGroups = new Set(), done = new Set();
          for (const { o, f } of fills) {
            if (o.group && usedGroups.has(o.group)) continue;
            const p = openPos(o, f.px, j);
            done.add(o);
            if (o.group) usedGroups.add(o.group);
            if (p) manage(p, b, j, !!f.atOpen);
          }
          active = active.filter(o => !done.has(o) && !(o.group && usedGroups.has(o.group)));
          open = open.filter(p => !p.closed);
        }
        const before = active.length;
        active = active.filter(o => o.f1 > j);
        diag.expired += before - active.length;
      }
      // 4. funding, then equity at close
      if (fundK && open.length) for (const p of open) { const f = p.side * p.qty * b.close * fundK; cash -= f; p.fees += f; }
      let u = 0;
      for (const p of open) u += p.side * p.qty * (b.close - p.entry);
      if (open.length) inPos[j] = 1;
      eq[j] = cash + u;
      lastEq = eq[j];
    }
    for (const p of open) exitPart(p, p.qty, B.c[n - 1], n - 1, "End of data");
    eq[n - 1] = cash;
    trades.sort((a, b) => a.ei - b.ei || a.id - b.id);
    return { eq, trades, inPos, diag, cfg };
  }

  /* Target exposure: strategy gives the wanted position as a share of equity on every candle
     (1 = 100% long, 0.5 = 50% long, 0 = flat, -0.25 = 25% short). A change at candle i is traded at
     the open of candle i+1, buying or selling only the difference. */
  function runTarget(base, sb, target, cfg) {
    const B = asCols(base), n = B.n, slip = cfg.slip / 100, feeIn = cfg.feeIn / 100, feeOut = cfg.feeOut / 100;
    const fundK = cfg.funding ? cfg.funding / 100 * baseStepMs(B) / 288e5 : 0;
    const qDec = cfg.qtyStep ? decimalsOf(cfg.qtyStep) : null;
    const roundQty = q => { if (!cfg.qtyStep) return q; const k = Math.abs(q) / cfg.qtyStep; const s = cfg.qtyRound === "nearest" ? Math.round(k + 1e-9) : Math.floor(k + 1e-9); return Math.sign(q) * +(s * cfg.qtyStep).toFixed(qDec); };
    const at = new Map();
    for (let i = 0; i < sb.n; i++) {
      const prev = i ? target[i - 1] : 0;
      if (target[i] !== prev && i + 1 < sb.n) at.set(sb.i0[i + 1], target[i]);
    }
    let cash = cfg.capital, qty = 0, avg = 0, cur = null, nextId = 1, orders = 0;
    const trades = [], eq = new Float64Array(n), inPos = new Uint8Array(n);
    const diag = { orders: 0, target: true };
    const finish = j => {
      const exitVal = cur.exits.reduce((a, x) => a + x.qty * x.price, 0), exitQty = cur.exits.reduce((a, x) => a + x.qty, 0);
      const last = cur.exits[cur.exits.length - 1];
      trades.push({ id: cur.id, dir: cur.dir, tag: cur.adds > 1 ? `${cur.adds} buys` : "", ei: cur.ei, xi: last.j, entry: cur.costQty ? cur.cost / cur.costQty : avg, exit: exitQty ? exitVal / exitQty : 0,
        qty: cur.maxQty, sl: null, tp: null, exits: cur.exits, pnl: cur.gross - cur.fees, gross: cur.gross, fees: cur.fees,
        ret: (cur.gross - cur.fees) / (cur.maxQty * (cur.cost / cur.costQty)), r: null, bars: last.j - cur.ei, reason: last.reason, mfe: 0, mae: 0 });
      cur = null;
    };
    const reduce = (q, px, j, reason) => { // q > 0, closes q of the open side
      const s = Math.sign(qty), g = s * q * (px - avg), fee = q * px * feeOut;
      cash += g - fee; cur.gross += g; cur.fees += fee; cur.exits.push({ j, price: px, qty: q, reason });
      qty = +(qty - s * q).toFixed(12); if (Math.abs(qty) < 1e-12) { qty = 0; finish(j); }
    };
    const add = (q, s, px, j) => { // q > 0 in direction s
      const fee = q * px * feeIn; cash -= fee;
      if (!cur) cur = { id: nextId++, dir: s, ei: j, exits: [], gross: 0, fees: 0, maxQty: 0, cost: 0, costQty: 0, adds: 0 };
      cur.fees += fee; cur.adds++; cur.cost += q * px; cur.costQty += q;
      avg = (avg * Math.abs(qty) + px * q) / (Math.abs(qty) + q); qty = +(qty + s * q).toFixed(12);
      cur.maxQty = Math.max(cur.maxQty, Math.abs(qty));
    };
    const b = { open: 0, close: 0 };
    for (let j = 0; j < n; j++) {
      b.open = B.o[j]; b.close = B.c[j];
      if (at.has(j)) {
        const w = at.get(j), eqOpen = cash + qty * (b.open - avg);
        let want = roundQty(w * (cfg.compound === false ? cfg.capital : Math.max(eqOpen, 0)) / b.open);
        if (cfg.direction === "long" && want < 0) want = 0;
        if (cfg.direction === "short" && want > 0) want = 0;
        const diff = +(want - qty).toFixed(12);
        if (diff !== 0) {
          orders++;
          const px = b.open * (1 + Math.sign(diff) * slip);
          if (qty !== 0 && Math.sign(diff) !== Math.sign(qty)) {
            const red = Math.min(Math.abs(diff), Math.abs(qty));
            reduce(red, px, j, red === Math.abs(qty) ? (Math.abs(diff) > red ? "Flip" : "Close") : "Reduce");
            const rest = Math.abs(diff) - red;
            if (rest > 1e-12) add(rest, Math.sign(diff), px, j);
          } else add(Math.abs(diff), Math.sign(diff), px, j);
        }
      }
      if (fundK && qty !== 0) { const f = qty * b.close * fundK; cash -= f; if (cur) cur.fees += f; }
      if (qty !== 0) inPos[j] = 1;
      eq[j] = cash + qty * (b.close - avg);
    }
    if (qty !== 0) reduce(Math.abs(qty), B.c[n - 1], n - 1, "End of data");
    eq[n - 1] = cash;
    diag.orders = orders;
    return { eq, trades, inPos, diag, cfg };
  }

  /* Strategy that simulates its own trades: only fees and slippage are added */
  function runTradeList(base, sb, list, cfg) {
    const B = asCols(base), n = B.n, slip = cfg.slip / 100, feeIn = cfg.feeIn / 100, feeOut = cfg.feeOut / 100;
    const cashD = new Float64Array(n), trades = [];
    list.forEach((t, k) => {
      const w = `Trade ${k + 1}`;
      const side = sideOf(t.side);
      if (!side) throw new Error(`${w}: side must be 1 or -1.`);
      if (!Number.isInteger(t.entryIndex) || t.entryIndex < 0 || t.entryIndex >= sb.n) throw new Error(`${w}: entryIndex must be a bar number from 0 to ${sb.n - 1}.`);
      if (!(+t.entryPrice > 0) || !(+t.qty > 0)) throw new Error(`${w}: entryPrice and qty are required.`);
      const ei = sb.i0[t.entryIndex];
      let xi, xp, reason;
      if (t.exitIndex == null) { xi = n - 1; xp = B.c[n - 1]; reason = t.reason || "End of data"; }
      else { xi = Math.max(ei, sb.i1[t.exitIndex]); xp = +t.exitPrice; reason = t.reason || "Exit"; }
      const ef = +t.entryPrice * (1 + side * slip), xf = xp * (1 - side * slip), q = +t.qty;
      const ec = q * ef * feeIn, xc = q * xf * feeOut, gross = side * q * (xf - ef);
      cashD[ei] -= ec; cashD[xi] += gross - xc;
      trades.push({ id: k + 1, dir: side, tag: t.tag || "", ei, xi, entry: ef, exit: xf, qty: q, sl: fin(t.sl) ?? null, tp: fin(t.tp) ?? null, exits: [{ j: xi, price: xf, qty: q, reason }], pnl: gross - ec - xc, gross, fees: ec + xc, ret: (gross - ec - xc) / (q * ef), r: null, bars: xi - ei, reason, mfe: 0, mae: 0 });
    });
    trades.sort((a, b) => a.ei - b.ei || a.xi - b.xi);
    const eq = new Float64Array(n), inPos = new Uint8Array(n);
    let cash = cfg.capital, k = 0, act = [];
    for (let i = 0; i < n; i++) {
      while (k < trades.length && trades[k].ei === i) act.push(trades[k++]);
      cash += cashD[i];
      let u = 0;
      if (act.length) { inPos[i] = 1; const c = B.c[i]; act = act.filter(t => { if (t.xi > i) { u += t.dir * t.qty * (c - t.entry); return true; } return false; }); }
      eq[i] = cash + u;
    }
    return { eq, trades, inPos, diag: { selfManaged: true }, cfg };
  }

  /* ------------------------------------------------------------------ */
  /* Metrics                                                              */
  /* ------------------------------------------------------------------ */
  function metrics(bars, r, capital) {
    const B = asCols(bars), { eq, trades, inPos } = r, n = B.n, cap = capital;
    const years = Math.max((B.t[n - 1] - B.t[0]) / (365.25 * 864e5), 1 / 365);
    const ppy = (n - 1) / years;
    let mean = 0, m2 = 0, dn = 0, cnt = 0;
    for (let i = 1; i < n; i++) { const x = eq[i - 1] > 0 ? eq[i] / eq[i - 1] - 1 : 0; cnt++; const d = x - mean; mean += d / cnt; m2 += d * (x - mean); dn += Math.min(x, 0) ** 2; }
    const sd = cnt ? Math.sqrt(m2 / cnt) : 0, dsd = cnt ? Math.sqrt(dn / cnt) : 0;
    let peak = -Infinity, mdd = 0, mddAbs = 0, longest = 0, cur = 0;
    const dd = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      if (eq[i] > peak) { peak = eq[i]; cur = 0; } else cur++;
      longest = Math.max(longest, cur);
      dd[i] = peak > 0 ? eq[i] / peak - 1 : 0;
      if (dd[i] < mdd) mdd = dd[i];
      if (eq[i] - peak < mddAbs) mddAbs = eq[i] - peak;
    }
    const end = eq[n - 1], net = end - cap, tot = end / cap - 1, cagr = end > 0 ? Math.pow(end / cap, 1 / years) - 1 : -1;
    const bh = new Float64Array(n); for (let i = 0; i < n; i++) bh[i] = cap * B.c[i] / B.c[0];
    const bhTot = B.c[n - 1] / B.c[0] - 1;
    let bpk = -Infinity, bmdd = 0; for (const v of bh) { bpk = Math.max(bpk, v); bmdd = Math.min(bmdd, v / bpk - 1); }
    let gw = 0, gl = 0, nw = 0, rw = 0, rl = 0, mcl = 0, c = 0, fees = 0, best = -Infinity, worst = Infinity, sumBars = 0, rs = 0, rn = 0;
    for (const t of trades) {
      fees += t.fees || 0; sumBars += t.bars;
      if (t.pnl > 0) { gw += t.pnl; nw++; rw += t.ret; c = 0; } else { gl -= t.pnl; rl += t.ret; c++; mcl = Math.max(mcl, c); }
      best = Math.max(best, t.ret); worst = Math.min(worst, t.ret);
      if (t.r != null) { rs += t.r; rn++; }
    }
    const N = trades.length;
    let ex = 0; for (let i = 0; i < n; i++) ex += inPos[i];
    return {
      eq, dd, bh, net, tot, cagr, mdd, mddAbs, bhTot, bhCagr: Math.pow(Math.max(1 + bhTot, 1e-9), 1 / years) - 1, bmdd,
      sharpe: sd > 0 ? mean / sd * Math.sqrt(ppy) : 0, sortino: dsd > 0 ? mean / dsd * Math.sqrt(ppy) : 0, calmar: mdd < 0 ? cagr / -mdd : 0,
      vol: sd * Math.sqrt(ppy), n: N, winRate: N ? nw / N : 0, pf: gl > 0 ? gw / gl : gw > 0 ? Infinity : 0,
      avgWin: nw ? rw / nw : 0, avgLoss: N - nw ? rl / (N - nw) : 0, expect: N ? (gw - gl) / N : 0,
      best: N ? best : 0, worst: N ? worst : 0, avgBars: N ? sumBars / N : 0, avgR: rn ? rs / rn : null,
      mcl, exposure: ex / n, longest, years, end, fees,
    };
  }

  return { ta, resample, barsView, asCols, baseStepMs, parseParams, normalize, run, metrics, sideOf };
});
