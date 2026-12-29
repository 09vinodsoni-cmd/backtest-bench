/* Backtest Bench app: screens and wiring. Engine, data and storage live in engine.js, data.js, store.js. */
(() => {
  "use strict";
  const E = window.BBEngine, D = window.BBData, S = window.BBStore;
  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const pad = n => String(n).padStart(2, "0");
  const num = id => { const v = $("#" + id).value.trim(); return v === "" ? undefined : +v; };
  const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

  const state = { datasets: [], strategies: [], presets: [], res: null, hover: -1, editing: null, pending: null, appendTo: null, prefTz: 0 };

  /* ------------------------------------------------------------------ */
  /* formatting                                                          */
  /* ------------------------------------------------------------------ */
  let curSym = "$";
  const money = v => (v < 0 ? "-" : "") + curSym + Math.abs(v).toLocaleString("en-IN", { maximumFractionDigits: Math.abs(v) < 100 ? 2 : 0 });
  const px = v => (v == null || !Number.isFinite(v) ? "—" : v.toLocaleString("en-IN", { maximumFractionDigits: Math.abs(v) < 10 ? 5 : 2, minimumFractionDigits: 2 }));
  const qtyFmt = q => q.toLocaleString("en-IN", { maximumSignificantDigits: 6 });
  const pct = (v, d = 2) => (Number.isFinite(v) ? (v > 0 ? "+" : "") + (v * 100).toFixed(d) + "%" : "—");
  const pctAbs = (v, d = 1) => (v * 100).toFixed(d) + "%";
  const cls = v => (v > 0 ? "pos" : v < 0 ? "neg" : "");
  const short = v => { const a = Math.abs(v); return a >= 1e7 ? (v / 1e7).toFixed(2) + "Cr" : a >= 1e5 ? (v / 1e5).toFixed(2) + "L" : a >= 1e3 ? (v / 1e3).toFixed(1) + "k" : a >= 10 ? v.toFixed(0) : v.toFixed(2); };
  let shiftMs = 0, intraday = true;
  const fmtDate = t => { const d = new Date(t + shiftMs); let s = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; if (intraday) s += ` ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`; return s; };
  const isoDay = t => new Date(t).toISOString().slice(0, 10);
  const bytes = n => (n > 1048576 ? (n / 1048576).toFixed(1) + " MB" : (n / 1024).toFixed(0) + " KB");

  /* ------------------------------------------------------------------ */
  /* tabs                                                                */
  /* ------------------------------------------------------------------ */
  const VIEWS = ["backtest", "data", "strategies", "settings"];
  function show(view) {
    if (!VIEWS.includes(view)) view = "backtest";
    for (const v of VIEWS) { $("#view-" + v).hidden = v !== view; $("#tab-" + v).setAttribute("aria-selected", v === view); }
    try { localStorage.setItem("bb.view", view); } catch (e) { /* private mode */ }
    if (view === "backtest" && state.res) requestAnimationFrame(drawAll);
  }
  $$(".tabs button").forEach(b => b.addEventListener("click", () => { show(b.dataset.view); if (location.hash !== "#" + b.dataset.view) history.replaceState(null, "", "#" + b.dataset.view); }));
  window.addEventListener("hashchange", () => show(location.hash.slice(1)));

  /* ------------------------------------------------------------------ */
  /* sync status                                                         */
  /* ------------------------------------------------------------------ */
  function renderSync() {
    const st = S.sync.status;
    $("#syncPill").dataset.state = st.state;
    $("#syncText").textContent = st.state === "off" ? "This device only" : st.state === "ready" ? "Synced" : st.state === "syncing" ? "Syncing…" : st.state === "signedout" ? "Not signed in" : st.state === "offline" ? "Offline" : "Sync problem";
    $("#syncPill").title = st.message;
    $("#syStatus").textContent = st.message;
    $("#syStatus").className = "status" + (st.state === "error" ? " err" : "");
  }
  $("#syncPill").addEventListener("click", () => { show("settings"); history.replaceState(null, "", "#settings"); });

  /* ------------------------------------------------------------------ */
  /* load everything                                                      */
  /* ------------------------------------------------------------------ */
  async function reload(kind) {
    if (!kind || kind === "all" || kind === "dataset") state.datasets = await S.list("dataset");
    if (!kind || kind === "all" || kind === "strategy") state.strategies = await S.list("strategy");
    if (!kind || kind === "all" || kind === "preset") state.presets = await S.list("preset");
    renderDatasets(); renderStrategyList(); fillSelects();
  }
  S.onChange(what => { if (what === "sync") renderSync(); else reload(what); });

  /* ------------------------------------------------------------------ */
  /* DATA TAB                                                             */
  /* ------------------------------------------------------------------ */
  function renderDatasets() {
    const el = $("#dsList");
    if (!state.datasets.length) { el.innerHTML = `<div class="empty"><h3>No data yet</h3><p>Add a CSV or ZIP on the right. It is saved here once, and you pick it on the Backtest tab.</p></div>`; return; }
    el.innerHTML = state.datasets.map(x => {
      const d = x.data;
      return `<article class="card" data-id="${esc(x.id)}">
        <div class="row" style="justify-content:space-between"><h3>${esc(d.name)}</h3><span class="muted mono" style="font-size:12px">${esc(d.tf || "")}</span></div>
        <div class="meta"><span><b>${(d.rows || 0).toLocaleString("en-IN")}</b> candles</span><span>${esc(d.first ? isoDay(d.first) : "")} → ${esc(d.last ? isoDay(d.last) : "")}</span><span>${esc(d.size ? bytes(d.size) : "")}</span>
          ${d.symbol ? `<span>${esc(d.symbol)}</span>` : ""}${d.currency ? `<span>${esc(d.currency === "-" ? "no currency" : d.currency)}</span>` : ""}${d.qtyStep ? `<span>qty step ${esc(d.qtyStep)}</span>` : ""}${d.tick ? `<span>tick ${esc(d.tick)}</span>` : ""}<span>${d.storage === "online" ? "☁ online only" : "on this device"}</span></div>
        ${d.gapNote ? `<p class="note">${esc(d.gapNote)}</p>` : ""}${d.notes ? `<p class="note">${esc(d.notes)}</p>` : ""}
        <div class="row">${bnSourceOf(d) ? `<button class="btn small" data-act="bnupdate">Update from Binance</button>` : ""}<button class="btn small" data-act="append">Add data</button><button class="btn small" data-act="edit">Edit details</button>${d.storage === "online" ? `<button class="btn small" data-act="keepdev">Keep on this device too</button>` : (S.sync.status.state === "ready" ? `<button class="btn small" data-act="online">Keep online only</button>` : "")}<button class="btn small danger" data-act="del">Delete</button></div>
        <p class="note" data-msg${state.dsMsg && state.dsMsg.id === x.id ? "" : " hidden"}>${state.dsMsg && state.dsMsg.id === x.id ? esc(state.dsMsg.text) : ""}</p>
        <div class="confirm" data-confirm hidden><span>Delete this data on every device?</span><button class="btn small danger" data-act="delyes">Delete</button><button class="btn small" data-act="delno">Keep</button></div>
      </article>`;
    }).join("");
  }
  $("#dsList").addEventListener("click", async e => {
    const b = e.target.closest("button[data-act]"); if (!b) return;
    const card = b.closest(".card"), id = card.dataset.id, it = state.datasets.find(x => x.id === id);
    if (!it) return;
    const act = b.dataset.act;
    if (act === "del") card.querySelector("[data-confirm]").hidden = false;
    if (act === "delno") card.querySelector("[data-confirm]").hidden = true;
    if (act === "delyes") { await S.remove("dataset", id); }
    if (act === "edit" || act === "append") openDsForm(it, act);
    if (act === "bnupdate") bnUpdate(it, card, b);
    if (act === "online" || act === "keepdev") {
      const out = card.querySelector("[data-msg]"); out.hidden = false; b.disabled = true;
      try { await S.setStorage(id, act === "online" ? "online" : "device", t => (out.textContent = t)); state.dsMsg = { id, text: act === "online" ? "Now kept online only. The copy on this device was removed." : "A copy is now kept on this device too." }; renderDatasets(); }
      catch (e) { out.textContent = e.message; b.disabled = false; }
    }
  });

  function openDsForm(it, mode) {
    state.editing = it ? it.id : null; state.appendTo = mode === "append" ? it.id : null; state.pending = null;
    $("#dsFormTitle").textContent = !it ? "Add data" : mode === "append" ? `Add candles to ${it.data.name}` : `Edit ${it.data.name}`;
    $("#dsDrop").hidden = mode === "edit";
    $("#bnBox").hidden = !!it;
    const d = it ? it.data : {};
    $("#ds-name").value = d.name || ""; $("#ds-symbol").value = d.symbol || ""; $("#ds-cur").value = d.currency || "$";
    $("#ds-qtyStep").value = d.qtyStep ?? ""; $("#ds-minQty").value = d.minQty ?? ""; $("#ds-tick").value = d.tick ?? ""; $("#ds-tz").value = d.tz || "utc"; $("#ds-notes").value = d.notes || "";
    $("#ds-store").value = d.storage || (S.sync.status.state === "ready" ? "online" : "device");
    $("#dsReport").hidden = true; $("#dsErr").hidden = true;
    $("#dsSave").disabled = mode !== "edit"; $("#dsSave").textContent = mode === "edit" ? "Save details" : mode === "append" ? "Add to data" : "Save data";
    $("#dsCancel").hidden = !it;
    if (it) $("#dsForm").scrollIntoView({ behavior: "smooth", block: "start" });
  }
  $("#dsCancel").addEventListener("click", () => openDsForm(null));
  const drop = $("#dsDrop");
  drop.addEventListener("click", () => $("#dsFiles").click());
  drop.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); $("#dsFiles").click(); } });
  drop.addEventListener("dragover", e => { e.preventDefault(); drop.classList.add("over"); });
  drop.addEventListener("dragleave", () => drop.classList.remove("over"));
  drop.addEventListener("drop", e => { e.preventDefault(); drop.classList.remove("over"); readFiles([...e.dataTransfer.files]); });
  $("#dsFiles").addEventListener("change", e => { readFiles([...e.target.files]); e.target.value = ""; });

  async function readFiles(files) {
    if (!files.length) return;
    const rep = $("#dsReport"); rep.hidden = false; rep.innerHTML = `Reading ${files.length} file${files.length > 1 ? "s" : ""}…`;
    $("#dsErr").hidden = true;
    await new Promise(r => setTimeout(r, 30));
    try {
      const list = [];
      for (const f of files) list.push({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) });
      const { rows, report } = D.parseFiles(list);
      if (!rows.length) throw new Error(report.errors.join("\n") || "No price rows were found. The files need a date column and a close column, or Binance kline format.");
      let bars, info = [], months = null;
      if (state.appendTo) {
        const cur = await S.item("dataset", state.appendTo);
        const inc = D.splitByMonth(D.clean(rows).bars);
        months = new Map(); let added = 0, replaced = 0, k = 0;
        for (const [m, list] of inc) {
          rep.textContent = `Merging ${m} (${++k} of ${inc.size})…`;
          const old = cur.data.chunks && cur.data.chunks[m] ? await S.monthRows(state.appendTo, m) : [];
          const r = D.merge(old, list); months.set(m, r.bars); added += r.added; replaced += r.replaced;
        }
        bars = [].concat(...months.values()).sort((a, b) => a.t - b.t);
        info.push(`<b>${added.toLocaleString("en-IN")}</b> new candles will be added, ${replaced.toLocaleString("en-IN")} already there will be replaced by the new file.`);
      } else {
        const c = D.clean(rows); bars = c.bars;
        info.push(`<b>${bars.length.toLocaleString("en-IN")}</b> candles from ${report.csv} CSV file${report.csv === 1 ? "" : "s"}${c.dups ? `, ${c.dups.toLocaleString("en-IN")} duplicates removed` : ""}.`);
      }
      if (bars.length < 30) throw new Error(`Only ${bars.length} usable candles were found. A backtest needs at least 30.`);
      const tf = D.tfLabel(D.stepMs(bars));
      const g = D.gaps(bars);
      const gapNote = g ? (g.count ? `${g.missing.toLocaleString("en-IN")} missing candles in ${g.count} gaps (largest: ${g.largest.map(x => `${isoDay(x.from)} ${x.missing}`).join(", ")}).` : "No missing candles.") : "";
      info.push(`${tf} candles, ${isoDay(bars[0].t)} → ${isoDay(bars[bars.length - 1].t)}.`);
      if (gapNote) info.push(gapNote);
      if (report.errors.length) info.push(`<span class="warn">${esc(report.errors.slice(0, 3).join(" "))}</span>`);
      rep.innerHTML = info.map(x => `<div>${x}</div>`).join("");
      state.pending = { months: months || D.splitByMonth(bars), tf, gapNote, rows: bars.length };
      if (!$("#ds-name").value) {
        const fname = files[0].name.replace(/^[0-9a-f]{8}-/i, "");
        const m = fname.match(/([A-Z]{2,12}(?:USDT|USDC|BUSD|USD|INR|BTC))[-_ ]?(\d+[mhdw])?/i) || fname.match(/^([A-Z][A-Z0-9&]{1,15})[-_ ]?(\d+[mhdw])?/i);
        $("#ds-name").value = m ? `${m[1].toUpperCase()} ${m[2] || tf}` : files[0].name.replace(/\.(csv|zip|txt)$/i, "");
        if (m && !$("#ds-symbol").value) $("#ds-symbol").value = m[1].toUpperCase();
        if (m && /USDT$/i.test(m[1])) { if (!$("#ds-qtyStep").value) $("#ds-qtyStep").value = "0.001"; if (!$("#ds-tick").value) $("#ds-tick").value = "0.01"; }
      }
      $("#dsSave").disabled = false;
    } catch (e) { rep.hidden = true; $("#dsErr").textContent = e.message; $("#dsErr").hidden = false; state.pending = null; }
  }

  $("#dsSave").addEventListener("click", async () => {
    const btn = $("#dsSave"); btn.disabled = true;
    try {
      const id = state.editing || S.uid();
      const old = state.editing ? (await S.item("dataset", id)) : null;
      const d = Object.assign({}, old ? old.data : {}, {
        name: $("#ds-name").value.trim() || "Untitled data", symbol: $("#ds-symbol").value.trim(), currency: $("#ds-cur").value,
        qtyStep: num("ds-qtyStep") ?? null, minQty: num("ds-minQty") ?? null, tick: num("ds-tick") ?? null, tz: $("#ds-tz").value, notes: $("#ds-notes").value.trim(),
      });
      const wantOnline = $("#ds-store").value === "online";
      if (wantOnline && !(await S.sync.user())) throw new Error("Online-only data needs sync. Sign in under Sync & backup first, or choose \"On this device too\".");
      if (!old || state.pending) d.storage = wantOnline ? "online" : "device";
      if (state.pending) {
        $("#dsErr").hidden = true; btn.textContent = "Saving…";
        if (old && !old.data.chunks) await S.migrate(old);
        Object.assign(d, { tf: state.pending.tf, gapNote: state.pending.gapNote });
        delete d.blobRev;
        await S.saveMonths(id, d, state.pending.months);
      } else if (!old) throw new Error("Choose files first.");
      else {
        await S.save("dataset", id, d);
        if (old.data.storage !== $("#ds-store").value) await S.setStorage(id, $("#ds-store").value).catch(e => { throw e; });
      }
      openDsForm(null);
      setStatus(`Saved ${d.name}.`);
      if (!$("#b-ds").value) { $("#b-ds").value = id; onDatasetChange(); }
    } catch (e) { $("#dsErr").textContent = /quota|space/i.test(e.message) ? "This device is out of storage space for the data. Free some space or remove old data." : e.message; $("#dsErr").hidden = false; }
    btn.disabled = false; btn.textContent = state.editing ? "Save details" : "Save data";
  });

  /* ------------------------------------------------------------------ */
  /* Binance download: public market data, straight from this browser     */
  /* ------------------------------------------------------------------ */
  const BN_HOSTS = { spot: ["https://data-api.binance.vision", "https://api.binance.com", "https://api1.binance.com"], futures: ["https://fapi.binance.com"] };
  const BN_PATH = { spot: "/api/v3", futures: "/fapi/v1" };
  const IV = { "1m": 6e4, "3m": 18e4, "5m": 3e5, "15m": 9e5, "30m": 18e5, "1h": 36e5, "2h": 72e5, "4h": 144e5, "1d": 864e5 };
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  let bnStop = false;

  function bnSourceOf(d) {
    if (d.source && d.source.symbol && IV[d.source.interval]) return d.source;
    const iv = String(d.tf || "").toLowerCase();
    if (d.symbol && /^[A-Z0-9]{2,20}(USDT|USDC|FDUSD|BUSD|BTC|ETH)$/.test(d.symbol) && IV[iv] && (d.tz || "utc") === "utc") return { market: "spot", symbol: d.symbol, interval: iv };
    return null;
  }

  async function bnGet(market, path, onWait) {
    const hosts = BN_HOSTS[market];
    let lastErr = null;
    for (let attempt = 0; attempt < 6; attempt++) {
      const host = hosts[attempt % hosts.length];
      try {
        const r = await fetch(host + BN_PATH[market] + path, { cache: "no-store" });
        if (r.status === 429 || r.status === 418) { const w = (+r.headers.get("Retry-After") || 30) * 1000; onWait && onWait(`Binance asked to slow down, waiting ${Math.round(w / 1000)} s…`); await sleep(w); continue; }
        if (r.status === 400) { const j = await r.json().catch(() => ({})); const e = new Error(/symbol/i.test(j.msg || "") ? "Binance does not have this symbol on this market. Check the spelling, e.g. BTCUSDT." : (j.msg || "Binance refused the request.")); e.fatal = true; throw e; }
        if (!r.ok) throw new Error("HTTP " + r.status);
        return await r.json();
      } catch (e) { if (e.fatal) throw e; lastErr = e; await sleep(600 * (attempt + 1)); }
    }
    throw new Error(`Could not reach Binance from this browser${lastErr ? ` (${lastErr.message})` : ""}. The network or region may block it. Upload Binance's monthly ZIP files instead.`);
  }

  /** Page through Binance klines from fromMs; hands over each finished calendar month. */
  async function bnStream(src, fromMs, onMonth, onProgress) {
    const step = IV[src.interval], limit = src.market === "futures" ? 1500 : 1000, now = Date.now();
    let start = fromMs, cur = null, buf = [], total = 0;
    bnStop = false;
    while (start < now) {
      if (bnStop) break;
      const data = await bnGet(src.market, `/klines?symbol=${encodeURIComponent(src.symbol)}&interval=${src.interval}&startTime=${start}&limit=${limit}`, onProgress);
      if (!Array.isArray(data) || !data.length) break;
      for (const k of data) {
        if (k[6] >= now) continue;
        const r = { t: k[0], open: +k[1], high: +k[2], low: +k[3], close: +k[4], volume: +k[5] }, m = D.monthKey(r.t);
        if (m !== cur) { if (buf.length) await onMonth(cur, buf); cur = m; buf = []; }
        buf.push(r); total++;
      }
      const last = data[data.length - 1][0];
      onProgress(`Downloaded ${total.toLocaleString("en-IN")} candles, up to ${isoDay(last)} (${Math.max(0, Math.min(100, Math.round((last - fromMs) / Math.max(1, now - fromMs) * 100)))}%)`);
      if (last < start || data.length < limit) break;
      start = last + step;
      await sleep(120);
    }
    if (buf.length) await onMonth(cur, buf);
    return { total, stopped: bnStop };
  }

  async function bnFilters(src) {
    try {
      const j = await bnGet(src.market, `/exchangeInfo?symbol=${encodeURIComponent(src.symbol)}`);
      const sym = (j.symbols || []).find(x => x.symbol === src.symbol);
      if (!sym) return {};
      const f = t => (sym.filters || []).find(x => x.filterType === t) || {};
      const clean = v => (v == null ? undefined : +(+v).toPrecision(8));
      return { qtyStep: clean(f("LOT_SIZE").stepSize), minQty: clean(f("LOT_SIZE").minQty), tick: clean(f("PRICE_FILTER").tickSize) };
    } catch (e) { return {}; }
  }

  $("#bn-symbol").addEventListener("input", e => { const p = e.target.selectionStart; e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""); e.target.setSelectionRange(p, p); });
  $("#bnStop").addEventListener("click", () => { bnStop = true; });
  $("#bnGo").addEventListener("click", async () => {
    const src = { market: $("#bn-market").value, symbol: $("#bn-symbol").value.trim().toUpperCase(), interval: $("#bn-interval").value };
    const msg = $("#bnMsg"), go = $("#bnGo"), stop = $("#bnStop");
    $("#dsErr").hidden = true;
    if (!src.symbol) { $("#bn-symbol").focus(); msg.textContent = "Type a symbol, for example BTCUSDT."; return; }
    const from = Date.parse(($("#bn-from").value || "2020-01-01") + "T00:00:00Z");
    const online = $("#ds-store").value === "online";
    if (online && !(await S.sync.user())) { $("#dsErr").textContent = "Online-only data needs sync. Sign in under Sync & backup first, or set \"Keep data\" to \"On this device too\"."; $("#dsErr").hidden = false; return; }
    const expected = (Date.now() - from) / IV[src.interval];
    go.disabled = true; stop.hidden = false; msg.textContent = "Connecting to Binance…";
    const id = S.uid();
    let data = null, saved = 0, lastT = null, missing = 0, gaps = 0;
    try {
      const filt = await bnFilters(src);
      data = { name: `${src.symbol} ${src.interval}${src.market === "futures" ? " perp" : ""}`, symbol: src.symbol, currency: /(USD|USDT|USDC|FDUSD|BUSD)$/.test(src.symbol) ? "$" : "-",
        qtyStep: filt.qtyStep ?? null, minQty: filt.minQty ?? null, tick: filt.tick ?? null, tz: "utc", source: src, storage: online ? "online" : "device", tf: D.tfLabel(IV[src.interval]),
        notes: `Binance ${src.market === "futures" ? "USDT-M futures" : "spot"}, downloaded ${new Date().toLocaleDateString()}` };
      const step = IV[src.interval];
      const res = await bnStream(src, from, async (m, rows) => {
        for (const r of rows) { if (lastT != null && r.t - lastT > step) { gaps++; missing += Math.round((r.t - lastT) / step) - 1; } lastT = r.t; }
        await S.saveMonths(id, data, new Map([[m, rows]]), { quiet: saved++ % 6 !== 0 });
      }, t => (msg.textContent = t + (expected > 1.5e6 ? " · large download, keep this screen open" : "")));
      if (!saved) throw new Error("Binance returned no candles for this symbol and date.");
      if (src.interval !== "1d") data.gapNote = missing ? `${missing.toLocaleString("en-IN")} missing candles in ${gaps} gaps.` : "No missing candles.";
      await S.save("dataset", id, data);
      msg.textContent = `${res.stopped ? "Stopped. Kept" : "Saved"} ${data.name}: ${data.rows.toLocaleString("en-IN")} candles, ${isoDay(data.first)} → ${isoDay(data.last)}${online ? ", online only" : ""}. You can change its details on its card.`;
      if (!$("#b-ds").value) { $("#b-ds").dataset.want = id; }
    } catch (e) {
      msg.textContent = "";
      $("#dsErr").textContent = e.message + (saved ? ` ${saved} month${saved === 1 ? "" : "s"} already downloaded were kept as "${data.name}".` : "");
      $("#dsErr").hidden = false;
      if (saved && data) await S.save("dataset", id, data);
    }
    go.disabled = false; stop.hidden = true;
  });

  async function bnUpdate(it, card, btn) {
    const out = card.querySelector("[data-msg]"); out.hidden = false;
    const src = bnSourceOf(it.data);
    btn.disabled = true;
    try {
      let cur = it;
      if (!cur.data.chunks) cur = await S.migrate(cur, t => (out.textContent = t));
      const data = Object.assign({}, cur.data, { source: src });
      if (!data.last) throw new Error("This data has no candles yet.");
      let added = 0;
      await bnStream(src, data.last + IV[src.interval], async (m, rows) => {
        const old = data.chunks[m] ? await S.monthRows(it.id, m) : [];
        const r = D.merge(old, rows); added += r.added;
        await S.saveMonths(it.id, data, new Map([[m, r.bars]]), { quiet: true });
      }, t => (out.textContent = t));
      await S.save("dataset", it.id, data);
      state.dsMsg = { id: it.id, text: added ? `${added.toLocaleString("en-IN")} new candles added. Now up to ${isoDay(data.last)}.` : "Already up to date." };
      renderDatasets();
    } catch (e) { out.textContent = e.message; btn.disabled = false; }
  }

  /* ------------------------------------------------------------------ */
  /* STRATEGIES TAB                                                       */
  /* ------------------------------------------------------------------ */
  let stSel = null;
  function renderStrategyList() {
    const el = $("#stList");
    el.innerHTML = state.strategies.map(s => `<button type="button" data-id="${esc(s.id)}" aria-current="${s.id === stSel}">${esc(s.data.name)}<small>${E.parseParams(s.data.code || "").length} settings · saved ${new Date(s.updatedAt).toLocaleDateString()}</small></button>`).join("") || `<p class="note">No strategies yet.</p>`;
    if (!stSel && state.strategies.length) selectStrategy(state.strategies[0].id);
  }
  function selectStrategy(id) {
    const s = state.strategies.find(x => x.id === id);
    stSel = s ? s.id : null;
    $("#st-name").value = s ? s.data.name : ""; $("#st-code").value = s ? s.data.code : "";
    $("#stStatus").textContent = ""; $("#stDelConfirm").hidden = true;
    $$("#stList button").forEach(b => b.setAttribute("aria-current", b.dataset.id === stSel));
  }
  $("#stList").addEventListener("click", e => { const b = e.target.closest("button[data-id]"); if (b) selectStrategy(b.dataset.id); });
  $("#stNew").addEventListener("click", () => { stSel = null; $("#st-name").value = "New strategy"; $("#st-code").value = TEMPLATE; $$("#stList button").forEach(b => b.setAttribute("aria-current", "false")); $("#st-name").focus(); });
  $("#st-code").addEventListener("keydown", e => { if (e.key === "Tab") { e.preventDefault(); const t = e.target, s = t.selectionStart; t.setRangeText("  ", s, t.selectionEnd, "end"); } });
  $("#stSave").addEventListener("click", async () => {
    const id = stSel || S.uid();
    await S.save("strategy", id, { name: $("#st-name").value.trim() || "Untitled strategy", code: $("#st-code").value });
    stSel = id; $("#stStatus").textContent = "Saved."; $("#stStatus").className = "status";
  });
  $("#stDup").addEventListener("click", async () => {
    const id = S.uid();
    await S.save("strategy", id, { name: ($("#st-name").value.trim() || "Strategy") + " copy", code: $("#st-code").value });
    stSel = id; renderStrategyList(); selectStrategy(id);
  });
  $("#stDel").addEventListener("click", () => { if (stSel) $("#stDelConfirm").hidden = false; });
  $("#stDelNo").addEventListener("click", () => { $("#stDelConfirm").hidden = true; });
  $("#stDelYes").addEventListener("click", async () => { const id = stSel; stSel = null; await S.remove("strategy", id); });
  $("#stTest").addEventListener("click", async () => {
    const st = $("#stStatus");
    try {
      const dsId = $("#b-ds").value; if (!dsId) throw new Error("Add data on the Data tab first.");
      const f = $("#b-from").value, t = $("#b-to").value;
      const bars = await S.load(dsId, f ? Date.parse(f + "T00:00:00Z") : -Infinity, t ? Date.parse(t + "T23:59:59Z") : Infinity, x => (st.textContent = x));
      if (!bars) throw new Error("No candles in the selected dates.");
      const tf = +$("#b-tf").value || 0;
      const sb = E.resample(bars, tf);
      const code = $("#st-code").value;
      const params = Object.fromEntries(E.parseParams(code).map(p => [p.name, p.value]));
      const t0 = performance.now();
      const out = compile(code)(E.barsView(sb), E.ta, params, ctxFor(dsId, tf));
      const norm = E.normalize(out, sb.n);
      const ms = Math.round(performance.now() - t0);
      st.className = "status";
      st.textContent = norm.mode === "trades" ? `Works: ${norm.trades.length.toLocaleString("en-IN")} trades of its own, in ${ms} ms.` : `Works: ${norm.orders.length.toLocaleString("en-IN")} entry orders and ${norm.exits.length.toLocaleString("en-IN")} exits on ${sb.n.toLocaleString("en-IN")} candles, in ${ms} ms.`;
    } catch (e) { st.className = "status err"; st.textContent = e.message; }
  });

  /* strategy code runs as a function; where eval is blocked, through an inline script */
  function compile(code) {
    try { return new Function("bars", "ta", "params", "ctx", code); }
    catch (e) {
      if (/^\s*("""|'''|from\s+\w+\s+import|import\s+\w+\s*$|def\s+\w+\s*\(|class\s+\w+)/m.test(code)) throw new Error("This looks like Python. Strategies here are written in JavaScript.");
      if (e instanceof SyntaxError) throw new Error("Syntax error in the strategy: " + e.message);
      let err = null;
      const onErr = ev => { err = ev.message; ev.preventDefault(); };
      window.addEventListener("error", onErr);
      window.__bbFn = null;
      const s = document.createElement("script");
      s.textContent = "window.__bbFn=function(bars,ta,params,ctx){\n" + code + "\n};";
      document.head.appendChild(s); s.remove();
      window.removeEventListener("error", onErr);
      if (!window.__bbFn) throw new Error(err ? "Syntax error in the strategy: " + String(err).replace(/^.*?(SyntaxError:\s*)?(Failed to execute[^:]*:\s*)?/, "") : "This page could not run the strategy code.");
      return window.__bbFn;
    }
  }
  const ctxFor = (dsId, tf) => { const d = (state.datasets.find(x => x.id === dsId) || {}).data || {}; return { symbol: d.symbol || "", timeframe: tf || null, dataTimeframe: d.tf || "" }; };

  /* ------------------------------------------------------------------ */
  /* BACKTEST FORM                                                        */
  /* ------------------------------------------------------------------ */
  const MFIELDS = ["b-ds", "b-from", "b-to", "b-tf", "b-st", "m-capital", "m-cur", "m-feeIn", "m-feeOut", "m-gst", "m-slip", "m-funding", "m-sizeMode", "m-sizeVal", "m-slMode", "m-slVal", "m-tpMode", "m-tpVal", "m-dir", "m-maxOpen", "m-maxSide", "m-minSl", "m-skipHours", "m-skipDays", "m-maxBars", "m-qtyRound", "m-qtyStep", "m-minQty", "m-tick"];
  const PRESET_FIELDS = MFIELDS.filter(f => f.startsWith("m-"));
  let trailRules = [], partRules = [], paramVals = {};

  function fillSelects() {
    const ds = $("#b-ds"), st = $("#b-st"), pr = $("#b-preset");
    const dv = ds.value || ds.dataset.want, sv = st.value || st.dataset.want;
    ds.innerHTML = state.datasets.length ? state.datasets.map(x => `<option value="${esc(x.id)}">${esc(x.data.name)}</option>`).join("") : `<option value="">No data yet: add it on the Data tab</option>`;
    st.innerHTML = state.strategies.length ? state.strategies.map(x => `<option value="${esc(x.id)}">${esc(x.data.name)}</option>`).join("") : `<option value="">No strategies yet</option>`;
    if (dv && state.datasets.some(x => x.id === dv)) ds.value = dv;
    if (sv && state.strategies.some(x => x.id === sv)) st.value = sv;
    pr.innerHTML = `<option value="">Saved settings…</option>` + state.presets.map(x => `<option value="${esc(x.id)}">${esc(x.data.name)}</option>`).join("");
    onDatasetChange(true); renderParams();
  }

  function onDatasetChange(keepDates) {
    const it = state.datasets.find(x => x.id === $("#b-ds").value);
    const d = it ? it.data : {};
    $("#m-qtyStep").placeholder = d.qtyStep ? `${d.qtyStep} (from data)` : "none";
    $("#m-minQty").placeholder = d.minQty ? `${d.minQty} (from data)` : "none";
    $("#m-tick").placeholder = d.tick ? `${d.tick} (from data)` : "none";
    if (d.first) {
      const lo = isoDay(d.first), hi = isoDay(d.last);
      for (const k of ["b-from", "b-to"]) { $("#" + k).min = lo; $("#" + k).max = hi; }
      if (!keepDates || !$("#b-from").value) $("#b-from").value = lo;
      if (!keepDates || !$("#b-to").value) $("#b-to").value = hi;
    }
    summarize();
  }
  $("#b-ds").addEventListener("change", () => { onDatasetChange(false); saveForm(); });
  $("#b-st").addEventListener("change", () => {
    renderParams();
    const it = state.strategies.find(x => x.id === $("#b-st").value);
    const m = it && /^\s*\/\/\s*@timeframe\s+(\d+)/m.exec(it.data.code || "");
    if (m && [...$("#b-tf").options].some(o => o.value === m[1])) { $("#b-tf").value = m[1]; setStatus(`Strategy timeframe set to ${$("#b-tf").selectedOptions[0].textContent}, as the strategy asks.`); }
    saveForm();
  });

  function renderParams() {
    const it = state.strategies.find(x => x.id === $("#b-st").value);
    const ps = it ? E.parseParams(it.data.code || "") : [];
    const saved = paramVals[it ? it.id : ""] || {};
    $("#b-params").innerHTML = ps.map(p => {
      const v = saved[p.name] ?? p.value, id = "p-" + p.name;
      const input = typeof p.value === "boolean"
        ? `<select id="${id}" data-param="${esc(p.name)}"><option value="true"${v === true || v === "true" ? " selected" : ""}>Yes</option><option value="false"${v === false || v === "false" ? " selected" : ""}>No</option></select>`
        : `<input type="${typeof p.value === "number" ? "number" : "text"}" step="any" id="${id}" data-param="${esc(p.name)}" value="${esc(v)}">`;
      return `<div class="field"><label class="lbl" for="${id}" title="${esc(p.desc)}">${esc(p.name.replace(/_/g, " ").toLowerCase())}</label>${input}${p.desc ? `<span class="note">${esc(p.desc)}</span>` : ""}</div>`;
    }).join("");
  }
  $("#b-params").addEventListener("change", () => {
    const id = $("#b-st").value; if (!id) return;
    paramVals[id] = paramVals[id] || {};
    $$("#b-params [data-param]").forEach(el => { paramVals[id][el.dataset.param] = el.tagName === "SELECT" ? el.value === "true" : el.type === "number" ? +el.value : el.value; });
    saveForm();
  });
  function currentParams() {
    const it = state.strategies.find(x => x.id === $("#b-st").value);
    const ps = it ? E.parseParams(it.data.code || "") : [];
    const saved = paramVals[it ? it.id : ""] || {};
    return Object.fromEntries(ps.map(p => [p.name, saved[p.name] ?? p.value]));
  }

  /* trailing + partial rule editors */
  const UNIT_OPTS = (v, list = ["R", "points", "pct", "money"]) => list.map(u => `<option value="${u}"${u === v ? " selected" : ""}>${u === "pct" ? "%" : u}</option>`).join("");
  function renderTrail() {
    $("#m-trail").innerHTML = trailRules.map((r, i) => {
      if (r.type === "be") return `<div class="rule" data-i="${i}"><b>Breakeven</b> when profit reaches <input type="number" step="any" data-k="at" value="${esc(r.at ?? 1)}"><select data-k="atUnit">${UNIT_OPTS(r.atUnit || "R")}</select> move stop to entry + <input type="number" step="any" data-k="offset" value="${esc(r.offset ?? 0)}"><select data-k="offsetUnit">${UNIT_OPTS(r.offsetUnit || "R", ["R", "points", "pct"])}</select><button class="x" type="button" data-del aria-label="Remove rule">✕</button></div>`;
      if (r.type === "step") return `<div class="rule" data-i="${i}"><b>Step lock</b> every <input type="number" step="any" data-k="every" value="${esc(r.every ?? 1)}"><select data-k="unit">${UNIT_OPTS(r.unit || "R")}</select> from step <input type="number" step="1" min="1" data-k="start" value="${esc(r.start ?? 2)}"><button class="x" type="button" data-del aria-label="Remove rule">✕</button></div>`;
      return `<div class="rule" data-i="${i}"><b>Trail</b> <input type="number" step="any" data-k="dist" value="${esc(r.dist ?? 1)}"><select data-k="unit">${UNIT_OPTS(r.unit || "pct", ["points", "pct", "R"])}</select> behind the best price, after <input type="number" step="any" data-k="after" value="${esc(r.after ?? 0)}"><select data-k="afterUnit">${UNIT_OPTS(r.afterUnit || "R")}</select> profit<button class="x" type="button" data-del aria-label="Remove rule">✕</button></div>`;
    }).join("") || `<p class="note">No trailing. The stop stays where it started.</p>`;
    summarize();
  }
  function renderParts() {
    $("#m-parts").innerHTML = partRules.map((r, i) => `<div class="rule" data-i="${i}"><b>Step ${i + 1}</b> at <input type="number" step="any" data-k="at" value="${esc(r.at ?? 1)}"><select data-k="unit">${UNIT_OPTS(r.unit || "R", ["R", "points", "pct"])}</select> book <input type="number" step="any" min="1" max="100" data-k="pct" value="${esc(r.pct ?? 50)}">% then stop <select data-k="moveSl"><option value="none"${r.moveSl === "none" ? " selected" : ""}>stays</option><option value="be"${r.moveSl === "be" || !r.moveSl ? " selected" : ""}>to entry</option><option value="prev"${r.moveSl === "prev" ? " selected" : ""}>to previous step</option></select><button class="x" type="button" data-del aria-label="Remove step">✕</button></div>`).join("") || `<p class="note">No partial booking. The full quantity exits together.</p>`;
    summarize();
  }
  function bindRuleList(el, list, render) {
    el.addEventListener("input", e => { const row = e.target.closest(".rule"); if (!row || !e.target.dataset.k) return; const r = list()[+row.dataset.i]; const k = e.target.dataset.k; r[k] = e.target.tagName === "SELECT" ? e.target.value : e.target.value === "" ? undefined : +e.target.value; summarize(); saveForm(); });
    el.addEventListener("click", e => { if (!e.target.closest("[data-del]")) return; const row = e.target.closest(".rule"); list().splice(+row.dataset.i, 1); render(); saveForm(); });
  }
  bindRuleList($("#m-trail"), () => trailRules, renderTrail);
  bindRuleList($("#m-parts"), () => partRules, renderParts);
  $$("[data-addtrail]").forEach(b => b.addEventListener("click", () => { const t = b.dataset.addtrail; trailRules.push(t === "be" ? { type: "be", at: 1, atUnit: "R", offset: 0, offsetUnit: "R" } : t === "step" ? { type: "step", every: 1, unit: "R", start: 2 } : { type: "dist", dist: 1, unit: "pct", after: 0, afterUnit: "R" }); renderTrail(); saveForm(); }));
  $("#m-addPart").addEventListener("click", () => { partRules.push({ at: partRules.length + 1, unit: "R", pct: 50, moveSl: "be" }); renderParts(); saveForm(); });

  const SIZE_HELP = {
    strategy: ["Value", "Uses the quantity or risk the strategy asks for; otherwise the whole equity goes into each trade."],
    pct: ["% of equity", "Trade value = this % of current equity. 100 = all of it, 200 = 2x leverage."],
    riskAmt: ["Max loss per trade", "Quantity = max loss ÷ distance to the stop loss. Stop 10 points away and max loss 10 = quantity 1. Trades without a stop are skipped."],
    riskPct: ["% of equity to risk", "Like fixed max loss, but the amount is this % of current equity, so it grows and shrinks with the account."],
    qty: ["Quantity", "The same quantity on every trade, whatever the loss at the stop."],
  };
  function onSizeMode() { const h = SIZE_HELP[$("#m-sizeMode").value]; $("#m-sizeValLbl").textContent = h[0]; $("#m-sizeHelp").textContent = h[1]; $("#m-sizeVal").disabled = $("#m-sizeMode").value === "strategy"; }
  $("#m-sizeMode").addEventListener("change", onSizeMode);
  $("#m-slMode").addEventListener("change", () => { $("#m-slVal").disabled = ["strategy", "none"].includes($("#m-slMode").value); });
  $("#m-tpMode").addEventListener("change", () => { $("#m-tpVal").disabled = ["strategy", "none"].includes($("#m-tpMode").value); });

  function summarize() {
    const v = id => $("#" + id).value;
    const fee = v("m-feeIn") ? `${v("m-feeIn")}%${v("m-feeOut") ? " / " + v("m-feeOut") + "%" : ""} fees` : "no fees";
    $("#sum-cost").textContent = `${v("m-capital") || "100000"} · ${fee}`;
    const sm = v("m-sizeMode"), sv = v("m-sizeVal");
    $("#sum-size").textContent = sm === "strategy" ? "strategy" : sv ? ({ pct: sv + "% equity", riskAmt: "max loss " + sv, riskPct: "risk " + sv + "%", qty: "qty " + sv })[sm] : "not set";
    const sl = v("m-slMode"); $("#sum-sl").textContent = sl === "strategy" ? "strategy" : sl === "none" ? "none" : v("m-slVal") ? v("m-slVal") + (sl === "pct" ? "%" : " pts") : "not set";
    const tp = v("m-tpMode"); $("#sum-tp").textContent = tp === "strategy" ? "strategy" : tp === "none" ? "none" : v("m-tpVal") ? v("m-tpVal") + (tp === "pct" ? "%" : tp === "R" ? "R" : " pts") : "not set";
    $("#sum-trail").textContent = trailRules.length ? trailRules.length + " rule" + (trailRules.length > 1 ? "s" : "") : "off";
    $("#sum-part").textContent = partRules.length ? partRules.map(p => `${p.pct}% at ${p.at}${p.unit === "pct" ? "%" : p.unit === "R" ? "R" : "pts"}`).join(", ") : "off";
    const r = []; if (v("m-dir") !== "both") r.push(v("m-dir") + " only"); if (v("m-maxOpen")) r.push("max " + v("m-maxOpen") + " open"); if (v("m-maxSide")) r.push("max " + v("m-maxSide") + " per side"); if (v("m-minSl")) r.push("min stop " + v("m-minSl") + "%"); if (v("m-skipHours")) r.push("skip hours " + v("m-skipHours")); if (v("m-skipDays")) r.push("skip " + v("m-skipDays")); if (v("m-maxBars")) r.push(v("m-maxBars") + " candles");
    $("#sum-rules").textContent = r.join(" · ") || "defaults";
  }

  function formValues() { const o = {}; for (const f of MFIELDS) o[f] = $("#" + f).value; return { fields: o, trail: trailRules, parts: partRules, params: paramVals }; }
  function applyValues(v, onlyMgmt) {
    if (!v) return;
    for (const f of onlyMgmt ? PRESET_FIELDS : MFIELDS) if (v.fields && v.fields[f] != null) { const el = $("#" + f); if (f === "b-ds" || f === "b-st") el.dataset.want = v.fields[f]; el.value = v.fields[f]; }
    trailRules = JSON.parse(JSON.stringify(v.trail || [])); partRules = JSON.parse(JSON.stringify(v.parts || []));
    if (!onlyMgmt && v.params) paramVals = v.params;
    renderTrail(); renderParts(); onSizeMode(); $("#m-slMode").dispatchEvent(new Event("change")); $("#m-tpMode").dispatchEvent(new Event("change")); summarize();
  }
  let saveT = 0;
  function saveForm() { clearTimeout(saveT); saveT = setTimeout(() => S.kv("form", formValues()).catch(() => {}), 300); }
  for (const f of MFIELDS) $("#" + f).addEventListener("change", () => { summarize(); saveForm(); });
  for (const f of MFIELDS) $("#" + f).addEventListener("input", summarize);

  /* presets: saved trade management, independent of the strategy */
  $("#b-savePreset").addEventListener("click", () => { $("#presetSaveRow").hidden = false; $("#b-presetDel").hidden = !$("#b-preset").value; $("#b-presetName").value = $("#b-preset").selectedOptions[0] && $("#b-preset").value ? $("#b-preset").selectedOptions[0].textContent : ""; $("#b-presetName").focus(); });
  $("#b-presetCancel").addEventListener("click", () => { $("#presetSaveRow").hidden = true; });
  $("#b-presetOk").addEventListener("click", async () => {
    const name = $("#b-presetName").value.trim(); if (!name) { $("#b-presetName").focus(); return; }
    const existing = state.presets.find(p => p.data.name.toLowerCase() === name.toLowerCase());
    const v = formValues();
    const fields = Object.fromEntries(PRESET_FIELDS.map(f => [f, v.fields[f]]));
    const id = existing ? existing.id : S.uid();
    await S.save("preset", id, { name, fields, trail: v.trail, parts: v.parts });
    $("#presetSaveRow").hidden = true; setTimeout(() => { $("#b-preset").value = id; }, 50);
  });
  $("#b-presetDel").addEventListener("click", async () => { const id = $("#b-preset").value; if (id) await S.remove("preset", id); $("#presetSaveRow").hidden = true; });
  $("#b-preset").addEventListener("change", () => { const p = state.presets.find(x => x.id === $("#b-preset").value); if (p) { applyValues(p.data, true); saveForm(); } });

  /* ------------------------------------------------------------------ */
  /* RUN                                                                  */
  /* ------------------------------------------------------------------ */
  function setStatus(msg, kind) { const s = $("#status"); s.textContent = msg; s.className = "status" + (kind ? " " + kind : ""); }

  function parseHours(txt) { const out = []; for (const part of String(txt || "").split(/[,\s]+/)) { const m = /^(\d{1,2})(?:-(\d{1,2}))?$/.exec(part); if (!m) continue; const a = +m[1], z = m[2] != null ? +m[2] : a; for (let h = a; h <= z && h < 24; h++) out.push(h); } return out; }
  const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"], DAYN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  function parseDays(txt) { return String(txt || "").toLowerCase().split(/[,\s]+/).map(x => DAYS.indexOf(x.slice(0, 3))).filter(i => i >= 0); }
  function hoursText(hs) { hs = [...new Set(hs)].sort((a, b) => a - b); const out = []; for (let i = 0; i < hs.length; i++) { let j = i; while (j + 1 < hs.length && hs[j + 1] === hs[j] + 1) j++; out.push(j > i ? hs[i] + "-" + hs[j] : String(hs[i])); i = j; } return out.join(", "); }
  function buildCfg(d) {
    const gst = 1 + (num("m-gst") || 0) / 100;
    const feeIn = num("m-feeIn"), feeOut = num("m-feeOut");
    return {
      capital: num("m-capital") ?? 100000,
      feeIn: (feeIn ?? 0) * gst, feeOut: (feeOut ?? feeIn ?? 0) * gst, slip: num("m-slip") ?? 0, funding: num("m-funding") ?? 0,
      size: { mode: $("#m-sizeMode").value, value: num("m-sizeVal") },
      sl: { mode: $("#m-slMode").value, value: num("m-slVal") },
      tp: { mode: $("#m-tpMode").value, value: num("m-tpVal") },
      trail: trailRules.map(r => Object.assign({}, r)), partials: partRules.map(r => Object.assign({}, r)),
      direction: $("#m-dir").value, maxOpen: num("m-maxOpen"), maxPerSide: num("m-maxSide"), maxBars: num("m-maxBars"),
      minSlPct: num("m-minSl"), skipHours: parseHours($("#m-skipHours").value), skipDays: parseDays($("#m-skipDays").value), tzShift: d.tz === "local" ? 0 : state.prefTz * 60000,
      qtyRound: $("#m-qtyRound").value,
      qtyStep: num("m-qtyStep") ?? d.qtyStep ?? undefined, minQty: num("m-minQty") ?? d.minQty ?? undefined, tick: num("m-tick") ?? d.tick ?? undefined,
    };
  }

  async function run() {
    const btn = $("#runBtn");
    try {
      const dsId = $("#b-ds").value, stId = $("#b-st").value;
      if (!dsId) throw new Error("Add data on the Data tab first.");
      if (!stId) throw new Error("Add a strategy on the Strategies tab first.");
      btn.disabled = true; setStatus("Running…");
      await new Promise(r => setTimeout(r, 20));
      const ds = state.datasets.find(x => x.id === dsId).data, st = state.strategies.find(x => x.id === stId).data;
      const f = $("#b-from").value, t = $("#b-to").value;
      const lo = f ? Date.parse(f + "T00:00:00Z") : -Infinity, hi = t ? Date.parse(t + "T23:59:59Z") : Infinity;
      const all = await S.load(dsId, lo, hi, m => setStatus(m));
      if (!all) throw new Error("No candles in the selected dates.");
      setStatus("Running…"); await new Promise(r => setTimeout(r, 10));
      const s = D.lowerBound(all.t, lo), e = D.lowerBound(all.t, hi + 1) - 1;
      if (e - s < 10) throw new Error("The date range has fewer than 10 candles. Widen From and To.");
      const base = D.sliceCols(all, s, e + 1);
      const tf = +$("#b-tf").value || 0;
      const sb = E.resample(base, tf);
      const t0 = performance.now();
      const out = compile(st.code)(E.barsView(sb), E.ta, currentParams(), ctxFor(dsId, tf));
      const norm = E.normalize(out, sb.n);
      const cfg = buildCfg(ds);
      const r = E.run(base, sb, norm, cfg);
      const m = E.metrics(base, r, cfg.capital);
      const ms = Math.round(performance.now() - t0);
      curSym = ($("#m-cur").value || ds.currency || "$"); if (curSym === "-") curSym = "";
      shiftMs = ds.tz === "local" ? 0 : state.prefTz * 60000;
      intraday = D.stepMs(base) < 864e5;
      state.res = { bars: base, trades: r.trades, inPos: r.inPos, m, diag: r.diag, cfg, name: `${st.name} · ${ds.name}`, mode: norm.mode, sb, norm };
      state.hover = -1;
      render();
      const dg = r.diag, notes = [];
      if (dg.skippedNoStop) notes.push(`${dg.skippedNoStop} entries skipped: risk-based size needs a stop loss`);
      if (dg.skippedTooSmall) notes.push(`${dg.skippedTooSmall} skipped: quantity rounded to 0 or below the minimum`);
      if (dg.skippedMaxOpen) notes.push(`${dg.skippedMaxOpen} skipped: max open positions reached`);
      if (dg.skippedTime) notes.push(`${dg.skippedTime} skipped by the hour / day filter`);
      if (dg.skippedMaxSide) notes.push(`${dg.skippedMaxSide} skipped: max open per side reached`);
      if (dg.skippedDirection) notes.push(`${dg.skippedDirection} skipped by the long/short filter`);
      if (dg.badStop) notes.push(`${dg.badStop} had the stop on the wrong side of the entry`);
      if (norm.mode === "trades") notes.push("the strategy manages its own trades, so trade management was not applied");
      if (norm.mode === "target") notes.push(`${dg.orders.toLocaleString("en-IN")} orders following the strategy's target position; size, stop, target, trailing and partial settings are not used`);
      const blown = m.eq.findIndex(v => v <= 0);
      if (blown >= 0) notes.push(`equity fell to zero on ${fmtDate(base.t[blown]).slice(0, 10)}: the capital is too small for these settings, so % figures after that are not meaningful`);
      setStatus(`Done in ${ms} ms · ${base.n.toLocaleString("en-IN")} candles${sb.n !== base.n ? `, strategy on ${sb.n.toLocaleString("en-IN")}` : ""} · ${fmtDate(base.t[0])} → ${fmtDate(base.t[base.n - 1])}${notes.length ? " · " + notes.join(" · ") : ""}`, notes.length ? "warn" : "");
      saveForm();
      if (matchMedia("(max-width:980px)").matches) $("#results").scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (err) { setStatus(err.message || String(err), "err"); console.error(err); }
    btn.disabled = false;
  }
  $("#runBtn").addEventListener("click", run);

  /* ------------------------------------------------------------------ */
  /* RESULTS                                                              */
  /* ------------------------------------------------------------------ */
  function render() {
    const R = state.res, M = R.m;
    const beat = M.tot - M.bhTot;
    const el = $("#results");
    el.innerHTML = `
<style>
.headline{display:flex;flex-wrap:wrap;gap:10px 28px;align-items:flex-end;background:var(--surface);border:1px solid var(--line);border-radius:var(--r);padding:16px 18px}
.big{display:flex;flex-direction:column}.big .v{font-family:var(--f-display);font-weight:700;font-size:32px;line-height:1.05;font-variant-numeric:tabular-nums}.big .s{color:var(--muted);font-size:12.5px}
.pill{display:inline-block;font-size:12px;font-weight:600;padding:2px 8px;border-radius:99px;border:1px solid currentColor}
.metrics{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:1px;background:var(--line);border:1px solid var(--line);border-radius:var(--r);overflow:hidden}
.m{background:var(--surface);padding:10px 12px;display:flex;flex-direction:column;gap:2px}.m .k{font-size:11.5px;color:var(--muted);font-weight:600}.m .v{font-family:var(--f-mono);font-size:15px;font-weight:500;font-variant-numeric:tabular-nums}
.ccard{background:var(--surface);border:1px solid var(--line);border-radius:var(--r);padding:14px 14px 10px}
.ccard h3{font-size:15px;font-weight:600}
.chead{display:flex;justify-content:space-between;align-items:baseline;gap:10px;flex-wrap:wrap;margin-bottom:6px}
.legend{display:flex;gap:14px;flex-wrap:wrap;font-size:12px;color:var(--muted);align-items:center}.sw{display:inline-block;width:14px;height:3px;border-radius:2px;vertical-align:middle;margin-right:5px}
.readout{font-family:var(--f-mono);font-size:12px;color:var(--muted);min-height:18px;font-variant-numeric:tabular-nums}.readout b{color:var(--ink);font-weight:500}
canvas{display:block;width:100%;touch-action:pan-y}
table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}
th,td{padding:6px 8px;text-align:right;white-space:nowrap;border-bottom:1px solid var(--line);font-size:12.5px}
th{font-size:11.5px;color:var(--muted);font-weight:600;position:sticky;top:0;background:var(--surface)}
td{font-family:var(--f-mono)}th:first-child,td:first-child{text-align:left}
td.t{font-family:var(--f-body);text-align:left;white-space:normal;min-width:180px}
.monthly td{text-align:center;min-width:50px}
.tradesBox{max-height:460px;overflow:auto}
.ideas{display:flex;flex-direction:column;gap:8px;margin-top:8px}.idea{border:1px solid var(--line);border-radius:var(--r);padding:10px 12px;display:flex;flex-direction:column;gap:6px;align-items:flex-start}.ih{display:flex;gap:10px;flex-wrap:wrap;align-items:center;justify-content:space-between;width:100%}.iv{display:flex;flex-wrap:wrap;gap:4px 16px;font-size:13px;font-variant-numeric:tabular-nums}.pill.warn{color:var(--warn,#b7791f)}
</style>
<div class="headline">
  <div class="big"><span class="s">Net profit</span><span class="v ${cls(M.net)}">${money(M.net)}</span></div>
  <div class="big"><span class="s">Return</span><span class="v ${cls(M.tot)}">${pct(M.tot, 1)}</span></div>
  <div class="big"><span class="s">Max drawdown</span><span class="v neg">${pctAbs(M.mdd)}</span></div>
  <div style="display:flex;flex-direction:column;gap:6px;margin-left:auto">
    <span class="pill ${beat >= 0 ? "pos" : "neg"}">${beat >= 0 ? "Beat" : "Lagged"} buy &amp; hold by ${pctAbs(Math.abs(beat))}</span>
    <span class="note">${esc(R.name)} · ${M.years.toFixed(1)} yrs · fees ${money(M.fees)}</span>
  </div>
</div>
<div class="metrics">${[
      ["Trades", M.n.toLocaleString("en-IN"), ""], ["Win rate", pctAbs(M.winRate), ""], ["Profit factor", M.pf === Infinity ? "∞" : M.pf.toFixed(2), M.pf >= 1 ? "pos" : "neg"], ["Avg trade", money(M.expect), cls(M.expect)],
      ["Avg R per trade", M.avgR == null ? "—" : M.avgR.toFixed(2) + "R", cls(M.avgR)], ["Max drawdown", money(M.mddAbs), "neg"], ["CAGR", pct(M.cagr), cls(M.cagr)], ["Sharpe", M.sharpe.toFixed(2), cls(M.sharpe)],
      ["Sortino", M.sortino.toFixed(2), cls(M.sortino)], ["Avg win", pct(M.avgWin), "pos"], ["Avg loss", pct(M.avgLoss), "neg"], ["Best trade", pct(M.best), cls(M.best)],
      ["Worst trade", pct(M.worst), cls(M.worst)], ["Max losing streak", M.mcl, ""], ["Avg candles held", M.avgBars.toFixed(1), ""], ["Time in market", pctAbs(M.exposure), ""],
      ["Fees paid", money(M.fees), ""], ["Buy & hold", pct(M.bhTot, 1), cls(M.bhTot)],
    ].map(([k, v, c]) => `<div class="m"><span class="k">${k}</span><span class="v ${c}">${v}</span></div>`).join("")}</div>
<div class="ccard"><div class="chead"><h3>Price &amp; trades</h3><div class="legend"><span><i class="sw" style="background:var(--ink)"></i>Close</span><span><i class="sw" style="background:var(--gain)"></i>Long entry</span><span><i class="sw" style="background:var(--loss)"></i>Short entry</span>${R.trades.length > 600 ? "<span>markers hidden above 600 trades</span>" : ""}</div></div>
  <div class="readout" id="readout">Point at a chart to read a candle.</div><canvas id="cPrice" height="260" aria-label="Price chart"></canvas></div>
<div class="ccard"><div class="chead"><h3>Equity</h3><div class="legend"><span><i class="sw" style="background:var(--accent)"></i>Strategy</span><span><i class="sw" style="background:var(--bh)"></i>Buy &amp; hold</span></div></div>
  <canvas id="cEq" height="230" aria-label="Equity curve"></canvas><h3 style="margin-top:10px">Drawdown</h3><canvas id="cDD" height="110" aria-label="Drawdown"></canvas></div>
<div class="ccard" id="ideasCard"><div class="chead"><h3>Improvement ideas</h3><button class="btn small primary" id="ideasBtn" type="button">Find ideas</button></div><p class="note" id="ideasNote">Tries changes to the trade management on this same data and shows which ones help. Each idea is also checked on the latest 30% of the period on its own, so ideas that only fit the past are flagged.</p><div id="ideasOut"></div></div>
<div class="ccard"><h3>Monthly profit</h3><p class="note">% of equity at the start of each month.</p><div class="scroll"><table class="monthly" id="monthly"></table></div></div>
<div class="ccard"><div class="chead"><h3>Trades</h3><button class="btn small" id="copyTrades" type="button">Copy all as CSV</button></div><div class="tradesBox"><table id="trades"></table></div><textarea id="copyArea" hidden readonly style="width:100%;height:120px;margin-top:8px" aria-label="Trades CSV"></textarea></div>`;
    renderMonthly(); renderTrades(); bindCharts(); drawAll();
    $("#ideasBtn").addEventListener("click", findIdeas);
  }

  /* ------------------------------------------------------------------ */
  /* IMPROVEMENT IDEAS: rerun the same strategy signals with changed     */
  /* trade management, and check each change on the latest 30% alone    */
  /* ------------------------------------------------------------------ */
  const qtl = (arr, q) => { if (!arr.length) return NaN; const a = Float64Array.from(arr).sort(); return a[Math.min(a.length - 1, Math.floor(a.length * q))]; };
  const niceNum = v => v < 0.5 ? Math.max(0.05, Math.round(v * 20) / 20) : v < 3 ? Math.round(v * 4) / 4 : Math.round(v * 2) / 2;
  function makeIdeas(R) {
    const T = R.trades, cfg = R.cfg, b = R.bars, ideas = [];
    const cut = b.t[0] + (b.t[b.n - 1] - b.t[0]) * 0.7;
    const add = (title, why, patch, form) => ideas.push({ title, why, patch, form });
    const withStop = T.filter(t => t.sl != null && t.entry > 0);
    // 1. minimum stop distance
    if (withStop.length >= 30 && cfg.sl.mode !== "pct") {
      const d = withStop.map(t => Math.abs(t.entry - t.sl) / t.entry * 100);
      const cur = cfg.minSlPct || 0;
      const vals = [...new Set([0.25, 0.5, 0.75].map(q => niceNum(qtl(d, q))))].filter(v => v > cur);
      const tiny = d.filter(x => x < qtl(d, 0.25)).length;
      for (const v of vals) add(`Min stop distance ${v}%`, `Stops closer than ${v}% of the price are moved out to ${v}%. Close stops are often hit by normal noise, and they make the quantity (and fees) bigger.`, { minSlPct: v }, { fields: { "m-minSl": String(v) } });
      void tiny;
    }
    // 2. one side only
    const L = T.filter(t => t.dir > 0), S = T.filter(t => t.dir < 0);
    if (cfg.direction === "both" && L.length >= 20 && S.length >= 20) {
      const sum = a => a.reduce((x, t) => x + t.pnl, 0);
      add("Long trades only", `Longs made ${money(sum(L))} over ${L.length} trades, shorts ${money(sum(S))} over ${S.length}.`, { direction: "long" }, { fields: { "m-dir": "long" } });
      add("Short trades only", `Shorts made ${money(sum(S))} over ${S.length} trades, longs ${money(sum(L))} over ${L.length}.`, { direction: "short" }, { fields: { "m-dir": "short" } });
    }
    // 3. one position at a time
    let overlap = 0; for (let i = 1; i < T.length; i++) if (T[i].ei < T[i - 1].xi) overlap++;
    if (!cfg.maxOpen && overlap > T.length * 0.05) add("Max 1 open position", `${overlap} trades opened while another was still open. Allowing one at a time keeps risk smaller.`, { maxOpen: 1 }, { fields: { "m-maxOpen": "1" } });
    // 4. fixed target in R
    if (withStop.length >= 30) {
      const curR = cfg.tp.mode === "R" ? +cfg.tp.value : null;
      for (const r of [1.5, 2, 3, 5]) if (r !== curR) add(`Fixed target ${r}R`, `Close the trade at ${r} times the risk.`, { tp: { mode: "R", value: r } }, { fields: { "m-tpMode": "R", "m-tpVal": String(r) } });
    }
    // 5. trailing
    const hasTarget = cfg.tp.mode === "R" || cfg.tp.mode === "pct" || cfg.tp.mode === "points" || (cfg.tp.mode === "strategy" && T.some(t => t.exits.some(x => /target|profit/i.test(x.reason) && !/trail/i.test(x.reason))));
    if (cfg.trail.length && hasTarget) {
      add("No trailing stop", "Remove all trailing rules and let the stop and target decide.", { trail: [] }, { trail: [] });
      const be = [{ type: "be", at: 1, atUnit: "R", offset: 0.1, offsetUnit: "R" }];
      add("Only breakeven at 1R", "Keep just one rule: at 1R profit, move the stop to entry + 0.1R.", { trail: be }, { trail: be });
    } else if (!cfg.trail.length && withStop.length >= 30) {
      const be = [{ type: "be", at: 1, atUnit: "R", offset: 0.1, offsetUnit: "R" }];
      add("Breakeven at 1R", "At 1R profit, move the stop to entry + 0.1R.", { trail: be }, { trail: be });
    }
    // 6. partial booking
    if (!cfg.partials.length && withStop.length >= 30) {
      const p = [{ at: 1, unit: "R", pct: 50, moveSl: "be" }];
      add("Book 50% at 1R", "Book half at 1R and move the stop to entry for the rest.", { partials: p }, { parts: p });
    }
    // 7. time exit
    if (!cfg.maxBars && T.length >= 30) {
      const held = T.map(t => t.xi - t.ei);
      for (const q of [0.5, 0.8]) { const v = Math.max(2, Math.round(qtl(held, q))); add(`Close after ${v} candles`, `${Math.round(q * 100)}% of trades were closed within ${v} candles. Trades that drag on are closed at market.`, { maxBars: v }, { fields: { "m-maxBars": String(v) } }); }
    }
    // 8 / 9. worst hours and days, picked from the older 70% only
    const old = T.filter(t => b.t[t.ei] < cut);
    const shift = cfg.tzShift || 0;
    const pickWorst = (keyOf, nKeys, maxPick) => {
      const s = new Array(nKeys).fill(0), c = new Array(nKeys).fill(0);
      for (const t of old) { const k = keyOf(new Date(b.t[t.ei] + shift)); s[k] += t.pnl; c[k]++; }
      const minN = Math.max(20, old.length / nKeys / 3);
      return s.map((v, k) => ({ k, v, n: c[k], avg: c[k] ? v / c[k] : 0 })).filter(x => x.n >= minN && x.v < 0).sort((x, y) => x.avg - y.avg).slice(0, maxPick);
    };
    if (old.length >= 200 && D.stepMs(b) < 864e5) {
      const w = pickWorst(d => d.getUTCHours(), 24, 4);
      if (w.length) { const hs = [...new Set([...(cfg.skipHours || []), ...w.map(x => x.k)])]; const txt = hoursText(hs); add(`Skip entries at hours ${hoursText(w.map(x => x.k))}`, `These hours lost the most per trade in the older 70% of the data (${w.map(x => `${x.k}:00 ${money(x.v)}`).join(", ")}). Picked without looking at the latest 30%.`, { skipHours: hs }, { fields: { "m-skipHours": txt } }); }
    }
    if (old.length >= 200) {
      const w = pickWorst(d => d.getUTCDay(), 7, 2);
      if (w.length) { const ds = [...new Set([...(cfg.skipDays || []), ...w.map(x => x.k)])]; add(`Skip entries on ${w.map(x => DAYN[x.k]).join(" & ")}`, `These days lost money in the older 70% of the data (${w.map(x => `${DAYN[x.k]} ${money(x.v)}`).join(", ")}). Picked without looking at the latest 30%.`, { skipDays: ds }, { fields: { "m-skipDays": ds.map(k => DAYN[k]).join(", ") } }); }
    }
    return { ideas, cut };
  }
  function scoreRun(R, trades, m, cut) {
    let old = 0, recent = 0; for (const t of trades) { if (R.bars.t[t.ei] < cut) old += t.pnl; else recent += t.pnl; }
    return { net: m.net, mdd: m.mdd, mddAbs: m.mddAbs, n: m.n, win: m.winRate, old, recent };
  }
  let ideasBusy = false;
  async function findIdeas() {
    const R = state.res, out = $("#ideasOut"), btn = $("#ideasBtn"); if (!R || ideasBusy) return;
    if (R.mode === "trades" || R.mode === "target") { out.innerHTML = `<p class="note">Ideas work on trade management, and this strategy ${R.mode === "trades" ? "manages its own trades" : "sets its own target position"}, so there is nothing to change here.</p>`; return; }
    const { ideas, cut } = makeIdeas(R);
    if (!ideas.length) { out.innerHTML = `<p class="note">Not enough trades to suggest changes. Try a longer date range.</p>`; return; }
    ideasBusy = true; btn.disabled = true;
    const base = scoreRun(R, R.trades, R.m, cut), rows = [];
    try {
      for (let i = 0; i < ideas.length; i++) {
        out.innerHTML = `<p class="note">Testing idea ${i + 1} of ${ideas.length}: ${esc(ideas[i].title)}…</p>`;
        await new Promise(r => setTimeout(r, 15));
        if (!state.res || state.res !== R) return; // a new backtest replaced this one
        const cfg = Object.assign(JSON.parse(JSON.stringify(R.cfg)), ideas[i].patch);
        const r = E.run(R.bars, R.sb, R.norm, cfg), m = E.metrics(R.bars, r, cfg.capital);
        rows.push(Object.assign({ idea: ideas[i], k: i }, scoreRun(R, r.trades, m, cut)));
      }
    } catch (err) { out.innerHTML = `<p class="note neg">${esc(err.message || String(err))}</p>`; ideasBusy = false; btn.disabled = false; return; }
    ideasBusy = false; btn.disabled = false; btn.textContent = "Find again";
    const verdict = x => { const a = x.net - base.net, c = x.recent - base.recent; return a > 0 && c > 0 ? ["Helps, also on the latest 30%", "pos", 2] : a > 0 ? ["Helps only on older data", "warn", 1] : ["Does not help", "neg", 0]; };
    rows.sort((x, y) => verdict(y)[2] - verdict(x)[2] || (y.net - x.net));
    const d = (v, ref) => { const x = v - ref; return `<span class="${cls(x)}">${x >= 0 ? "+" : ""}${money(x)}</span>`; };
    const cut0 = fmtDate(cut).slice(0, 10);
    out.innerHTML = `<p class="note">Now: net ${money(base.net)}, max drawdown ${pctAbs(base.mdd)}, ${base.n} trades. Latest 30% = from ${cut0}, where it made ${money(base.recent)}. Ideas are tested one at a time; Apply puts one into the settings, then press Run backtest. You can combine ideas by applying more than one.</p>
<div class="ideas">${rows.map(x => { const [vt, vc] = verdict(x); return `<div class="idea"><div class="ih"><b>${esc(x.idea.title)}</b><span class="pill ${vc}">${vt}</span></div>
<div class="iv"><span>Net <b class="${cls(x.net)}">${money(x.net)}</b> (${d(x.net, base.net)})</span><span>Latest 30% <b class="${cls(x.recent)}">${money(x.recent)}</b> (${d(x.recent, base.recent)})</span><span>Max DD ${pctAbs(x.mdd)}</span><span>${x.n} trades · win ${pctAbs(x.win)}</span></div>
<p class="note">${esc(x.idea.why)}</p><button class="btn small" type="button" data-apply="${x.k}">Apply</button></div>`; }).join("")}</div>`;
    out.querySelectorAll("[data-apply]").forEach(el => el.addEventListener("click", () => applyIdea(ideas[+el.dataset.apply], el)));
  }
  function applyIdea(idea, el) {
    const f = idea.form || {};
    for (const [k, v] of Object.entries(f.fields || {})) { const inp = $("#" + k); if (!inp) continue; inp.value = v; inp.dispatchEvent(new Event("change")); }
    if (f.trail) { trailRules = JSON.parse(JSON.stringify(f.trail)); renderTrail(); }
    if (f.parts) { partRules = JSON.parse(JSON.stringify(f.parts)); renderParts(); }
    summarize(); saveForm();
    el.textContent = "Applied ✓"; el.disabled = true;
    setStatus(`"${idea.title}" is in the settings now. Press Run backtest to see the full result.`);
  }

  function renderMonthly() {
    const R = state.res, eq = R.m.eq, b = R.bars, cap = R.cfg.capital;
    const mm = new Map(), ys = new Map();
    let prev = cap, lastKey = null;
    for (let i = 0; i < b.n; i++) {
      const d = new Date(b.t[i] + shiftMs), y = d.getUTCFullYear(), k = y * 12 + d.getUTCMonth();
      if (k !== lastKey) { if (lastKey !== null) prev = eq[i - 1]; lastKey = k; if (!ys.has(y)) ys.set(y, i === 0 ? cap : eq[i - 1]); }
      mm.set(k, { r: prev > 0 ? eq[i] / prev - 1 : 0, end: eq[i] });
    }
    const MN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const vals = [...mm.values()].map(v => Math.abs(v.r)).sort((a, c) => a - c);
    const scale = Math.max(0.02, vals[Math.floor(vals.length * 0.9)] || 0.02);
    const cell = r => { if (r === undefined) return "<td></td>"; const a = Math.min(1, Math.abs(r) / scale) * 55; return `<td style="background:color-mix(in srgb, ${r >= 0 ? "var(--gain)" : "var(--loss)"} ${a.toFixed(0)}%, transparent)">${(r * 100).toFixed(1)}</td>`; };
    $("#monthly").innerHTML = `<thead><tr><th>Year</th>${MN.map(m => `<th style="text-align:center">${m}</th>`).join("")}<th style="text-align:center">Year</th></tr></thead><tbody>` +
      [...ys.keys()].map(y => { let last = null; const cells = MN.map((_, mo) => { const v = mm.get(y * 12 + mo); if (v) last = v.end; return cell(v ? v.r : undefined); }).join(""); const st = ys.get(y); return `<tr><td>${y}</td>${cells}${cell(st > 0 ? last / st - 1 : undefined)}</tr>`; }).join("") + "</tbody>";
  }

  function exitText(t) {
    const q0 = t.qty;
    return t.exits.map(x => `${t.exits.length > 1 ? (/buys$/.test(t.tag || "") ? qtyFmt(x.qty) + " " : Math.round(x.qty / q0 * 100) + "% ") : ""}${x.reason} @ ${px(x.price)}`).join(" · ");
  }
  function renderTrades() {
    const R = state.res, T = R.trades, b = R.bars;
    const shown = T.slice(-500).reverse();
    $("#trades").innerHTML = `<thead><tr><th>#</th><th>Side</th><th>Tag</th><th>Entry time</th><th>Entry</th><th>Qty</th><th>Stop</th><th>Exit time</th><th>Exits</th><th>P&amp;L</th><th>R</th></tr></thead><tbody>` +
      (shown.length ? shown.map(t => `<tr><td>${T.indexOf(t) + 1}</td><td class="${t.dir > 0 ? "pos" : "neg"}">${t.dir > 0 ? "Long" : "Short"}</td><td>${esc(t.tag)}</td><td>${fmtDate(b.t[t.ei])}</td><td>${px(t.entry)}</td><td>${qtyFmt(t.qty)}</td><td>${px(t.sl)}</td><td>${fmtDate(b.t[t.xi])}</td><td class="t">${esc(exitText(t))}</td><td class="${cls(t.pnl)}">${money(t.pnl)}</td><td class="${cls(t.r)}">${t.r == null ? "—" : t.r.toFixed(2)}</td></tr>`).join("")
        : `<tr><td colspan="11" class="t">No trades. The strategy's entry orders never filled in this date range.</td></tr>`) +
      (T.length > 500 ? `<tr><td colspan="11" class="t muted">Showing the latest 500 of ${T.length.toLocaleString("en-IN")} trades. Copy as CSV to get all of them.</td></tr>` : "") + "</tbody>";
    $("#copyTrades").addEventListener("click", () => {
      const csv = "trade,side,tag,entry_time,entry_price,qty,stop_loss,exit_time,avg_exit,exits,fees,pnl,r\n" + T.map((t, i) => [i + 1, t.dir > 0 ? "long" : "short", JSON.stringify(t.tag || ""), fmtDate(b.t[t.ei]), t.entry.toFixed(6), t.qty, t.sl == null ? "" : t.sl.toFixed(6), fmtDate(b.t[t.xi]), t.exit.toFixed(6), JSON.stringify(exitText(t)), t.fees.toFixed(4), t.pnl.toFixed(4), t.r == null ? "" : t.r.toFixed(3)].join(",")).join("\n");
      const btn = $("#copyTrades"), area = $("#copyArea");
      const fallback = () => { area.value = csv; area.hidden = false; area.focus(); area.select(); btn.textContent = "Select all and copy below"; };
      try { navigator.clipboard.writeText(csv).then(() => { btn.textContent = "Copied"; setTimeout(() => (btn.textContent = "Copy all as CSV"), 1600); }, fallback); } catch (e) { fallback(); }
    });
  }

  /* charts: one canvas each, min/max per pixel so spikes are never lost */
  function niceTicks(lo, hi, count) { const span = hi - lo || Math.abs(hi) || 1; const s0 = span / count; const mag = Math.pow(10, Math.floor(Math.log10(s0))); const st = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= s0) || 10 * mag; const out = []; for (let v = Math.ceil(lo / st) * st; v <= hi + 1e-9; v += st) out.push(+v.toFixed(10)); return out; }
  const layouts = {};
  function drawChart(id, { series, markers = [], yFmt = v => short(v), zero = false }) {
    const cv = document.getElementById(id); if (!cv || !cv.clientWidth) return;
    const dpr = window.devicePixelRatio || 1, W = cv.clientWidth, H = +(cv.dataset.h || (cv.dataset.h = cv.getAttribute("height"))); // keep the CSS height: cv.height below overwrites the attribute
    cv.width = W * dpr; cv.height = H * dpr; cv.style.height = H + "px";
    const g = cv.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    const n = series[0].data.length; if (!n) return;
    const padL = 6, padR = 62, padT = 8, padB = 22, pw = W - padL - padR, ph = H - padT - padB;
    let lo = Infinity, hi = -Infinity;
    for (const s of series) for (const v of s.data) if (Number.isFinite(v)) { if (v < lo) lo = v; if (v > hi) hi = v; }
    if (zero) { hi = 0; lo = Math.min(lo, 0); }
    const mg = (hi - lo) * 0.06 || 1; if (!zero) { lo -= mg; hi += mg; } else lo -= mg * 0.3;
    const X = i => padL + (n <= 1 ? pw / 2 : i / (n - 1) * pw), Y = v => padT + (hi - v) / (hi - lo) * ph;
    layouts[id] = { padL, pw, n };
    const fg = css("--muted"), line = css("--line");
    g.font = "11px " + css("--f-mono"); g.textBaseline = "middle"; g.lineWidth = 1;
    for (const v of niceTicks(lo, hi, 4)) { const y = Math.round(Y(v)) + 0.5; g.strokeStyle = line; g.beginPath(); g.moveTo(padL, y); g.lineTo(padL + pw, y); g.stroke(); g.fillStyle = fg; g.fillText(yFmt(v), padL + pw + 8, y); }
    const bars = state.res.bars; g.textBaseline = "alphabetic"; const nt = Math.max(2, Math.min(7, Math.floor(pw / 110)));
    for (let k = 0; k < nt; k++) { const i = Math.round(k / (nt - 1) * (n - 1)); const d = new Date(bars.t[i] + shiftMs); g.fillStyle = fg; g.textAlign = k === 0 ? "left" : k === nt - 1 ? "right" : "center"; g.fillText(`${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`, X(i), H - 6); }
    g.textAlign = "left";
    const cols = Math.max(1, Math.floor(pw));
    for (const s of series) {
      const pts = [];
      if (n <= cols * 2) { for (let i = 0; i < n; i++) if (Number.isFinite(s.data[i])) pts.push([X(i), Y(s.data[i])]); }
      else for (let c = 0; c < cols; c++) {
        const a = Math.floor(c * n / cols), z = Math.min(n, Math.floor((c + 1) * n / cols)); let mn = Infinity, mx = -Infinity, ia = a, iz = a;
        for (let i = a; i < z; i++) { const v = s.data[i]; if (!Number.isFinite(v)) continue; if (v < mn) { mn = v; ia = i; } if (v > mx) { mx = v; iz = i; } }
        if (mn === Infinity) continue;
        if (ia <= iz) { pts.push([padL + c, Y(mn)], [padL + c, Y(mx)]); } else { pts.push([padL + c, Y(mx)], [padL + c, Y(mn)]); }
      }
      if (!pts.length) continue;
      g.beginPath(); pts.forEach(([x, y], k) => (k ? g.lineTo(x, y) : g.moveTo(x, y)));
      if (s.fill) { g.lineTo(pts[pts.length - 1][0], Y(0)); g.lineTo(pts[0][0], Y(0)); g.closePath(); g.fillStyle = s.fill; g.globalAlpha = 0.18; g.fill(); g.globalAlpha = 1; g.beginPath(); pts.forEach(([x, y], k) => (k ? g.lineTo(x, y) : g.moveTo(x, y))); }
      g.strokeStyle = s.color; g.lineWidth = s.width || 1.5; g.lineJoin = "round"; g.stroke();
    }
    for (const mk of markers) { const x = X(mk.i), y = Y(mk.v); g.fillStyle = mk.color; g.beginPath(); if (mk.shape === "up") { g.moveTo(x, y + 4); g.lineTo(x - 5, y + 12); g.lineTo(x + 5, y + 12); } else if (mk.shape === "down") { g.moveTo(x, y - 4); g.lineTo(x - 5, y - 12); g.lineTo(x + 5, y - 12); } else g.arc(x, y, 3, 0, Math.PI * 2); g.fill(); }
    if (state.hover >= 0 && state.hover < n) { const x = Math.round(X(state.hover)) + 0.5; g.strokeStyle = css("--ink"); g.globalAlpha = 0.35; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(x, padT); g.lineTo(x, padT + ph); g.stroke(); g.setLineDash([]); g.globalAlpha = 1; for (const s of series) { const v = s.data[state.hover]; if (Number.isFinite(v)) { g.fillStyle = s.color; g.beginPath(); g.arc(x, Y(v), 3.5, 0, 7); g.fill(); } } }
  }
  let closeArr = null;
  function drawAll() {
    const R = state.res; if (!R || !document.getElementById("cPrice")) return;
    const b = R.bars, M = R.m;
    closeArr = b.c;
    const markers = [];
    if (R.trades.length <= 600) for (const t of R.trades) {
      markers.push({ i: t.ei, v: t.dir > 0 ? b.l[t.ei] : b.h[t.ei], shape: t.dir > 0 ? "up" : "down", color: t.dir > 0 ? css("--gain") : css("--loss") });
      markers.push({ i: t.xi, v: t.exits[t.exits.length - 1].price, shape: "dot", color: css("--muted") });
    }
    drawChart("cPrice", { series: [{ data: closeArr, color: css("--ink"), width: 1.2 }], markers });
    drawChart("cEq", { series: [{ data: M.eq, color: css("--accent"), width: 1.8 }, { data: M.bh, color: css("--bh"), width: 1.2 }] });
    const ddp = M.ddp || (M.ddp = Array.from(M.dd, v => v * 100));
    drawChart("cDD", { series: [{ data: ddp, color: css("--loss"), width: 1.2, fill: css("--loss") }], zero: true, yFmt: v => v.toFixed(0) + "%" });
    readout();
  }
  function readout() {
    const R = state.res, i = state.hover, el = document.getElementById("readout"); if (!el) return;
    if (!R || i < 0) { el.textContent = "Point at a chart to read a candle."; return; }
    const b = D.row(R.bars, i), M = R.m;
    el.innerHTML = `<b>${fmtDate(b.t)}</b> · O ${px(b.open)} H ${px(b.high)} L ${px(b.low)} C <b>${px(b.close)}</b> · Equity <b>${money(M.eq[i])}</b> · DD ${pctAbs(M.dd[i])}${R.inPos[i] ? ' · <span class="pos">in a trade</span>' : ""}`;
  }
  let raf = 0;
  function bindCharts() {
    for (const id of ["cPrice", "cEq", "cDD"]) {
      const c = document.getElementById(id);
      c.addEventListener("pointermove", e => { const L = layouts[id]; if (!L) return; const r = c.getBoundingClientRect(); const i = Math.max(0, Math.min(L.n - 1, Math.round((e.clientX - r.left - L.padL) / L.pw * (L.n - 1)))); if (i === state.hover) return; state.hover = i; cancelAnimationFrame(raf); raf = requestAnimationFrame(drawAll); });
      c.addEventListener("pointerleave", () => { state.hover = -1; drawAll(); });
    }
  }
  let rt = 0; window.addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(drawAll, 100); });
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", drawAll);
  new MutationObserver(drawAll).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

  /* ------------------------------------------------------------------ */
  /* SYNC & BACKUP TAB                                                    */
  /* ------------------------------------------------------------------ */
  $("#sySaveCfg").addEventListener("click", async () => {
    const url = $("#sy-url").value.trim(), key = $("#sy-key").value.trim();
    if (url && !/^https:\/\/[\w.-]+\.supabase\.(co|in)\/?$/.test(url)) { $("#syStatus").textContent = "The URL should look like https://abcd1234.supabase.co"; $("#syStatus").className = "status err"; return; }
    await S.sync.config(url && key ? { url: url.replace(/\/$/, ""), key } : null);
  });
  const authAct = fn => async () => {
    const st = $("#syStatus");
    try { const email = $("#sy-email").value.trim(), pass = $("#sy-pass").value; if (fn !== "signOut" && fn !== "run" && (!email || !pass)) throw new Error("Enter your email and a password."); st.className = "status"; st.textContent = "Working…"; const r = await S.sync[fn](email, pass); if (r === "check-email") { st.textContent = "Account created. Open the email Supabase sent you, confirm, then sign in here."; } $("#sy-pass").value = ""; }
    catch (e) { st.className = "status err"; st.textContent = e.message; }
  };
  $("#sySignIn").addEventListener("click", authAct("signIn"));
  $("#sySignUp").addEventListener("click", authAct("signUp"));
  $("#sySignOut").addEventListener("click", authAct("signOut"));
  $("#sySync").addEventListener("click", authAct("run"));

  $("#bkDown").addEventListener("click", async () => {
    const st = $("#bkStatus");
    try {
      st.textContent = "Preparing…";
      const z = await S.backup(t => (st.textContent = t));
      const url = URL.createObjectURL(new Blob([z], { type: "application/zip" }));
      const a = document.createElement("a"); a.href = url; a.download = `backtest-bench-backup-${new Date().toISOString().slice(0, 10)}.zip`;
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
      st.textContent = `Backup ready (${bytes(z.length)}). If no download started, this view blocks downloads: open the app in its own browser tab.`;
    } catch (e) { st.textContent = e.message; }
  });
  $("#bkFile").addEventListener("change", async e => {
    const f = e.target.files[0]; e.target.value = ""; if (!f) return;
    const st = $("#bkStatus");
    try { st.textContent = "Restoring…"; const r = await S.restore(new Uint8Array(await f.arrayBuffer())); st.textContent = `Restored ${r.added} item${r.added === 1 ? "" : "s"}; ${r.kept} newer ones here were kept.`; }
    catch (err) { st.textContent = err.message; }
  });
  $("#pref-tz").addEventListener("change", async () => { state.prefTz = +$("#pref-tz").value; await S.kv("prefTz", state.prefTz); if (state.res) { const ds = state.datasets.find(x => x.id === $("#b-ds").value); shiftMs = ds && ds.data.tz === "local" ? 0 : state.prefTz * 60000; render(); } });

  /* ------------------------------------------------------------------ */
  /* first run: example strategies                                       */
  /* ------------------------------------------------------------------ */
  const F1_FILE = "f1-votes.js";
  const TEMPLATE = `// Describe the idea here.
// @param FAST = 20  fast EMA length
// @param SLOW = 50  slow EMA length

const close = bars.map(b => b.close);
const fast = ta.ema(close, params.FAST);
const slow = ta.ema(close, params.SLOW);

// 1 = long, -1 = short, 0 = flat. A change is traded at the next candle's open.
let pos = 0;
return bars.map((b, i) => {
  if (ta.crossAbove(fast, slow, i)) pos = 1;
  else if (ta.crossBelow(fast, slow, i)) pos = 0;
  return pos;
});
`;
  async function seed() {
    if (!(await S.kv("seededF1"))) {
      try {
        const r = await fetch(F1_FILE);
        if (r.ok) {
          await S.save("strategy", S.uid(), { name: "F1 votes (4H)", code: await r.text() });
          await S.save("preset", S.uid(), { name: "F1 Binance perp", fields: { "m-capital": "5000", "m-cur": "$", "m-feeIn": "0.05", "m-feeOut": "0.05", "m-gst": "", "m-slip": "0.02", "m-funding": "0.01", "m-sizeMode": "strategy", "m-sizeVal": "", "m-slMode": "strategy", "m-slVal": "", "m-tpMode": "strategy", "m-tpVal": "", "m-dir": "both", "m-maxOpen": "", "m-maxBars": "", "m-qtyRound": "down", "m-qtyStep": "", "m-minQty": "", "m-tick": "" }, trail: [], parts: [] });
          await S.kv("seededF1", true);
        }
      } catch (e) { /* offline: try next time */ }
    }
    if (await S.kv("seeded")) return;
    const add = async (file, name) => { try { const r = await fetch(file); if (r.ok) await S.save("strategy", S.uid(), { name, code: await r.text() }); } catch (e) { /* offline first run */ } };
    await add("super-cpr.js", "Super CPR");
    await S.save("strategy", S.uid(), { name: "EMA crossover (example)", code: TEMPLATE });
    await S.save("preset", S.uid(), { name: "Super CPR live", fields: { "m-capital": "1000", "m-cur": "$", "m-feeIn": "0.016", "m-feeOut": "0.04", "m-gst": "", "m-slip": "0", "m-sizeMode": "riskAmt", "m-sizeVal": "6.5", "m-slMode": "strategy", "m-slVal": "", "m-tpMode": "none", "m-tpVal": "", "m-dir": "both", "m-maxOpen": "", "m-maxBars": "", "m-qtyRound": "nearest", "m-qtyStep": "", "m-minQty": "", "m-tick": "" }, trail: [{ type: "be", at: 1, atUnit: "R", offset: 0.1, offsetUnit: "R" }, { type: "step", every: 1, unit: "R", start: 2 }, { type: "step", every: 10, unit: "money", start: 2 }], parts: [] });
    await S.kv("seeded", true);
  }

  /* ------------------------------------------------------------------ */
  /* boot                                                                 */
  /* ------------------------------------------------------------------ */
  (async () => {
    let view = location.hash.slice(1);
    if (!VIEWS.includes(view)) { try { view = localStorage.getItem("bb.view") || "backtest"; } catch (e) { view = "backtest"; } }
    show(view);
    renderTrail(); renderParts(); onSizeMode();
    await seed();
    state.prefTz = (await S.kv("prefTz")) || 0; $("#pref-tz").value = String(state.prefTz);
    const form = await S.kv("form");
    if (form) applyValues(form);
    await reload();
    const cfg = await S.sync.config();
    if (cfg) { $("#sy-url").value = cfg.url; $("#sy-key").value = cfg.key; }
    renderSync();
    S.sync.connect().then(() => S.sync.run()).catch(() => {});
    window.addEventListener("online", () => S.sync.run());
    if (!(await S.isPersistent())) $("#storeInfo").textContent = "This browser is not keeping data between visits (private window?). Use sync or a normal window.";
    else if (navigator.storage && navigator.storage.estimate) {
      try { if (navigator.storage.persist) await navigator.storage.persist(); const e = await navigator.storage.estimate(); $("#storeInfo").textContent = `This device: ${bytes(e.usage || 0)} used of about ${bytes(e.quota || 0)} available to the app.`; } catch (e) { /* ignore */ }
    }
    if ("serviceWorker" in navigator && location.protocol === "https:" && !/claude|claudeusercontent/.test(location.host)) navigator.serviceWorker.register("sw.js").catch(() => {});
  })();
})();
