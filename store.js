/* Backtest Bench storage.
   Items: {kind: "dataset"|"strategy"|"preset", id, data, updatedAt, deleted} in IndexedDB, synced to the user's Supabase.
   Candles: one compressed file per calendar month. Locally under blobs["<id>/<YYYY-MM>"], online under
   storage bb-data/<user>/<id>/<YYYY-MM>.bb. A dataset's data.chunks lists its months with a revision each.
   data.storage: "device" (every device keeps a copy) or "online" (kept only online, loaded when needed). */
(function (root) {
  "use strict";
  const DB_NAME = "backtest-bench", VER = 1, BUCKET = "bb-data", TABLE = "bb_items";
  let dbp = null, memory = null;
  const D = () => root.BBData;

  function idb() {
    if (memory) return Promise.resolve(null);
    if (!dbp) dbp = new Promise(res => {
      let r;
      try { r = indexedDB.open(DB_NAME, VER); } catch (e) { memory = { items: new Map(), blobs: new Map(), kv: new Map() }; return res(null); }
      r.onupgradeneeded = () => { const d = r.result; for (const s of ["items", "blobs", "kv"]) if (!d.objectStoreNames.contains(s)) d.createObjectStore(s); };
      r.onsuccess = () => res(r.result);
      r.onerror = () => { memory = { items: new Map(), blobs: new Map(), kv: new Map() }; res(null); };
    });
    return dbp;
  }
  async function getAll(store) {
    const d = await idb();
    if (!d) return [...memory[store].values()];
    return new Promise((res, rej) => { const t = d.transaction(store, "readonly"); const q = t.objectStore(store).getAll(); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
  }
  async function keysOf(store) {
    const d = await idb();
    if (!d) return [...memory[store].keys()];
    return new Promise((res, rej) => { const t = d.transaction(store, "readonly"); const q = t.objectStore(store).getAllKeys(); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
  }
  async function put(store, key, val) {
    const d = await idb();
    if (!d) { memory[store].set(key, val); return; }
    return new Promise((res, rej) => { const t = d.transaction(store, "readwrite"); t.objectStore(store).put(val, key); t.oncomplete = () => res(); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error || new Error("Storage is full on this device.")); });
  }
  async function del(store, key) {
    const d = await idb();
    if (!d) { memory[store].delete(key); return; }
    return new Promise((res, rej) => { const t = d.transaction(store, "readwrite"); t.objectStore(store).delete(key); t.oncomplete = () => res(); t.onerror = () => rej(t.error); });
  }
  async function getOne(store, key) {
    const d = await idb();
    if (!d) return memory[store].get(key);
    return new Promise((res, rej) => { const t = d.transaction(store, "readonly"); const q = t.objectStore(store).get(key); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
  }

  const listeners = new Set();
  const emit = what => { for (const f of listeners) try { f(what); } catch (e) { /* ignore */ } };
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const ck = (id, m) => id + "/" + m;
  let cache = { key: null, cols: null };
  const dropCache = id => { if (cache.key && cache.key.startsWith(id + "|")) cache = { key: null, cols: null }; };

  function summarize(d) {
    const ms = Object.keys(d.chunks || {}).sort();
    d.rows = ms.reduce((a, m) => a + d.chunks[m].rows, 0);
    d.size = ms.reduce((a, m) => a + d.chunks[m].size, 0);
    d.first = ms.length ? d.chunks[ms[0]].first : null;
    d.last = ms.length ? d.chunks[ms[ms.length - 1]].last : null;
    d.v = 2;
    return d;
  }
  async function deleteLocalChunks(id, data) {
    for (const m of Object.keys((data && data.chunks) || {})) await del("blobs", ck(id, m));
    await del("blobs", id); // single-file format of version 1
    dropCache(id);
  }

  const Store = {
    uid,
    onChange(f) { listeners.add(f); return () => listeners.delete(f); },
    isPersistent: async () => !!(await idb()),

    async list(kind) {
      const all = await getAll("items");
      return all.filter(x => x.kind === kind && !x.deleted).sort((a, b) => String(a.data.name || "").localeCompare(String(b.data.name || "")));
    },
    async item(kind, id) { const x = await getOne("items", kind + ":" + id); return x && !x.deleted ? x : null; },
    async save(kind, id, data, opts = {}) {
      const it = { kind, id, data, updatedAt: opts.updatedAt || Date.now(), deleted: false, dirty: !opts.fromSync };
      await put("items", kind + ":" + id, it);
      if (!opts.quiet) emit(kind);
      if (!opts.fromSync) Sync.schedule();
      return it;
    },
    async remove(kind, id) {
      const old = await getOne("items", kind + ":" + id);
      await put("items", kind + ":" + id, { kind, id, data: { name: old && old.data ? old.data.name : "", chunks: old && old.data ? old.data.chunks : undefined }, updatedAt: Date.now(), deleted: true, dirty: true });
      if (kind === "dataset") await deleteLocalChunks(id, old && old.data);
      emit(kind); Sync.schedule();
    },
    async kv(key, val) { if (val === undefined) return getOne("kv", key); await put("kv", key, val); },

    /* ---------------- candles ---------------- */
    /** Write months of candle rows ({t, open, ...}) into dataset `id` and save its details. */
    async saveMonths(id, data, months, opts = {}) {
      data.chunks = Object.assign({}, data.chunks);
      for (const [m, rows] of months) {
        if (!rows.length) continue;
        const u8 = D().encode(rows);
        await put("blobs", ck(id, m), u8);
        data.chunks[m] = { rows: rows.length, rev: uid(), size: u8.length, first: rows[0].t, last: rows[rows.length - 1].t };
      }
      summarize(data);
      dropCache(id);
      return Store.save("dataset", id, data, opts);
    },
    /** Candle rows of one month (objects), for merging new data in. */
    async monthRows(id, m) {
      let u8 = await getOne("blobs", ck(id, m));
      if (!u8) u8 = await Sync.download(`${id}/${m}.bb`);
      return D().decode(u8);
    },
    /** Candles of dataset `id` overlapping [lo, hi] (ms), as columns. Online-only months are downloaded. */
    async load(id, lo = -Infinity, hi = Infinity, onProgress) {
      let it = await Store.item("dataset", id);
      if (!it) throw new Error("This data no longer exists.");
      if (!it.data.chunks) it = await Store.migrate(it, onProgress);
      const ch = it.data.chunks || {};
      const months = Object.keys(ch).sort().filter(m => D().monthEnd(m) >= lo && D().monthStart(m) <= hi);
      if (!months.length) return null;
      const key = id + "|" + months.map(m => m + ":" + ch[m].rev).join(",");
      if (cache.key === key) return cache.cols;
      cache = { key: null, cols: null };
      const list = [];
      for (let k = 0; k < months.length; k++) {
        const m = months[k];
        let u8 = await getOne("blobs", ck(id, m));
        if (!u8) {
          onProgress && onProgress(`Downloading ${m} (${k + 1} of ${months.length})…`);
          u8 = await Sync.download(`${id}/${m}.bb`);
          if (it.data.storage !== "online") await put("blobs", ck(id, m), u8);
        } else if (onProgress && k % 12 === 0) onProgress(`Reading data (${k + 1} of ${months.length} months)…`);
        list.push(D().decodeCols(u8));
      }
      const cols = D().concatCols(list);
      cache = { key, cols };
      return cols;
    },
    /** Version 1 kept a dataset as one file; split it into months once. */
    async migrate(it, onProgress) {
      let u8 = await getOne("blobs", it.id);
      if (!u8) { onProgress && onProgress("Downloading data…"); u8 = await Sync.download(`${it.id}.bb`); }
      onProgress && onProgress("Updating the data to the new monthly format…");
      const rows = D().decode(u8);
      const data = Object.assign({}, it.data, { storage: it.data.storage || "device" });
      delete data.blobRev;
      const saved = await Store.saveMonths(it.id, data, D().splitByMonth(rows));
      await del("blobs", it.id);
      return saved;
    },
    /** Switch a dataset between "device" (copy on every device) and "online" (online only). */
    async setStorage(id, mode, onProgress) {
      let cur = await Store.item("dataset", id); if (!cur) return;
      if (!cur.data.chunks) cur = await Store.migrate(cur, onProgress);
      if (mode === "online") {
        if (!(await Sync.user())) throw new Error("Sign in under Sync & backup first. Online-only data needs your Supabase project.");
        await Store.save("dataset", id, Object.assign({}, cur.data, { storage: "online" }));
        await Sync.run(); // uploads anything missing, then removes the copy on this device
      } else {
        const ms = Object.keys(cur.data.chunks || {}).sort();
        for (let k = 0; k < ms.length; k++) if (!(await getOne("blobs", ck(id, ms[k])))) { onProgress && onProgress(`Downloading ${ms[k]} (${k + 1} of ${ms.length})…`); await put("blobs", ck(id, ms[k]), await Sync.download(`${id}/${ms[k]}.bb`)); }
        await Store.save("dataset", id, Object.assign({}, cur.data, { storage: "device" }));
      }
    },
    async localBytes(id) {
      const ks = (await keysOf("blobs")).filter(k => k === id || String(k).startsWith(id + "/"));
      let n = 0; for (const k of ks) { const b = await getOne("blobs", k); n += b ? b.length : 0; }
      return n;
    },

    /* ---------------- backup ---------------- */
    async backup(onProgress) {
      const items = (await getAll("items")).filter(x => !x.deleted);
      const files = { "backup.json": root.fflate.strToU8(JSON.stringify({ app: "backtest-bench", version: 2, created: Date.now(), items })) };
      for (const it of items) if (it.kind === "dataset") {
        if (!it.data.chunks) { const b = await getOne("blobs", it.id); if (b) files["data/" + it.id + ".bb"] = [b, { level: 0 }]; continue; }
        const ms = Object.keys(it.data.chunks).sort();
        for (let k = 0; k < ms.length; k++) {
          let b = await getOne("blobs", ck(it.id, ms[k]));
          if (!b) { onProgress && onProgress(`Downloading ${it.data.name} ${ms[k]}…`); b = await Sync.download(`${it.id}/${ms[k]}.bb`); }
          files[`data/${it.id}/${ms[k]}.bb`] = [b, { level: 0 }];
        }
      }
      return root.fflate.zipSync(files);
    },
    async restore(u8) {
      const z = root.fflate.unzipSync(u8);
      if (!z["backup.json"]) throw new Error("This file is not a Backtest Bench backup.");
      const j = JSON.parse(root.fflate.strFromU8(z["backup.json"]));
      let added = 0, kept = 0;
      for (const it of j.items || []) {
        const cur = await getOne("items", it.kind + ":" + it.id);
        if (cur && cur.updatedAt >= it.updatedAt) { kept++; continue; }
        if (it.kind === "dataset") {
          if (it.data.chunks) {
            let ok = true;
            for (const m of Object.keys(it.data.chunks)) { const b = z[`data/${it.id}/${m}.bb`]; if (!b) { ok = false; break; } await put("blobs", ck(it.id, m), b); }
            if (!ok) continue;
            it.data = Object.assign({}, it.data, { storage: "device" });
          } else { const b = z["data/" + it.id + ".bb"]; if (!b) continue; await put("blobs", it.id, b); }
          dropCache(it.id);
        }
        await put("items", it.kind + ":" + it.id, Object.assign({}, it, { dirty: true, deleted: false, updatedAt: Date.now() }));
        added++;
      }
      emit("all"); Sync.schedule();
      return { added, kept };
    },
  };

  /* ------------------------------------------------------------------ */
  /* Sync with the user's Supabase project                               */
  /* ------------------------------------------------------------------ */
  let client = null, timer = null, running = null, again = false;
  const Sync = {
    status: { state: "off", message: "Sync is not set up. Data is saved on this device only." },
    setStatus(state, message) { Sync.status = { state, message, at: Date.now() }; emit("sync"); },
    async config(cfg) {
      if (cfg === undefined) return (await Store.kv("sync")) || null;
      await Store.kv("sync", cfg);
      client = null;
      return Sync.connect();
    },
    async connect() {
      const cfg = await Sync.config();
      if (!cfg || !cfg.url || !cfg.key) { Sync.setStatus("off", "Sync is not set up. Data is saved on this device only."); return null; }
      if (!root.supabase) { Sync.setStatus("error", "The sync library did not load. Check the internet connection."); return null; }
      if (!client) client = root.supabase.createClient(cfg.url.trim(), cfg.key.trim(), { auth: { persistSession: true, autoRefreshToken: true, storageKey: "bb-auth" } });
      const { data } = await client.auth.getSession();
      if (!data.session) Sync.setStatus("signedout", "Sign in to sync between your devices.");
      else if (Sync.status.state !== "syncing") Sync.setStatus("ready", "Signed in as " + data.session.user.email);
      return client;
    },
    async user() { const c = client || (await Sync.connect()); if (!c) return null; const { data } = await c.auth.getSession(); return data.session ? data.session.user : null; },
    async signIn(email, password) {
      const c = await Sync.connect(); if (!c) throw new Error("Add your Supabase project URL and key first.");
      const { error } = await c.auth.signInWithPassword({ email, password });
      if (error) throw new Error(error.message === "Invalid login credentials" ? "Email or password is wrong." : error.message);
      Sync.setStatus("ready", "Signed in as " + email);
      return Sync.run();
    },
    async signUp(email, password) {
      const c = await Sync.connect(); if (!c) throw new Error("Add your Supabase project URL and key first.");
      const { data, error } = await c.auth.signUp({ email, password });
      if (error) throw new Error(error.message);
      if (!data.session) return "check-email";
      Sync.setStatus("ready", "Signed in as " + email);
      await Sync.run();
      return "ok";
    },
    async signOut() { if (client) await client.auth.signOut(); Sync.setStatus("signedout", "Signed out. Data on this device stays; online-only data needs sign-in."); },
    schedule(ms = 2500) { clearTimeout(timer); timer = setTimeout(() => Sync.run().catch(() => {}), ms); },

    /** Download one file of this user's data folder. */
    async download(path) {
      const u = await Sync.user();
      if (!u) throw new Error("This data is kept online. Sign in under Sync & backup to load it.");
      const { data, error } = await client.storage.from(BUCKET).download(`${u.id}/${path}`);
      if (error || !data) throw new Error("Could not download the data" + (error && error.message ? ": " + error.message : ". Check the internet connection."));
      return new Uint8Array(await data.arrayBuffer());
    },
    async upload(u, path, u8) {
      const { error } = await client.storage.from(BUCKET).upload(`${u.id}/${path}`, new Blob([u8], { type: "application/octet-stream" }), { upsert: true, contentType: "application/octet-stream" });
      if (error) throw error;
    },
    async removeFiles(u, paths) {
      for (let i = 0; i < paths.length; i += 100) await client.storage.from(BUCKET).remove(paths.slice(i, i + 100).map(p => `${u.id}/${p}`));
    },

    async run() {
      if (running) { again = true; return running; }
      again = false;
      running = (async () => {
        const c = client || (await Sync.connect());
        if (!c) return;
        const u = await Sync.user();
        if (!u) return;
        if (typeof navigator !== "undefined" && navigator.onLine === false) { Sync.setStatus("offline", "Offline. Changes will sync when you are back online."); return; }
        Sync.setStatus("syncing", "Syncing…");
        const remote = new Map();
        for (let from = 0; ; from += 1000) {
          const { data, error } = await c.from(TABLE).select("kind,id,updated_at,deleted,data").range(from, from + 999);
          if (error) throw error;
          for (const r of data) remote.set(r.kind + ":" + r.id, r);
          if (data.length < 1000) break;
        }
        const local = new Map((await getAll("items")).map(x => [x.kind + ":" + x.id, x]));
        const keys = new Set([...remote.keys(), ...local.keys()]);
        let down = 0, up = 0;
        for (const key of keys) {
          const L = local.get(key), R = remote.get(key);
          const rT = R ? +R.updated_at : -1, lT = L ? L.updatedAt : -1;
          if (R && rT > lT) {
            /* ---- remote is newer ---- */
            if (R.kind === "dataset") {
              if (R.deleted) await deleteLocalChunks(R.id, L && L.data);
              else if (R.data.chunks) {
                const lc = (L && L.data && L.data.chunks) || {}, rc = R.data.chunks;
                for (const m of Object.keys(lc)) if (!rc[m] || rc[m].rev !== lc[m].rev) await del("blobs", ck(R.id, m));
                if (R.data.storage !== "online") {
                  const ms = Object.keys(rc).sort();
                  for (let k = 0; k < ms.length; k++) {
                    const m = ms[k];
                    if (lc[m] && lc[m].rev === rc[m].rev && (await getOne("blobs", ck(R.id, m)))) continue;
                    Sync.setStatus("syncing", `Downloading ${R.data.name || "data"} ${m}…`);
                    await put("blobs", ck(R.id, m), await Sync.download(`${R.id}/${m}.bb`));
                  }
                } else for (const m of Object.keys(rc)) await del("blobs", ck(R.id, m));
                await del("blobs", R.id);
                dropCache(R.id);
              } else if (!L || !L.data || L.data.blobRev !== R.data.blobRev || !(await getOne("blobs", R.id))) {
                Sync.setStatus("syncing", `Downloading ${R.data.name || "data"}…`);
                await put("blobs", R.id, await Sync.download(`${R.id}.bb`));
              }
            }
            await put("items", key, { kind: R.kind, id: R.id, data: R.data || {}, updatedAt: rT, deleted: !!R.deleted, dirty: false });
            down++;
          } else if (L && (lT > rT || L.dirty)) {
            /* ---- local is newer ---- */
            if (L.kind === "dataset") {
              const rc = (R && R.data && R.data.chunks) || {};
              if (L.deleted) {
                const { data: files } = await c.storage.from(BUCKET).list(`${u.id}/${L.id}`, { limit: 1000 });
                await Sync.removeFiles(u, [`${L.id}.bb`, ...(files || []).map(f => `${L.id}/${f.name}`)]);
              } else if (L.data.chunks) {
                const lc = L.data.chunks, ms = Object.keys(lc).sort();
                for (let k = 0; k < ms.length; k++) {
                  const m = ms[k];
                  if (rc[m] && rc[m].rev === lc[m].rev) continue;
                  const b = await getOne("blobs", ck(L.id, m));
                  if (!b) continue;
                  Sync.setStatus("syncing", `Uploading ${L.data.name || "data"} ${m} (${k + 1} of ${ms.length})…`);
                  await Sync.upload(u, `${L.id}/${m}.bb`, b);
                }
                const gone = Object.keys(rc).filter(m => !lc[m]).map(m => `${L.id}/${m}.bb`);
                if (R && R.data && R.data.blobRev) gone.push(`${L.id}.bb`);
                if (gone.length) await Sync.removeFiles(u, gone);
              } else if (!R || !R.data || R.data.blobRev !== L.data.blobRev) {
                const b = await getOne("blobs", L.id);
                if (b) { Sync.setStatus("syncing", `Uploading ${L.data.name || "data"}…`); await Sync.upload(u, `${L.id}.bb`, b); }
              }
            }
            const { error } = await c.from(TABLE).upsert({ user_id: u.id, kind: L.kind, id: L.id, data: L.data, updated_at: L.updatedAt, deleted: !!L.deleted }, { onConflict: "user_id,kind,id" });
            if (error) throw error;
            await put("items", key, Object.assign({}, L, { dirty: false }));
            if (L.kind === "dataset" && !L.deleted && L.data.storage === "online" && L.data.chunks) for (const m of Object.keys(L.data.chunks)) await del("blobs", ck(L.id, m));
            up++;
          }
        }
        if (down) emit("all");
        emit("dataset");
        Sync.setStatus("ready", `Synced${up || down ? ` (${up} up, ${down} down)` : ""} · ${new Date().toLocaleTimeString()}`);
      })().catch(e => {
        const msg = (e && e.message) || String(e);
        Sync.setStatus("error", /fetch|network/i.test(msg) ? "Could not reach the sync server. Changes are kept on this device." : "Sync failed: " + msg);
      }).finally(() => { running = null; if (again) { again = false; Sync.schedule(500); } });
      return running;
    },
  };

  Store.sync = Sync;
  root.BBStore = Store;
})(typeof self !== "undefined" ? self : this);
