/* Backtest Bench storage: local first (IndexedDB), optional sync to the user's own Supabase project.
   Items: {kind: "dataset"|"strategy"|"preset", id, data, updatedAt, deleted}
   Dataset candles are stored separately as compact gzip blobs, keyed by dataset id. */
(function (root) {
  "use strict";
  const DB_NAME = "backtest-bench", VER = 1, BUCKET = "bb-data", TABLE = "bb_items";
  let dbp = null, memory = null;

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
      emit(kind); if (!opts.fromSync) Sync.schedule();
      return it;
    },
    async remove(kind, id) {
      const old = await getOne("items", kind + ":" + id);
      await put("items", kind + ":" + id, { kind, id, data: { name: old && old.data ? old.data.name : "" }, updatedAt: Date.now(), deleted: true, dirty: true });
      if (kind === "dataset") { await del("blobs", id); cache.delete(id); }
      emit(kind); Sync.schedule();
    },
    async blob(id) { return getOne("blobs", id); },
    async saveBlob(id, u8) { await put("blobs", id, u8); cache.delete(id); },
    async kv(key, val) { if (val === undefined) return getOne("kv", key); await put("kv", key, val); },

    /* candles of a dataset, decoded once per session */
    async bars(id) {
      if (cache.has(id)) return cache.get(id);
      const u8 = await getOne("blobs", id);
      if (!u8) return null;
      const bars = root.BBData.decode(u8);
      cache.set(id, bars);
      return bars;
    },
    cacheBars(id, bars) { cache.set(id, bars); },

    /* backup: one zip with every item, setting and dataset */
    async backup() {
      const items = (await getAll("items")).filter(x => !x.deleted);
      const files = { "backup.json": root.fflate.strToU8(JSON.stringify({ app: "backtest-bench", version: 1, created: Date.now(), items })) };
      for (const it of items) if (it.kind === "dataset") { const b = await getOne("blobs", it.id); if (b) files["data/" + it.id + ".bb"] = [b, { level: 0 }]; }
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
        if (it.kind === "dataset") { const b = z["data/" + it.id + ".bb"]; if (!b) continue; await put("blobs", it.id, b); cache.delete(it.id); }
        await put("items", it.kind + ":" + it.id, Object.assign({}, it, { dirty: true, deleted: false }));
        added++;
      }
      emit("all"); Sync.schedule();
      return { added, kept };
    },
  };
  const cache = new Map();

  /* ------------------------------------------------------------------ */
  /* Sync with the user's Supabase project                               */
  /* ------------------------------------------------------------------ */
  let client = null, timer = null, running = null;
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
      else Sync.setStatus("ready", "Signed in as " + data.session.user.email);
      return client;
    },
    async user() { if (!client) return null; const { data } = await client.auth.getSession(); return data.session ? data.session.user : null; },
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
    async signOut() { if (client) await client.auth.signOut(); Sync.setStatus("signedout", "Signed out. Data stays on this device."); },
    schedule(ms = 2500) { clearTimeout(timer); timer = setTimeout(() => Sync.run().catch(() => {}), ms); },

    async run() {
      if (running) return running;
      running = (async () => {
        const c = client || (await Sync.connect());
        if (!c) return;
        const u = await Sync.user();
        if (!u) return;
        if (typeof navigator !== "undefined" && navigator.onLine === false) { Sync.setStatus("offline", "Offline. Changes will sync when you are back online."); return; }
        Sync.setStatus("syncing", "Syncing…");
        // remote rows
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
            // remote is newer
            if (R.deleted) { await put("items", key, { kind: R.kind, id: R.id, data: R.data || {}, updatedAt: rT, deleted: true, dirty: false }); if (R.kind === "dataset") { await del("blobs", R.id); cache.delete(R.id); } }
            else {
              if (R.kind === "dataset" && (!L || !L.data || L.data.blobRev !== R.data.blobRev || !(await getOne("blobs", R.id)))) {
                Sync.setStatus("syncing", `Downloading ${R.data.name || "data"}…`);
                const { data: blob, error } = await c.storage.from(BUCKET).download(`${u.id}/${R.id}.bb`);
                if (error) throw error;
                await put("blobs", R.id, new Uint8Array(await blob.arrayBuffer())); cache.delete(R.id);
              }
              await put("items", key, { kind: R.kind, id: R.id, data: R.data, updatedAt: rT, deleted: false, dirty: false });
            }
            down++;
          } else if (L && (lT > rT || L.dirty)) {
            // local is newer
            if (L.kind === "dataset") {
              if (L.deleted) await c.storage.from(BUCKET).remove([`${u.id}/${L.id}.bb`]);
              else if (!R || !R.data || R.data.blobRev !== L.data.blobRev) {
                const b = await getOne("blobs", L.id);
                if (b) {
                  Sync.setStatus("syncing", `Uploading ${L.data.name || "data"}…`);
                  const { error } = await c.storage.from(BUCKET).upload(`${u.id}/${L.id}.bb`, new Blob([b], { type: "application/octet-stream" }), { upsert: true, contentType: "application/octet-stream" });
                  if (error) throw error;
                }
              }
            }
            const { error } = await c.from(TABLE).upsert({ user_id: u.id, kind: L.kind, id: L.id, data: L.data, updated_at: L.updatedAt, deleted: !!L.deleted }, { onConflict: "user_id,kind,id" });
            if (error) throw error;
            await put("items", key, Object.assign({}, L, { dirty: false }));
            up++;
          }
        }
        if (down) emit("all");
        Sync.setStatus("ready", `Synced${up || down ? ` (${up} up, ${down} down)` : ""} · ${new Date().toLocaleTimeString()}`);
      })().catch(e => {
        const msg = (e && e.message) || String(e);
        Sync.setStatus("error", /fetch|network/i.test(msg) ? "Could not reach the sync server. Changes are kept on this device." : "Sync failed: " + msg);
      }).finally(() => { running = null; });
      return running;
    },
  };

  Store.sync = Sync;
  root.BBStore = Store;
})(typeof self !== "undefined" ? self : this);
