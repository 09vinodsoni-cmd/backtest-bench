/* Backtest Bench data: CSV / Binance / ZIP import, merging, compact storage format.
   Browser: window.BBData (needs window.fflate). Node: require (pass fflate in). */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./vendor/fflate.min.js"));
  else root.BBData = factory(root.fflate);
})(typeof self !== "undefined" ? self : this, function (fflate) {
  "use strict";

  const MON = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
  const yr = y => { y = +y; return y < 100 ? 2000 + y : y; };

  function parseDate(s) {
    s = String(s).trim(); if (!s) return null;
    if (/^\d{10}(\.\d+)?$/.test(s)) return Math.round(+s * 1000);
    if (/^\d{13}$/.test(s)) return +s;
    if (/^\d{16}$/.test(s)) return Math.floor(+s / 1000);
    let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
    if (m) return Date.UTC(+m[1], m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
    m = s.match(/^(\d{1,2})[-/ ]([A-Za-z]{3})[A-Za-z]*[-/ ,]+(\d{2,4})(?:[T ,]+(\d{1,2}):(\d{2}))?/);
    if (m && MON[m[2].toLowerCase()] !== undefined) return Date.UTC(yr(m[3]), MON[m[2].toLowerCase()], +m[1], +(m[4] || 0), +(m[5] || 0));
    m = s.match(/^([A-Za-z]{3})[A-Za-z]* (\d{1,2}),? (\d{4})/);
    if (m && MON[m[1].toLowerCase()] !== undefined) return Date.UTC(+m[3], MON[m[1].toLowerCase()], +m[2]);
    m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
    if (m) return { amb: [+m[1], +m[2], yr(m[3]), +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)] };
    const p = Date.parse(s); return isNaN(p) ? null : p;
  }
  function splitLine(line, d) {
    const out = []; let cur = "", q = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (q) { if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
      else if (c === '"') q = true; else if (c === d) { out.push(cur); cur = ""; } else cur += c;
    }
    out.push(cur); return out.map(x => x.trim());
  }
  const num = s => (s == null ? NaN : parseFloat(String(s).replace(/[,\s₹$€£]/g, "")));

  /** Parse one CSV text into rows {t, open, high, low, close, volume}. */
  function parseText(text, name) {
    const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter(l => l.trim());
    if (!lines.length) return [];
    const first = lines[0].split(",");
    // Binance kline export without a header: open_time, open, high, low, close, volume, ...
    if (/^\d{10,16}$/.test(first[0].trim()) && first.length >= 6) {
      const out = [];
      for (const l of lines) {
        const p = l.split(",");
        if (!/^\d{10,16}$/.test(p[0].trim())) continue;
        let t = +p[0]; if (t > 1e14) t = Math.floor(t / 1000); else if (t < 1e11) t *= 1000;
        out.push({ t, open: +p[1], high: +p[2], low: +p[3], close: +p[4], volume: +p[5] || 0 });
      }
      return out;
    }
    const h0 = lines[0];
    const d = [",", ";", "\t"].sort((a, b) => h0.split(b).length - h0.split(a).length)[0];
    const H = splitLine(h0, d).map(x => x.toLowerCase().replace(/[^a-z ]/g, "").trim());
    const find = (...res) => { for (const re of res) { const i = H.findIndex(h => re.test(h)); if (i >= 0) return i; } return -1; };
    const iD = find(/^date$/, /^datetime$/, /^time$/, /^timestamp$/, /^opentime$/, /date/, /time/);
    const iC = find(/^close$/, /^close price$/, /^price$/, /^ltp$/, /^last$/, /^(?!adj).*close/, /close/);
    if (iD < 0) throw new Error(`${name}: no date column found. Name one of the header columns Date, Time or Timestamp.`);
    if (iC < 0) throw new Error(`${name}: no close column found. Name one of the header columns Close, Close Price or Price.`);
    const iO = find(/^open$/, /^open price$/, /^(?!.*time).*open/), iH = find(/^high$/, /^high price$/, /high/), iL = find(/^low$/, /^low price$/, /low/);
    const iV = find(/^volume$/, /^vol$/, /^(?!quote).*vol/, /^total traded quantity$/, /quantity/);
    const raw = [];
    for (let k = 1; k < lines.length; k++) {
      const c = splitLine(lines[k], d); const close = num(c[iC]); if (!Number.isFinite(close)) continue;
      const t = parseDate(c[iD]); if (t == null) continue;
      const o = num(c[iO]), hi = num(c[iH]), lo = num(c[iL]), v = num(c[iV]);
      raw.push({ t, open: Number.isFinite(o) ? o : close, high: Number.isFinite(hi) ? hi : close, low: Number.isFinite(lo) ? lo : close, close, volume: Number.isFinite(v) ? v : 0 });
    }
    const amb = raw.filter(r => typeof r.t === "object");
    if (amb.length) {
      const dayFirst = amb.some(r => r.t.amb[0] > 12) || !amb.some(r => r.t.amb[1] > 12);
      for (const r of amb) { const [a, b, y, h, mi, se] = r.t.amb; r.t = dayFirst ? Date.UTC(y, b - 1, a, h, mi, se) : Date.UTC(y, a - 1, b, h, mi, se); }
    }
    return raw.filter(r => Number.isFinite(r.t));
  }

  /** files: [{name, bytes: Uint8Array}] -> {rows, report}. ZIPs (also nested) are opened. */
  function parseFiles(files) {
    const report = { files: 0, csv: 0, rows: 0, errors: [] };
    const rows = [];
    const dec = new TextDecoder();
    const handle = (name, bytes) => {
      if (/\.zip$/i.test(name)) {
        let z; try { z = fflate.unzipSync(bytes); } catch (e) { report.errors.push(`${name}: not a readable ZIP file.`); return; }
        for (const [n, b] of Object.entries(z)) if (!n.endsWith("/")) handle(n, b);
        return;
      }
      if (!/\.(csv|txt)$/i.test(name)) return;
      report.csv++;
      try { const r = parseText(dec.decode(bytes), name); for (const x of r) rows.push(x); }
      catch (e) { report.errors.push(e.message); }
    };
    for (const f of files) { report.files++; handle(f.name, f.bytes); }
    report.rows = rows.length;
    return { rows, report };
  }

  /** Sort, drop duplicate times (later wins), fix high/low. */
  function clean(rows) {
    rows.sort((a, b) => a.t - b.t);
    const out = [];
    let dups = 0;
    for (const r of rows) {
      if (!(r.close > 0)) continue;
      r.high = Math.max(r.high, r.open, r.close); r.low = Math.min(r.low, r.open, r.close);
      if (out.length && out[out.length - 1].t === r.t) { out[out.length - 1] = r; dups++; } else out.push(r);
    }
    return { bars: out, dups };
  }

  /** Merge new rows into existing bars. Existing rows win only where new data has no row. */
  function merge(existing, incoming) {
    const before = existing.length;
    const map = new Map(existing.map(b => [b.t, b]));
    let replaced = 0;
    for (const r of incoming) { if (map.has(r.t)) replaced++; map.set(r.t, r); }
    const { bars } = clean([...map.values()]);
    return { bars, added: bars.length - before, replaced };
  }

  function stepMs(bars) {
    const d = [];
    if (bars && bars.t && bars.n != null) { for (let i = 1; i < Math.min(bars.n, 500); i++) d.push(bars.t[i] - bars.t[i - 1]); }
    else for (let i = 1; i < Math.min(bars.length, 500); i++) d.push(bars[i].t - bars[i - 1].t);
    d.sort((a, b) => a - b);
    return d.length ? d[Math.floor(d.length / 2)] : 0;
  }

  /** Missing-candle report for round-the-clock markets; null when the market has sessions. */
  function gaps(bars) {
    const step = stepMs(bars); if (!step || step >= 864e5) return null;
    const list = [];
    for (let i = 1; i < bars.length; i++) { const d = bars[i].t - bars[i - 1].t; if (d > step) list.push({ from: bars[i - 1].t, to: bars[i].t, missing: Math.round(d / step) - 1 }); }
    const days = (bars[bars.length - 1].t - bars[0].t) / 864e5;
    if (list.length > days * 0.3) return null; // daily session breaks: not a 24/7 market
    return { count: list.length, missing: list.reduce((a, g) => a + g.missing, 0), largest: list.sort((a, b) => b.missing - a.missing).slice(0, 5) };
  }

  const tfLabel = ms => { const m = Math.round(ms / 60000); if (!m) return "?"; if (m % 1440 === 0) return m / 1440 + "D"; if (m % 60 === 0) return m / 60 + "h"; return m + "m"; };

  /* Compact storage: gzip of "t(s delta),o,h,l,c,v" lines */
  const fmt = x => (Number.isInteger(x) ? String(x) : String(+x.toPrecision(10)));
  function encode(bars) {
    const parts = ["BB1"];
    let prev = 0;
    for (const b of bars) { const s = Math.round(b.t / 1000); parts.push((s - prev) + "," + fmt(b.open) + "," + fmt(b.high) + "," + fmt(b.low) + "," + fmt(b.close) + "," + fmt(b.volume)); prev = s; }
    return fflate.gzipSync(fflate.strToU8(parts.join("\n")), { level: 6 });
  }
  function decode(u8) {
    const text = fflate.strFromU8(fflate.gunzipSync(u8));
    const lines = text.split("\n");
    if (lines[0] !== "BB1") throw new Error("Unknown data format.");
    const out = new Array(lines.length - 1);
    let s = 0;
    for (let i = 1; i < lines.length; i++) {
      const p = lines[i].split(",");
      s += +p[0];
      out[i - 1] = { t: s * 1000, open: +p[1], high: +p[2], low: +p[3], close: +p[4], volume: +p[5] };
    }
    return out;
  }

  /* ------------------------------------------------------------------ */
  /* Columns: candles as typed arrays (about 5x less memory than objects) */
  /* ------------------------------------------------------------------ */
  function emptyCols(n) { return { n, t: new Float64Array(n), o: new Float64Array(n), h: new Float64Array(n), l: new Float64Array(n), c: new Float64Array(n), v: new Float64Array(n) }; }
  function toCols(rows) { const B = emptyCols(rows.length); rows.forEach((r, i) => { B.t[i] = r.t; B.o[i] = r.open; B.h[i] = r.high; B.l[i] = r.low; B.c[i] = r.close; B.v[i] = r.volume; }); return B; }
  function sliceCols(B, a, b) { return { n: b - a, t: B.t.subarray(a, b), o: B.o.subarray(a, b), h: B.h.subarray(a, b), l: B.l.subarray(a, b), c: B.c.subarray(a, b), v: B.v.subarray(a, b) }; }
  function concatCols(list) {
    if (list.length === 1) return list[0];
    const n = list.reduce((a, x) => a + x.n, 0), B = emptyCols(n);
    let k = 0;
    for (const x of list) { for (const f of ["t", "o", "h", "l", "c", "v"]) B[f].set(x[f], k); k += x.n; }
    return B;
  }
  const row = (B, j) => ({ t: B.t[j], open: B.o[j], high: B.h[j], low: B.l[j], close: B.c[j], volume: B.v[j] });
  /** first index with t >= x */
  function lowerBound(T, x) { let lo = 0, hi = T.length; while (lo < hi) { const m = (lo + hi) >> 1; if (T[m] < x) lo = m + 1; else hi = m; } return lo; }
  function decodeCols(u8) {
    const text = fflate.strFromU8(fflate.gunzipSync(u8));
    if (!text.startsWith("BB1")) throw new Error("Unknown data format.");
    let n = 0; for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) n++;
    const B = emptyCols(n);
    let pos = text.indexOf("\n") + 1, s = 0, j = 0;
    while (pos > 0 && pos < text.length && j < n) {
      let end = text.indexOf("\n", pos); if (end < 0) end = text.length;
      const p = text.slice(pos, end).split(",");
      s += +p[0]; B.t[j] = s * 1000; B.o[j] = +p[1]; B.h[j] = +p[2]; B.l[j] = +p[3]; B.c[j] = +p[4]; B.v[j] = +p[5];
      j++; pos = end + 1;
    }
    return j === n ? B : sliceCols(B, 0, j);
  }

  /* months: data is kept as one compressed file per calendar month (UTC of the stored time) */
  const monthKey = t => { const d = new Date(t); return d.getUTCFullYear() + "-" + String(d.getUTCMonth() + 1).padStart(2, "0"); };
  const monthStart = k => Date.UTC(+k.slice(0, 4), +k.slice(5, 7) - 1, 1);
  const monthEnd = k => { const y = +k.slice(0, 4), m = +k.slice(5, 7); return Date.UTC(m === 12 ? y + 1 : y, m === 12 ? 0 : m, 1) - 1; };
  function splitByMonth(rows) {
    const out = new Map();
    for (const r of rows) { const k = monthKey(r.t); let a = out.get(k); if (!a) out.set(k, (a = [])); a.push(r); }
    return out;
  }

  return { parseText, parseFiles, clean, merge, gaps, stepMs, tfLabel, encode, decode, parseDate,
    emptyCols, toCols, sliceCols, concatCols, row, lowerBound, decodeCols, monthKey, monthStart, monthEnd, splitByMonth };
});
