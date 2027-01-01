/* AI Closet & Stylist — vanilla JS, no build step. */
(function () {
  "use strict";

  // ======================================================================
  // Constants
  // ======================================================================
  var CATEGORIES = [
    { id: "top", label: "Tops" },
    { id: "bottom", label: "Bottoms" },
    { id: "dress", label: "Dresses" },
    { id: "outerwear", label: "Outerwear" },
    { id: "shoes", label: "Shoes" },
    { id: "bag", label: "Bags" },
    { id: "accessory", label: "Accessories" },
    { id: "jewelry", label: "Jewelry" },
    { id: "other", label: "Other" }
  ];
  var FORMALITY = ["very casual", "casual", "smart casual", "business", "formal"];
  var SEASONS = ["spring", "summer", "fall", "winter"];
  var PATTERNS = ["solid", "striped", "checked", "plaid", "floral", "graphic", "printed", "polka dot", "animal", "colorblock", "other"];
  var OCCASIONS = ["Everyday", "Work", "Dinner", "Date", "Errands", "Flight", "Workout"].map(function (id) { return { id: id }; });
  var MORE_OCCASIONS = ["Brunch", "Night out", "Wedding guest", "Party", "Beach"];
  var WEATHER = ["Hot", "Mild", "Cool", "Rainy"];

  var LS = { key: "aicloset.openaiKey", settings: "aicloset.settings", demo: "aicloset.demo" };
  var DEFAULT_SETTINGS = {
    closetName: "My wardrobe",
    visionModel: "gpt-6-luna",
    imageModel: "gpt-image-2.5-flare",
    imageQuality: "medium",
    autoFlat: false
  };

  // ======================================================================
  // Small utilities
  // ======================================================================
  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function uid(prefix) {
    var r = Math.random().toString(36).slice(2, 8);
    return (prefix || "id") + "_" + Date.now().toString(36) + r;
  }
  function cap(s) { s = String(s || ""); return s.charAt(0).toUpperCase() + s.slice(1); }
  function catLabel(id) {
    for (var i = 0; i < CATEGORIES.length; i++) if (CATEGORIES[i].id === id) return CATEGORIES[i].label;
    return "Other";
  }
  function lsGet(k, fallback) {
    try { var v = localStorage.getItem(k); return v == null ? fallback : v; } catch (e) { return fallback; }
  }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* private mode */ } }
  function lsDel(k) { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } }

  var toastTimer = null;
  function toast(msg, isErr) {
    var root = $("#toastRoot");
    root.innerHTML = '<div class="toast' + (isErr ? " err" : "") + '">' + esc(msg) + "</div>";
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { root.innerHTML = ""; }, isErr ? 5200 : 2800);
  }

  function blobToDataURL(blob) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(r.result); };
      r.onerror = function () { reject(r.error); };
      r.readAsDataURL(blob);
    });
  }
  function dataURLToBlob(dataURL) {
    var parts = String(dataURL).split(",");
    var mime = (parts[0].match(/data:([^;]+)/) || [])[1] || "application/octet-stream";
    var bin = atob(parts[1] || "");
    var arr = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: mime });
  }
  function svgBlob(svg) { return new Blob([svg], { type: "image/svg+xml" }); }

  function loadImage(src) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { reject(new Error("Could not read that image.")); };
      img.src = src;
    });
  }

  // Resize/compress a photo so storage and API uploads stay small. Returns a JPEG blob.
  function compressImage(blob, maxSide, quality) {
    maxSide = maxSide || 1280;
    quality = quality || 0.86;
    var url = URL.createObjectURL(blob);
    return loadImage(url).then(function (img) {
      var w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
      if (!w || !h) { w = 800; h = 800; }
      var scale = Math.min(1, maxSide / Math.max(w, h));
      var cw = Math.max(1, Math.round(w * scale)), ch = Math.max(1, Math.round(h * scale));
      var c = document.createElement("canvas");
      c.width = cw; c.height = ch;
      var ctx = c.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, cw, ch);
      ctx.drawImage(img, 0, 0, cw, ch);
      URL.revokeObjectURL(url);
      return new Promise(function (resolve) {
        c.toBlob(function (b) { resolve(b || blob); }, "image/jpeg", quality);
      });
    }, function (err) { URL.revokeObjectURL(url); throw err; });
  }

  // ======================================================================
  // IndexedDB
  // ======================================================================
  var DB_NAME = "ai-closet", DB_VERSION = 1;
  var dbPromise = null;
  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve, reject) {
      if (!window.indexedDB) { reject(new Error("This browser does not support local storage for the closet (IndexedDB).")); return; }
      var req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains("items")) db.createObjectStore("items", { keyPath: "id" });
        if (!db.objectStoreNames.contains("inspo")) db.createObjectStore("inspo", { keyPath: "id" });
        if (!db.objectStoreNames.contains("outfits")) db.createObjectStore("outfits", { keyPath: "id" });
        if (!db.objectStoreNames.contains("kv")) db.createObjectStore("kv", { keyPath: "key" });
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error || new Error("Could not open the closet database.")); };
    });
    return dbPromise;
  }
  function tx(store, mode, fn) {
    return openDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        var t = db.transaction(store, mode);
        var s = t.objectStore(store);
        var req = fn(s);
        t.oncomplete = function () { resolve(req && "result" in req ? req.result : undefined); };
        t.onerror = function () { reject(t.error); };
        t.onabort = function () { reject(t.error || new Error("Storage operation aborted")); };
      });
    });
  }
  var dbAll = function (store) { return tx(store, "readonly", function (s) { return s.getAll(); }); };
  var dbPut = function (store, val) { return tx(store, "readwrite", function (s) { return s.put(val); }); };
  var dbDel = function (store, key) { return tx(store, "readwrite", function (s) { return s.delete(key); }); };
  var dbClear = function (store) { return tx(store, "readwrite", function (s) { return s.clear(); }); };
  function kvGet(key) {
    return tx("kv", "readonly", function (s) { return s.get(key); }).then(function (r) { return r ? r.value : undefined; });
  }
  function kvSet(key, value) { return dbPut("kv", { key: key, value: value }); }

  // ======================================================================
  // App state
  // ======================================================================
  var state = {
    items: [],
    inspo: [],
    outfits: [],
    profile: null,
    gaps: null,
    settings: Object.assign({}, DEFAULT_SETTINGS),
    demo: false,
    tab: "looks",
    filter: { q: "", category: "all", season: "all", formality: "all" },
    queue: [],
    style: { occasion: "Everyday", custom: "", weather: "", vibe: "", result: null, loading: false, history: [], error: "", useInspo: true, anchor: "" },
    looks: { view: "gallery", filter: "all", layer: "any", limit: 12 },
    plan: { selected: "", month: "" },
    check: "gaps",
    urls: new Map() // blob -> object URL cache
  };

  function apiKey() { return (lsGet(LS.key, "") || "").trim(); }
  function hasKey() { return apiKey().length > 0; }
  // Demo AI is used when demo mode is on and there is no key.
  function useMockAI() { return state.demo && !hasKey(); }
  function aiAvailable() { return hasKey() || state.demo; }

  function urlFor(blob) {
    if (!blob) return "";
    if (!state.urls.has(blob)) state.urls.set(blob, URL.createObjectURL(blob));
    return state.urls.get(blob);
  }
  function itemImage(item, which) {
    if (!item) return "";
    var useFlat = which ? which === "flat" : item.preferFlat !== false;
    var blob = useFlat && item.flat ? item.flat : (item.original || item.flat);
    return urlFor(blob);
  }
  function itemById(id) {
    for (var i = 0; i < state.items.length; i++) if (state.items[i].id === id) return state.items[i];
    return null;
  }

  function loadAll() {
    return Promise.all([dbAll("items"), dbAll("inspo"), dbAll("outfits"), kvGet("profile"), kvGet("gaps")]).then(function (r) {
      state.items = (r[0] || []).sort(function (a, b) { return (b.createdAt || 0) - (a.createdAt || 0); });
      state.inspo = (r[1] || []).sort(function (a, b) { return (b.createdAt || 0) - (a.createdAt || 0); });
      state.outfits = (r[2] || []).sort(function (a, b) { return (b.createdAt || 0) - (a.createdAt || 0); });
      state.profile = r[3] || null;
      state.gaps = r[4] || null;
    });
  }

  function saveItem(item) {
    item.updatedAt = Date.now();
    return dbPut("items", item).then(function () {
      var i = state.items.findIndex(function (x) { return x.id === item.id; });
      if (i >= 0) state.items[i] = item; else state.items.unshift(item);
    });
  }

  // ======================================================================
  // Outfit count
  // ======================================================================
  // Formula: bases = tops × bottoms + dresses (each base is a top+bottom pair, or a dress)
  //          × shoes (skipped if you own none)
  //          × (1 + outerwear)  — no layer, or one of your layers
  //          × (1 + accessories + bags + jewelry) — no extra, or one finishing piece
  function outfitCount(items) {
    var c = { top: 0, bottom: 0, dress: 0, outerwear: 0, shoes: 0, extras: 0 };
    items.forEach(function (it) {
      if (it.category === "top") c.top++;
      else if (it.category === "bottom") c.bottom++;
      else if (it.category === "dress") c.dress++;
      else if (it.category === "outerwear") c.outerwear++;
      else if (it.category === "shoes") c.shoes++;
      else if (it.category === "accessory" || it.category === "bag" || it.category === "jewelry") c.extras++;
    });
    var bases = c.top * c.bottom + c.dress;
    var total = bases * Math.max(1, c.shoes) * (1 + c.outerwear) * (1 + c.extras);
    return { total: total, bases: bases, counts: c };
  }
  function fmtNum(n) { return Number(n).toLocaleString("en-US"); }

  // ======================================================================
  // Demo illustrations (SVG placeholders)
  // ======================================================================
  var SHAPES = {
    tee: '<path d="M75 42 L40 58 L26 92 L52 104 L60 88 L60 172 L140 172 L140 88 L148 104 L174 92 L160 58 L125 42 C120 56 80 56 75 42 Z"/>',
    longsleeve: '<path d="M75 42 L44 56 L22 150 L46 158 L60 96 L60 174 L140 174 L140 96 L154 158 L178 150 L156 56 L125 42 C120 56 80 56 75 42 Z"/>',
    shirt: '<path d="M76 40 L44 56 L24 150 L48 158 L60 96 L60 176 L140 176 L140 96 L152 158 L176 150 L156 56 L124 40 L100 62 Z"/><path d="M76 40 L100 62 L88 72 L70 52 Z" fill="rgba(255,255,255,.35)" stroke="none"/><path d="M124 40 L100 62 L112 72 L130 52 Z" fill="rgba(255,255,255,.35)" stroke="none"/><path d="M100 64 L100 176" stroke="rgba(0,0,0,.25)" stroke-width="2" fill="none"/>',
    sweater: '<path d="M74 44 C84 54 116 54 126 44 L156 56 L178 152 L154 160 L140 98 L140 172 L60 172 L60 98 L46 160 L22 152 L44 56 Z"/><path d="M60 162 L140 162" stroke="rgba(0,0,0,.2)" stroke-width="3" fill="none"/>',
    tank: '<path d="M74 40 L84 40 C84 58 116 58 116 40 L126 40 L132 80 L140 176 L60 176 L68 80 Z"/>',
    pants: '<path d="M62 30 L138 30 L146 190 L112 190 L100 92 L88 190 L54 190 Z"/><path d="M62 44 L138 44" stroke="rgba(0,0,0,.22)" stroke-width="2" fill="none"/>',
    jeans: '<path d="M62 30 L138 30 L146 190 L112 190 L100 92 L88 190 L54 190 Z"/><path d="M62 44 L138 44 M100 44 L100 70 M70 46 C74 60 84 62 88 50 M130 46 C126 60 116 62 112 50" stroke="rgba(255,255,255,.45)" stroke-width="2" fill="none" stroke-dasharray="3 3"/>',
    shorts: '<path d="M60 40 L140 40 L148 130 L108 130 L100 84 L92 130 L52 130 Z"/>',
    skirt: '<path d="M70 40 L130 40 L156 170 C120 180 80 180 44 170 Z"/>',
    blazer: '<path d="M72 36 L40 54 L26 160 L52 164 L60 100 L58 184 L142 184 L140 100 L148 164 L174 160 L160 54 L128 36 L100 92 Z"/><path d="M72 36 L100 92 L80 104 L62 52 Z" fill="rgba(255,255,255,.22)" stroke="none"/><path d="M128 36 L100 92 L120 104 L138 52 Z" fill="rgba(255,255,255,.22)" stroke="none"/>',
    jacket: '<path d="M74 38 L42 54 L26 156 L52 160 L60 100 L60 180 L140 180 L140 100 L148 160 L174 156 L158 54 L126 38 Z"/><path d="M100 40 L100 180" stroke="rgba(0,0,0,.3)" stroke-width="3" fill="none"/><path d="M74 38 L126 38 L118 52 L82 52 Z" fill="rgba(0,0,0,.18)" stroke="none"/>',
    coat: '<path d="M72 34 L40 52 L24 164 L50 168 L58 100 L56 206 L144 206 L142 100 L150 168 L176 164 L160 52 L128 34 L100 80 Z"/><path d="M72 34 L100 80 L80 92 L62 50 Z" fill="rgba(255,255,255,.2)" stroke="none"/><path d="M128 34 L100 80 L120 92 L138 50 Z" fill="rgba(255,255,255,.2)" stroke="none"/>',
    dress: '<path d="M76 34 L88 34 C88 50 112 50 112 34 L124 34 L130 84 L160 190 C120 202 80 202 40 190 L70 84 Z"/>',
    sneaker: '<path d="M28 130 C30 104 44 92 62 90 L84 70 C90 66 98 68 100 76 L108 96 C120 104 150 106 166 116 C176 122 178 136 170 142 L34 142 C28 142 26 136 28 130 Z"/><path d="M27 133 L173 133" stroke="#c9c4bb" stroke-width="9" fill="none"/><path d="M27 139 L173 139" stroke="#a8a299" stroke-width="2.5" fill="none"/><path d="M92 86 L112 98 M86 96 L106 108" stroke="rgba(255,255,255,.7)" stroke-width="3" fill="none"/>',
    loafer: '<path d="M24 134 C24 120 34 112 50 110 L64 92 C66 86 72 84 80 86 L118 92 C126 94 130 100 136 106 C150 110 172 114 178 126 C180 134 176 138 168 138 L32 138 C26 138 24 137 24 134 Z"/><path d="M26 131 L177 131" stroke="rgba(0,0,0,.35)" stroke-width="4" fill="none"/><path d="M66 94 C72 104 104 108 118 96 L112 104 C100 112 76 108 66 94 Z" fill="rgba(0,0,0,.35)" stroke="none"/><path d="M84 104 L112 104" stroke="rgba(255,255,255,.45)" stroke-width="3" fill="none"/>',
    boot: '<path d="M60 28 L120 28 L120 100 C128 108 150 110 166 118 C178 124 182 136 172 140 L58 140 C52 140 50 134 52 126 L56 60 Z"/><path d="M60 28 L120 28 L120 40 L60 40 Z" fill="rgba(0,0,0,.18)" stroke="none"/><path d="M52 130 L176 130 L174 140 L56 140 Z" fill="rgba(0,0,0,.35)" stroke="none"/><path d="M120 104 C124 116 122 124 120 130" stroke="rgba(0,0,0,.25)" stroke-width="2" fill="none"/>',
    heel: '<path d="M40 80 C60 110 90 118 120 112 L160 104 C170 104 172 114 164 118 L70 132 L52 170 L44 170 L52 130 C36 118 32 96 40 80 Z"/>',
    belt: '<rect x="24" y="92" width="152" height="18" rx="4"/><rect x="86" y="84" width="30" height="34" rx="4" fill="none" stroke="rgba(255,255,255,.7)" stroke-width="4"/>',
    watch: '<rect x="84" y="20" width="32" height="160" rx="10"/><circle cx="100" cy="100" r="34" fill="rgba(255,255,255,.85)" stroke="rgba(0,0,0,.35)" stroke-width="5"/><path d="M100 82 L100 100 L112 108" stroke="#333" stroke-width="3" fill="none"/>',
    sunglasses: '<path d="M30 84 L170 84" stroke-width="6" fill="none"/><rect x="32" y="84" width="58" height="40" rx="14"/><rect x="110" y="84" width="58" height="40" rx="14"/><path d="M90 96 C96 90 104 90 110 96" fill="none" stroke-width="4"/>',
    scarf: '<path d="M70 30 C60 70 60 110 72 130 L60 190 L84 190 L90 134 L110 134 L116 190 L140 190 L128 130 C140 110 140 70 130 30 C120 44 80 44 70 30 Z"/>',
    tote: '<path d="M44 70 L156 70 L166 186 L34 186 Z"/><path d="M72 72 C72 30 128 30 128 72" fill="none" stroke-width="7"/>',
    crossbody: '<rect x="46" y="84" width="108" height="80" rx="14"/><path d="M56 86 C40 30 160 30 144 86" fill="none" stroke-width="6"/><path d="M46 112 L154 112" stroke="rgba(0,0,0,.25)" stroke-width="3" fill="none"/>',
    necklace: '<path d="M56 40 C56 130 144 130 144 40" fill="none" stroke-width="5"/><circle cx="100" cy="128" r="12"/>',
    cap: '<path d="M40 120 C40 70 160 70 160 120 Z"/><path d="M40 120 C80 112 150 118 184 132 C160 142 80 138 40 130 Z"/>'
  };

  function shade(hex, amt) {
    var h = hex.replace("#", "");
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    var n = parseInt(h, 16);
    var r = Math.max(0, Math.min(255, (n >> 16) + amt));
    var g = Math.max(0, Math.min(255, ((n >> 8) & 255) + amt));
    var b = Math.max(0, Math.min(255, (n & 255) + amt));
    return "#" + ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1);
  }

  // flat=true: clean product shot on a plain background. flat=false: "photo" look with wrinkles and a hanger/background.
  function luminance(hex) {
    var h = hex.replace("#", "");
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    var n = parseInt(h, 16);
    return (0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
  }

  function garmentSVG(shape, color, flat, pattern) {
    var body = SHAPES[shape] || SHAPES.tee;
    // Light garments get a clearly darker outline so they don't disappear on the light background.
    var light = luminance(color) > 0.8;
    var stroke = light ? "#a39c90" : shade(color, -40);
    var bg = flat
      ? ''
      : '<rect width="200" height="230" fill="#cfc7bb"/><rect y="170" width="200" height="60" fill="#bfb5a6"/><path d="M100 8 L100 26 M100 26 L70 40 M100 26 L130 40" stroke="#8a7f70" stroke-width="3" fill="none"/>';
    var wrinkles = flat ? "" :
      '<g stroke="rgba(0,0,0,.16)" stroke-width="2.2" fill="none" stroke-linecap="round"><path d="M78 80 C90 92 84 110 96 124"/><path d="M122 90 C112 104 124 120 114 140"/><path d="M70 140 C84 146 80 160 92 166"/></g>';
    var pat = "";
    if (pattern === "striped") {
      pat = '<g stroke="rgba(255,255,255,.55)" stroke-width="5">' + [60, 76, 92, 108, 124, 140, 156].map(function (y) { return '<path d="M20 ' + y + ' L180 ' + y + '"/>'; }).join("") + "</g>";
    }
    var clipId = "c" + Math.random().toString(36).slice(2, 8);
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 230" width="400" height="460">' + bg +
      "" +
      '<clipPath id="' + clipId + '"><g>' + body + "</g></clipPath>" +
      (light ? '<g fill="none" stroke="rgba(0,0,0,.07)" stroke-width="7" stroke-linejoin="round" transform="translate(0 2)">' + body + "</g>" : "") +
      '<g fill="' + color + '" stroke="' + stroke + '" stroke-width="' + (light ? 3 : 2.5) + '" stroke-linejoin="round">' + body + "</g>" +
      (pat ? '<g clip-path="url(#' + clipId + ')">' + pat + "</g>" : "") +
      (wrinkles ? '<g clip-path="url(#' + clipId + ')">' + wrinkles + "</g>" : "") +
      "</svg>";
  }

  function inspoSVG(palette, label) {
    var p = palette;
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 400" width="300" height="400">' +
      '<rect width="300" height="400" fill="' + p[0] + '"/>' +
      '<circle cx="150" cy="92" r="34" fill="' + shade(p[1], 30) + '"/>' +
      '<path d="M112 140 L188 140 L206 290 L94 290 Z" fill="' + p[1] + '"/>' +
      '<path d="M104 290 L146 290 L142 380 L108 380 Z M154 290 L196 290 L192 380 L158 380 Z" fill="' + p[2] + '"/>' +
      '<rect x="0" y="330" width="300" height="70" fill="' + p[3] + '" opacity=".55"/>' +
      ' <rect width="0" height="0"/>' +
      "</svg>";
  }

  var DEMO_ITEMS = [
    { name: "White crewneck tee", shape: "tee", color: "#f4f2ee", category: "top", subcategory: "t-shirt", colors: ["white"], pattern: "solid", material: "cotton", formality: "casual", seasons: ["spring", "summer"], warmth: 1 },
    { name: "Black tee", shape: "tee", color: "#232323", category: "top", subcategory: "t-shirt", colors: ["black"], pattern: "solid", material: "cotton", formality: "casual", seasons: ["spring", "summer", "fall"], warmth: 1 },
    { name: "Sage tee", shape: "tee", color: "#9caf88", category: "top", subcategory: "t-shirt", colors: ["sage green"], pattern: "solid", material: "cotton", formality: "casual", seasons: ["spring", "summer"], warmth: 1 },
    { name: "Striped breton top", shape: "longsleeve", color: "#2f3e5c", category: "top", subcategory: "long-sleeve top", colors: ["navy", "white"], pattern: "striped", material: "cotton", formality: "casual", seasons: ["spring", "fall"], warmth: 2 },
    { name: "White oxford shirt", shape: "shirt", color: "#f1f1ee", category: "top", subcategory: "button-down shirt", colors: ["white"], pattern: "solid", material: "cotton oxford", formality: "smart casual", seasons: ["spring", "summer", "fall", "winter"], warmth: 2 },
    { name: "Light blue shirt", shape: "shirt", color: "#a9c4de", category: "top", subcategory: "button-down shirt", colors: ["light blue"], pattern: "solid", material: "cotton", formality: "business", seasons: ["spring", "summer", "fall"], warmth: 2 },
    { name: "Cream knit sweater", shape: "sweater", color: "#e6dcc6", category: "top", subcategory: "sweater", colors: ["cream"], pattern: "solid", material: "wool blend", formality: "smart casual", seasons: ["fall", "winter"], warmth: 4 },
    { name: "Black trousers", shape: "pants", color: "#1f1f22", category: "bottom", subcategory: "trousers", colors: ["black"], pattern: "solid", material: "wool blend", formality: "business", seasons: ["spring", "fall", "winter"], warmth: 3 },
    { name: "Straight blue jeans", shape: "jeans", color: "#3d5a80", category: "bottom", subcategory: "jeans", colors: ["blue"], pattern: "solid", material: "denim", formality: "casual", seasons: ["spring", "fall", "winter"], warmth: 3 },
    { name: "Beige chinos", shape: "pants", color: "#c8b28c", category: "bottom", subcategory: "chinos", colors: ["beige"], pattern: "solid", material: "cotton twill", formality: "smart casual", seasons: ["spring", "summer", "fall"], warmth: 2 },
    { name: "Grey sweat shorts", shape: "shorts", color: "#9a9a9a", category: "bottom", subcategory: "shorts", colors: ["grey"], pattern: "solid", material: "fleece", formality: "very casual", seasons: ["summer"], warmth: 1 },
    { name: "Black slip dress", shape: "dress", color: "#1c1c1e", category: "dress", subcategory: "slip dress", colors: ["black"], pattern: "solid", material: "satin", formality: "formal", seasons: ["spring", "summer", "fall"], warmth: 1 },
    { name: "Navy blazer", shape: "blazer", color: "#24304a", category: "outerwear", subcategory: "blazer", colors: ["navy"], pattern: "solid", material: "wool blend", formality: "business", seasons: ["spring", "fall", "winter"], warmth: 3 },
    { name: "Denim jacket", shape: "jacket", color: "#5b7ba6", category: "outerwear", subcategory: "denim jacket", colors: ["blue"], pattern: "solid", material: "denim", formality: "casual", seasons: ["spring", "fall"], warmth: 3 },
    { name: "Camel overcoat", shape: "coat", color: "#b58b5a", category: "outerwear", subcategory: "overcoat", colors: ["camel"], pattern: "solid", material: "wool", formality: "smart casual", seasons: ["fall", "winter"], warmth: 5 },
    { name: "White sneakers", shape: "sneaker", color: "#f2f2f0", category: "shoes", subcategory: "sneakers", colors: ["white"], pattern: "solid", material: "leather", formality: "casual", seasons: ["spring", "summer", "fall"], warmth: 2 },
    { name: "Black loafers", shape: "loafer", color: "#1b1b1b", category: "shoes", subcategory: "loafers", colors: ["black"], pattern: "solid", material: "leather", formality: "smart casual", seasons: ["spring", "summer", "fall", "winter"], warmth: 2 },
    { name: "Brown ankle boots", shape: "boot", color: "#6b4a32", category: "shoes", subcategory: "boots", colors: ["brown"], pattern: "solid", material: "suede", formality: "smart casual", seasons: ["fall", "winter"], warmth: 4 },
    { name: "Brown leather belt", shape: "belt", color: "#6a4528", category: "accessory", subcategory: "belt", colors: ["brown"], pattern: "solid", material: "leather", formality: "smart casual", seasons: ["spring", "summer", "fall", "winter"], warmth: 1 },
    { name: "Silver watch", shape: "watch", color: "#8d8f94", category: "jewelry", subcategory: "watch", colors: ["silver"], pattern: "solid", material: "stainless steel", formality: "smart casual", seasons: ["spring", "summer", "fall", "winter"], warmth: 1 },
    { name: "Black sunglasses", shape: "sunglasses", color: "#1a1a1a", category: "accessory", subcategory: "sunglasses", colors: ["black"], pattern: "solid", material: "acetate", formality: "casual", seasons: ["spring", "summer"], warmth: 1 },
    { name: "Tan canvas tote", shape: "tote", color: "#cbb28f", category: "bag", subcategory: "tote bag", colors: ["tan"], pattern: "solid", material: "canvas", formality: "casual", seasons: ["spring", "summer", "fall"], warmth: 1 }
  ];

  var DEMO_INSPO = [
    { label: "Clean tailoring", palette: ["#e8e2d6", "#24304a", "#c8b28c", "#6b4a32"] },
    { label: "Soft neutrals", palette: ["#f1ece3", "#e6dcc6", "#b58b5a", "#3d5a80"] },
    { label: "Easy weekend", palette: ["#dfe6ea", "#9caf88", "#3d5a80", "#f4f2ee"] },
    { label: "Evening black", palette: ["#2a2a2c", "#1c1c1e", "#8d8f94", "#6a4528"] }
  ];

  var DEMO_PROFILE = {
    summary: "Relaxed, polished minimalism: clean lines, neutral layers and one quiet accent color. Pieces look tailored but comfortable.",
    palette: [
      { name: "Cream", hex: "#e6dcc6" }, { name: "Navy", hex: "#24304a" }, { name: "Camel", hex: "#b58b5a" },
      { name: "Black", hex: "#1c1c1e" }, { name: "Sage", hex: "#9caf88" }
    ],
    silhouettes: ["straight-leg trousers", "relaxed knits", "structured blazer", "clean sneakers or loafers"],
    vibes: ["minimal", "polished", "effortless", "quiet luxury"],
    avoid: ["loud logos", "busy prints"],
    demo: true,
    updatedAt: 0
  };

  function loadDemo() {
    var now = Date.now();
    var chain = Promise.resolve();
    DEMO_ITEMS.forEach(function (d, i) {
      chain = chain.then(function () {
        var item = {
          id: "demo_" + (i + 1),
          name: d.name, category: d.category, subcategory: d.subcategory, colors: d.colors.slice(),
          pattern: d.pattern, material: d.material, formality: d.formality, seasons: d.seasons.slice(), warmth: d.warmth,
          original: svgBlob(garmentSVG(d.shape, d.color, false, d.pattern)),
          flat: svgBlob(garmentSVG(d.shape, d.color, true, d.pattern)),
          preferFlat: true, demo: true, tagged: true, createdAt: now - i * 1000
        };
        return dbPut("items", item);
      });
    });
    DEMO_INSPO.forEach(function (d, i) {
      chain = chain.then(function () {
        return dbPut("inspo", { id: "demoinspo_" + (i + 1), image: svgBlob(inspoSVG(d.palette, d.label)), note: d.label, demo: true, createdAt: now - i * 1000 });
      });
    });
    return chain.then(function () {
      var profile = Object.assign({}, DEMO_PROFILE, { updatedAt: Date.now() });
      return kvSet("profile", profile);
    }).then(function () {
      var t = dateStr();
      var samples = [
        { ids: [5, 8, 13, 17, 20], title: "White oxford shirt, black trousers", worn: addDays(t, -1), saved: true },
        { ids: [7, 10, 15, 18, 19], title: "Cream knit sweater, beige chinos", planned: addDays(t, 1), saved: true },
        { ids: [4, 9, 16, 22], title: "Striped breton top, straight blue jeans", worn: t, saved: true }
      ];
      return Promise.all(samples.map(function (d, i) {
        var ids = d.ids.map(function (n) { return "demo_" + n; });
        var o = { id: "demooutfit_" + (i + 1), title: d.title, itemIds: ids, saved: true, demo: true, occasion: "Everyday", createdAt: now - (i + 1) * 1000 };
        if (d.worn) { o.wornOn = d.worn; o.wornDates = [d.worn]; }
        if (d.planned) o.planned = [d.planned];
        if (i === 0) o.inspoId = "demoinspo_1";
        return dbPut("outfits", o);
      }));
    }).then(function () {
      state.demo = true;
      lsSet(LS.demo, "1");
      return loadAll();
    });
  }

  function removeDemo() {
    var chain = Promise.resolve();
    state.items.filter(function (i) { return i.demo; }).forEach(function (i) { chain = chain.then(function () { return dbDel("items", i.id); }); });
    state.inspo.filter(function (i) { return i.demo; }).forEach(function (i) { chain = chain.then(function () { return dbDel("inspo", i.id); }); });
    state.outfits.filter(function (o) { return o.demo; }).forEach(function (o) { chain = chain.then(function () { return dbDel("outfits", o.id); }); });
    return chain.then(function () {
      if (state.profile && state.profile.demo) return kvSet("profile", null);
    }).then(function () {
      if (state.gaps && state.gaps.demo) return kvSet("gaps", null);
    }).then(function () {
      state.demo = false;
      lsDel(LS.demo);
      state.style.result = null;
      return loadAll();
    });
  }

  // ======================================================================
  // OpenAI API (called directly from the browser)
  // ======================================================================
  var OPENAI_BASE = "https://api.openai.com/v1";

  function apiError(res, body) {
    var msg = "";
    try {
      var j = typeof body === "string" ? JSON.parse(body) : body;
      msg = j && j.error && j.error.message ? j.error.message : "";
    } catch (e) { /* not json */ }
    var friendly;
    if (res.status === 401) friendly = "OpenAI rejected the API key. Check it in Settings.";
    else if (res.status === 403) friendly = "This API key isn't allowed to use that model." + (msg ? " " + msg : "");
    else if (res.status === 404) friendly = "Model not found. Pick another model in Settings." + (msg ? " " + msg : "");
    else if (res.status === 429) friendly = "OpenAI rate limit or quota reached. Check your API billing, or try again in a minute.";
    else if (res.status >= 500) friendly = "OpenAI had a server error. Try again shortly.";
    else friendly = "OpenAI request failed (" + res.status + ")." + (msg ? " " + msg : "");
    var err = new Error(friendly);
    err.status = res.status;
    return err;
  }

  function openaiFetch(path, options) {
    var key = apiKey();
    if (!key) return Promise.reject(new Error("Add your OpenAI API key in Settings, or load the demo."));
    options = options || {};
    options.headers = Object.assign({ Authorization: "Bearer " + key }, options.headers || {});
    return fetch(OPENAI_BASE + path, options).then(function (res) {
      return res.text().then(function (text) {
        if (!res.ok) throw apiError(res, text);
        try { return JSON.parse(text); } catch (e) { throw new Error("Unexpected response from OpenAI."); }
      });
    }, function (e) {
      if (e && e.name === "AbortError") throw e;
      throw new Error("Couldn't reach OpenAI. Check your internet connection.");
    });
  }

  // Pull the text out of a Responses API result.
  function responseText(r) {
    if (typeof r.output_text === "string" && r.output_text) return r.output_text;
    var out = r.output || [];
    for (var i = 0; i < out.length; i++) {
      var content = out[i].content || [];
      for (var j = 0; j < content.length; j++) {
        if (content[j].type === "refusal") throw new Error("The AI declined this request: " + (content[j].refusal || ""));
        if (content[j].type === "output_text" && content[j].text) return content[j].text;
      }
    }
    if (r.status === "incomplete") throw new Error("The AI response was cut off. Try again.");
    throw new Error("The AI returned an empty response.");
  }

  function parseJSON(text) {
    try { return JSON.parse(text); } catch (e) {
      var m = String(text).match(/\{[\s\S]*\}/);
      if (m) { try { return JSON.parse(m[0]); } catch (e2) { /* fallthrough */ } }
      throw new Error("The AI response wasn't valid JSON. Try again.");
    }
  }

  // Responses API with Structured Outputs (JSON schema).
  // images: array of data URLs or https URLs.
  function askJSON(opts) {
    var content = [{ type: "input_text", text: opts.prompt }];
    (opts.images || []).forEach(function (img) {
      content.push({ type: "input_image", image_url: img.url, detail: img.detail || "low" });
    });
    var body = {
      model: state.settings.visionModel || DEFAULT_SETTINGS.visionModel,
      input: [
        { role: "system", content: opts.system || "You are a helpful fashion stylist and wardrobe assistant." },
        { role: "user", content: content }
      ],
      text: { format: { type: "json_schema", name: opts.schemaName, strict: true, schema: opts.schema } }
    };
    var request = {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    };
    if (opts.signal) request.signal = opts.signal;
    return openaiFetch("/responses", request).then(function (r) { return parseJSON(responseText(r)); });
  }

  // Image edit endpoint: renders the piece as a flat-lay product shot.
  function ironFlatAPI(blob) {
    return blobToDataURL(blob).then(function (dataUrl) {
      var body = {
        model: state.settings.imageModel || DEFAULT_SETTINGS.imageModel,
        images: [{ image_url: dataUrl }],
        prompt: "Turn this clothing photo into a clean e-commerce flat-lay product shot. Keep the exact same garment: same colors, pattern, fabric, cut, logos and details. Show the whole item laid flat and neatly arranged, ironed smooth with no wrinkles, front facing, centered, on a plain uniform very light grey (#f1efeb) background with soft even studio lighting. Remove the person, hanger, mannequin, props and any background clutter. Do not add text.",
        size: "1024x1024",
        background: /^gpt-image-2\.[56]-/.test(state.settings.imageModel || DEFAULT_SETTINGS.imageModel) ? "transparent" : "auto",
        quality: state.settings.imageQuality || "medium",
        output_format: "webp",
        output_compression: 85,
        n: 1
      };
      return openaiFetch("/images/edits", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
      });
    }).then(function (r) {
      var b64 = r && r.data && r.data[0] && r.data[0].b64_json;
      if (!b64) throw new Error("The image model didn't return an image.");
      return dataURLToBlob("data:image/webp;base64," + b64);
    });
  }

  function testKey() {
    return openaiFetch("/models", { method: "GET" }).then(function (r) {
      var ids = (r.data || []).map(function (m) { return m.id; });
      return {
        vision: ids.indexOf(state.settings.visionModel) >= 0,
        image: ids.indexOf(state.settings.imageModel) >= 0,
        count: ids.length
      };
    });
  }

  // ---------- Schemas ----------
  function strEnum(list) { return { type: "string", enum: list }; }
  var CAT_IDS = CATEGORIES.map(function (c) { return c.id; });
  var TAG_SCHEMA = {
    type: "object",
    additionalProperties: false,
    properties: {
      name: { type: "string", description: "Short descriptive name, e.g. 'Navy wool blazer'" },
      category: strEnum(CAT_IDS),
      subcategory: { type: "string" },
      colors: { type: "array", items: { type: "string" } },
      pattern: { type: "string" },
      material: { type: "string" },
      formality: strEnum(FORMALITY),
      seasons: { type: "array", items: strEnum(SEASONS) },
      warmth: { type: "integer", description: "1 = very light/cool, 5 = very warm" }
    },
    required: ["name", "category", "subcategory", "colors", "pattern", "material", "formality", "seasons", "warmth"]
  };
  var PROFILE_SCHEMA = {
    type: "object",
    additionalProperties: false,
    properties: {
      summary: { type: "string" },
      palette: { type: "array", items: { type: "object", additionalProperties: false, properties: { name: { type: "string" }, hex: { type: "string" } }, required: ["name", "hex"] } },
      silhouettes: { type: "array", items: { type: "string" } },
      vibes: { type: "array", items: { type: "string" } },
      avoid: { type: "array", items: { type: "string" } }
    },
    required: ["summary", "palette", "silhouettes", "vibes", "avoid"]
  };
  var OUTFIT_SCHEMA = {
    type: "object",
    additionalProperties: false,
    properties: {
      title: { type: "string" },
      item_ids: { type: "array", items: { type: "string" } },
      why: { type: "string" },
      how: { type: "string" },
      tips: { type: "array", items: { type: "string" } }
    },
    required: ["title", "item_ids", "why", "how", "tips"]
  };
  var GAPS_SCHEMA = {
    type: "object",
    additionalProperties: false,
    properties: {
      headline: { type: "string", description: "Short headline insight, e.g. Stop buying t-shirts" },
      summary: { type: "string" },
      overrepresented: { type: "array", items: { type: "object", additionalProperties: false, properties: { item: { type: "string" }, note: { type: "string" } }, required: ["item", "note"] } },
      missing: { type: "array", items: { type: "object", additionalProperties: false, properties: { item: { type: "string" }, note: { type: "string" } }, required: ["item", "note"] } },
      advice: { type: "array", items: { type: "object", additionalProperties: false, properties: { action: strEnum(["buy", "stop", "keep"]), text: { type: "string" } }, required: ["action", "text"] } }
    },
    required: ["headline", "summary", "overrepresented", "missing", "advice"]
  };

  function normalizeTags(t) {
    t = t || {};
    var cat = String(t.category || "other").toLowerCase();
    if (CAT_IDS.indexOf(cat) < 0) cat = "other";
    var form = String(t.formality || "casual").toLowerCase();
    if (FORMALITY.indexOf(form) < 0) form = "casual";
    var seasons = Array.isArray(t.seasons) ? t.seasons.map(function (s) { return String(s).toLowerCase(); }).filter(function (s) { return SEASONS.indexOf(s) >= 0; }) : [];
    var warmth = parseInt(t.warmth, 10);
    if (!(warmth >= 1 && warmth <= 5)) warmth = 2;
    return {
      name: String(t.name || "Untitled piece").slice(0, 80),
      category: cat,
      subcategory: String(t.subcategory || "").slice(0, 60),
      colors: (Array.isArray(t.colors) ? t.colors : []).map(String).slice(0, 5),
      pattern: String(t.pattern || "solid").toLowerCase().slice(0, 40),
      material: String(t.material || "").slice(0, 60),
      formality: form,
      seasons: seasons.length ? seasons : SEASONS.slice(),
      warmth: warmth
    };
  }

  // ---------- AI actions (real or demo) ----------
  function aiTag(item) {
    if (useMockAI()) {
      return delay(700).then(function () {
        return normalizeTags({ name: item.name || "New piece", category: "other", subcategory: "", colors: [], pattern: "solid", material: "", formality: "casual", seasons: SEASONS, warmth: 2 });
      });
    }
    return blobToDataURL(item.flat && item.preferFlat !== false ? item.flat : item.original).then(function (url) {
      return askJSON({
        schemaName: "clothing_tags",
        schema: TAG_SCHEMA,
        system: "You catalog clothing for a personal digital closet. Describe only the main clothing item or accessory in the photo.",
        prompt: "Tag this clothing piece. Give a short name, its category (top, bottom, dress, outerwear, shoes, bag, accessory, jewelry, other), a subcategory (e.g. t-shirt, jeans, sneakers), main colors, pattern, material if visible, formality, the seasons it suits, and warmth from 1 (very light) to 5 (very warm).",
        images: [{ url: url, detail: "low" }]
      });
    }).then(normalizeTags);
  }

  function aiIron(item) {
    if (useMockAI()) {
      // Demo: reuse the sample flat render, or make a clean copy on a plain background.
      return delay(1200).then(function () {
        if (item.demo && item.flat) return item.flat;
        return cleanBackground(item.original);
      });
    }
    return ironFlatAPI(item.original);
  }

  // Demo-only fallback for user photos: place the photo on a plain light background (not a real AI render).
  function cleanBackground(blob) {
    var url = URL.createObjectURL(blob);
    return loadImage(url).then(function (img) {
      var S = 1024;
      var c = document.createElement("canvas");
      c.width = S; c.height = S;
      var ctx = c.getContext("2d");
      ctx.fillStyle = "#f1efeb";
      ctx.fillRect(0, 0, S, S);
      var w = img.naturalWidth, h = img.naturalHeight;
      var scale = Math.min((S * 0.86) / w, (S * 0.86) / h);
      ctx.drawImage(img, (S - w * scale) / 2, (S - h * scale) / 2, w * scale, h * scale);
      URL.revokeObjectURL(url);
      return new Promise(function (resolve) { c.toBlob(function (b) { resolve(b); }, "image/webp", 0.88); });
    });
  }

  function aiProfile() {
    if (useMockAI()) return delay(1100).then(function () { return Object.assign({}, DEMO_PROFILE); });
    var imgs = state.inspo.filter(function (i) { return i.image; }).slice(0, 12);
    if (!imgs.length) return Promise.reject(new Error("Add at least one inspiration image first."));
    return Promise.all(imgs.map(function (i) { return blobToDataURL(i.image); })).then(function (urls) {
      return askJSON({
        schemaName: "style_profile",
        schema: PROFILE_SCHEMA,
        system: "You are a personal stylist analyzing a client's inspiration images.",
        prompt: "These are outfit looks the user likes. Extract their style profile: a 1–2 sentence summary, a color palette (4–6 colors with names and hex codes), the silhouettes and fits they gravitate to, vibe keywords, and things they seem to avoid.",
        images: urls.map(function (u) { return { url: u, detail: "low" }; })
      });
    });
  }

  function catalogForAI() {
    return state.items.map(function (it) {
      return {
        id: it.id, name: it.name, category: it.category, subcategory: it.subcategory || "",
        colors: it.colors || [], pattern: it.pattern || "", material: it.material || "",
        formality: it.formality || "", seasons: it.seasons || [], warmth: it.warmth || 2
      };
    });
  }
  function profileForAI() {
    if (!state.profile) return "No inspiration profile yet.";
    var p = state.profile;
    return JSON.stringify({ summary: p.summary, palette: p.palette, silhouettes: p.silhouettes, vibes: p.vibes, avoid: p.avoid });
  }

  function aiStyle(req, avoidIds) {
    if (useMockAI()) {
      return delay(1200).then(function () {
        if (req.signal && req.signal.aborted) { var e = new Error("Cancelled"); e.name = "AbortError"; throw e; }
        var r = mockStyle(Object.assign({}, req, { occasion: req.baseOccasion || req.occasion }), avoidIds);
        if (req.anchor) r.item_ids = enforceAnchor(r.item_ids, req.anchor);
        if (req.weather === "Hot") {
          var keep = r.item_ids.filter(function (id) { var it = itemById(id); return id === req.anchor || !it || it.category !== "outerwear"; });
          r.item_ids = keep;
        }
        if (req.pin) {
          r.title = "Rebuilt: " + (req.pin.note || "inspiration look");
          r.why = "This rebuilds " + (req.pin.note ? "“" + req.pin.note + "”" : "your saved look") + " from pieces you already own, keeping a similar palette and silhouette.";
        } else if (req.anchor && itemById(req.anchor)) {
          r.why += " It's built around your " + capLower(itemById(req.anchor).name) + ".";
        }
        if (!req.useInspo) r.why = r.why.replace(", matching your inspiration board's clean, neutral style.", ".");
        r.how = r.tips.join(" ");
        return r;
      });
    }
    var prompt = [
      "Build ONE complete outfit for the user using ONLY items from their closet list below. Refer to items only by their exact id.",
      "Occasion: " + req.occasion,
      req.weather ? "Weather: " + req.weather : "",
      req.vibe ? "Desired vibe: " + req.vibe : "",
      req.anchor ? "You MUST include this anchor item id: " + req.anchor + ". Build the rest of the outfit around it." : "",
      req.pin ? "Recreate the attached inspiration image as closely as possible using only the user's closet." : "",
      "Rules: include either one top + one bottom, or a dress. Always include shoes if the closet has any. Add outerwear when the weather is cool/cold/rainy or the occasion calls for it. Add accessories, bags or jewelry that finish the look. Match the user's inspiration style profile when possible.",
      avoidIds && avoidIds.length ? "Make it clearly different from these previous outfits (avoid reusing the same combination): " + JSON.stringify(avoidIds) : "",
      req.useInspo !== false ? "Inspiration style profile: " + profileForAI() : "Do not use the user's inspiration board.",
      "Closet (JSON): " + JSON.stringify(catalogForAI()),
      "Return a short title, the item_ids, a short paragraph 'why' explaining why it works, a short paragraph 'how' explaining how to wear it, and up to 2 short styling tips."
    ].filter(Boolean).join("\n");
    var images;
    if (req.pin && req.pin.image) images = blobToDataURL(req.pin.image).then(function (u) { return [{ url: u, detail: "low" }]; });
    else if (req.useInspo !== false && !state.profile && state.inspo.some(function (i) { return i.image; })) {
      images = Promise.all(state.inspo.filter(function (i) { return i.image; }).slice(0, 4).map(function (i) {
        return blobToDataURL(i.image).then(function (u) { return { url: u, detail: "low" }; });
      }));
      prompt += "\nThe attached images are from the user's inspiration board. Match their style.";
    } else images = Promise.resolve([]);
    return images.then(function (imgs) {
      return askJSON({ schemaName: "outfit", schema: OUTFIT_SCHEMA, system: "You are an expert personal stylist. You only use clothes the user owns.", prompt: prompt, images: imgs, signal: req.signal });
    });
  }

  function aiGaps() {
    if (useMockAI()) return delay(1200).then(function () { return mockGaps(); });
    var prompt = [
      "Analyze this wardrobe. Identify what is over-represented, what is missing, and give 3–5 specific recommendations to buy, stop buying, or keep, tied to the user's inspiration style profile and the occasions they dress for.",
      "Inspiration style profile: " + profileForAI(),
      "Closet (JSON): " + JSON.stringify(catalogForAI()),
      "Outfit combinations possible: " + outfitCount(state.items).total
    ].join("\n");
    return askJSON({ schemaName: "wardrobe_gaps", schema: GAPS_SCHEMA, system: "You are a wardrobe consultant who gives honest, specific advice.", prompt: prompt });
  }

  function delay(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  // Validate an AI outfit: keep only IDs that exist, no duplicates.
  function validateOutfit(res) {
    var ids = Array.isArray(res && res.item_ids) ? res.item_ids : [];
    var seen = {};
    var valid = [], invalid = [];
    ids.forEach(function (id) {
      id = String(id);
      if (seen[id]) return;
      seen[id] = true;
      if (itemById(id)) valid.push(id); else invalid.push(id);
    });
    return { valid: valid, invalid: invalid };
  }

  // ---------- Demo styling logic ----------
  var OCCASION_FORMALITY = {
    "Everyday": ["casual", "smart casual", "very casual"], "Errands": ["casual", "very casual"], "Gym": ["very casual", "casual"],
    "Brunch": ["casual", "smart casual"], "Travel": ["casual", "smart casual"], "Beach": ["very casual", "casual"],
    "Work": ["business", "smart casual"], "Dinner": ["smart casual", "business"], "Date night": ["smart casual", "formal", "business"],
    "Night out": ["smart casual", "formal"], "Party": ["smart casual", "formal"], "Wedding guest": ["formal", "business", "smart casual"]
  };
  function formalityScore(item, occasion) {
    var prefs = OCCASION_FORMALITY[occasion] || ["casual", "smart casual"];
    var idx = prefs.indexOf(item.formality);
    return idx < 0 ? 0 : (prefs.length - idx);
  }
  function weatherSeason(w) {
    if (/Hot|Warm/.test(w)) return "summer";
    if (/Cold/.test(w)) return "winter";
    if (/Cool/.test(w)) return "fall";
    return "";
  }
  function pickBest(list, occasion, season, skip) {
    var scored = list.map(function (it) {
      var s = formalityScore(it, occasion) * 2 + (season && (it.seasons || []).indexOf(season) >= 0 ? 1 : 0) + Math.random() * 1.5;
      if (skip && skip.indexOf(it.id) >= 0) s -= 3;
      return { it: it, s: s };
    }).sort(function (a, b) { return b.s - a.s; });
    return scored.length ? scored[0].it : null;
  }
  function byCat(cat) { return state.items.filter(function (i) { return i.category === cat; }); }

  function mockStyle(req, avoid) {
    avoid = avoid || [];
    var previous = avoid.filter(Array.isArray);
    avoid = [].concat.apply([], avoid);
    var occ = req.occasion;
    var season = weatherSeason(req.weather || "");
    var ids = [];
    var dresses = byCat("dress");
    var useDress = dresses.length && /Wedding|Night out|Party|Date/.test(occ) && (avoid.length % 2 === 1 || !byCat("top").length);
    if (useDress) {
      ids.push(pickBest(dresses, occ, season, avoid).id);
    } else {
      var top = pickBest(byCat("top"), occ, season, avoid);
      var bottom = pickBest(byCat("bottom"), occ, season, avoid);
      if (top) ids.push(top.id);
      if (bottom) ids.push(bottom.id);
      if (!top && !bottom && dresses.length) ids.push(dresses[0].id);
    }
    var cold = /Cool|Cold|Rainy/.test(req.weather || "") || /Work|Dinner|Wedding/.test(occ);
    if (req.weather === "Hot") cold = false;
    var outer = byCat("outerwear");
    if (outer.length && cold) {
      var o = /Work|Dinner|Wedding/.test(occ) ? (outer.filter(function (x) { return /blazer/i.test(x.subcategory || x.name); })[0] || pickBest(outer, occ, season, avoid)) : pickBest(outer, occ, season, avoid);
      if (o) ids.push(o.id);
    }
    var shoes = byCat("shoes");
    if (shoes.length) {
      var sh = /Gym|Workout/.test(occ) ? shoes[0] : pickBest(shoes.filter(function (s) { return !(/sneaker/i.test(s.name) && /Wedding|Dinner|Work/.test(occ)); }), occ, season, avoid);
      ids.push((sh || shoes[0]).id);
    }
    var extras = byCat("accessory").concat(byCat("jewelry"), byCat("bag"));
    if (!/Beach|Travel|Everyday|Errands/.test(occ)) extras = extras.filter(function (e) { return !/sunglasses/i.test(e.name); });
    if (/Gym/.test(occ)) extras = extras.filter(function (e) { return !/belt|watch/i.test(e.name); });
    extras.sort(function (a, b) { return formalityScore(b, occ) - formalityScore(a, occ) + (Math.random() - 0.5); });
    var nEx = Math.min(extras.length, 1 + (avoid.length % 2));
    extras.slice(0, nEx).forEach(function (e) { ids.push(e.id); });

    var names = ids.map(function (id) { return (itemById(id) || {}).name; }).filter(Boolean);
    // Shuffle: if the random pick repeats an earlier outfit, swap in alternatives.
    var key = function (arr) { return arr.slice().sort().join("|"); };
    for (var tries = 0; tries < 6 && previous.some(function (a) { return key(a) === key(ids); }); tries++) {
      var pool = state.items.filter(function (x) { return ids.indexOf(x.id) < 0 && x.category !== "other"; });
      var swapIn = pool[Math.floor(Math.random() * pool.length)];
      if (!swapIn) break;
      var idx = ids.findIndex(function (id) { var x = itemById(id); return x && x.category === swapIn.category; });
      if (idx >= 0) ids[idx] = swapIn.id; else ids.push(swapIn.id);
    }
    if (req.anchor) ids = enforceAnchor(ids, req.anchor);
    if (req.weather === "Hot") ids = ids.filter(function (id) { var it = itemById(id); return id === req.anchor || !it || it.category !== "outerwear"; });
    var mainOrder = { top: 0, dress: 0, bottom: 1, outerwear: 2, shoes: 3, bag: 4, accessory: 5, jewelry: 6, other: 7 };
    names = ids.map(itemById).filter(Boolean).sort(function (a, b) { return mainOrder[a.category] - mainOrder[b.category]; }).map(function (it) { return it.name; });
    var occPhrases = { "Everyday": "everyday wear", "Date": "a date", "Flight": "a flight", "Workout": "a workout", "Wedding guest": "a wedding", "Party": "a party", "Night out": "a night out", "Beach": "the beach" };
    return {
      title: occ + " look" + (previous.length ? " #" + (previous.length + 1) : ""),
      item_ids: ids,
      why: "For " + (occPhrases[occ] || occ.toLowerCase()) + (req.weather ? " in " + req.weather.split(" (")[0].toLowerCase() + " weather" : "") + ", " +
        (names.slice(0, 2).join(" with ").toLowerCase() || "these pieces") + " keeps the palette calm and polished, matching your inspiration board's clean, neutral style.",
      tips: ["Keep accessories minimal so the outfit stays clean.", "Tuck or half-tuck the top for a sharper line."],
      demo: true
    };
  }

  function mockGaps() {
    var tees = state.items.filter(function (i) { return /tee|t-shirt/i.test((i.subcategory || "") + " " + i.name); }).length;
    var tops = byCat("top").length;
    return {
      headline: "Stop buying t-shirts",
      summary: "Your closet leans casual and neutral, which fits your inspiration board. The biggest imbalance is casual tops versus smarter, outfit-making pieces.",
      overrepresented: [
        { item: "T-shirts (" + tees + ")", note: "You already have enough casual tees in similar colors to cover the week." },
        { item: "Casual tops (" + tops + " tops total)", note: "Lots of tops, fewer bottoms to pair them with." }
      ],
      missing: [
        { item: "Tailored trousers in a light neutral", note: "Would unlock more smart-casual outfits with your shirts and blazer." },
        { item: "A leather crossbody or structured bag", note: "Your inspiration looks often finish with a structured bag." },
        { item: "A fine-knit polo or knit tee", note: "A smarter alternative to plain tees for dinner and dates." }
      ],
      advice: [
        { action: "stop", text: "Stop buying t-shirts. You have " + tees + " already, and more won't create new kinds of outfits." },
        { action: "buy", text: "Buy one pair of tailored trousers in cream or stone to pair with your oxford shirts and navy blazer." },
        { action: "buy", text: "Add a structured leather bag in black or tan for dinner, work and wedding-guest looks." },
        { action: "keep", text: "Keep building around your neutrals (cream, navy, camel, black). They match your inspiration palette and mix easily." }
      ],
      demo: true
    };
  }

  // ======================================================================
  // Sheets (modal bottom sheets)
  // ======================================================================
  var sheetStack = [];
  function openSheet(title, bodyHTML, opts) {
    opts = opts || {};
    var root = $("#sheetRoot");
    var wrap = document.createElement("div");
    wrap.className = "sheet-backdrop";
    wrap.innerHTML = '<div class="sheet" role="dialog" aria-modal="true" aria-label="' + esc(title) + '">' +
      '<div class="sheet-grip" aria-hidden="true"></div>' +
      '<div class="sheet-head"><h2 class="sheet-title">' + esc(title) + '</h2>' +
      '<button class="icon-btn" data-close aria-label="Close"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>' +
      '<div class="sheet-body">' + bodyHTML + "</div></div>";
    wrap.addEventListener("click", function (e) {
      if (e.target === wrap || e.target.closest("[data-close]")) closeSheet();
    });
    root.appendChild(wrap);
    sheetStack.push(wrap);
    var focusable = wrap.querySelector("input, button:not([data-close]), select, textarea") || wrap.querySelector("[data-close]");
    if (focusable && !opts.noFocus) setTimeout(function () { focusable.focus(); }, 50);
    return wrap;
  }
  function closeSheet() {
    var w = sheetStack.pop();
    if (w) w.remove();
  }
  function closeAllSheets() { while (sheetStack.length) closeSheet(); }
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && sheetStack.length) closeSheet(); });

  function confirmSheet(title, message, confirmLabel, danger) {
    return new Promise(function (resolve) {
      var w = openSheet(title, '<p class="mb">' + esc(message) + '</p><div class="btn-row"><button class="btn ' + (danger ? "btn-danger" : "btn-primary") + '" data-yes>' + esc(confirmLabel || "Confirm") + '</button><button class="btn btn-ghost" data-no>Cancel</button></div>');
      w.querySelector("[data-yes]").addEventListener("click", function () { closeSheet(); resolve(true); });
      w.querySelector("[data-no]").addEventListener("click", function () { closeSheet(); resolve(false); });
    });
  }

  // ======================================================================
  // Rendering
  // ======================================================================
  function renderHeader() {
    $("#closetName").textContent = state.settings.closetName || "My wardrobe";
    var pill = $("#demoPill");
    pill.classList.toggle("hidden", !state.demo);
    pill.textContent = hasKey() ? "Demo items" : "Demo";
  }

  var TAB_ALIASES = { style: "build", lookbook: "looks", insights: "check" };
  function setTab(tab) {
    tab = TAB_ALIASES[tab] || tab;
    state.tab = tab;
    $$(".view").forEach(function (v) { v.classList.toggle("hidden", v.dataset.view !== tab); });
    $$(".tab").forEach(function (b) {
      if (b.dataset.tab === tab) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
    });
    renderTab(tab);
    window.scrollTo(0, 0);
  }
  function renderTab(tab) {
    if (tab === "closet") renderCloset();
    else if (tab === "build") renderStyle();
    else if (tab === "inspo") renderInspo();
    else if (tab === "looks") renderLooks();
    else if (tab === "check") renderInsights();
    else if (tab === "plan") renderPlan();
  }
  function rerender() { renderHeader(); renderTab(state.tab); }

  function aiNotice() {
    if (hasKey()) return "";
    if (state.demo) return '<div class="note mt mb">Demo mode: AI results are simulated. Add your OpenAI API key in Settings to use real AI on your own clothes.</div>';
    return '<div class="note warn mb">No OpenAI API key yet. Add one in Settings, or load the demo closet to explore. <button class="btn btn-sm mt" data-action="settings">Open Settings</button></div>';
  }

  // ---------------- Closet ----------------
  function isExtra(it) { return !!it && /^(bag|accessory|jewelry|other)$/.test(it.category); }
  function isMainGroup(cat) { return /^(accessory|bag|jewelry|other)$/.test(cat); }

  function filteredItems() {
    var f = state.filter;
    var q = f.q.trim().toLowerCase();
    return state.items.filter(function (it) {
      if (f.category === "accessory") { if (!isMainGroup(it.category)) return false; }
      else if (f.category !== "all" && it.category !== f.category) return false;
      if (f.season !== "all" && (it.seasons || []).indexOf(f.season) < 0) return false;
      if (f.formality !== "all" && it.formality !== f.formality) return false;
      if (q) {
        var hay = [it.name, it.category, it.subcategory, (it.colors || []).join(" "), it.pattern, it.material, it.formality, (it.seasons || []).join(" ")].join(" ").toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
  }

  function queueHTML() {
    if (!state.queue.length) return "";
    var active = state.queue.filter(function (q) { return q.status !== "done" && q.status !== "error"; }).length;
    return '<div class="panel queue"><div class="section-head" style="margin:0 0 6px"><strong>' + (active ? "Processing " + active + " of " + state.queue.length + "…" : "Finished " + state.queue.length + " photo" + (state.queue.length === 1 ? "" : "s")) + '</strong>' +
      (active ? "" : '<button class="btn btn-sm btn-ghost" data-action="clear-queue">Clear</button>') + "</div>" +
      state.queue.map(function (q) {
        var cls = q.status === "error" ? " err" : q.status === "done" ? " ok" : "";
        var icon = q.status === "done" ? "✓" : q.status === "error" ? "!" : q.status === "waiting" ? "·" : '<span class="spinner"></span>';
        return '<div class="queue-item"><img class="queue-thumb" src="' + esc(q.thumb || "") + '" alt=""><span class="queue-name">' + esc(q.name) + '</span><span class="queue-status' + cls + '">' + icon + " " + esc(q.label) + "</span></div>";
      }).join("") + "</div>";
  }

  function itemSubLabel(it) {
    var w = Number(it.warmth) || 2;
    return (cap(it.formality || "casual")) + ", " + (w <= 2 ? "light" : w === 3 ? "midweight" : "warm");
  }

  function renderCloset() {
    var v = $("#view-closet");
    var unflat = state.items.filter(function (i) { return !i.flat; }).length;
    var pills = [["all", "All"], ["top", "Tops"], ["bottom", "Bottoms"], ["outerwear", "Outerwear"], ["shoes", "Shoes"], ["accessory", "Accessories"]];
    var html = '<h2 class="sr-only" id="closetHeading">Closet</h2>';
    html += '<div class="closet-toolbar"><div class="chips" role="group" aria-label="Filter by category">' + pills.map(function (p) {
      return '<button class="chip" data-cat="' + p[0] + '" aria-pressed="' + (state.filter.category === p[0]) + '">' + p[1] + "</button>";
    }).join("") + '<button class="btn btn-primary chip-add" data-action="add">Add photos</button></div></div>';

    if (!state.items.length) {
      html += '<div class="empty"><h3>Your closet is empty</h3><p>Add photos of your clothes, or try the demo to see everything working.</p><div class="btn-row"><button class="btn btn-primary" data-action="add">Add photos</button><button class="btn" data-action="load-demo">Load demo closet</button></div></div>';
      html += '<div class="mt">' + queueHTML() + "</div>";
      v.innerHTML = html;
      return;
    }
    html += queueHTML();
    var items = filteredItems();
    var grid = function () {
      if (!items.length) return '<div class="empty"><p>No pieces match these filters.</p></div>';
      return '<div class="grid">' + items.map(function (it) {
        var busy = state.queue.some(function (q) { return q.itemId === it.id && q.status !== "done" && q.status !== "error"; });
        return '<button class="item-card" data-item="' + esc(it.id) + '">' +
          '<div class="item-thumb"><img loading="lazy" class="' + (it.flat && it.preferFlat !== false && it.flat.type !== "image/svg+xml" ? "blend" : "") + '" src="' + esc(itemImage(it)) + '" alt="' + esc(it.name) + '"></div>' +
          (busy ? '<span class="badge badge-busy">Working…</span>' : "") +
          '<div class="item-meta"><div class="item-name">' + esc(it.name) + '</div><div class="item-tags">' + esc(itemSubLabel(it)) + "</div></div></button>";
      }).join("") + "</div>";
    };
    html += '<div class="search-row"><label class="sr-only" for="closetSearch">Search closet</label><input class="search" id="closetSearch" type="text" placeholder="Search pieces, colors, materials…" value="' + esc(state.filter.q) + '">' +
      '<button class="btn btn-sm" data-action="toggle-filters" aria-expanded="' + !!state.showFilters + '">Filters' + ((state.filter.season !== "all" || state.filter.formality !== "all" || state.filter.category === "dress") ? " •" : "") + "</button></div>";
    if (state.showFilters) {
      html += '<div class="two-col mb"><select id="seasonFilter" aria-label="Filter by season"><option value="all">Any season</option>' + SEASONS.map(function (s) { return '<option value="' + s + '"' + (state.filter.season === s ? " selected" : "") + ">" + cap(s) + "</option>"; }).join("") + "</select>" +
        '<select id="formalityFilter" aria-label="Filter by formality"><option value="all">Any formality</option>' + FORMALITY.map(function (s) { return '<option value="' + s + '"' + (state.filter.formality === s ? " selected" : "") + ">" + cap(s) + "</option>"; }).join("") + "</select></div>" +
        '<div class="btn-row mb">' + (byCat("dress").length ? '<button class="chip" data-cat="dress" aria-pressed="' + (state.filter.category === "dress") + '">Dresses</button>' : "") +
        '<button class="btn btn-sm" data-action="retag-all">Re-tag all</button></div>';
    }
    if (unflat) html += '<div class="btn-row mb"><button class="btn" data-action="iron-all">Iron ' + unflat + " flat</button></div>";
    html += '<div id="closetGrid">' + grid() + "</div>";
    v.innerHTML = html;
    var s = $("#closetSearch");
    if (s) s.addEventListener("input", function () {
      state.filter.q = s.value;
      items = filteredItems();
      $("#closetGrid").innerHTML = grid();
    });
  }

  // ---------------- Item detail ----------------
  function openItem(id) {
    var it = itemById(id);
    if (!it) return;
    var showFlat = !!(it.flat && it.preferFlat !== false);
    var w = openSheet(it.name, itemDetailHTML(it, showFlat));
    bindItemDetail(w, id);
  }

  function options(list, selected, labels) {
    return list.map(function (x, i) { return '<option value="' + esc(x) + '"' + (x === selected ? " selected" : "") + ">" + esc(labels ? labels[i] : cap(x)) + "</option>"; }).join("");
  }

  function itemDetailHTML(it, showFlat) {
    return '<div class="detail-img"><img src="' + esc(itemImage(it, showFlat ? "flat" : "original")) + '" alt="' + esc(it.name) + '"></div>' +
      '<div class="btn-row mt" style="justify-content:space-between;align-items:center">' +
      '<div class="segmented" role="group" aria-label="Show original or flat image"><button data-show="original" aria-pressed="' + (!showFlat) + '">Original</button><button data-show="flat" aria-pressed="' + showFlat + '"' + (it.flat ? "" : " disabled") + ">Flat</button></div>" +
      '<button class="btn btn-sm ' + (it.flat ? "" : "btn-primary") + '" data-iron>' + (it.flat ? "Re-iron flat" : "Iron it flat") + "</button></div>" +
      '<p class="help mt" data-iron-status></p>' +
      '<div class="divider"></div>' +
      '<form data-tags>' +
      '<label class="field"><span>Name</span><input type="text" name="name" value="' + esc(it.name) + '"></label>' +
      '<div class="two-col"><label class="field"><span>Category</span><select name="category">' + options(CAT_IDS, it.category, CATEGORIES.map(function (c) { return c.label; })) + "</select></label>" +
      '<label class="field"><span>Type</span><input type="text" name="subcategory" value="' + esc(it.subcategory || "") + '" placeholder="e.g. jeans"></label></div>' +
      '<div class="two-col"><label class="field"><span>Colors (comma separated)</span><input type="text" name="colors" value="' + esc((it.colors || []).join(", ")) + '"></label>' +
      '<label class="field"><span>Pattern</span><input type="text" name="pattern" value="' + esc(it.pattern || "") + '" list="patternList"></label></div>' +
      '<datalist id="patternList">' + PATTERNS.map(function (p) { return '<option value="' + p + '">'; }).join("") + "</datalist>" +
      '<div class="two-col"><label class="field"><span>Material</span><input type="text" name="material" value="' + esc(it.material || "") + '"></label>' +
      '<label class="field"><span>Formality</span><select name="formality">' + options(FORMALITY, it.formality) + "</select></label></div>" +
      '<div class="field"><span class="field-label">Seasons</span><div class="chip-wrap">' + SEASONS.map(function (s) {
        return '<button type="button" class="chip" data-season="' + s + '" aria-pressed="' + ((it.seasons || []).indexOf(s) >= 0) + '">' + cap(s) + "</button>";
      }).join("") + "</div></div>" +
      '<label class="field"><span>Warmth (1 = very light, 5 = very warm)</span><select name="warmth">' + [1, 2, 3, 4, 5].map(function (n) { return '<option value="' + n + '"' + (Number(it.warmth) === n ? " selected" : "") + ">" + n + "</option>"; }).join("") + "</select></label>" +
      '<div class="btn-row"><button type="submit" class="btn btn-primary">Save tags</button><button type="button" class="btn" data-retag>Re-tag with AI</button><button type="button" class="btn btn-danger" data-delete>Delete</button></div>' +
      "</form>";
  }

  function bindItemDetail(w, id) {
    var showFlat = null;
    function refresh() {
      var it = itemById(id);
      if (!it) { closeSheet(); return; }
      var body = w.querySelector(".sheet-body");
      body.innerHTML = itemDetailHTML(it, showFlat == null ? !!(it.flat && it.preferFlat !== false) : showFlat);
      w.querySelector(".sheet-title").textContent = it.name;
      bind();
    }
    function bind() {
      var it = itemById(id);
      $$("[data-show]", w).forEach(function (b) {
        b.addEventListener("click", function () {
          if (b.dataset.show === "flat" && !it.flat) return;
          showFlat = b.dataset.show === "flat";
          it.preferFlat = showFlat;
          saveItem(it).then(function () { refresh(); renderTab(state.tab); });
        });
      });
      w.querySelector("[data-iron]").addEventListener("click", function () {
        if (!aiAvailable()) { toast("Add your OpenAI API key in Settings first.", true); return; }
        var btn = w.querySelector("[data-iron]");
        var st = w.querySelector("[data-iron-status]");
        btn.disabled = true;
        st.innerHTML = '<span class="spinner"></span> ' + (useMockAI() ? "Demo: creating a flat render…" : "Asking the image model to iron it flat… this can take up to a minute.");
        aiIron(it).then(function (blob) {
          it.flat = blob; it.preferFlat = true; showFlat = true;
          return saveItem(it);
        }).then(function () { refresh(); renderTab(state.tab); toast("Flat render ready"); }, function (err) {
          btn.disabled = false; st.textContent = err.message;
        });
      });
      $$("[data-season]", w).forEach(function (b) {
        b.addEventListener("click", function () { b.setAttribute("aria-pressed", b.getAttribute("aria-pressed") === "true" ? "false" : "true"); });
      });
      w.querySelector("[data-tags]").addEventListener("submit", function (e) {
        e.preventDefault();
        var f = e.target;
        it.name = f.name.value.trim() || "Untitled piece";
        it.category = f.category.value;
        it.subcategory = f.subcategory.value.trim();
        it.colors = f.colors.value.split(",").map(function (s) { return s.trim(); }).filter(Boolean);
        it.pattern = f.pattern.value.trim();
        it.material = f.material.value.trim();
        it.formality = f.formality.value;
        it.warmth = parseInt(f.warmth.value, 10) || 2;
        it.seasons = $$("[data-season]", w).filter(function (b) { return b.getAttribute("aria-pressed") === "true"; }).map(function (b) { return b.dataset.season; });
        it.tagged = true;
        saveItem(it).then(function () { closeSheet(); rerender(); toast("Saved"); });
      });
      w.querySelector("[data-retag]").addEventListener("click", function () {
        if (!aiAvailable()) { toast("Add your OpenAI API key in Settings first.", true); return; }
        var b = w.querySelector("[data-retag]");
        b.disabled = true; b.textContent = "Tagging…";
        aiTag(it).then(function (tags) {
          if (useMockAI() && it.demo) return; // keep sample tags in demo
          Object.assign(it, tags, { tagged: true });
          return saveItem(it);
        }).then(function () { refresh(); renderTab(state.tab); toast(useMockAI() && it.demo ? "Demo tags kept" : "Tags updated"); }, function (err) { b.disabled = false; b.textContent = "Re-tag with AI"; toast(err.message, true); });
      });
      w.querySelector("[data-delete]").addEventListener("click", function () {
        confirmSheet("Delete piece?", "Remove “" + it.name + "” from your closet? Saved outfits that use it will lose this piece.", "Delete", true).then(function (yes) {
          if (!yes) return;
          dbDel("items", id).then(loadAll).then(function () { closeAllSheets(); rerender(); toast("Deleted"); });
        });
      });
    }
    bind();
  }

  // ---------------- Add pieces ----------------
  function openAdd() {
    var w = openSheet("Add photos",
      '<p class="muted mb">Take a photo of one piece at a time, or upload several photos at once. Each photo becomes one closet piece.</p>' +
      '<div class="stack"><button class="btn btn-primary btn-block" data-camera>📷 Take a photo</button>' +
      '<button class="btn btn-block" data-upload>🖼️ Upload photos</button></div>' +
      '<div class="divider"></div>' +
      '<label class="field" style="display:flex;gap:10px;align-items:center"><input type="checkbox" id="autoFlatNew" ' + (state.settings.autoFlat ? "checked" : "") + ' style="width:20px;height:20px"> <span style="margin:0">Iron new pieces flat automatically</span></label>' +
      '<p class="help">Each piece is tagged by AI vision. Flat renders use the image model and cost more per piece (see README).</p>' +
      (aiAvailable() ? "" : '<div class="note warn mt">Without an API key, photos are saved but not tagged or ironed. You can tag them by hand.</div>'));
    w.querySelector("[data-camera]").addEventListener("click", function () { closeSheet(); $("#fileCamera").click(); });
    w.querySelector("[data-upload]").addEventListener("click", function () { closeSheet(); $("#fileUpload").click(); });
    w.querySelector("#autoFlatNew").addEventListener("change", function (e) { state.settings.autoFlat = e.target.checked; saveSettings(); });
  }

  var queueRunning = false;
  function addFiles(fileList) {
    var files = Array.prototype.slice.call(fileList || []).filter(function (f) { return /^image\//.test(f.type) || /\.(heic|heif|jpe?g|png|webp)$/i.test(f.name); });
    if (!files.length) { toast("Please choose image files.", true); return; }
    files.forEach(function (f) {
      state.queue.push({ id: uid("q"), file: f, name: f.name || "Photo", status: "waiting", label: "Waiting", thumb: URL.createObjectURL(f) });
    });
    if (state.tab !== "closet") setTab("closet"); else renderCloset();
    runQueue();
  }

  function runQueue() {
    if (queueRunning) return;
    queueRunning = true;
    var next = function () {
      var q = state.queue.filter(function (x) { return x.status === "waiting"; })[0];
      if (!q) { queueRunning = false; renderTab(state.tab); return Promise.resolve(); }
      return processQueueItem(q).then(next, next);
    };
    next();
  }

  function setQ(q, status, label) {
    q.status = status; q.label = label;
    if (state.tab === "closet") renderCloset();
  }

  function processQueueItem(q) {
    setQ(q, "working", "Reading photo");
    return compressImage(q.file, 1280, 0.86).then(function (blob) {
      var item = {
        id: uid("item"), name: (q.file.name || "New piece").replace(/\.[a-z0-9]+$/i, "").replace(/[_-]+/g, " ").slice(0, 60) || "New piece",
        category: "other", subcategory: "", colors: [], pattern: "", material: "", formality: "casual", seasons: SEASONS.slice(), warmth: 2,
        original: blob, flat: null, preferFlat: true, demo: false, tagged: false, createdAt: Date.now()
      };
      q.itemId = item.id;
      return saveItem(item).then(function () {
        if (!aiAvailable()) { setQ(q, "done", "Saved (no AI key)"); return; }
        setQ(q, "working", "Tagging with AI");
        return aiTag(item).then(function (tags) {
          Object.assign(item, tags, { tagged: true });
          return saveItem(item);
        }, function (err) { q.tagError = err.message; }).then(function () {
          if (!state.settings.autoFlat) return;
          setQ(q, "working", "Ironing flat");
          return aiIron(item).then(function (flat) { item.flat = flat; item.preferFlat = true; return saveItem(item); }, function (err) { q.flatError = err.message; });
        }).then(function () {
          if (q.tagError || q.flatError) setQ(q, "error", "Saved. " + (q.tagError || q.flatError));
          else setQ(q, "done", "Done");
        });
      });
    }, function () {
      setQ(q, "error", "Couldn't read this image");
    });
  }

  function ironAll() {
    var todo = state.items.filter(function (i) { return !i.flat; });
    if (!todo.length) return;
    if (!aiAvailable()) { toast("Add your OpenAI API key in Settings first.", true); return; }
    confirmSheet("Iron " + todo.length + " pieces flat?", useMockAI() ? "Demo mode: flat renders are simulated." : "This sends each photo to the OpenAI image model, which costs money per image. Keep the app open until it finishes.", "Start").then(function (yes) {
      if (!yes) return;
      todo.forEach(function (it) { state.queue.push({ id: uid("q"), itemId: it.id, name: it.name, status: "waiting-flat", label: "Waiting", thumb: itemImage(it, "original") }); });
      renderCloset();
      runFlatQueue();
    });
  }
  var flatRunning = false;
  function runFlatQueue() {
    if (flatRunning) return;
    flatRunning = true;
    var step = function () {
      var q = state.queue.filter(function (x) { return x.status === "waiting-flat"; })[0];
      if (!q) { flatRunning = false; renderTab(state.tab); return; }
      var it = itemById(q.itemId);
      if (!it) { q.status = "error"; q.label = "Removed"; step(); return; }
      setQ(q, "working", "Ironing flat");
      aiIron(it).then(function (flat) {
        it.flat = flat; it.preferFlat = true;
        return saveItem(it);
      }).then(function () { setQ(q, "done", "Flat render ready"); step(); }, function (err) { setQ(q, "error", err.message); step(); });
    };
    step();
  }
  function retagAll() {
    if (!aiAvailable()) { toast("Add your OpenAI API key in Settings first.", true); return; }
    if (useMockAI()) { toast("Demo items already have sample tags."); return; }
    confirmSheet("Re-tag all pieces?", "AI will re-tag " + state.items.length + " pieces. Tags you edited by hand will be replaced.", "Re-tag").then(function (yes) {
      if (!yes) return;
      var list = state.items.slice();
      var i = 0;
      toast("Re-tagging…");
      var step = function () {
        if (i >= list.length) { rerender(); toast("All pieces re-tagged"); return; }
        var it = list[i++];
        aiTag(it).then(function (tags) { Object.assign(it, tags, { tagged: true }); return saveItem(it); }).then(step, function (err) { toast(err.message, true); });
      };
      step();
    });
  }

  // ---------------- Outfit data ----------------
  var drafts = new Map();
  function dateStr(d) {
    d = d || new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }
  function addDays(s, n) {
    var p = s.split("-").map(Number);
    return dateStr(new Date(p[0], p[1] - 1, p[2] + n));
  }
  function prettyDate(s) {
    if (!s) return "";
    var p = s.split("-").map(Number);
    return new Date(p[0], p[1] - 1, p[2]).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  }
  function sig(ids) { return (ids || []).slice().sort().join("|"); }
  function validIds(o) { return (o && o.itemIds || []).filter(function (id) { return !!itemById(id); }); }
  function isStored(o) { return !!o && !!o.id && state.outfits.some(function (x) { return x.id === o.id; }); }
  function isSaved(o) { return isStored(o) && o.saved !== false; }
  function wornDates(o) {
    var a = (o.wornDates || []).slice();
    if (o.wornOn && a.indexOf(o.wornOn) < 0) a.push(o.wornOn);
    return a;
  }
  function findStoredBySig(ids) {
    var s = sig(ids);
    for (var i = 0; i < state.outfits.length; i++) if (sig(state.outfits[i].itemIds) === s) return state.outfits[i];
    return null;
  }
  function live(k) {
    var st = state.outfits.filter(function (x) { return x.id === k; })[0];
    if (st) return st;
    var d = drafts.get(k);
    if (d && d.storedAs) {
      st = state.outfits.filter(function (x) { return x.id === d.storedAs; })[0];
      if (st) return st;
    }
    if (d && d.generated) {
      st = findStoredBySig(d.itemIds);
      if (st) return st;
    }
    return d || null;
  }
  function keyOf(o) {
    if (isStored(o)) return o.id;
    var fresh = state.outfits.filter(function (x) { return x === o; })[0];
    if (fresh) return fresh.id;
    if (o.generated) {
      var match = findStoredBySig(o.itemIds);
      if (match) return match.id;
    }
    if (o.storedAs && state.outfits.some(function (x) { return x.id === o.storedAs; })) return o.storedAs;
    if (!o.key) o.key = uid("draft");
    drafts.set(o.key, o);
    return o.key;
  }
  function getLook(k) {
    var o = live(k);
    return o ? o : null;
  }

  function persistLook(o, changes) {
    var target;
    var existing = isStored(o) ? state.outfits.filter(function (x) { return x.id === o.id; })[0] : (o.generated ? findStoredBySig(o.itemIds) : null);
    if (!existing && o.storedAs) existing = state.outfits.filter(function (x) { return x.id === o.storedAs; })[0] || null;
    if (existing) target = existing;
    else {
      target = Object.assign({}, o, { id: uid("outfit"), itemIds: (o.itemIds || []).slice(), saved: false, createdAt: o.createdAt || Date.now() });
      delete target.generated; delete target.key; delete target.storedAs;
      o.storedAs = target.id;
    }
    Object.assign(target, changes || {});
    Object.keys(target).forEach(function (k) { if (k.charAt(0) === "_" && k !== "_honestLoading") delete target[k]; });
    var stored = Object.assign({}, target);
    Object.keys(stored).forEach(function (k) { if (k.charAt(0) === "_") delete stored[k]; });
    return dbPut("outfits", stored).then(function () {
      var i = state.outfits.findIndex(function (x) { return x.id === target.id; });
      if (i >= 0) state.outfits[i] = target; else state.outfits.unshift(target);
      if (state.style.result && (state.style.result === o || state.style.result.storedAs === target.id)) state.style.result = target;
      return target;
    });
  }

  function lookName(o) {
    var items = validIds(o).map(itemById);
    var main = items.filter(function (i) { return i.category === "top" || i.category === "dress"; }).concat(items.filter(function (i) { return i.category === "bottom"; }));
    if (!main.length) main = items.slice(0, 2);
    if (!main.length) return o.title || "Outfit";
    return main.map(function (i, n) { return n === 0 ? i.name : capLower(i.name); }).join(", ");
  }
  function capLower(s) { s = String(s || ""); return s.charAt(0).toLowerCase() + s.slice(1); }
  function layerOf(o) {
    return validIds(o).map(itemById).filter(function (i) { return i.category === "outerwear"; });
  }
  function whyText(o) {
    if (o.why) return o.why;
    var items = validIds(o).map(itemById);
    var colors = [];
    items.forEach(function (i) { (i.colors || []).forEach(function (c) { if (colors.indexOf(c) < 0) colors.push(c); }); });
    var layers = layerOf(o);
    return lookName(o) + " make a simple outfit from your own closet" +
      (colors.length ? ", using " + colors.slice(0, 3).join(", ") : "") + "." +
      (layers.length ? " The " + capLower(layers[0].name) + " adds a layer and gives the look more structure." : " It's a light, single-layer combination that's easy to wear day to day.");
  }
  function howText(o) {
    if (o.how) return o.how;
    if (o.tips && o.tips.length) return o.tips.join(" ");
    var items = validIds(o).map(itemById);
    var hasDress = items.some(function (i) { return i.category === "dress"; });
    var shoes = items.filter(function (i) { return i.category === "shoes"; })[0];
    var extras = items.filter(isExtra);
    return (hasDress ? "Wear the dress as it is and add a layer if it gets cooler." : "Tuck in the front of the top for a neater shape, or leave it out for a relaxed look.") +
      (shoes ? " Finish with your " + capLower(shoes.name) + "." : "") +
      (extras.length ? " Keep the accessories to " + extras.map(function (e) { return capLower(e.name); }).join(" and ") + "." : "");
  }

  // Flat-laid outfit composition
  function collage(o, cls) {
    var items = validIds(o).map(itemById);
    var order = { outerwear: 2, bottom: 0, top: 3, dress: 3, shoes: 4, bag: 4, accessory: 5, jewelry: 6, other: 7 };
    items.sort(function (a, b) { return (order[a.category] || 0) - (order[b.category] || 0); });
    var hasOuter = items.some(function (i) { return i.category === "outerwear"; });
    var hasDress = items.some(function (i) { return i.category === "dress"; });
    var counts = {};
    var html = items.map(function (it) {
      var c = it.category;
      counts[c] = (counts[c] || 0) + 1;
      var x, y, w, pos;
      if (c === "dress") pos = [hasOuter ? 30 : 18, 5, 55];
      else if (c === "outerwear") pos = [-1, 3, 54];
      else if (c === "top") pos = hasOuter ? [32, 5, 50] : [17, 4, 58];
      else if (c === "bottom") pos = hasOuter ? [27, 45, 50] : [19, 43, 56];
      else if (c === "shoes") pos = [62, 72, 34];
      else {
        var n = (counts.extras = (counts.extras || 0) + 1);
        var slots = [[76, 15], [3, 51], [76, 39], [3, 73], [76, 57]];
        var sl = slots[(n - 1) % slots.length];
        pos = [sl[0], sl[1], 22];
      }
      if (counts[c] > 1 && !isExtra(it)) pos = [pos[0] + 6 * (counts[c] - 1), pos[1] + 4, pos[2]];
      x = pos[0]; y = pos[1]; w = hasDress && c === "dress" ? 62 : pos[2];
      var blend = it.flat && it.preferFlat !== false && it.flat.type !== "image/svg+xml";
      return '<img class="flat-piece' + (blend ? " blend" : "") + (isExtra(it) ? " flat-extra" : "") + '" loading="lazy" src="' + esc(itemImage(it)) + '" alt="' + esc(it.name) + '" style="left:' + x + '%;top:' + y + '%;width:' + w + '%;z-index:' + ((order[c] || 0) + 1) + '">';
    }).join("");
    return '<div class="collage ' + (cls || "") + '">' + (html || '<span class="muted small">Pieces removed</span>') + "</div>";
  }

  function heartHTML(o) {
    var saved = isSaved(o);
    return '<button class="heart" data-heart="' + esc(keyOf(o)) + '" aria-pressed="' + saved + '" aria-label="' + (saved ? "Remove from saved" : "Save") + ' outfit: ' + esc(lookName(o)) + '"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.5s-8-4.9-8-10.6A4.4 4.4 0 0 1 12 7.3a4.4 4.4 0 0 1 8 2.6c0 5.7-8 10.6-8 10.6z"/></svg></button>';
  }
  function lookCard(o) {
    var k = keyOf(o);
    o = getLook(k) || o;
    var layers = layerOf(o);
    return '<article class="look-card"><button class="look-open" data-look="' + esc(k) + '" aria-label="Open outfit: ' + esc(lookName(o)) + '">' + collage(o) +
      '<span class="look-caption"><span class="look-name">' + esc(lookName(o)) + "</span>" +
      (layers.length ? '<span class="look-layer">+ ' + esc(layers.map(function (l) { return l.name; }).join(", ")) + "</span>" : "") +
      "</span></button>" + heartHTML(o) + "</article>";
  }

  function toggleSave(k) {
    var o = getLook(k);
    if (!o) return Promise.resolve(null);
    var next = !isSaved(o);
    return persistLook(o, { saved: next }).then(function (t) {
      toast(next ? "Saved to Looks" : "Removed from saved");
      rerender();
      return t;
    });
  }
  function saveCurrentOutfit() {
    if (!state.style.result) return;
    var o = getLook(keyOf(state.style.result));
    if (!o || isSaved(o)) { toast("Already saved"); return; }
    toggleSave(keyOf(o));
  }

  // ---------------- Build ----------------
  function currentOccasion() {
    var s = state.style;
    var custom = (s.custom || "").trim();
    return custom ? s.occasion + " — " + custom : s.occasion;
  }
  function anchorItem() { return state.style.anchor && itemById(state.style.anchor) ? itemById(state.style.anchor) : null; }

  function renderStyle() {
    var v = $("#view-style");
    var s = state.style;
    var oc = outfitCount(state.items);
    var strip = $(".piece-strip", v);
    var stripLeft = strip ? strip.scrollLeft : 0;
    var html = '<h2 class="sr-only" id="styleHeading">Build</h2>';
    html += '<div class="chips scroll-pills" role="group" aria-label="Occasion">' + OCCASIONS.map(function (o) {
      return '<button class="chip occ" data-occ="' + esc(o.id) + '" aria-pressed="' + (s.occasion === o.id) + '">' + esc(o.id) + "</button>";
    }).join("") + "</div>";
    html += '<div class="chips scroll-pills" role="group" aria-label="Weather">' + WEATHER.map(function (w) {
      return '<button class="chip" data-weather="' + esc(w) + '" aria-pressed="' + (s.weather === w) + '">' + esc(w) + "</button>";
    }).join("") + "</div>";
    html += '<form class="build-form" id="buildForm"><label class="sr-only" for="customOcc">Describe your plans</label><input type="text" id="customOcc" placeholder="Rooftop dinner, lots of walking" value="' + esc(s.custom) + '">' +
      '<button class="btn btn-primary style-btn" type="submit" data-action="style-me"' + (!s.loading && !state.items.length ? " disabled" : "") + ">" + (s.loading ? "Stop" : "Style me") + "</button></form>";
    html += '<label class="checkline"><input type="checkbox" id="useInspo"' + (s.useInspo !== false ? " checked" : "") + "><span>Use my Inspo board</span></label>";
    html += '<details class="more" ' + (state.moreOpen ? "open" : "") + ' id="moreBuild"><summary>More options</summary><div class="two-col mt"><label class="field"><span>Other occasions</span><select id="otherOcc"><option value="">Choose…</option>' +
      MORE_OCCASIONS.concat(MORE_OCCASIONS.indexOf(s.occasion) < 0 && !OCCASIONS.some(function (o) { return o.id === s.occasion; }) ? [s.occasion] : []).map(function (o) { return '<option' + (s.occasion === o ? " selected" : "") + ">" + esc(o) + "</option>"; }).join("") +
      '</select></label><label class="field"><span>Vibe (optional)</span><input type="text" id="vibeInput" placeholder="e.g. relaxed, bold" value="' + esc(s.vibe) + '"></label></div></details></div>';
    html = html.replace("</div></details></div>", "</div></details>");
    if (s.loading) html += '<p class="loading-line" role="status"><span class="spinner"></span> Going through your closet. This can take up to a minute.</p>';
    if (s.error) html += '<div class="note warn mt">' + esc(s.error) + "</div>";
    html += aiNotice();
    html += '<div class="build-sub"><h3>Build around a piece</h3>' + (anchorItem() ? '<button class="link-btn" data-action="clear-anchor">Clear</button>' : "") + "</div>";
    if (state.items.length) {
      html += '<div class="piece-strip" role="group" aria-label="Build around a piece">' + state.items.map(function (it) {
        return '<button class="piece-thumb" data-anchor="' + esc(it.id) + '" aria-pressed="' + (s.anchor === it.id) + '" title="' + esc(it.name) + '" aria-label="' + esc(it.name) + '"><img loading="lazy" class="' + (it.flat && it.preferFlat !== false && it.flat.type !== "image/svg+xml" ? "blend" : "") + '" src="' + esc(itemImage(it)) + '" alt=""></button>';
      }).join("") + "</div>";
    } else html += '<div class="empty"><h3>Your closet is empty</h3><p>Add pieces or load the demo closet first.</p><div class="btn-row"><button class="btn btn-primary" data-action="goto-closet">Go to Closet</button><button class="btn" data-action="load-demo">Load demo closet</button></div></div>';

    if (s.result) {
      var k = keyOf(s.result);
      var r = getLook(k);
      if (r) {
        html += '<article class="outfit-card" id="buildResult" aria-live="polite">' +
          '<button class="look-open" data-look="' + esc(k) + '" aria-label="Open outfit details">' + collage(r, "collage-large") + "</button>" +
          '<div class="result-body"><p class="eyebrow">' + esc(r.occasion || "") + (r.weather ? " · " + esc(r.weather) : "") + (r.demo ? " · demo" : "") + "</p>" +
          '<h3 class="outfit-title">' + esc(r.title || lookName(r)) + "</h3>" +
          '<p class="muted result-items">' + esc(validIds(r).map(function (id) { return itemById(id).name; }).join(" · ")) + "</p>" +
          '<p class="mt"><strong>Why it works</strong><br>' + esc(whyText(r)) + "</p>" +
          '<p class="mt"><strong>How to wear it</strong><br>' + esc(howText(r)) + "</p>" +
          (r.dropped ? '<p class="help mt">Note: the AI mentioned ' + r.dropped + " item" + (r.dropped === 1 ? "" : "s") + " that aren't in your closet, so they were left out.</p>" : "") +
          '<div class="btn-row mt"><button class="btn" data-action="shuffle"' + (s.loading ? " disabled" : "") + '>Shuffle</button>' +
          '<button class="btn btn-primary" data-action="save-outfit"' + (isSaved(r) ? " disabled" : "") + ">" + (isSaved(r) ? "Saved" : "Save outfit") + "</button>" +
          '<button class="btn" data-look="' + esc(k) + '">View details</button></div></div></article>';
      }
    } else if (state.items.length && !s.loading) {
      html += '<p class="help mt">' + fmtNum(oc.total) + " possible outfits from " + state.items.length + " pieces.</p>";
    }
    v.innerHTML = html;
    var ns = $(".piece-strip", v);
    if (ns) ns.scrollLeft = stripLeft;
    var form = $("#buildForm", v);
    form.addEventListener("submit", function (e) {
      e.preventDefault();
    });
    $("#moreBuild", v).addEventListener("toggle", function (e) { state.moreOpen = e.target.open; });
  }

  function enforceAnchor(ids, anchor) {
    if (!anchor || !itemById(anchor)) return ids;
    if (ids.indexOf(anchor) >= 0) return ids;
    var a = itemById(anchor);
    var out = ids.filter(function (id) {
      var it = itemById(id);
      if (!it) return false;
      if (isExtra(a)) return true;
      if (it.category === a.category) return false;
      if (a.category === "dress" && (it.category === "top" || it.category === "bottom")) return false;
      if ((a.category === "top" || a.category === "bottom") && it.category === "dress") return false;
      return true;
    });
    out.push(anchor);
    if ((a.category === "top" || a.category === "bottom")) {
      var other = a.category === "top" ? "bottom" : "top";
      if (!out.some(function (id) { return itemById(id).category === other; }) && byCat(other).length) out.push(byCat(other)[0].id);
    }
    return out;
  }

  var styleRun = 0;
  function stopStyle() {
    var s = state.style;
    if (!s.loading) return;
    styleRun++;
    if (s.controller) s.controller.abort();
    s.controller = null;
    s.loading = false;
    rerender();
    toast("Stopped styling");
  }

  function runStyle(shuffle, pin) {
    var s = state.style;
    if (!state.items.length) { toast("Add pieces to your closet first.", true); return; }
    if (!aiAvailable()) { s.error = "Add your OpenAI API key in Settings, or load the demo closet."; renderStyle(); return; }
    if (s.loading) return;
    var controller = window.AbortController ? new AbortController() : null;
    var run = ++styleRun;
    s.controller = controller;
    var anchor = anchorItem();
    var useInspo = pin ? true : s.useInspo !== false;
    var req = {
      occasion: pin ? (pin.note ? "Rebuild: " + pin.note : "Rebuild from inspiration") : currentOccasion(),
      baseOccasion: pin ? demoPinOccasion(pin) : s.occasion,
      weather: s.weather, vibe: s.vibe,
      useInspo: useInspo,
      anchor: pin ? "" : (anchor ? anchor.id : ""),
      pin: pin || null,
      signal: controller ? controller.signal : null
    };
    var avoid = shuffle ? s.history.slice() : [];
    if (!shuffle) s.history = [];
    s.loading = true; s.error = "";
    if (pin) setTab("build"); else renderStyle();

    function cancelled() { return run !== styleRun; }
    var attempt = function (n) {
      return aiStyle(req, avoid).then(function (res) {
        if (cancelled()) throw new Error("Cancelled");
        var check = validateOutfit(res);
        if (!check.valid.length) {
          if (n < 1) return attempt(n + 1);
          throw new Error("The AI didn't return any pieces from your closet. Try again.");
        }
        var ids = enforceAnchor(check.valid, req.anchor);
        var cats = ids.map(function (id) { return itemById(id).category; });
        var hasBase = (cats.indexOf("top") >= 0 && cats.indexOf("bottom") >= 0) || cats.indexOf("dress") >= 0;
        if (!hasBase && n < 1 && !useMockAI()) return attempt(n + 1);
        return {
          title: String(res.title || req.occasion + " look").slice(0, 80),
          itemIds: ids,
          dropped: check.invalid.length,
          why: String(res.why || ""),
          how: String(res.how || (Array.isArray(res.tips) ? res.tips.join(" ") : "")),
          tips: Array.isArray(res.tips) ? res.tips.map(String).slice(0, 3) : [],
          occasion: req.occasion,
          weather: req.weather,
          inspoId: pin ? pin.id : "",
          demo: useMockAI()
        };
      });
    };
    attempt(0).then(function (result) {
      if (cancelled()) return null;
      keyOf(result);
      return persistLook(result, { saved: false });
    }).then(function (stored) {
      if (!stored) return;
      if (cancelled()) return;
      s.result = stored;
      s.history.push(stored.itemIds.slice());
      s.loading = false;
      s.controller = null;
      if (pin) markPin(pin.id, stored.id);
      rerender();
      var card = $("#buildResult");
      if (card && state.tab === "build") card.scrollIntoView({ behavior: "smooth", block: "start" });
    }).catch(function (err) {
      if (cancelled()) return;
      s.loading = false; s.controller = null; s.error = err.message;
      if (state.tab === "build") renderStyle(); else toast(err.message, true);
    });
  }

  function demoPinOccasion(pin) {
    var m = { "Clean tailoring": "Work", "Soft neutrals": "Dinner", "Easy weekend": "Everyday", "Evening black": "Date" };
    return m[pin.note] || "Everyday";
  }
  function markPin(id, outfitId) {
    var p = state.inspo.filter(function (i) { return i.id === id; })[0];
    if (!p) return;
    p.rebuiltOutfit = outfitId;
    dbPut("inspo", p).then(function () { if (state.tab === "inspo") renderInspo(); });
  }
  // ---------------- Looks ----------------
  function gcd(a, b) { while (b) { var t = a % b; a = b; b = t; } return a || 1; }

  function comboModel(layerFilter) {
    var tops = byCat("top"), bottoms = byCat("bottom"), dresses = byCat("dress");
    var shoes = byCat("shoes");
    var outers = byCat("outerwear");
    var extras = state.items.filter(function (i) { return i.category === "accessory" || i.category === "bag" || i.category === "jewelry"; });
    var layers = [null].concat(outers);
    if (layerFilter === "none") layers = [null];
    else if (layerFilter === "with") layers = outers.slice();
    else if (layerFilter && layerFilter !== "any") layers = outers.filter(function (o) { return o.id === layerFilter; });
    var T = tops.length, Bt = bottoms.length;
    var pairCount = T * Bt;
    var bases = pairCount + dresses.length;
    var S = Math.max(1, shoes.length), L = layers.length, E = extras.length + 1;
    var total = bases ? bases * S * L * E : 0;
    var step = 1;
    if (T > 1) { step = 1; }
    function at(i) {
      var r = i;
      var b = r % bases; r = Math.floor(r / bases);
      var sh = r % S; r = Math.floor(r / S);
      var la = r % L; r = Math.floor(r / L);
      var ex = r % E;
      var ids = [];
      if (b < pairCount) {
        var ti = b % T;
        var bi = (b + Math.floor(b / T)) % Bt;
        // (ti, bi) mapping: for a fixed ti, consecutive cycles shift bottoms by T mod Bt.
        // Use a guaranteed bijection instead.
        bi = (Math.floor(b / T) + ti) % Bt;
        ids.push(tops[ti].id, bottoms[bi].id);
      } else ids.push(dresses[b - pairCount].id);
      if (shoes.length) ids.push(shoes[(sh + b) % S].id);
      var layer = layers[(la + b) % L];
      if (layer) ids.push(layer.id);
      var extraIndex = (ex + b + 1) % E;
      if (extraIndex > 0) ids.push(extras[extraIndex - 1].id);
      return ids;
    }
    return { total: total, at: at };
  }

  function matchesLayer(o, f) {
    if (!f || f === "any") return true;
    var ls = layerOf(o);
    if (f === "none") return ls.length === 0;
    if (f === "with") return ls.length > 0;
    return ls.some(function (l) { return l.id === f; });
  }

  function categoryBars() {
    var max = 1;
    CATEGORIES.forEach(function (k) { max = Math.max(max, byCat(k.id).length); });
    return '<div class="bars">' + CATEGORIES.map(function (k) {
      var n = byCat(k.id).length;
      if (!n) return "";
      return '<div class="bar-row"><span>' + k.label + '</span><span class="bar"><i style="width:' + Math.round((n / max) * 100) + '%"></i></span><span class="n">' + n + "</span></div>";
    }).join("") + "</div>";
  }

  function wearCounts() {
    var counts = {};
    state.outfits.forEach(function (o) {
      var n = wornDates(o).length;
      if (!n) return;
      validIds(o).forEach(function (id) { counts[id] = (counts[id] || 0) + n; });
    });
    return counts;
  }

  function chartHTML() {
    var oc = outfitCount(state.items), c = oc.counts;
    var wc = wearCounts();
    var worn = state.items.filter(function (i) { return wc[i.id]; }).sort(function (a, b) { return wc[b.id] - wc[a.id]; }).slice(0, 8);
    var maxW = worn.length ? wc[worn[0].id] : 1;
    var never = state.items.filter(function (i) { return !wc[i.id]; }).length;
    var layered = 0, plain = 0;
    var bases = oc.bases * Math.max(1, c.shoes) * (1 + c.extras);
    plain = bases; layered = bases * c.outerwear;
    var sum = Math.max(1, layered + plain);
    return '<div class="chart-grid"><div class="panel"><h3 class="subhead">Pieces by category</h3>' + (state.items.length ? categoryBars() : '<p class="muted mt">No pieces yet.</p>') + "</div>" +
      '<div class="panel"><h3 class="subhead">Layers</h3><div class="bars">' +
      '<div class="bar-row"><span>With layers</span><span class="bar"><i style="width:' + Math.round(layered / sum * 100) + '%"></i></span><span class="n">' + fmtNum(layered) + "</span></div>" +
      '<div class="bar-row"><span>No layers</span><span class="bar"><i style="width:' + Math.round(plain / sum * 100) + '%"></i></span><span class="n">' + fmtNum(plain) + "</span></div></div>" +
      '<p class="small mt muted">Each outfit is a top + bottom, or a dress (' + fmtNum(oc.bases) + " base" + (oc.bases === 1 ? "" : "s") + "), times your shoes (" + Math.max(1, c.shoes) + "), times optional layers (1 + " + c.outerwear + " outerwear), times optional finishing pieces (1 + " + c.extras + " accessories, bags and jewelry). It's a rough count of combinations, not a check that every combination looks good.</p></div>" +
      '<div class="panel"><h3 class="subhead">Most worn</h3>' + (worn.length ? '<div class="bars">' + worn.map(function (it) {
        return '<div class="bar-row"><span class="ellipsis">' + esc(it.name) + '</span><span class="bar"><i style="width:' + Math.round(wc[it.id] / maxW * 100) + '%"></i></span><span class="n">' + wc[it.id] + "</span></div>";
      }).join("") + "</div>" : '<p class="muted mt small">Wear an outfit to start tracking.</p>') +
      (state.items.length ? '<p class="help mt">' + never + " piece" + (never === 1 ? " hasn't" : "s haven't") + " been marked as worn yet.</p>" : "") + "</div></div>";
  }

  function renderLooks() {
    var v = $("#view-looks");
    var L = state.looks;
    var oc = outfitCount(state.items);
    var html = '<div class="looks-head"><h2 class="section-title" id="looksHeading">' + fmtNum(oc.total) + " outfits from " + state.items.length + " pieces</h2>" +
      '<div class="segmented" role="group" aria-label="View"><button data-lookview="gallery" aria-pressed="' + (L.view === "gallery") + '">Gallery</button><button data-lookview="chart" aria-pressed="' + (L.view === "chart") + '">Chart</button></div></div>';

    if (!state.items.length) {
      html += '<div class="empty"><h3>Your closet is empty</h3><p>Add photos of your clothes, or try the demo to see everything working.</p><div class="btn-row"><button class="btn btn-primary" data-action="add">Add photos</button><button class="btn" data-action="load-demo">Load demo closet</button></div></div>';
      v.innerHTML = html;
      return;
    }
    if (L.layer !== "any" && L.layer !== "none" && L.layer !== "with" && !itemById(L.layer)) L.layer = "any";
    html += '<div class="looks-controls"><div class="chips" role="group" aria-label="Filter outfits">' + [["all", "All"], ["saved", "Saved"], ["worn", "Worn"]].map(function (f) {
      return '<button class="chip" data-lookfilter="' + f[0] + '" aria-pressed="' + (L.filter === f[0]) + '">' + f[1] + "</button>";
    }).join("") + '</div><select id="layerFilter" aria-label="Layers"><option value="any">Any layers</option><option value="none"' + (L.layer === "none" ? " selected" : "") + '>No layers</option><option value="with"' + (L.layer === "with" ? " selected" : "") + ">With layers</option>" +
      byCat("outerwear").map(function (it) { return '<option value="' + esc(it.id) + '"' + (L.layer === it.id ? " selected" : "") + ">" + esc(it.name) + "</option>"; }).join("") + "</select></div>";

    if (L.view === "chart") { v.innerHTML = html + chartHTML(); return; }

    var list = state.outfits.filter(function (o) {
      if (!matchesLayer(o, L.layer)) return false;
      if (L.filter === "saved") return isSaved(o);
      if (L.filter === "worn") return wornDates(o).length > 0;
      return validIds(o).length > 0;
    });
    var more = list.length > L.limit;
    list = list.slice(0, L.limit);
    if (L.filter === "all") {
      var seen = {};
      state.outfits.forEach(function (o) { seen[sig(o.itemIds)] = true; });
      var model = comboModel(L.layer);
      var checked = 0;
      for (var i = 0; i < model.total && list.length < L.limit && checked < L.limit + state.outfits.length + 5; i++, checked++) {
        var ids = model.at(i);
        var s = sig(ids);
        if (seen[s]) continue;
        seen[s] = true;
        var gk = "gen:" + s;
        var d = drafts.get(gk);
        if (!d) { d = { key: gk, generated: true, itemIds: ids, occasion: "", demo: state.demo && !hasKey() }; drafts.set(gk, d); }
        list.push(d);
      }
      more = model.total > 0 && i < model.total;
    }
    if (!list.length) {
      html += '<div class="empty"><h3>' + (L.filter === "saved" ? "No saved outfits yet" : L.filter === "worn" ? "Nothing worn yet" : "No outfits here yet") + "</h3><p>" +
        (L.filter === "saved" ? "Tap the heart on an outfit, or save one from Build." : L.filter === "worn" ? "Open an outfit and tap Wear today." : "Add more pieces or change the layer filter.") +
        '</p><div class="btn-row"><button class="btn btn-primary" data-action="goto-style">Go to Build</button></div></div>';
    } else {
      html += '<div class="looks-grid">' + list.map(lookCard).join("") + "</div>";
      if (more) html += '<div class="center mt"><button class="btn" data-action="more-looks">Show more</button></div>';
    }
    v.innerHTML = html;
  }

  // ---------------- Outfit detail ----------------
  function openOutfit(k) {
    var o = getLook(k);
    if (!o) { toast("That outfit is no longer available.", true); return; }
    var w = openSheet(o.title || lookName(o), "", { noFocus: true });
    w.classList.add("outfit-backdrop");
    var currentKey = k;

    function current() { return getLook(currentKey); }
    function draw() {
      var ob = current();
      if (!ob) return;
      var items = validIds(ob).map(itemById);
      var order = { outerwear: 0, top: 1, dress: 1, bottom: 2, shoes: 3 };
      var mains = items.filter(function (i) { return !isExtra(i); }).sort(function (a, b) { return (order[a.category] || 0) - (order[b.category] || 0); });
      var extras = items.filter(isExtra);
      w.querySelector(".sheet-title").textContent = ob.title || lookName(ob);
      var saved = isSaved(ob);
      var wornToday = wornDates(ob).indexOf(dateStr()) >= 0;
      var h = '<div class="outfit-detail"><div class="detail-visual">' + collage(ob, "collage-detail") + '</div><div class="detail-info">' +
        '<p class="eyebrow">' + esc(ob.occasion || "From your closet") + (ob.weather ? " · " + esc(ob.weather) : "") + (ob.demo ? " · demo" : "") + "</p>" +
        '<p class="detail-p">' + esc(whyText(ob)) + "</p>" +
        '<p class="detail-p">' + esc(howText(ob)) + "</p>" +
        '<div class="btn-row detail-actions"><button class="btn ' + (saved ? "" : "btn-primary") + '" data-od="save" aria-pressed="' + saved + '">' + (saved ? "Saved" : "Save") + "</button>" +
        '<button class="btn" data-od="wear">' + (wornToday ? "Worn today" : "Wear today") + "</button>" +
        '<button class="btn" data-od="honest"' + (ob._honestLoading ? " disabled" : "") + '>Honest take</button></div>';
      if (ob._honestLoading) h += '<p class="loading-line"><span class="spinner"></span> Looking at this outfit…</p>';
      if (ob.honest) h += honestHTML(ob.honest);
      h += '<div class="btn-row mt"><button class="btn" data-od="change" aria-expanded="' + !!ob._changing + '">Change pieces</button><button class="btn btn-ghost" data-od="plan">Plan for a day</button></div>';
      h += '<div class="item-list">' + mains.map(function (it) {
        return '<div class="od-item"><button class="od-open" data-od-item="' + esc(it.id) + '"><span class="od-thumb"><img class="' + (it.flat && it.preferFlat !== false && it.flat.type !== "image/svg+xml" ? "blend" : "") + '" src="' + esc(itemImage(it)) + '" alt=""></span><span><span class="item-name">' + esc(it.name) + '</span><span class="item-tags">' + esc(itemSubLabel(it)) + "</span></span></button>" +
          (ob._changing ? '<span class="od-change"><button class="btn btn-sm" data-od-swap="' + esc(it.id) + '">Swap</button><button class="btn btn-sm" data-od-remove="' + esc(it.id) + '">Remove</button></span>' : "") + "</div>";
      }).join("") + "</div>";
      if (ob._changing) h += '<div class="btn-row"><button class="btn btn-sm" data-od="add">Add a piece</button><button class="btn btn-sm" data-od="change">Done</button></div>';
      h += '<div class="acc-head"><h3 class="subhead">Accessories</h3><div class="btn-row"><button class="btn btn-sm" data-od="restack">Restack</button><button class="btn btn-sm" data-od="takeoff"' + (extras.length ? "" : " disabled") + ">Take off</button></div></div>";
      h += extras.length ? '<div class="acc-row">' + extras.map(function (it) {
        return '<div class="acc-item"><button class="od-thumb" data-od-item="' + esc(it.id) + '" aria-label="' + esc(it.name) + '"><img class="' + (it.flat && it.preferFlat !== false && it.flat.type !== "image/svg+xml" ? "blend" : "") + '" src="' + esc(itemImage(it)) + '" alt=""></button><span class="acc-name">' + esc(it.name) + '</span><button class="acc-remove" data-od-remove="' + esc(it.id) + '" aria-label="Take off ' + esc(it.name) + '" title="Take off">×</button></div>';
      }).join("") + "</div>" : '<p class="help mt">No accessories on this outfit.</p>';

      var worn = wornDates(ob);
      if (worn.length || (ob.planned || []).length) {
        h += '<p class="help mt">' + (worn.length ? "Worn: " + worn.slice().sort().reverse().map(prettyDate).join(", ") : "") +
          (worn.length && (ob.planned || []).length ? "<br>" : "") +
          ((ob.planned || []).length ? "Planned: " + ob.planned.slice().sort().map(prettyDate).join(", ") : "") + "</p>";
      }
      if (ob._planning) {
        h += '<div class="panel mt"><label class="field"><span>Plan this outfit</span><input type="date" data-od-date value="' + esc(state.plan.selected || dateStr()) + '"></label>' +
          '<div class="btn-row"><button class="btn btn-primary btn-sm" data-od="plan-save">Save to Plan</button></div>' +
          '<label class="field mt"><span>Worn on</span><input type="date" data-od-worn value="' + esc(ob.wornOn || "") + '"></label></div>';
      }
      if (isStored(ob)) h += '<div class="divider"></div><button class="btn btn-sm btn-danger" data-od="delete">Delete outfit</button>';
      h += "</div></div>";
      w.querySelector(".sheet-body").innerHTML = h;
    }

    // Editing a combination from the gallery creates a separate draft, leaving the original combination intact.
    function edit(ids, extra) {
      var ob = current();
      if (!ob) return Promise.resolve();
      var patch = Object.assign({ itemIds: ids, honest: null, title: lookName({ itemIds: ids }) }, extra || {});
      patch.why = whyText({ itemIds: ids });
      patch.how = howText({ itemIds: ids });
      patch.tips = [];
      var changing = !!ob._changing;
      if (isStored(ob)) {
        return persistLook(ob, patch).then(function (t) { t._changing = changing; currentKey = t.id; draw(); rerender(); });
      }
      var d = Object.assign({}, ob, patch, { generated: false, key: uid("draft") });
      delete d.storedAs;
      d._changing = changing;
      drafts.set(d.key, d);
      currentKey = d.key;
      draw(); rerender();
      return Promise.resolve();
    }

    function pickPiece(oldId) {
      var ob = current();
      var old = oldId ? itemById(oldId) : null;
      var ids = validIds(ob);
      var choices = state.items.filter(function (it) {
        if (ids.indexOf(it.id) >= 0) return false;
        if (!old) return true;
        if (isExtra(old)) return isExtra(it);
        if (old.category === "dress") return it.category === "dress";
        return it.category === old.category;
      });
      var p = openSheet(old ? "Swap " + old.name : "Add a piece", choices.length ?
        '<div class="grid">' + choices.map(function (it) {
          return '<button class="item-card" data-pick="' + esc(it.id) + '"><div class="item-thumb"><img class="' + (it.flat && it.preferFlat !== false && it.flat.type !== "image/svg+xml" ? "blend" : "") + '" src="' + esc(itemImage(it)) + '" alt=""></div><div class="item-meta"><div class="item-name">' + esc(it.name) + '</div><div class="item-tags">' + esc(itemSubLabel(it)) + "</div></div></button>";
        }).join("") + "</div>" : '<div class="empty"><p>No other pieces available for this spot.</p></div>');
      p.addEventListener("click", function (e) {
        var b = e.target.closest("[data-pick]");
        if (!b) return;
        var next = validIds(current()).slice();
        if (oldId) next = next.map(function (id) { return id === oldId ? b.dataset.pick : id; });
        else next.push(b.dataset.pick);
        closeSheet();
        edit(next);
      });
    }

    function restack() {
      var ob = current();
      var ids = validIds(ob);
      var oldExtras = ids.filter(function (id) { return isExtra(itemById(id)); });
      var pool = state.items.filter(isExtra);
      if (!pool.length) { toast("Add accessories, bags or jewelry to your closet first."); return; }
      var candidates = pool.filter(function (it) { return oldExtras.indexOf(it.id) < 0; });
      candidates.sort(function () { return Math.random() - 0.5; });
      var pool2 = pool.slice().sort(function () { return Math.random() - 0.5; });
      var n = oldExtras.length ? Math.min(pool.length, Math.max(1, Math.min(3, oldExtras.length))) : Math.min(2, pool.length);
      var chosen = candidates.slice(0, n);
      pool2.forEach(function (it) { if (chosen.length < n && chosen.indexOf(it) < 0) chosen.push(it); });
      var next = ids.filter(function (id) { return !isExtra(itemById(id)); }).concat(chosen.map(function (it) { return it.id; }));
      edit(next);
    }

    w.addEventListener("click", function (e) {
      var ob = current();
      if (!ob) return;
      var item = e.target.closest("[data-od-item]");
      if (item) { openItem(item.dataset.odItem); return; }
      var sw = e.target.closest("[data-od-swap]");
      if (sw) { pickPiece(sw.dataset.odSwap); return; }
      var rm = e.target.closest("[data-od-remove]");
      if (rm) { edit(validIds(ob).filter(function (id) { return id !== rm.dataset.odRemove; })); return; }
      var b = e.target.closest("[data-od]");
      if (!b) return;
      var act = b.dataset.od;
      if (act === "save") {
        toggleSave(currentKey).then(function (t) { if (t) currentKey = t.id; draw(); });
      } else if (act === "wear") {
        markWorn(ob, dateStr()).then(function (t) { currentKey = t.id; draw(); rerender(); toast("Marked as worn today"); });
      } else if (act === "honest") {
        requestHonest(ob, function () { draw(); }).then(function (t) { if (t) currentKey = t.id; draw(); });
        var tmp = current(); if (tmp) draw();
      } else if (act === "change") { ob._changing = !ob._changing; draw(); }
      else if (act === "add") pickPiece(null);
      else if (act === "restack") restack();
      else if (act === "takeoff") edit(validIds(ob).filter(function (id) { return !isExtra(itemById(id)); }));
      else if (act === "plan") { ob._planning = !ob._planning; draw(); }
      else if (act === "plan-save") {
        var d = w.querySelector("[data-od-date]").value;
        if (!d) { toast("Choose a day first.", true); return; }
        addPlanned(ob, d).then(function (t) { currentKey = t.id; t._planning = true; draw(); rerender(); toast("Planned for " + prettyDate(d)); });
      } else if (act === "delete") {
        confirmSheet("Delete outfit?", "Remove this outfit and its saved, worn and planned entries?", "Delete", true).then(function (yes) {
          if (!yes) return;
          var id = current().id;
          dbDel("outfits", id).then(loadAll).then(function () {
            if (state.style.result && state.style.result.id === id) state.style.result = null;
            closeAllSheets(); rerender(); toast("Outfit deleted");
          });
        });
      }
    });
    w.addEventListener("change", function (e) {
      if (!e.target.hasAttribute("data-od-worn")) return;
      var ob = current();
      var val = e.target.value;
      var prev = ob.wornOn;
      var dates = wornDates(ob).filter(function (d) { return d !== prev; });
      if (val && dates.indexOf(val) < 0) dates.push(val);
      persistLook(ob, { wornOn: val, wornDates: dates }).then(function (t) { currentKey = t.id; draw(); rerender(); toast(val ? "Marked as worn" : "Worn date cleared"); });
    });
    draw();
  }

  function markWorn(o, day) {
    var dates = wornDates(o);
    if (dates.indexOf(day) < 0) dates.push(day);
    return persistLook(o, { wornOn: day, wornDates: dates, planned: (o.planned || []).filter(function (d) { return d !== day; }) });
  }
  function addPlanned(o, day) {
    var p = (o.planned || []).slice();
    if (p.indexOf(day) < 0) p.push(day);
    return persistLook(o, { planned: p });
  }

  // ---------------- Honest takes ----------------
  var HONEST_SCHEMA = {
    type: "object", additionalProperties: false,
    properties: { verdict: { type: "string" }, take: { type: "string" }, suggestion: { type: "string" } },
    required: ["verdict", "take", "suggestion"]
  };
  function honestHTML(h) {
    return '<div class="honest"><p class="eyebrow">Honest take' + (h.demo ? " · demo" : "") + "</p><h4>" + esc(h.verdict) + "</h4><p>" + esc(h.take) + "</p>" +
      (h.suggestion ? '<p class="mt"><strong>Try this:</strong> ' + esc(h.suggestion) + "</p>" : "") + "</div>";
  }
  function aiHonest(o) {
    var items = validIds(o).map(itemById);
    if (useMockAI()) return delay(900).then(function () {
      var forms = items.filter(function (i) { return !isExtra(i); }).map(function (i) { return FORMALITY.indexOf(i.formality); }).filter(function (n) { return n >= 0; });
      var spread = forms.length ? Math.max.apply(null, forms) - Math.min.apply(null, forms) : 0;
      var hasShoes = items.some(function (i) { return i.category === "shoes"; });
      if (!hasShoes && byCat("shoes").length) return { verdict: "Finish it with shoes", take: "The clothes go together, but this outfit has no shoes selected.", suggestion: "Use Change pieces to add a pair that matches the formality of the rest.", demo: true };
      if (spread >= 3) return { verdict: "Mixed levels of dress", take: "Some pieces are much dressier than others, which can look unintentional.", suggestion: "Swap one main piece so the whole outfit sits closer to the same level.", demo: true };
      if (layerOf(o).length && /Hot/.test(o.weather || "")) return { verdict: "Warm for hot weather", take: "This works visually, but the extra layer will be uncomfortable in the heat.", suggestion: "Take off the outerwear or carry it instead.", demo: true };
      return { verdict: "Solid, a little safe", take: "The colors and proportions are balanced, and nothing here clashes. It reads polished rather than memorable.", suggestion: items.some(isExtra) ? "Let one accessory stand out, or roll the sleeves to loosen the look." : "Add one accessory, like a watch or belt, to make it feel finished.", demo: true };
    });
    var catalog = items.map(function (i) { return { id: i.id, name: i.name, category: i.category, colors: i.colors, pattern: i.pattern, formality: i.formality, warmth: i.warmth }; });
    return askJSON({
      schemaName: "honest_take", schema: HONEST_SCHEMA,
      system: "You are a frank but kind personal stylist.",
      prompt: "Give an honest take on this outfit. Return a short verdict (under 8 words), a candid 1–2 sentence assessment, and one specific suggestion. Only suggest adding pieces the user owns.\nOccasion: " + (o.occasion || "unspecified") +
        "\nWeather: " + (o.weather || "unspecified") +
        "\nOutfit: " + JSON.stringify(catalog) +
        "\nInspiration style profile: " + profileForAI() +
        "\nFull closet: " + JSON.stringify(catalogForAI())
    });
  }
  function requestHonest(o, redraw) {
    if (!aiAvailable()) { toast("Add your OpenAI API key in Settings, or load the demo closet.", true); return Promise.resolve(null); }
    return persistLook(o, {}).then(function (t) {
      t._honestLoading = true;
      if (redraw) redraw();
      return aiHonest(t).then(function (h) {
        delete t._honestLoading;
        h.demo = useMockAI();
        h.updatedAt = Date.now();
        return persistLook(t, { honest: h });
      }, function (err) {
        delete t._honestLoading;
        toast(err.message, true);
        return t;
      });
    });
  }
  // ---------------- Inspo ----------------
  function safeUrl(u) {
    try { var x = new URL(u); return (x.protocol === "https:" || x.protocol === "http:") ? x.href : ""; } catch (e) { return ""; }
  }
  function rebuiltFor(pin) {
    return state.outfits.filter(function (o) { return o.inspoId === pin.id; });
  }
  function renderInspo() {
    var v = $("#view-inspo");
    var board = safeUrl(state.settings.pinterest || "");
    var html = '<div class="section-head"><div><h2 class="section-title" id="inspoHeading">Inspiration</h2><p class="section-sub">Save looks you like, then rebuild them from your own closet.</p></div></div>';
    html += '<div class="btn-row mb">' + (board
      ? '<a class="btn" href="' + esc(board) + '" target="_blank" rel="noopener noreferrer">Open my Pinterest board</a>'
      : '<button class="btn" data-action="pinterest-link">Open my Pinterest board</button>') +
      '<button class="btn btn-ghost linkish" data-action="pinterest-link">Change link</button></div>';
    html += '<div class="panel mb"><p>Add pins: paste a pin\'s image anywhere on this tab, or add saved images.</p>' +
      '<div class="btn-row mt"><button class="btn btn-primary" data-action="inspo-add">Add images</button></div>' +
      '<details class="more inspo-more"><summary>Add from an image link</summary><label class="field mt"><span>Paste an image link (Pinterest pin image URL)</span><div style="display:flex;gap:8px"><input type="url" id="inspoUrl" placeholder="https://i.pinimg.com/…"><button class="btn" data-action="inspo-url">Add</button></div></label>' +
      '<p class="help">Best effort: Pinterest links often can\'t be loaded by a web app because of browser restrictions. If a link fails, take a screenshot of the pin and upload it instead. Screenshots always work.</p></details></div>';

    if (state.inspo.length) {
      html += '<div class="inspo-grid mb">' + state.inspo.map(function (i) {
        var rebuilt = rebuiltFor(i);
        return '<div class="inspo-tile">' + (i.image ? '<img loading="lazy" src="' + esc(urlFor(i.image)) + '" alt="' + esc(i.note || "Inspiration") + '">' : "") +
          (rebuilt.length ? '<span class="rebuilt">Rebuilt</span>' : "") +
          '<button class="inspo-del" data-del-inspo="' + esc(i.id) + '" aria-label="Remove inspiration image">×</button>' +
          '<div class="inspo-actions"><button data-rebuild="' + esc(i.id) + '">Rebuild from my closet</button>' +
          (rebuilt.length ? '<button data-look="' + esc(keyOf(rebuilt[0])) + '">View outfit</button>' : "") +
          "</div></div>";
      }).join("") + "</div>";
    } else {
      html += '<div class="empty mb"><h3>No inspiration yet</h3><p>Add a few looks you like so the stylist can match your taste.</p></div>';
    }
    html += '<button class="btn btn-block" data-action="analyze-inspo"' + (state.inspo.length ? "" : " disabled") + ">" + (state.profile ? "Refresh my style profile" : "Analyze my style") + "</button>";
    if (state.profile) html += profileHTML(state.profile);
    v.innerHTML = html;
  }

  function openPinterestLink() {
    var w = openSheet("Pinterest board", '<form data-pinform><label class="field"><span>Link to your Pinterest board</span><input type="url" name="url" placeholder="https://www.pinterest.com/you/board/" value="' + esc(state.settings.pinterest || "") + '"></label><div class="btn-row"><button class="btn btn-primary" type="submit">Save link</button><button class="btn" type="button" data-remove-link>Remove link</button></div></form>');
    w.querySelector("[data-pinform]").addEventListener("submit", function (e) {
      e.preventDefault();
      var u = safeUrl(e.target.elements.url.value.trim());
      if (!u) { toast("Enter a full link starting with https://", true); return; }
      state.settings.pinterest = u; saveSettings(); closeSheet(); renderInspo(); toast("Pinterest link saved");
    });
    w.querySelector("[data-remove-link]").addEventListener("click", function () {
      state.settings.pinterest = ""; saveSettings(); closeSheet(); renderInspo();
    });
  }
  function openAddInspo() {
    var w = openSheet("Add images", '<div class="stack"><button class="btn btn-primary btn-block" data-clip>Paste from clipboard</button><button class="btn btn-block" data-files>Choose saved images</button></div>');
    w.querySelector("[data-clip]").addEventListener("click", function () { closeSheet(); pasteFromClipboard(); });
    w.querySelector("[data-files]").addEventListener("click", function () { closeSheet(); $("#fileInspo").click(); });
  }

  function profileHTML(p) {
    return '<div class="panel mt"><p class="eyebrow">Your style profile' + (p.demo ? " · demo" : "") + '</p><p class="mt profile-summary">' + esc(p.summary || "") + "</p>" +
      ((p.palette || []).length ? '<div class="field-label mt">Palette</div><div class="palette">' + p.palette.map(function (c) { return '<span class="swatch"><i style="background:' + esc(/^#[0-9a-f]{3,8}$/i.test(c.hex) ? c.hex : "#888") + '"></i>' + esc(c.name) + "</span>"; }).join("") + "</div>" : "") +
      ((p.silhouettes || []).length ? '<div class="field-label mt">Silhouettes</div><div class="tag-list">' + p.silhouettes.map(function (s) { return '<span class="tag">' + esc(s) + "</span>"; }).join("") + "</div>" : "") +
      ((p.vibes || []).length ? '<div class="field-label mt">Vibe</div><div class="tag-list">' + p.vibes.map(function (s) { return '<span class="tag">' + esc(s) + "</span>"; }).join("") + "</div>" : "") +
      ((p.avoid || []).length ? '<div class="field-label mt">Avoid</div><div class="tag-list">' + p.avoid.map(function (s) { return '<span class="tag">' + esc(s) + "</span>"; }).join("") + "</div>" : "") +
      "</div>";
  }

  function addInspoBlobs(blobs) {
    var list = Array.prototype.slice.call(blobs || []).filter(function (b) { return b && /^image\//.test(b.type); });
    if (!list.length) { toast("No image found.", true); return Promise.resolve(); }
    var chain = Promise.resolve();
    list.forEach(function (b) {
      chain = chain.then(function () {
        return compressImage(b, 1024, 0.85).then(function (img) {
          return dbPut("inspo", { id: uid("inspo"), image: img, note: "", demo: false, createdAt: Date.now() });
        });
      });
    });
    return chain.then(loadAll).then(function () { renderInspo(); toast(list.length + " inspiration image" + (list.length === 1 ? "" : "s") + " added"); }, function () { toast("Couldn't read that image.", true); });
  }

  function addInspoUrl() {
    var input = $("#inspoUrl");
    var url = (input && input.value || "").trim();
    if (!/^https?:\/\//i.test(url)) { toast("Paste a full image link starting with https://", true); return; }
    toast("Loading image…");
    fetch(url, { mode: "cors" }).then(function (res) {
      if (!res.ok) throw new Error("HTTP " + res.status);
      return res.blob();
    }).then(function (b) {
      if (!/^image\//.test(b.type)) throw new Error("not an image");
      return addInspoBlobs([b]);
    }).catch(function () {
      toast("That link couldn't be loaded (the site blocks other apps). Save a screenshot of the look and upload it instead.", true);
    });
  }

  function pasteFromClipboard() {
    if (navigator.clipboard && navigator.clipboard.read) {
      navigator.clipboard.read().then(function (items) {
        var blobs = [];
        var chain = Promise.resolve();
        items.forEach(function (ci) {
          var type = ci.types.filter(function (t) { return /^image\//.test(t); })[0];
          if (type) chain = chain.then(function () { return ci.getType(type).then(function (b) { blobs.push(b); }); });
        });
        return chain.then(function () {
          if (!blobs.length) toast("No image on the clipboard. Try uploading a screenshot instead.", true);
          else return addInspoBlobs(blobs);
        });
      }).catch(function () { toast("Clipboard access was blocked. Choose saved images, or press Ctrl/⌘+V.", true); });
    } else {
      toast("Press Ctrl/⌘+V to paste an image, or choose saved images.");
    }
  }

  function analyzeInspo() {
    if (!aiAvailable()) { toast("Add your OpenAI API key in Settings first.", true); return; }
    var btn = $('[data-action="analyze-inspo"]');
    if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> Analyzing…'; }
    aiProfile().then(function (p) {
      p.updatedAt = Date.now();
      p.demo = useMockAI();
      state.profile = p;
      return kvSet("profile", p);
    }).then(function () { renderInspo(); toast("Style profile updated"); }, function (err) { renderInspo(); toast(err.message, true); });
  }

  // ---------------- Check ----------------
  function headlineOf(g) {
    if (g.headline) return g.headline;
    var a = (g.advice || [])[0];
    if (a) return String(a.text).split(/[.!?]/)[0];
    return "Your wardrobe check";
  }

  function renderInsights() {
    var v = $("#view-insights");
    var html = '<div class="section-head"><div><h2 class="section-title" id="insightsHeading">Check</h2><p class="section-sub">What your wardrobe is missing, and honest takes on your outfits.</p></div></div>';
    html += '<div class="chips mb" role="group" aria-label="Check view"><button class="chip" data-check="gaps" aria-pressed="' + (state.check !== "honest") + '">Wardrobe gaps</button><button class="chip" data-check="honest" aria-pressed="' + (state.check === "honest") + '">Honest takes</button></div>';

    if (state.check !== "honest") {
      html += aiNotice();
      var g = state.gaps;
      if (g) {
        html += '<div class="headline-card"><p class="eyebrow">Wardrobe gaps' + (g.demo ? " · demo" : "") + '</p><h3>' + esc(headlineOf(g)) + "</h3><p>" + esc(g.summary || "") + "</p></div>";
      }
      if (!state.items.length) html += '<div class="empty"><p>Add pieces to your closet to analyze gaps.</p><div class="btn-row"><button class="btn btn-primary" data-action="goto-closet">Go to Closet</button></div></div>';
      else if (!g) html += '<div class="panel mb"><h3 class="subhead">Find your wardrobe gaps</h3><p class="muted mt">See what you own too much of, what&apos;s missing, and what to buy or stop buying.</p><button class="btn btn-primary mt" data-action="analyze-gaps"' + (state.gapsLoading ? " disabled" : "") + ">" + (state.gapsLoading ? '<span class="spinner"></span> Analyzing…' : "Analyze my wardrobe") + "</button></div>";
      if (g) {
        if ((g.advice || []).length) html += '<h3 class="subhead section-gap">What to do</h3><div class="advice">' + g.advice.map(function (a) {
          return '<div class="advice-item"><span class="advice-kind ' + esc(a.action) + '">' + esc(a.action) + "</span><span>" + esc(a.text) + "</span></div>";
        }).join("") + "</div>";
        html += '<div class="chart-grid mt">';
        if ((g.overrepresented || []).length) html += '<div class="panel"><h3 class="subhead">Over-represented</h3><ul class="gap-list">' + g.overrepresented.map(function (x) { return "<li><b>" + esc(x.item) + "</b>" + esc(x.note) + "</li>"; }).join("") + "</ul></div>";
        if ((g.missing || []).length) html += '<div class="panel"><h3 class="subhead">Missing</h3><ul class="gap-list">' + g.missing.map(function (x) { return "<li><b>" + esc(x.item) + "</b>" + esc(x.note) + "</li>"; }).join("") + "</ul></div>";
        html += "</div>";
        html += '<div class="mt"><button class="btn" data-action="analyze-gaps"' + (state.gapsLoading ? " disabled" : "") + ">" + (state.gapsLoading ? '<span class="spinner"></span> Analyzing…' : "Re-analyze my wardrobe") + "</button></div>";
      }
    } else {
      html += aiNotice();
      var checked = state.outfits.filter(function (o) { return o.honest || o._honestLoading; });
      var candidates = state.outfits.filter(function (o) { return !o.honest && !o._honestLoading && validIds(o).length; });
      // Offer gallery combinations too, so there's always something to check.
      if (candidates.length < 4 && state.items.length) {
        var model = comboModel("any");
        for (var i = 0; i < model.total && candidates.length < 4; i++) {
          var ids = model.at(i);
          if (findStoredBySig(ids)) continue;
          var gk = "gen:" + sig(ids);
          if (!drafts.has(gk)) drafts.set(gk, { key: gk, generated: true, itemIds: ids, demo: state.demo && !hasKey() });
          candidates.push(drafts.get(gk));
        }
      }
      if (candidates.length) {
        html += '<h3 class="subhead">Check an outfit</h3><div class="mini-list mt mb">' + candidates.slice(0, 6).map(function (o) {
          var k = esc(keyOf(o));
          return '<div class="mini-row"><button class="mini-open" data-look="' + k + '"><span class="mini-strip">' + miniStrip(o) + '</span><span class="mini-name">' + esc(lookName(o)) + '</span></button><button class="btn btn-sm" data-honest="' + k + '">Honest take</button></div>';
        }).join("") + "</div>";
      }
      if (checked.length) {
        html += '<h3 class="subhead section-gap">Your honest takes</h3><div class="stack mt">' + checked.map(function (o) {
          return '<div class="honest-card"><button class="mini-open" data-look="' + esc(o.id) + '"><span class="mini-strip">' + miniStrip(o) + '</span><span class="mini-name">' + esc(lookName(o)) + "</span></button>" +
            (o._honestLoading ? '<p class="loading-line"><span class="spinner"></span> Looking at this outfit…</p>' : honestHTML(o.honest)) + "</div>";
        }).join("") + "</div>";
      } else if (!state.items.length) {
        html += '<div class="empty"><p>Add pieces to your closet to get honest takes.</p></div>';
      }
    }
    v.innerHTML = html;
  }

  function miniStrip(o) {
    var items = validIds(o).map(itemById).filter(function (i) { return !isExtra(i); }).slice(0, 3);
    return items.map(function (it) { return '<img class="' + (it.flat && it.preferFlat !== false && it.flat.type !== "image/svg+xml" ? "blend" : "") + '" src="' + esc(itemImage(it)) + '" alt="">'; }).join("");
  }

  function analyzeGaps() {
    if (!aiAvailable()) { toast("Add your OpenAI API key in Settings first.", true); return; }
    if (state.gapsLoading) return;
    state.gapsLoading = true;
    renderInsights();
    aiGaps().then(function (g) {
      g.demo = useMockAI();
      g.updatedAt = Date.now();
      state.gaps = g;
      return kvSet("gaps", g);
    }).then(function () { state.gapsLoading = false; renderInsights(); }, function (err) { state.gapsLoading = false; renderInsights(); toast(err.message, true); });
  }

  // ---------------- Plan ----------------
  function outfitsOn(day) {
    var out = [];
    state.outfits.forEach(function (o) {
      if (wornDates(o).indexOf(day) >= 0) out.push({ o: o, type: "worn" });
      else if ((o.planned || []).indexOf(day) >= 0) out.push({ o: o, type: "planned" });
    });
    return out;
  }

  function renderPlan() {
    var v = $("#view-plan");
    var P = state.plan;
    var today = dateStr();
    if (!P.selected) P.selected = today;
    if (!P.month) P.month = P.selected.slice(0, 7);
    var parts = P.month.split("-").map(Number);
    var y = parts[0], m = parts[1] - 1;
    var first = new Date(y, m, 1);
    var days = new Date(y, m + 1, 0).getDate();
    var offset = (first.getDay() + 6) % 7; // Monday first
    var html = '<div class="section-head"><div><h2 class="section-title" id="planHeading">Plan</h2><p class="section-sub">Plan outfits ahead and keep track of what you wore.</p></div></div>';
    html += '<div class="calendar"><div class="cal-head"><button class="icon-btn" data-month="-1" aria-label="Previous month">‹</button><h3>' + esc(first.toLocaleDateString(undefined, { month: "long", year: "numeric" })) + '</h3><button class="icon-btn" data-month="1" aria-label="Next month">›</button></div><div class="cal-grid">';
    ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].forEach(function (d) { html += '<div class="cal-dow">' + d + "</div>"; });
    for (var i = 0; i < offset; i++) html += '<div class="cal-empty"></div>';
    for (var d = 1; d <= days; d++) {
      var ds = P.month + "-" + String(d).padStart(2, "0");
      var entries = outfitsOn(ds);
      var thumb = "";
      if (entries.length) {
        var mainId = validIds(entries[0].o).filter(function (id) { return /^(top|dress|outerwear)$/.test(itemById(id).category); })[0] || validIds(entries[0].o)[0];
        if (mainId) thumb = '<img class="cal-img blend" src="' + esc(itemImage(itemById(mainId))) + '" alt="">';
      }
      html += '<button class="cal-day' + (ds === today ? " today" : "") + '" data-day="' + ds + '" aria-pressed="' + (ds === P.selected) + '" aria-label="' + esc(prettyDate(ds)) + (entries.length ? ", " + entries.length + " outfit" + (entries.length === 1 ? "" : "s") : "") + '"><span class="cal-num">' + d + "</span>" + thumb +
        '<span class="cal-dots">' + entries.slice(0, 3).map(function (e) { return '<i class="' + e.type + '"></i>'; }).join("") + "</span></button>";
    }
    html += '</div><div class="cal-legend"><span><i class="worn"></i>Worn</span><span><i class="planned"></i>Planned</span><button class="link-btn" data-action="plan-today">Today</button></div></div>';

    var day = P.selected;
    var list = outfitsOn(day);
    html += '<div class="section-head mt"><h3 class="subhead">' + esc(day === today ? "Today, " + prettyDate(day) : prettyDate(day)) + '</h3><button class="btn btn-primary btn-sm" data-action="plan-add"' + (state.items.length ? "" : " disabled") + ">Add outfit</button></div>";
    if (!list.length) html += '<div class="empty"><p>No outfit ' + (day < today ? "recorded" : "planned") + " for this day.</p></div>";
    else html += '<div class="stack">' + list.map(function (e) {
      var k = esc(e.o.id);
      return '<div class="plan-entry"><button class="mini-open" data-look="' + k + '"><span class="mini-strip">' + miniStrip(e.o) + '</span><span><span class="plan-type">' + (e.type === "worn" ? "Worn" : "Planned") + '</span><span class="mini-name">' + esc(e.o.title || lookName(e.o)) + "</span></span></button>" +
        '<div class="btn-row mt">' + (e.type === "planned" && day <= today ? '<button class="btn btn-sm btn-primary" data-plan-worn="' + k + '">Mark as worn</button>' : "") +
        '<button class="btn btn-sm" data-plan-remove="' + k + '">Remove</button></div></div>';
    }).join("") + "</div>";
    v.innerHTML = html;
  }

  function openPlanPicker() {
    var day = state.plan.selected || dateStr();
    var list = state.outfits.filter(function (o) { return validIds(o).length; }).slice();
    list.sort(function (a, b) { return (isSaved(b) ? 1 : 0) - (isSaved(a) ? 1 : 0); });
    var model = comboModel("any");
    for (var i = 0; i < model.total && list.length < 8; i++) {
      var ids = model.at(i);
      if (findStoredBySig(ids)) continue;
      var gk = "gen:" + sig(ids);
      if (!drafts.has(gk)) drafts.set(gk, { key: gk, generated: true, itemIds: ids, demo: state.demo && !hasKey() });
      list.push(drafts.get(gk));
    }
    var w = openSheet("Add outfit · " + prettyDate(day), '<div class="stack">' + list.map(function (o) {
      return '<button class="mini-open pick-plan" data-plan-pick="' + esc(keyOf(o)) + '"><span class="mini-strip">' + miniStrip(o) + '</span><span class="mini-name">' + esc(o.title || lookName(o)) + (isSaved(o) ? '<span class="item-tags">Saved</span>' : "") + "</span></button>";
    }).join("") + "</div>");
    w.addEventListener("click", function (e) {
      var b = e.target.closest("[data-plan-pick]");
      if (!b) return;
      var o = getLook(b.dataset.planPick);
      if (!o) return;
      var job = day < dateStr() ? markWorn(o, day) : addPlanned(o, day);
      job.then(function () { closeSheet(); renderPlan(); toast(day < dateStr() ? "Marked as worn" : "Planned for " + prettyDate(day)); });
    });
  }

  // ---------------- Settings ----------------
  function saveSettings() { lsSet(LS.settings, JSON.stringify(state.settings)); }

  function openSettings() {
    var s = state.settings;
    var key = apiKey();
    var masked = key ? key.slice(0, 7) + "…" + key.slice(-4) : "";
    var w = openSheet("Settings",
      '<div class="stack">' +
      '<div class="panel"><p class="eyebrow">OpenAI API key</p>' +
      '<label class="field mt"><span>' + (key ? "Saved key: " + esc(masked) : "Paste your key (starts with sk-)") + '</span><input type="password" id="apiKeyInput" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="sk-…"></label>' +
      '<div class="btn-row"><button class="btn btn-primary btn-sm" data-save-key>Save key</button><button class="btn btn-sm" data-test-key>Test key</button>' + (key ? '<button class="btn btn-sm btn-danger" data-clear-key>Remove key</button>' : "") + "</div>" +
      '<p class="help mt" id="keyStatus"></p>' +
      '<div class="note mt">Your key is stored only in this browser\'s local storage on this device. It never leaves the device except in requests sent directly to OpenAI (api.openai.com). Anyone who can use this device and browser could read it, so remove it on shared devices. Get a key at platform.openai.com → API keys.</div></div>' +

      '<div class="panel"><p class="eyebrow">Models</p>' +
      '<label class="field mt"><span>Vision &amp; styling model</span><input type="text" id="visionModel" value="' + esc(s.visionModel) + '" list="visionModels"></label>' +
      '<datalist id="visionModels"><option value="gpt-6-luna"><option value="gpt-6.1-terra"><option value="gpt-6.2-sol"><option value="gpt-6.3-astra"></datalist>' +
      '<label class="field"><span>Image model (flat renders)</span><input type="text" id="imageModel" value="' + esc(s.imageModel) + '" list="imageModels"></label>' +
      '<datalist id="imageModels"><option value="gpt-image-2.5-flare"><option value="gpt-image-2.5-sunburst"><option value="gpt-image-2.6-flare"><option value="gpt-image-2.6-sunburst"><option value="gpt-image-1"></datalist>' +
      '<label class="field"><span>Flat render quality</span><select id="imageQuality">' + ["low", "medium", "high"].map(function (q) { return '<option' + (s.imageQuality === q ? " selected" : "") + ">" + q + "</option>"; }).join("") + "</select></label>" +
      '<label class="field" style="display:flex;gap:10px;align-items:center"><input type="checkbox" id="autoFlatSetting" ' + (s.autoFlat ? "checked" : "") + ' style="width:20px;height:20px"> <span style="margin:0">Iron new pieces flat automatically</span></label>' +
      '<label class="field"><span>Closet name</span><input type="text" id="closetNameInput" value="' + esc(s.closetName) + '"></label>' +
      '<button class="btn btn-sm" data-save-settings>Save settings</button></div>' +

      '<div class="panel"><p class="eyebrow">Demo</p><p class="help mt">The demo loads ' + DEMO_ITEMS.length + " sample pieces and simulated AI results so you can explore without a key.</p>" +
      '<div class="btn-row mt">' + (state.demo ? '<button class="btn btn-sm btn-danger" data-remove-demo>Remove demo items</button>' : '<button class="btn btn-sm" data-load-demo>Load demo closet</button>') + "</div></div>" +

      '<div class="panel"><p class="eyebrow">Backup</p><p class="help mt">Export your closet, inspiration, outfits and style profile as one JSON file (images included). The API key is never included.</p>' +
      '<div class="btn-row mt"><button class="btn btn-sm" data-export>Export backup</button><button class="btn btn-sm" data-import>Import backup</button></div></div>' +

      '<div class="panel"><p class="eyebrow">Install</p><p class="help mt">On iPhone: open in Safari, tap Share, then “Add to Home Screen”. On Android: Chrome menu → “Install app” or “Add to Home screen”. Installing needs the app to be opened from a web address (https).</p></div>' +

      '<div class="panel"><p class="eyebrow">Danger zone</p><div class="btn-row mt"><button class="btn btn-sm btn-danger" data-wipe>Delete all closet data</button></div></div>' +
      "</div>");

    var status = w.querySelector("#keyStatus");
    w.querySelector("[data-save-key]").addEventListener("click", function () {
      var v = w.querySelector("#apiKeyInput").value.trim();
      if (!v) { status.textContent = "Paste a key first."; return; }
      lsSet(LS.key, v);
      closeSheet(); rerender(); toast("API key saved on this device");
    });
    w.querySelector("[data-test-key]").addEventListener("click", function () {
      var typed = w.querySelector("#apiKeyInput").value.trim();
      if (typed) lsSet(LS.key, typed);
      if (!hasKey()) { status.textContent = "Paste a key first."; return; }
      status.innerHTML = '<span class="spinner"></span> Checking…';
      testKey().then(function (r) {
        status.textContent = "Key works." + (r.vision ? "" : " Note: model “" + state.settings.visionModel + "” isn't listed for this key.") + (r.image ? "" : " Note: image model “" + state.settings.imageModel + "” isn't listed for this key.");
        renderHeader();
      }, function (err) { status.textContent = err.message; });
    });
    var clearBtn = w.querySelector("[data-clear-key]");
    if (clearBtn) clearBtn.addEventListener("click", function () { lsDel(LS.key); closeSheet(); rerender(); toast("API key removed"); });
    w.querySelector("[data-save-settings]").addEventListener("click", function () {
      s.visionModel = w.querySelector("#visionModel").value.trim() || DEFAULT_SETTINGS.visionModel;
      s.imageModel = w.querySelector("#imageModel").value.trim() || DEFAULT_SETTINGS.imageModel;
      s.imageQuality = w.querySelector("#imageQuality").value;
      s.autoFlat = w.querySelector("#autoFlatSetting").checked;
      s.closetName = w.querySelector("#closetNameInput").value.trim() || "My wardrobe";
      saveSettings(); closeSheet(); rerender(); toast("Settings saved");
    });
    var ld = w.querySelector("[data-load-demo]");
    if (ld) ld.addEventListener("click", function () { closeSheet(); doLoadDemo(); });
    var rd = w.querySelector("[data-remove-demo]");
    if (rd) rd.addEventListener("click", function () {
      removeDemo().then(function () { closeSheet(); rerender(); toast("Demo items removed"); });
    });
    w.querySelector("[data-export]").addEventListener("click", exportBackup);
    w.querySelector("[data-import]").addEventListener("click", function () { $("#fileImport").click(); });
    w.querySelector("[data-wipe]").addEventListener("click", function () {
      confirmSheet("Delete all closet data?", "This removes every piece, inspiration image, saved outfit and analysis from this device. Export a backup first if you want to keep them.", "Delete everything", true).then(function (yes) {
        if (!yes) return;
        Promise.all([dbClear("items"), dbClear("inspo"), dbClear("outfits"), dbClear("kv")]).then(function () {
          state.demo = false; lsDel(LS.demo); state.style.result = null; state.queue = []; drafts.clear();
          return loadAll();
        }).then(function () { closeAllSheets(); rerender(); toast("All closet data deleted"); });
      });
    });
  }

  function doLoadDemo() {
    toast("Loading demo closet…");
    loadDemo().then(function () { rerender(); toast("Demo closet loaded"); });
  }

  // ---------------- Backup ----------------
  function exportBackup() {
    toast("Preparing backup…");
    Promise.all([dbAll("items"), dbAll("inspo")]).then(function (r) {
      var items = r[0] || [], inspo = r[1] || [];
      var conv = function (b) { return b ? blobToDataURL(b) : Promise.resolve(null); };
      return Promise.all(items.map(function (it) {
        return Promise.all([conv(it.original), conv(it.flat)]).then(function (imgs) {
          var copy = Object.assign({}, it);
          copy.original = imgs[0]; copy.flat = imgs[1];
          return copy;
        });
      })).then(function (itemsOut) {
        return Promise.all(inspo.map(function (i) {
          return conv(i.image).then(function (img) { var c = Object.assign({}, i); c.image = img; return c; });
        })).then(function (inspoOut) {
          return { items: itemsOut, inspo: inspoOut };
        });
      });
    }).then(function (data) {
      var backup = {
        app: "ai-closet", version: 1, exportedAt: new Date().toISOString(),
        settings: { closetName: state.settings.closetName, pinterest: state.settings.pinterest || "" },
        items: data.items, inspo: data.inspo, outfits: state.outfits,
        profile: state.profile, gaps: state.gaps
      };
      var blob = new Blob([JSON.stringify(backup)], { type: "application/json" });
      var a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "ai-closet-backup-" + new Date().toISOString().slice(0, 10) + ".json";
      document.body.appendChild(a);
      a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
      toast("Backup downloaded");
    }, function (err) { toast("Export failed: " + err.message, true); });
  }

  function importBackup(file) {
    if (!file) return;
    file.text().then(function (text) {
      var b = JSON.parse(text);
      if (!b || b.app !== "ai-closet" || !Array.isArray(b.items)) throw new Error("This doesn't look like an AI Closet backup.");
      return confirmSheet("Import backup?", "Import " + b.items.length + " pieces, " + ((b.inspo || []).length) + " inspiration images and " + ((b.outfits || []).length) + " outfits? Items with the same ID will be replaced.", "Import").then(function (yes) {
        if (!yes) return;
        var chain = Promise.resolve();
        b.items.forEach(function (it) {
          chain = chain.then(function () {
            var copy = Object.assign({}, it);
            copy.original = typeof it.original === "string" ? dataURLToBlob(it.original) : null;
            copy.flat = typeof it.flat === "string" ? dataURLToBlob(it.flat) : null;
            return dbPut("items", copy);
          });
        });
        (b.inspo || []).forEach(function (i) {
          chain = chain.then(function () {
            var copy = Object.assign({}, i);
            copy.image = typeof i.image === "string" ? dataURLToBlob(i.image) : null;
            return dbPut("inspo", copy);
          });
        });
        (b.outfits || []).forEach(function (o) { chain = chain.then(function () { return dbPut("outfits", o); }); });
        if (b.settings && typeof b.settings.pinterest === "string" && safeUrl(b.settings.pinterest)) {
          chain = chain.then(function () { state.settings.pinterest = safeUrl(b.settings.pinterest); saveSettings(); });
        }
        if (b.profile) chain = chain.then(function () { return kvSet("profile", b.profile); });
        if (b.gaps) chain = chain.then(function () { return kvSet("gaps", b.gaps); });
        return chain.then(loadAll).then(function () {
          if (state.items.some(function (i) { return i.demo; })) { state.demo = true; lsSet(LS.demo, "1"); }
          closeAllSheets(); rerender(); toast("Backup imported");
        });
      });
    }).catch(function (err) { toast("Import failed: " + err.message, true); });
  }

  // ======================================================================
  // Events
  // ======================================================================
  function bindGlobal() {
    $("#settingsBtn").addEventListener("click", openSettings);
    $("#addBtn").addEventListener("click", openAdd);
    $$(".tab").forEach(function (b) { b.addEventListener("click", function () { setTab(b.dataset.tab); }); });
    $("#fileCamera").addEventListener("change", function (e) { addFiles(e.target.files); e.target.value = ""; });
    $("#fileUpload").addEventListener("change", function (e) { addFiles(e.target.files); e.target.value = ""; });
    $("#fileInspo").addEventListener("change", function (e) { addInspoBlobs(e.target.files); e.target.value = ""; });
    $("#fileImport").addEventListener("change", function (e) { importBackup(e.target.files[0]); e.target.value = ""; });

    $("#main").addEventListener("click", function (e) {
      var t = e.target;
      var heart = t.closest("[data-heart]");
      if (heart) { toggleSave(heart.dataset.heart); return; }
      var look = t.closest("[data-look]");
      if (look) { openOutfit(look.dataset.look); return; }
      var itemBtn = t.closest("[data-item]");
      if (itemBtn) { openItem(itemBtn.dataset.item); return; }
      var cat = t.closest("[data-cat]");
      if (cat) { state.filter.category = cat.dataset.cat; renderCloset(); return; }
      var occ = t.closest("[data-occ]");
      if (occ) { syncStyleInputs(); state.style.occasion = occ.dataset.occ; renderStyle(); return; }
      var weather = t.closest("[data-weather]");
      if (weather) { syncStyleInputs(); state.style.weather = state.style.weather === weather.dataset.weather ? "" : weather.dataset.weather; renderStyle(); return; }
      var anchor = t.closest("[data-anchor]");
      if (anchor) { syncStyleInputs(); state.style.anchor = state.style.anchor === anchor.dataset.anchor ? "" : anchor.dataset.anchor; renderStyle(); return; }
      var lv = t.closest("[data-lookview]");
      if (lv) { state.looks.view = lv.dataset.lookview; renderLooks(); return; }
      var lf = t.closest("[data-lookfilter]");
      if (lf) { state.looks.filter = lf.dataset.lookfilter; state.looks.limit = 12; renderLooks(); return; }
      var di = t.closest("[data-del-inspo]");
      if (di) { dbDel("inspo", di.dataset.delInspo).then(loadAll).then(renderInspo); return; }
      var rb = t.closest("[data-rebuild]");
      if (rb) {
        var pin = state.inspo.filter(function (i) { return i.id === rb.dataset.rebuild; })[0];
        if (state.style.loading) { toast("Wait for the current outfit, or stop it first.", true); return; }
        if (pin) runStyle(false, pin);
        return;
      }
      var ch = t.closest("[data-check]");
      if (ch) { state.check = ch.dataset.check; renderInsights(); return; }
      var hn = t.closest("[data-honest]");
      if (hn) {
        var ho = getLook(hn.dataset.honest);
        if (ho) requestHonest(ho, function () { if (state.tab === "check") renderInsights(); }).then(function () { if (state.tab === "check") renderInsights(); });
        return;
      }
      var month = t.closest("[data-month]");
      if (month) {
        var mp = state.plan.month.split("-").map(Number);
        var nd = new Date(mp[0], mp[1] - 1 + Number(month.dataset.month), 1);
        state.plan.month = dateStr(nd).slice(0, 7);
        state.plan.selected = dateStr().slice(0, 7) === state.plan.month ? dateStr() : state.plan.month + "-01";
        renderPlan(); return;
      }
      var day = t.closest("[data-day]");
      if (day) { state.plan.selected = day.dataset.day; renderPlan(); return; }
      var pw = t.closest("[data-plan-worn]");
      if (pw) { var po = getLook(pw.dataset.planWorn); if (po) markWorn(po, state.plan.selected).then(renderPlan); return; }
      var pr = t.closest("[data-plan-remove]");
      if (pr) {
        var ro = getLook(pr.dataset.planRemove), dd = state.plan.selected;
        if (ro) {
          var left = wornDates(ro).filter(function (d) { return d !== dd; });
          persistLook(ro, { wornDates: left, wornOn: ro.wornOn === dd ? (left.slice().sort().pop() || "") : (ro.wornOn || ""), planned: (ro.planned || []).filter(function (d) { return d !== dd; }) }).then(renderPlan);
        }
        return;
      }
      var a = t.closest("[data-action]");
      if (!a) return;
      var act = a.dataset.action;
      if (act === "add") openAdd();
      else if (act === "settings") openSettings();
      else if (act === "load-demo") doLoadDemo();
      else if (act === "goto-style") setTab("build");
      else if (act === "goto-closet") setTab("closet");
      else if (act === "toggle-filters") { state.showFilters = !state.showFilters; renderCloset(); }
      else if (act === "clear-queue") { state.queue = state.queue.filter(function (q) { return q.status !== "done" && q.status !== "error"; }); renderCloset(); }
      else if (act === "iron-all") ironAll();
      else if (act === "retag-all") retagAll();
      else if (act === "style-me") {
        e.preventDefault();
        if (state.style.loading) stopStyle();
        else { syncStyleInputs(); runStyle(false); }
      }
      else if (act === "clear-anchor") { syncStyleInputs(); state.style.anchor = ""; renderStyle(); }
      else if (act === "shuffle") { syncStyleInputs(); runStyle(true); }
      else if (act === "save-outfit") saveCurrentOutfit();
      else if (act === "more-looks") { state.looks.limit += 12; renderLooks(); }
      else if (act === "inspo-add") openAddInspo();
      else if (act === "inspo-upload") $("#fileInspo").click();
      else if (act === "inspo-paste") pasteFromClipboard();
      else if (act === "inspo-url") addInspoUrl();
      else if (act === "pinterest-link") openPinterestLink();
      else if (act === "analyze-inspo") analyzeInspo();
      else if (act === "analyze-gaps") analyzeGaps();
      else if (act === "plan-add") openPlanPicker();
      else if (act === "plan-today") { state.plan.selected = dateStr(); state.plan.month = state.plan.selected.slice(0, 7); renderPlan(); }
    });

    $("#main").addEventListener("change", function (e) {
      var t = e.target;
      if (t.id === "seasonFilter") { state.filter.season = t.value; renderCloset(); }
      else if (t.id === "formalityFilter") { state.filter.formality = t.value; renderCloset(); }
      else if (t.id === "layerFilter") { state.looks.layer = t.value; state.looks.limit = 12; renderLooks(); }
      else if (t.id === "useInspo") state.style.useInspo = t.checked;
      else if (t.id === "otherOcc") { syncStyleInputs(); if (t.value) state.style.occasion = t.value; renderStyle(); }
    });
    $("#main").addEventListener("input", function (e) {
      if (e.target.id === "customOcc") state.style.custom = e.target.value;
      else if (e.target.id === "vibeInput") state.style.vibe = e.target.value;
    });

    // Enter in the description field starts styling, but doesn't stop a running request.
    $("#main").addEventListener("keydown", function (e) {
      if (e.key === "Enter" && e.target.id === "customOcc") {
        e.preventDefault();
        if (!state.style.loading) { syncStyleInputs(); runStyle(false); }
      }
    });

    // Paste / drop inspiration images on the Inspo tab
    document.addEventListener("paste", function (e) {
      if (state.tab !== "inspo" || !e.clipboardData) return;
      var files = Array.prototype.slice.call(e.clipboardData.files || []);
      if (!files.length && e.clipboardData.items) {
        Array.prototype.slice.call(e.clipboardData.items).forEach(function (it) {
          if (it.kind === "file" && /^image\//.test(it.type)) { var f = it.getAsFile(); if (f) files.push(f); }
        });
      }
      files = files.filter(function (f) { return /^image\//.test(f.type); });
      if (files.length) { e.preventDefault(); addInspoBlobs(files); }
    });
    document.addEventListener("dragover", function (e) { if (state.tab === "inspo" || state.tab === "closet") e.preventDefault(); });
    document.addEventListener("drop", function (e) {
      if (!e.dataTransfer || !e.dataTransfer.files.length) return;
      e.preventDefault();
      if (state.tab === "inspo") addInspoBlobs(e.dataTransfer.files);
      else if (state.tab === "closet") addFiles(e.dataTransfer.files);
    });
  }

  function syncStyleInputs() {
    var c = $("#customOcc"), wsel = $("#weatherSel"), vb = $("#vibeInput");
    if (c) state.style.custom = c.value;
    if (wsel) state.style.weather = wsel.value;
    if (vb) state.style.vibe = vb.value;
  }

  // ======================================================================
  // Init
  // ======================================================================
  function init() {
    try {
      var saved = JSON.parse(lsGet(LS.settings, "{}") || "{}");
      state.settings = Object.assign({}, DEFAULT_SETTINGS, saved);
    } catch (e) { state.settings = Object.assign({}, DEFAULT_SETTINGS); }
    state.demo = lsGet(LS.demo, "") === "1";
    bindGlobal();

    var params = new URLSearchParams(location.search);
    var wantDemo = params.get("demo") === "1";
    var tab = params.get("tab") || "looks";
    tab = TAB_ALIASES[tab] || tab;

    loadAll().catch(function (err) {
      toast(err.message || "Could not open local storage.", true);
    }).then(function () {
      if (wantDemo && !state.items.length) return loadDemo();
    }).then(function () {
      renderHeader();
      setTab(["looks", "build", "closet", "inspo", "check", "plan"].indexOf(tab) >= 0 ? tab : "looks");
      if (params.get("styled") === "1" && state.tab === "build" && state.items.length) runStyle(false);
      if (params.get("gaps") === "1" && state.tab === "check" && state.items.length && !state.gaps) analyzeGaps();
    });

    if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol)) {
      window.addEventListener("load", function () {
        navigator.serviceWorker.register("sw.js").catch(function () { /* offline install unavailable */ });
      });
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();

  // Exposed for testing only.
  window.__closet = { state: state, outfitCount: outfitCount, validateOutfit: validateOutfit, comboModel: comboModel, openOutfit: openOutfit };
})();
