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

  var LS = { geminiKey: "aicloset.geminiKey", settings: "aicloset.settings", demo: "aicloset.demo" };
  var DEFAULT_SETTINGS = {
    closetName: "My wardrobe",
    geminiModel: "gemini-3.6-flash",
    autoFlat: false,
    pinterest: ""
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

  function geminiKey() { return (lsGet(LS.geminiKey, "") || "").trim(); }
  function hasGeminiKey() { return geminiKey().length > 0; }
  function aiAvailable() { return true; }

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
  // Free On-Device AI Engine (Transformers.js Blob Worker + Canvas Colors + Local Stylist)
  // + Optional Free Google Gemini API (silent fallback to local engine)
  // ======================================================================
  var CAT_IDS = CATEGORIES.map(function (c) { return c.id; });
  var LOUD_PATTERNS = ["striped", "checked", "plaid", "floral", "graphic", "printed", "polka dot", "animal", "colorblock"];
  var NEUTRAL_COLORS = ["black", "white", "ivory", "cream", "stone", "beige", "tan", "camel", "brown", "charcoal", "gray", "grey", "light gray", "navy", "denim", "khaki", "olive", "silver", "gold", "off-white", "taupe", "sand"];

  // Named wardrobe color palette for canvas pixel mapping & color harmony
  var COLOR_TABLE = [
    { name: "black", rgb: [24, 24, 26], hex: "#1c1c1e", neutral: true, hue: -1 },
    { name: "charcoal", rgb: [62, 65, 70], hex: "#3e4146", neutral: true, hue: -1 },
    { name: "gray", rgb: [128, 132, 138], hex: "#80848a", neutral: true, hue: -1 },
    { name: "light gray", rgb: [196, 198, 202], hex: "#c4c6ca", neutral: true, hue: -1 },
    { name: "white", rgb: [244, 244, 242], hex: "#f4f4f2", neutral: true, hue: -1 },
    { name: "ivory", rgb: [242, 236, 224], hex: "#f2ece0", neutral: true, hue: -1 },
    { name: "cream", rgb: [232, 221, 200], hex: "#e8ddc8", neutral: true, hue: -1 },
    { name: "stone", rgb: [204, 196, 184], hex: "#ccc4b8", neutral: true, hue: -1 },
    { name: "beige", rgb: [212, 192, 162], hex: "#d4c0a2", neutral: true, hue: -1 },
    { name: "tan", rgb: [188, 152, 114], hex: "#bc9872", neutral: true, hue: -1 },
    { name: "camel", rgb: [176, 128, 76], hex: "#b0804c", neutral: true, hue: 32 },
    { name: "brown", rgb: [108, 72, 50], hex: "#6c4832", neutral: true, hue: 24 },
    { name: "navy", rgb: [30, 46, 78], hex: "#1e2e4e", neutral: true, hue: 220 },
    { name: "denim", rgb: [68, 98, 136], hex: "#446288", neutral: true, hue: 214 },
    { name: "blue", rgb: [46, 98, 178], hex: "#2e62b2", neutral: false, hue: 216 },
    { name: "light blue", rgb: [138, 178, 218], hex: "#8ab2da", neutral: false, hue: 210 },
    { name: "olive", rgb: [104, 112, 68], hex: "#687044", neutral: true, hue: 72 },
    { name: "sage", rgb: [148, 168, 140], hex: "#94a88c", neutral: false, hue: 105 },
    { name: "forest green", rgb: [44, 88, 60], hex: "#2c583c", neutral: false, hue: 142 },
    { name: "khaki", rgb: [168, 156, 118], hex: "#a89c76", neutral: true, hue: 46 },
    { name: "burgundy", rgb: [116, 36, 52], hex: "#742434", neutral: false, hue: 348 },
    { name: "red", rgb: [184, 42, 46], hex: "#b82a2e", neutral: false, hue: 358 },
    { name: "rust", rgb: [168, 78, 44], hex: "#a84e2c", neutral: false, hue: 16 },
    { name: "pink", rgb: [212, 128, 152], hex: "#d48098", neutral: false, hue: 342 },
    { name: "blush", rgb: [228, 188, 186], hex: "#e4bcba", neutral: false, hue: 4 },
    { name: "yellow", rgb: [224, 186, 62], hex: "#e0ba3e", neutral: false, hue: 46 },
    { name: "mustard", rgb: [188, 146, 44], hex: "#bc922c", neutral: false, hue: 42 },
    { name: "purple", rgb: [106, 68, 136], hex: "#6a4488", neutral: false, hue: 274 },
    { name: "lavender", rgb: [176, 158, 206], hex: "#b09ece", neutral: false, hue: 262 }
  ];

  function colorInfo(name) {
    var n = String(name || "").toLowerCase().trim();
    for (var i = 0; i < COLOR_TABLE.length; i++) {
      if (COLOR_TABLE[i].name === n || n.indexOf(COLOR_TABLE[i].name) >= 0) return COLOR_TABLE[i];
    }
    if (/grey|silver|slate/.test(n)) return COLOR_TABLE[2];
    if (/gold|ochre/.test(n)) return COLOR_TABLE[26];
    if (/green|emerald|teal/.test(n)) return COLOR_TABLE[18];
    if (/orange|coral|terracotta/.test(n)) return COLOR_TABLE[22];
    if (/indigo|cobalt|sky/.test(n)) return COLOR_TABLE[14];
    if (/maroon|wine|plum/.test(n)) return COLOR_TABLE[20];
    if (/taupe|sand|oat|ecru/.test(n)) return COLOR_TABLE[7];
    return { name: n || "neutral", rgb: [140, 140, 140], hex: "#8c8c8c", neutral: true, hue: -1 };
  }

  function nearestColor(r, g, b) {
    var best = COLOR_TABLE[0], bestD = Infinity;
    for (var i = 0; i < COLOR_TABLE.length; i++) {
      var c = COLOR_TABLE[i].rgb;
      var dr = r - c[0], dg = g - c[1], db = b - c[2];
      var d = dr * dr * 0.30 + dg * dg * 0.59 + db * db * 0.11;
      if (d < bestD) { bestD = d; best = COLOR_TABLE[i]; }
    }
    return best;
  }

  // Extract dominant named colors (+ hex) from an image Blob on-device via canvas
  function extractColorsFromBlob(blob, maxColors) {
    maxColors = maxColors || 3;
    if (!blob) return Promise.resolve([]);
    var url = URL.createObjectURL(blob);
    return loadImage(url).then(function (img) {
      URL.revokeObjectURL(url);
      var S = 84;
      var c = document.createElement("canvas");
      c.width = S; c.height = S;
      var ctx = c.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, S, S);
      var data = ctx.getImageData(0, 0, S, S).data;
      // Estimate corner background color so plain-tile images ignore the background
      var corners = [0, S - 1, (S - 1) * S, S * S - 1];
      var bgR = 0, bgG = 0, bgB = 0, bgN = 0;
      corners.forEach(function (idx) {
        var o = idx * 4;
        if (data[o + 3] > 200) { bgR += data[o]; bgG += data[o + 1]; bgB += data[o + 2]; bgN++; }
      });
      if (bgN) { bgR /= bgN; bgG /= bgN; bgB /= bgN; }
      var counts = {};
      var pad = Math.floor(S * 0.14);
      for (var y = pad; y < S - pad; y++) {
        for (var x = pad; x < S - pad; x++) {
          var o = (y * S + x) * 4;
          if (data[o + 3] < 120) continue;
          var r = data[o], g = data[o + 1], b = data[o + 2];
          if (bgN) {
            var dbg = Math.abs(r - bgR) + Math.abs(g - bgG) + Math.abs(b - bgB);
            if (dbg < 28) continue;
          }
          var nc = nearestColor(r, g, b);
          if (!counts[nc.name]) counts[nc.name] = { name: nc.name, hex: nc.hex, n: 0 };
          counts[nc.name].n++;
        }
      }
      var list = Object.keys(counts).map(function (k) { return counts[k]; }).sort(function (a, b) { return b.n - a.n; });
      if (!list.length) return [{ name: "stone", hex: "#ccc4b8", n: 1 }];
      return list.slice(0, maxColors);
    }).catch(function () {
      try { URL.revokeObjectURL(url); } catch (e) {}
      return [{ name: "stone", hex: "#ccc4b8", n: 1 }];
    });
  }

  // ---------- Inline Blob Web Worker for Transformers.js (no extra worker.js file!) ----------
  var MODEL_STATUS = { bg: "not loaded", clip: "not loaded" };
  var progressFiles = {};

  function showModelProgress(title, info) {
    var el = $("#modelProgress");
    if (!el) return;
    if (!title) {
      el.classList.add("hidden");
      el.innerHTML = "";
      progressFiles = {};
      return;
    }
    if (info && info.file) {
      progressFiles[info.file] = { loaded: info.loaded || 0, total: info.total || 0, pct: info.progress || 0 };
    }
    var loaded = 0, total = 0, pct = 0, n = 0;
    Object.keys(progressFiles).forEach(function (k) {
      var f = progressFiles[k];
      loaded += f.loaded;
      total += f.total;
      pct += f.pct;
      n++;
    });
    var overall = total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : (n ? Math.round(pct / n) : 0);
    var meta = total > 0
      ? (loaded / 1048576).toFixed(1) + " / " + (total / 1048576).toFixed(1) + " MB (" + overall + "%)"
      : (overall > 0 ? overall + "%" : "Preparing…");
    el.classList.remove("hidden");
    el.innerHTML =
      '<div class="model-progress-row"><span class="model-progress-title">' + esc(title) + '</span><span class="model-progress-meta">' + esc(meta) + '</span></div>' +
      '<div class="model-progress-bar"><div class="model-progress-fill" style="width:' + Math.max(4, overall) + '%"></div></div>';
  }

  var WORKER_CODE = [
    'let tf = null;',
    'let bgModel = null, bgProcessor = null, bgModelId = "";',
    'let clipPipe = null;',
    '',
    'async function loadTF() {',
    '  if (tf) return tf;',
    '  tf = await import("https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.4.0");',
    '  tf.env.allowLocalModels = false;',
    '  tf.env.useBrowserCache = true;',
    '  return tf;',
    '}',
    '',
    'async function ensureBgModel(onProg) {',
    '  if (bgModel && bgProcessor) return { model: bgModel, processor: bgProcessor, id: bgModelId };',
    '  const { AutoModel, AutoProcessor } = await loadTF();',
    '  const hasGpu = typeof navigator !== "undefined" && !!navigator.gpu;',
    '  const attempts = [',
    '    { id: "onnx-community/ormbg-ONNX", opts: { dtype: "q8", device: hasGpu ? "webgpu" : "wasm", progress_callback: onProg } },',
    '    { id: "onnx-community/ormbg-ONNX", opts: { dtype: "q8", device: "wasm", progress_callback: onProg } },',
    '    { id: "Xenova/modnet", opts: { dtype: "q8", device: "wasm", progress_callback: onProg } }',
    '  ];',
    '  let lastErr = null;',
    '  for (const a of attempts) {',
    '    try {',
    '      const processor = await AutoProcessor.from_pretrained(a.id, { progress_callback: onProg });',
    '      const model = await AutoModel.from_pretrained(a.id, a.opts);',
    '      bgModel = model; bgProcessor = processor; bgModelId = a.id;',
    '      return { model, processor, id: a.id };',
    '    } catch (e) { lastErr = e; }',
    '  }',
    '  throw lastErr || new Error("Could not load on-device background removal model.");',
    '}',
    '',
    'async function ensureClip(onProg) {',
    '  if (clipPipe) return clipPipe;',
    '  const { pipeline } = await loadTF();',
    '  clipPipe = await pipeline("zero-shot-image-classification", "Xenova/clip-vit-base-patch32", { dtype: "q8", progress_callback: onProg });',
    '  return clipPipe;',
    '}',
    '',
    'async function runRemoveBg(blob, onProg) {',
    '  const { RawImage } = await loadTF();',
    '  const { model, processor, id } = await ensureBgModel(onProg);',
    '  const image = await RawImage.fromBlob(blob);',
    '  const { pixel_values } = await processor(image);',
    '  const out = await model({ input: pixel_values }).catch(() => model({ pixel_values }));',
    '  const tensor = out.output || out.alphas || out.logits || Object.values(out)[0];',
    '  const dims = tensor.dims || [];',
    '  const mh = dims[dims.length - 2] || image.height;',
    '  const mw = dims[dims.length - 1] || image.width;',
    '  const raw = tensor.data;',
    '  const len = mw * mh;',
    '  let maxV = 0; for (let i = 0; i < Math.min(len, raw.length); i++) if (raw[i] > maxV) maxV = raw[i];',
    '  const scale = maxV <= 1.5 ? 255 : 1;',
    '  const maskBytes = new Uint8ClampedArray(len);',
    '  for (let i = 0; i < len; i++) { const v = raw[i] * scale; maskBytes[i] = v < 0 ? 0 : (v > 255 ? 255 : v); }',
    '  return { mask: maskBytes, width: mw, height: mh, modelId: id };',
    '}',
    '',
    'async function runClipClassify(blob, groups, wantEmbed, onProg) {',
    '  const { RawImage } = await loadTF();',
    '  const pipe = await ensureClip(onProg);',
    '  const image = await RawImage.fromBlob(blob);',
    '  const results = {};',
    '  for (const key of Object.keys(groups)) {',
    '    const labels = groups[key];',
    '    const out = await pipe(image, labels);',
    '    results[key] = out;',
    '  }',
    '  let embedding = null;',
    '  if (wantEmbed && pipe.model && pipe.processor) {',
    '    try {',
    '      const inputs = await pipe.processor(image);',
    '      const feats = await pipe.model.get_image_features({ pixel_values: inputs.pixel_values });',
    '      const arr = Array.from(feats.data);',
    '      let norm = 0; for (let i = 0; i < arr.length; i++) norm += arr[i] * arr[i];',
    '      norm = Math.sqrt(norm) || 1;',
    '      embedding = arr.map(v => Math.round((v / norm) * 1000) / 1000);',
    '    } catch (e) { embedding = null; }',
    '  }',
    '  return { results, embedding };',
    '}',
    '',
    'self.onmessage = async (e) => {',
    '  const { id, task, payload } = e.data;',
    '  const onProg = (info) => {',
    '    if (info && (info.status === "progress" || info.status === "download" || info.status === "initiate")) {',
    '      self.postMessage({ id, type: "progress", info });',
    '    }',
    '  };',
    '  try {',
    '    if (task === "removeBg") {',
    '      const res = await runRemoveBg(payload.blob, onProg);',
    '      self.postMessage({ id, type: "done", result: res }, [res.mask.buffer]);',
    '    } else if (task === "clip") {',
    '      const res = await runClipClassify(payload.blob, payload.groups, !!payload.wantEmbed, onProg);',
    '      self.postMessage({ id, type: "done", result: res });',
    '    } else if (task === "preload") {',
    '      if (payload.bg) await ensureBgModel(onProg);',
    '      if (payload.clip) await ensureClip(onProg);',
    '      self.postMessage({ id, type: "done", result: { bg: bgModelId, clip: !!clipPipe } });',
    '    }',
    '  } catch (err) {',
    '    self.postMessage({ id, type: "error", message: String(err && err.message || err) });',
    '  }',
    '};'
  ].join("\n");

  var workerInst = null;
  var workerSeq = 0;
  var workerPending = {};

  function getWorker() {
    if (workerInst) return workerInst;
    var blob = new Blob([WORKER_CODE], { type: "text/javascript" });
    var url = URL.createObjectURL(blob);
    workerInst = new Worker(url, { type: "module" });
    workerInst.onmessage = function (e) {
      var msg = e.data || {};
      var p = workerPending[msg.id];
      if (!p) return;
      if (msg.type === "progress") {
        if (p.onProgress) p.onProgress(msg.info);
      } else if (msg.type === "done") {
        delete workerPending[msg.id];
        p.resolve(msg.result);
      } else if (msg.type === "error") {
        delete workerPending[msg.id];
        p.reject(new Error(msg.message || "On-device AI worker error"));
      }
    };
    workerInst.onerror = function (err) {
      Object.keys(workerPending).forEach(function (k) {
        workerPending[k].reject(new Error(err.message || "Worker failed to start"));
        delete workerPending[k];
      });
      workerInst = null;
    };
    return workerInst;
  }

  function callWorker(task, payload, progressTitle) {
    return new Promise(function (resolve, reject) {
      var w;
      try { w = getWorker(); } catch (e) { reject(e); return; }
      var id = ++workerSeq;
      progressFiles = {};
      workerPending[id] = {
        resolve: function (r) { showModelProgress(""); resolve(r); },
        reject: function (e) { showModelProgress(""); reject(e); },
        onProgress: function (info) { if (progressTitle) showModelProgress(progressTitle, info); }
      };
      w.postMessage({ id: id, task: task, payload: payload });
    });
  }

  // Apply alpha mask, auto-crop non-transparent bounds, center on light-gray tile with soft shadow
  function composeCutoutTile(origBlob, mask, mw, mh) {
    var url = URL.createObjectURL(origBlob);
    return loadImage(url).then(function (img) {
      URL.revokeObjectURL(url);
      var w = img.naturalWidth || mw;
      var h = img.naturalHeight || mh;
      var srcC = document.createElement("canvas");
      srcC.width = w; srcC.height = h;
      var sctx = srcC.getContext("2d", { willReadFrequently: true });
      sctx.drawImage(img, 0, 0, w, h);
      var imgData = sctx.getImageData(0, 0, w, h);
      var d = imgData.data;
      var minX = w, minY = h, maxX = 0, maxY = 0;
      var totalPx = w * h;
      var maskStride = Math.max(1, Math.round(mask.length / (mw * mh)));
      for (var y = 0; y < h; y++) {
        var my = Math.min(mh - 1, Math.floor((y * mh) / h));
        for (var x = 0; x < w; x++) {
          var mx = Math.min(mw - 1, Math.floor((x * mw) / w));
          var a = mask[(my * mw + mx) * maskStride];
          // Soft threshold to keep crisp garment edges without halo
          var alpha = a < 18 ? 0 : (a > 235 ? 255 : a);
          d[(y * w + x) * 4 + 3] = alpha;
          if (alpha > 28) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
      sctx.putImageData(imgData, 0, 0);
      if (maxX <= minX || maxY <= minY) { minX = 0; minY = 0; maxX = w - 1; maxY = h - 1; }
      var cw = maxX - minX + 1;
      var ch = maxY - minY + 1;
      var S = 1024;
      var outC = document.createElement("canvas");
      outC.width = S; outC.height = S;
      var octx = outC.getContext("2d");
      octx.fillStyle = "#f4f3f0";
      octx.fillRect(0, 0, S, S);
      var pad = S * 0.09;
      var scale = Math.min((S - pad * 2) / cw, (S - pad * 2) / ch);
      var dw = cw * scale, dh = ch * scale;
      var dx = (S - dw) / 2, dy = (S - dh) / 2;
      octx.save();
      octx.shadowColor = "rgba(15, 15, 15, 0.14)";
      octx.shadowBlur = 26;
      octx.shadowOffsetX = 0;
      octx.shadowOffsetY = 12;
      octx.drawImage(srcC, minX, minY, cw, ch, dx, dy, dw, dh);
      octx.restore();
      return new Promise(function (resolve) {
        outC.toBlob(function (b) { resolve(b || origBlob); }, "image/webp", 0.90);
      });
    });
  }

  // Plain light-gray tile fallback (used only if background removal model cannot run)
  function cleanBackground(blob) {
    var url = URL.createObjectURL(blob);
    return loadImage(url).then(function (img) {
      var S = 1024;
      var c = document.createElement("canvas");
      c.width = S; c.height = S;
      var ctx = c.getContext("2d");
      ctx.fillStyle = "#f4f3f0";
      ctx.fillRect(0, 0, S, S);
      var w = img.naturalWidth, h = img.naturalHeight;
      var scale = Math.min((S * 0.84) / w, (S * 0.84) / h);
      ctx.save();
      ctx.shadowColor = "rgba(0,0,0,0.08)";
      ctx.shadowBlur = 18;
      ctx.shadowOffsetY = 8;
      ctx.drawImage(img, (S - w * scale) / 2, (S - h * scale) / 2, w * scale, h * scale);
      ctx.restore();
      URL.revokeObjectURL(url);
      return new Promise(function (resolve) { c.toBlob(function (b) { resolve(b); }, "image/webp", 0.88); });
    });
  }

  // ---------- Optional Free Google Gemini API (silent fallback on any error/limit) ----------
  function geminiGenerateJSON(prompt, imageBlob) {
    var key = geminiKey();
    if (!key) return Promise.resolve(null);
    var model = (state.settings.geminiModel || DEFAULT_SETTINGS.geminiModel || "gemini-3.6-flash").trim();
    var parts = [{ text: prompt }];
    var prep = imageBlob
      ? compressImage(imageBlob, 768, 0.82).then(blobToDataURL).then(function (dataUrl) {
          var m = /^data:([^;]+);base64,(.+)$/.exec(dataUrl);
          if (m) parts.push({ inline_data: { mime_type: m[1], data: m[2] } });
        })
      : Promise.resolve();
    return prep.then(function () {
      var url = "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model) + ":generateContent?key=" + encodeURIComponent(key);
      return fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ role: "user", parts: parts }],
          generationConfig: { responseMimeType: "application/json", temperature: 0.5 }
        })
      });
    }).then(function (res) {
      if (!res.ok) return null;
      return res.json();
    }).then(function (body) {
      var txt = body && body.candidates && body.candidates[0] && body.candidates[0].content && body.candidates[0].content.parts && body.candidates[0].content.parts[0] && body.candidates[0].content.parts[0].text;
      if (!txt) return null;
      var clean = txt.trim().replace(/^\`\`\`(?:json)?\s*/i, "").replace(/\s*\`\`\`$/, "");
      try { return JSON.parse(clean); } catch (e) {
        var a = clean.indexOf("{"), b = clean.lastIndexOf("}");
        if (a >= 0 && b > a) { try { return JSON.parse(clean.slice(a, b + 1)); } catch (e2) { return null; } }
        return null;
      }
    }).catch(function () { return null; });
  }

  function testGeminiKey(keyOverride, modelOverride) {
    var key = (keyOverride || geminiKey()).trim();
    if (!key) return Promise.reject(new Error("Paste a Gemini API key first."));
    var model = (modelOverride || state.settings.geminiModel || "gemini-3.6-flash").trim();
    var url = "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model) + ":generateContent?key=" + encodeURIComponent(key);
    return fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: "Reply with OK" }] }] })
    }).then(function (res) {
      if (!res.ok) return res.text().then(function (t) { throw new Error("Gemini returned HTTP " + res.status + (res.status === 429 ? " (rate limit reached)" : "")); });
      return { ok: true, model: model };
    });
  }

  // ---------- Tag normalization & CLIP Zero-Shot Mapping ----------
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
      colors: (Array.isArray(t.colors) ? t.colors : []).map(String).filter(Boolean).slice(0, 5),
      pattern: String(t.pattern || "solid").toLowerCase().slice(0, 40),
      material: String(t.material || "").slice(0, 60),
      formality: form,
      seasons: seasons.length ? seasons : SEASONS.slice(),
      warmth: warmth,
      vibe: String(t.vibe || "").slice(0, 40),
      embedding: Array.isArray(t.embedding) ? t.embedding : undefined
    };
  }

  var CLIP_GARMENT_MAP = [
    { label: "a t-shirt or tee", category: "top", sub: "t-shirt", warmth: 1 },
    { label: "a button-up dress shirt or oxford shirt", category: "top", sub: "button-up shirt", warmth: 2 },
    { label: "a knit sweater or pullover", category: "top", sub: "sweater", warmth: 4 },
    { label: "a hoodie or sweatshirt", category: "top", sub: "hoodie", warmth: 3 },
    { label: "a blouse or tank top", category: "top", sub: "blouse", warmth: 1 },
    { label: "a polo shirt", category: "top", sub: "polo", warmth: 2 },
    { label: "a pair of denim jeans", category: "bottom", sub: "jeans", warmth: 3 },
    { label: "a pair of tailored trousers or dress pants", category: "bottom", sub: "trousers", warmth: 3 },
    { label: "a pair of shorts", category: "bottom", sub: "shorts", warmth: 1 },
    { label: "a skirt", category: "bottom", sub: "skirt", warmth: 2 },
    { label: "a pair of sweatpants or joggers", category: "bottom", sub: "joggers", warmth: 3 },
    { label: "a dress or sundress", category: "dress", sub: "dress", warmth: 2 },
    { label: "a blazer or suit jacket", category: "outerwear", sub: "blazer", warmth: 3 },
    { label: "a denim jacket or casual jacket", category: "outerwear", sub: "jacket", warmth: 3 },
    { label: "a winter coat or trench coat", category: "outerwear", sub: "coat", warmth: 5 },
    { label: "a cardigan", category: "outerwear", sub: "cardigan", warmth: 3 },
    { label: "a pair of sneakers or trainers", category: "shoes", sub: "sneakers", warmth: 2 },
    { label: "a pair of loafers or dress shoes", category: "shoes", sub: "loafers", warmth: 2 },
    { label: "a pair of boots", category: "shoes", sub: "boots", warmth: 4 },
    { label: "a pair of sandals or slides", category: "shoes", sub: "sandals", warmth: 1 },
    { label: "a pair of heels or pumps", category: "shoes", sub: "heels", warmth: 1 },
    { label: "a tote bag or handbag", category: "bag", sub: "tote bag", warmth: 1 },
    { label: "a crossbody bag or backpack", category: "bag", sub: "crossbody bag", warmth: 1 },
    { label: "a leather belt", category: "accessory", sub: "belt", warmth: 1 },
    { label: "sunglasses", category: "accessory", sub: "sunglasses", warmth: 1 },
    { label: "a baseball cap or hat", category: "accessory", sub: "hat", warmth: 2 },
    { label: "a scarf", category: "accessory", sub: "scarf", warmth: 4 },
    { label: "a wristwatch or jewelry necklace", category: "jewelry", sub: "watch", warmth: 1 }
  ];

  var CLIP_GROUPS = {
    garment: CLIP_GARMENT_MAP.map(function (g) { return g.label; }),
    formality: [
      "very casual athletic or loungewear clothing",
      "casual everyday clothing",
      "smart casual elevated clothing",
      "business professional office clothing",
      "formal evening dressy clothing"
    ],
    season: [
      "lightweight spring clothing",
      "hot weather summer clothing",
      "layered autumn fall clothing",
      "heavy warm winter clothing"
    ],
    pattern: [
      "solid plain color fabric",
      "striped pattern fabric",
      "checked or plaid pattern fabric",
      "floral or botanical print fabric",
      "graphic logo or printed fabric"
    ],
    vibe: [
      "minimalist clean modern style",
      "classic timeless tailored style",
      "relaxed streetwear style",
      "cozy casual comfort style",
      "sporty athleisure style",
      "edgy dark structured style"
    ]
  };

  function aiIron(item) {
    // Demo items keep their crisp flat vector render unless re-cut on a real photo
    if (item.demo && item.flat && item.original && item.original.type === "image/svg+xml") {
      return delay(350).then(function () { return item.flat; });
    }
    var src = item.original || item.flat;
    if (!src) return Promise.reject(new Error("No original photo found."));
    return compressImage(src, 1280, 0.92).then(function (resized) {
      return callWorker("removeBg", { blob: resized }, "Downloading background removal model (one-time ~42 MB)")
        .then(function (res) {
          MODEL_STATUS.bg = res.modelId || "loaded";
          return composeCutoutTile(resized, res.mask, res.width, res.height);
        })
        .catch(function (err) {
          // Graceful fallback to clean tile if WebGPU/WASM fails
          toast("On-device cutout fallback used: " + (err && err.message ? err.message.slice(0, 60) : "model unavailable"));
          return cleanBackground(resized);
        });
    });
  }

  function aiTag(item) {
    var blob = (item.flat && item.preferFlat !== false) ? item.flat : item.original;
    return extractColorsFromBlob(blob, 3).then(function (domColors) {
      var colorNames = domColors.map(function (c) { return c.name; });
      // For SVG demo items, preserve their existing rich tags without forcing a 146 MB download
      if (item.demo && blob && blob.type === "image/svg+xml") {
        return delay(200).then(function () {
          return normalizeTags({
            name: item.name, category: item.category, subcategory: item.subcategory,
            colors: item.colors && item.colors.length ? item.colors : colorNames,
            pattern: item.pattern, material: item.material, formality: item.formality,
            seasons: item.seasons, warmth: item.warmth, vibe: item.vibe || "minimalist"
          });
        });
      }
      // Try optional Gemini vision tagging first if user saved a key, with silent fallback to CLIP
      var gemTry = hasGeminiKey()
        ? geminiGenerateJSON(
            'Tag this single clothing item as JSON with keys: name (short 2-4 words), category (one of: top, bottom, dress, outerwear, shoes, bag, accessory, jewelry, other), subcategory, colors (array of 1-3 color names), pattern (one of: solid, striped, checked, plaid, floral, graphic, printed, polka dot, animal, colorblock), material, formality (one of: very casual, casual, smart casual, business, formal), seasons (array of spring/summer/fall/winter), warmth (integer 1-5), vibe (1 word).',
            blob
          )
        : Promise.resolve(null);

      return gemTry.then(function (gemRes) {
        if (gemRes && gemRes.category && gemRes.name) {
          if (!Array.isArray(gemRes.colors) || !gemRes.colors.length) gemRes.colors = colorNames;
          return normalizeTags(gemRes);
        }
        // On-device CLIP zero-shot classification
        return callWorker("clip", { blob: blob, groups: CLIP_GROUPS, wantEmbed: true }, "Downloading CLIP tagging model (one-time ~146 MB)")
          .then(function (out) {
            MODEL_STATUS.clip = "Xenova/clip-vit-base-patch32";
            var gTop = (out.results.garment && out.results.garment[0]) ? out.results.garment[0].label : CLIP_GARMENT_MAP[0].label;
            var gInfo = CLIP_GARMENT_MAP.filter(function (x) { return x.label === gTop; })[0] || CLIP_GARMENT_MAP[0];
            var fTop = (out.results.formality && out.results.formality[0]) ? out.results.formality[0].label : "";
            var fIdx = CLIP_GROUPS.formality.indexOf(fTop);
            var form = FORMALITY[fIdx >= 0 ? fIdx : 1];
            var pTop = (out.results.pattern && out.results.pattern[0]) ? out.results.pattern[0].label : "";
            var pMap = ["solid", "striped", "checked", "floral", "graphic"];
            var pat = pMap[Math.max(0, CLIP_GROUPS.pattern.indexOf(pTop))] || "solid";
            var sArr = (out.results.season || []).filter(function (x) { return x.score > 0.2; }).map(function (x) {
              var idx = CLIP_GROUPS.season.indexOf(x.label);
              return SEASONS[idx] || "spring";
            });
            if (!sArr.length) sArr = ["spring", "fall"];
            var vTop = (out.results.vibe && out.results.vibe[0]) ? out.results.vibe[0].label.split(" ")[0] : "minimalist";
            var mainColor = colorNames[0] || "";
            var autoName = cap((mainColor ? mainColor + " " : "") + gInfo.sub);
            return normalizeTags({
              name: autoName,
              category: gInfo.category,
              subcategory: gInfo.sub,
              colors: colorNames,
              pattern: pat,
              material: "",
              formality: form,
              seasons: sArr,
              warmth: gInfo.warmth,
              vibe: vTop,
              embedding: out.embedding || undefined
            });
          })
          .catch(function () {
            // Instant color-only fallback if offline before CLIP is cached
            var fallbackName = (colorNames[0] ? cap(colorNames[0]) + " " : "") + (item.subcategory || "piece");
            return normalizeTags({
              name: item.name && item.name !== "Untitled piece" ? item.name : fallbackName,
              category: item.category || "other",
              subcategory: item.subcategory || "",
              colors: colorNames,
              pattern: "solid",
              material: "",
              formality: "casual",
              seasons: SEASONS.slice(),
              warmth: 2,
              vibe: "minimalist"
            });
          });
      });
    });
  }

  // ---------- On-Device Inspo Style Profile ----------
  function aiProfile() {
    var imgs = state.inspo.filter(function (i) { return i.image; }).slice(0, 12);
    if (!imgs.length) return Promise.reject(new Error("Add at least one inspiration image first."));
    return Promise.all(imgs.map(function (pin) { return extractColorsFromBlob(pin.image, 3); })).then(function (allLists) {
      var tally = {};
      allLists.forEach(function (list) {
        list.forEach(function (c) {
          if (!tally[c.name]) tally[c.name] = { name: cap(c.name), hex: c.hex, score: 0 };
          tally[c.name].score += c.n;
        });
      });
      var palette = Object.keys(tally).map(function (k) { return tally[k]; })
        .sort(function (a, b) { return b.score - a.score; })
        .slice(0, 5)
        .map(function (x) { return { name: x.name, hex: x.hex }; });
      if (!palette.length) palette = [{ name: "Black", hex: "#1c1c1e" }, { name: "Cream", hex: "#e8ddc8" }, { name: "Navy", hex: "#1e2e4e" }];

      // Derive vibe & silhouettes from notes + palette (plus CLIP if already loaded or non-SVG pins)
      var notesText = imgs.map(function (p) { return (p.note || "").toLowerCase(); }).join(" ");
      var neutralCount = palette.filter(function (p) { return colorInfo(p.name).neutral; }).length;
      var vibes = [];
      if (neutralCount >= 3) vibes.push("minimalist", "tonal");
      if (/dinner|tailored|blazer|coat|smart|work/.test(notesText)) vibes.push("tailored", "polished");
      if (/casual|weekend|coffee|errand|relaxed|denim/.test(notesText)) vibes.push("relaxed", "effortless");
      if (/street|sneaker|oversized/.test(notesText)) vibes.push("streetwear");
      if (!vibes.length) vibes.push("minimalist", "classic", "relaxed");
      vibes = vibes.filter(function (v, i, a) { return a.indexOf(v) === i; }).slice(0, 5);

      var silhouettes = neutralCount >= 3
        ? ["Clean straight-leg lines", "Relaxed tops with structured layers", "Low-profile footwear"]
        : ["Balanced proportions", "Statement color anchors", "Easy layered silhouettes"];
      var avoid = neutralCount >= 4 ? ["Loud clashing prints", "Neon accents"] : ["Over-accessorizing", "Competing bold patterns"];
      var topNames = palette.slice(0, 3).map(function (p) { return p.name.toLowerCase(); }).join(", ");
      var localProf = {
        summary: "Your inspiration board leans " + vibes.slice(0, 2).join(" and ") + ", anchored around " + topNames + " with clean, wearable proportions.",
        palette: palette,
        silhouettes: silhouettes,
        vibes: vibes,
        avoid: avoid
      };

      // Optional: if CLIP is already loaded (or real photos exist), refine vibes & store pin embeddings for cosine matching
      var realPins = imgs.filter(function (p) { return p.image && p.image.type !== "image/svg+xml" && !p.embedding; }).slice(0, 4);
      var clipStep = (realPins.length && MODEL_STATUS.clip !== "not loaded")
        ? Promise.all(realPins.map(function (pin) {
            return callWorker("clip", { blob: pin.image, groups: { vibe: CLIP_GROUPS.vibe }, wantEmbed: true }, "Analyzing inspiration pins with CLIP")
              .then(function (out) {
                if (out.embedding) { pin.embedding = out.embedding; dbPut("inspo", pin); }
                return out.results && out.results.vibe && out.results.vibe[0] ? out.results.vibe[0].label.split(" ")[0] : null;
              }).catch(function () { return null; });
          })).then(function (clipVibes) {
            clipVibes.filter(Boolean).forEach(function (v) { if (localProf.vibes.indexOf(v) < 0) localProf.vibes.unshift(v); });
            localProf.vibes = localProf.vibes.slice(0, 5);
            return localProf;
          })
        : Promise.resolve(localProf);

      return clipStep.then(function (prof) {
        if (!hasGeminiKey()) return prof;
        return geminiGenerateJSON(
          'Refine this personal style profile summary into 1-2 crisp stylist sentences. Return JSON {"summary": "..."}. Input: ' + JSON.stringify(prof)
        ).then(function (g) {
          if (g && g.summary) prof.summary = String(g.summary);
          return prof;
        });
      });
    });
  }

  // ---------- Strong Local Stylist Engine ----------
  function delay(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function byCat(cat) { return state.items.filter(function (i) { return i.category === cat; }); }

  function validateOutfit(res) {
    var ids = Array.isArray(res && res.itemIds) ? res.itemIds : [];
    var seen = {}, valid = [], invalid = [];
    ids.forEach(function (id) {
      if (seen[id]) return; seen[id] = true;
      if (itemById(id)) valid.push(id); else invalid.push(id);
    });
    return { valid: valid, invalid: invalid };
  }

  function targetFormality(occasion, vibe) {
    var o = String(occasion || "Everyday") + " " + String(vibe || "");
    if (/Workout|Gym|Run/i.test(o)) return 0;
    if (/Errands|Flight|Travel|Beach|Weekend|Casual|Coffee/i.test(o)) return 1;
    if (/Everyday|Brunch/i.test(o)) return 1.5;
    if (/Date|Dinner|Smart|Night out|Party|Rooftop/i.test(o)) return 2.5;
    if (/Work|Office|Meeting|Presentation/i.test(o)) return 3;
    if (/Wedding|Formal|Gala|Black tie/i.test(o)) return 4;
    return 1.5;
  }

  function weatherSeason(w) {
    if (w === "Hot") return "summer";
    if (w === "Cool") return "winter";
    if (w === "Rainy") return "fall";
    return "spring";
  }

  function recentlyWornSet() {
    var cutoff = addDays(dateStr(new Date()), -4);
    var map = {};
    state.outfits.forEach(function (o) {
      var ws = wornDates(o);
      for (var i = 0; i < ws.length; i++) {
        if (ws[i] >= cutoff) {
          (o.itemIds || []).forEach(function (id) { map[id] = (map[id] || 0) + 1; });
        }
      }
    });
    return map;
  }

  function cosineSim(a, b) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || !a.length) return 0;
    var dot = 0;
    for (var i = 0; i < a.length; i++) dot += a[i] * b[i];
    return dot;
  }

  function colorHarmonyScore(items) {
    var colors = [];
    items.forEach(function (it) {
      var c = (it.colors && it.colors[0]) ? colorInfo(it.colors[0]) : null;
      if (c) colors.push(c);
    });
    if (colors.length < 2) return 4;
    var accents = colors.filter(function (c) { return !c.neutral && c.hue >= 0; });
    var neutrals = colors.filter(function (c) { return c.neutral; });
    var score = 0;
    // Neutrals anchor an outfit well
    if (neutrals.length >= 1) score += 4;
    if (accents.length === 0) {
      // Monochrome / tonal neutral look
      score += 5;
    } else if (accents.length === 1) {
      // One clean accent against neutrals
      score += 6;
    } else if (accents.length === 2) {
      var diff = Math.abs(accents[0].hue - accents[1].hue);
      if (diff > 180) diff = 360 - diff;
      if (diff <= 45) score += 5;        // Analogous / tonal
      else if (diff >= 145 && diff <= 215) score += 4; // Complementary
      else score -= 3;                   // Clashing mid-wheel
    } else {
      score -= 6; // Too many competing accent hues
    }
    // Slight bonus for black + white / cream / navy / olive classic pairings
    var names = colors.map(function (c) { return c.name; });
    if (names.indexOf("black") >= 0 && names.indexOf("navy") >= 0 && accents.length === 0) score -= 1.5;
    return score;
  }

  function scoreOutfit(items, req, wornMap, pinColors) {
    var score = 0;
    var targetF = targetFormality(req.baseOccasion || req.occasion, req.vibe);
    var season = weatherSeason(req.weather);
    var note = String(req.vibe || "").toLowerCase();
    var main = items.filter(function (i) { return !isExtra(i); });
    var extras = items.filter(isExtra);

    // 1. Occasion & formality
    var forms = [];
    items.forEach(function (it) {
      var fi = FORMALITY.indexOf(it.formality);
      if (fi < 0) fi = 1;
      if (!isExtra(it)) forms.push(fi);
      score += Math.max(-4, 5 - Math.abs(fi - targetF) * 2.2);
    });
    if (forms.length >= 2) {
      var spread = Math.max.apply(null, forms) - Math.min.apply(null, forms);
      if (spread <= 1) score += 4;
      else if (spread >= 3) score -= 6;
    }

    // 2. Weather & warmth
    var hasOuter = items.some(function (i) { return i.category === "outerwear"; });
    items.forEach(function (it) {
      var w = Number(it.warmth || 2);
      if ((it.seasons || []).indexOf(season) >= 0) score += 2.2;
      if (req.weather === "Hot") {
        if (w <= 2) score += 2; else if (w >= 4) score -= 5;
      } else if (req.weather === "Cool") {
        if (w >= 3) score += 2.5; else if (w === 1 && !isExtra(it)) score -= 2;
      } else if (req.weather === "Rainy") {
        if (it.category === "shoes" && /sandal|heel|suede/i.test(it.subcategory + " " + it.material + " " + it.name)) score -= 6;
        if (it.category === "shoes" && /boot|leather|loafer|sneaker/i.test(it.subcategory + " " + it.name)) score += 2;
      }
    });
    if (req.weather === "Hot" && hasOuter) score -= 8;
    if ((req.weather === "Cool" || req.weather === "Rainy") && hasOuter) score += 6;
    if (req.weather === "Mild" && hasOuter) score += 1.5;

    // Note keyword boosts
    if (/walk|miles|airport|flight|errand|comfy/.test(note)) {
      items.forEach(function (it) {
        if (it.category === "shoes") {
          if (/sneaker|loafer|flat|boot/i.test(it.subcategory + " " + it.name)) score += 5;
          if (/heel|pump/i.test(it.subcategory + " " + it.name)) score -= 8;
        }
      });
    }
    if (/rooftop|breezy|evening|chilly|layer/.test(note) && hasOuter) score += 5;
    if (/meeting|presentation|interview|office/.test(note) && items.some(function (i) { return /blazer|trouser|oxford|loafer|shirt/i.test(i.subcategory + " " + i.name); })) score += 4;

    // 3. Color harmony
    score += colorHarmonyScore(items);

    // 4. Pattern balance (at most 1 loud pattern)
    var loudCount = items.filter(function (i) { return LOUD_PATTERNS.indexOf(String(i.pattern || "solid").toLowerCase()) >= 0; }).length;
    if (loudCount === 0) score += 2;
    else if (loudCount === 1) score += 2.5;
    else score -= loudCount * 4;

    // 5. Inspo profile alignment
    if (req.useInspo && state.profile) {
      var palNames = (state.profile.palette || []).map(function (p) { return colorInfo(p.name).name; });
      items.forEach(function (it) {
        var ic = (it.colors || []).map(function (c) { return colorInfo(c).name; });
        if (ic.some(function (c) { return palNames.indexOf(c) >= 0; })) score += 2;
        if (it.vibe && (state.profile.vibes || []).some(function (v) { return String(v).toLowerCase().indexOf(it.vibe.toLowerCase()) >= 0; })) score += 1.5;
      });
    }

    // 6. Inspo pin rebuild matching (color + CLIP cosine similarity if present)
    if (req.pin) {
      var pinEmb = req.pin.embedding;
      items.forEach(function (it) {
        if (pinColors && pinColors.length) {
          var ic = (it.colors || []).map(function (c) { return colorInfo(c).name; });
          if (ic.some(function (c) { return pinColors.indexOf(c) >= 0; })) score += 4.5;
        }
        if (pinEmb && it.embedding) {
          score += cosineSim(pinEmb, it.embedding) * 12;
        }
      });
    }

    // 7. Recently worn penalty (encourages rotation)
    items.forEach(function (it) {
      if (wornMap[it.id]) score -= wornMap[it.id] * 3.5;
    });

    // 8. Accessory stacking bonus (1-2 extras feel finished)
    if (extras.length === 1) score += 2.5;
    else if (extras.length === 2) score += 3;
    else if (extras.length > 2) score -= 2;

    return score;
  }

  function buildOutfitCopy(items, req) {
    var main = items.filter(function (i) { return !isExtra(i); });
    var extras = items.filter(isExtra);
    var top = main.filter(function (i) { return i.category === "top"; })[0];
    var bot = main.filter(function (i) { return i.category === "bottom"; })[0];
    var dress = main.filter(function (i) { return i.category === "dress"; })[0];
    var outer = main.filter(function (i) { return i.category === "outerwear"; })[0];
    var shoes = main.filter(function (i) { return i.category === "shoes"; })[0];
    var occasion = req.occasion || "Everyday";
    var weather = req.weather || "Mild";

    var colors = [];
    items.forEach(function (it) { if (it.colors && it.colors[0] && colors.indexOf(it.colors[0]) < 0) colors.push(it.colors[0]); });
    var colorPhrase = colors.length >= 2 ? colors[0] + " and " + colors[1] : (colors[0] || "neutral tones");
    var allNeutral = colors.every(function (c) { return colorInfo(c).neutral; });
    var seed = items.reduce(function (acc, it) { return acc + it.id.charCodeAt(it.id.length - 1); }, 0);

    var title = dress
      ? cap(dress.name) + (outer ? " + " + outer.name.toLowerCase() : "")
      : (top && bot ? cap(top.name) + " & " + bot.name.toLowerCase() : occasion + " look");
    if (req.pin) title = "Rebuilt: " + title;

    var basePair = dress
      ? "The " + dress.name.toLowerCase() + (shoes ? " paired with your " + shoes.name.toLowerCase() : "")
      : ((top ? "The " + top.name.toLowerCase() : "Your base layer") + (bot ? " with the " + bot.name.toLowerCase() : ""));

    var whyTemplates = [
      basePair + " hits the right " + occasion.toLowerCase() + " note without overtrying. " +
        (allNeutral ? "Keeping the palette in " + colorPhrase + " makes the proportions look intentional and clean" : "Balancing " + colorPhrase + " gives the outfit clear contrast while staying cohesive") +
        (outer ? ", and the " + outer.name.toLowerCase() + " adds structure for " + weather.toLowerCase() + " weather." : " for " + weather.toLowerCase() + " weather."),
      "This combination works because the formality stays consistent from head to toe. " +
        basePair + " anchors the look in " + colorPhrase +
        (shoes ? ", while the " + shoes.name.toLowerCase() + " keeps it grounded for " + occasion.toLowerCase() + "." : "."),
      (req.pin ? "Inspired by your saved look, " : "For " + occasion.toLowerCase() + ", ") +
        basePair.charAt(0).toLowerCase() + basePair.slice(1) + " brings together " + colorPhrase + " in an easy, repeatable formula" +
        (outer ? " — with the " + outer.name.toLowerCase() + " ready to layer on or off." : ".")
    ];

    var howParts = [];
    if (top && bot) {
      if (/shirt|button|oxford|tee|blouse/i.test(top.subcategory + " " + top.name)) {
        howParts.push("Try a clean half-tuck or full tuck on the " + top.name.toLowerCase() + " to define the waist against the " + bot.name.toLowerCase() + ".");
      } else {
        howParts.push("Let the " + top.name.toLowerCase() + " sit naturally over the " + bot.name.toLowerCase() + " and push up the sleeves slightly for an easy line.");
      }
    } else if (dress) {
      howParts.push("Let the " + dress.name.toLowerCase() + " carry the silhouette" + (outer ? ", and drape or unbutton the " + outer.name.toLowerCase() + " so it frames rather than hides it." : "."));
    }
    if (outer && weather === "Mild") howParts.push("Leave the " + outer.name.toLowerCase() + " open so the base colors still show through.");
    if (extras.length) {
      howParts.push("Finish with " + extras.map(function (e) { return "your " + e.name.toLowerCase(); }).join(" and ") + " — use Restack if you want a lighter or dressier accent.");
    } else if (shoes) {
      howParts.push("Keep the " + shoes.name.toLowerCase() + " clean and let the silhouette speak for itself.");
    }

    return {
      title: title.slice(0, 72),
      why: whyTemplates[seed % whyTemplates.length],
      how: howParts.join(" "),
      tips: howParts.slice(0, 3)
    };
  }

  function localStyle(req, avoidIds) {
    var pinColorPromise = (req.pin && req.pin.image)
      ? extractColorsFromBlob(req.pin.image, 3).then(function (cs) { return cs.map(function (c) { return c.name; }); })
      : Promise.resolve([]);

    return pinColorPromise.then(function (pinColors) {
      var tops = byCat("top"), bottoms = byCat("bottom"), dresses = byCat("dress");
      var outers = byCat("outerwear"), shoes = byCat("shoes");
      var extrasPool = state.items.filter(isExtra);
      var anchor = req.anchor ? itemById(req.anchor) : null;
      var wornMap = recentlyWornSet();
      var avoidSigs = (avoidIds || []).map(sig);

      // Build base candidates (either top+bottom or dress), strictly enforcing anchor when set
      var bases = [];
      if (!anchor || anchor.category !== "dress") {
        var tList = (anchor && anchor.category === "top") ? [anchor] : tops;
        var bList = (anchor && anchor.category === "bottom") ? [anchor] : bottoms;
        tList.forEach(function (t) {
          bList.forEach(function (b) { bases.push([t, b]); });
        });
      }
      if (!anchor || anchor.category === "dress" || (anchor.category !== "top" && anchor.category !== "bottom")) {
        var dList = (anchor && anchor.category === "dress") ? [anchor] : dresses;
        dList.forEach(function (d) { bases.push([d]); });
      }
      if (!bases.length) {
        // Fallback for very sparse closets
        var fallback = anchor ? [anchor] : state.items.slice(0, 3);
        bases.push(fallback);
      }

      var shoeChoices = (anchor && anchor.category === "shoes") ? [anchor] : (shoes.length ? shoes : [null]);
      var outerChoices = (anchor && anchor.category === "outerwear")
        ? [anchor]
        : (req.weather === "Hot" ? [null] : [null].concat(outers));

      var scored = [];
      bases.forEach(function (base) {
        shoeChoices.forEach(function (sh) {
          outerChoices.forEach(function (ou) {
            var core = base.slice();
            if (ou) core.push(ou);
            if (sh) core.push(sh);
            if (anchor && core.indexOf(anchor) < 0 && isExtra(anchor)) core.push(anchor);
            // Pick up to 1-2 best complementary accessories
            var availExtras = extrasPool.filter(function (e) { return core.indexOf(e) < 0; });
            var rankedExtras = availExtras.map(function (e) {
              return { e: e, s: scoreOutfit(core.concat([e]), req, wornMap, pinColors) };
            }).sort(function (a, b) { return b.s - a.s; });
            var full = core.slice();
            var needExtras = (anchor && isExtra(anchor)) ? 1 : 2;
            for (var k = 0; k < Math.min(needExtras, rankedExtras.length); k++) {
              // Avoid two bags
              if (rankedExtras[k].e.category === "bag" && full.some(function (x) { return x.category === "bag"; })) continue;
              full.push(rankedExtras[k].e);
            }
            var ids = full.map(function (x) { return x.id; });
            var sc = scoreOutfit(full, req, wornMap, pinColors);
            if (avoidSigs.indexOf(sig(ids)) >= 0) sc -= 25;
            scored.push({ items: full, itemIds: ids, score: sc });
          });
        });
      });

      scored.sort(function (a, b) { return b.score - a.score; });
      // Deduplicate by signature
      var unique = [], seenS = {};
      scored.forEach(function (c) {
        var sg = sig(c.itemIds);
        if (!seenS[sg]) { seenS[sg] = true; unique.push(c); }
      });

      var best = unique[0] || { items: state.items.slice(0, 3), itemIds: state.items.slice(0, 3).map(function (x) { return x.id; }), score: 0 };
      var copy = buildOutfitCopy(best.items, req);
      var result = {
        title: copy.title,
        itemIds: best.itemIds,
        why: copy.why,
        how: copy.how,
        tips: copy.tips,
        alternatives: unique.slice(1, 5).map(function (u) { return u.itemIds; })
      };

      // Optional Gemini wording polish (keeps exact verified local itemIds; silent fallback on any error)
      if (!hasGeminiKey()) return delay(220).then(function () { return result; });
      var desc = best.items.map(function (i) { return i.name + " (" + (i.colors || []).join("/") + " " + i.category + ", " + i.formality + ")"; }).join("; ");
      return geminiGenerateJSON(
        'Write concise, natural stylist notes for this outfit as JSON {"title": "short 3-5 word title", "why": "2-sentence paragraph why it works", "how": "2-sentence paragraph how to wear it"}. Occasion: ' +
        (req.occasion || "Everyday") + ". Weather: " + (req.weather || "Mild") + (req.vibe ? ". Note: " + req.vibe : "") + ". Pieces: " + desc
      ).then(function (g) {
        if (g && g.why && g.how) {
          if (g.title) result.title = String(g.title).slice(0, 72);
          result.why = String(g.why);
          result.how = String(g.how);
        }
        return result;
      });
    });
  }

  function aiStyle(req, avoidIds) {
    return localStyle(req, avoidIds);
  }

  // ---------- Rule-Based Capsule Gap Analysis (Check tab) ----------
  function localGaps() {
    var items = state.items;
    var counts = {};
    CATEGORIES.forEach(function (c) { counts[c.id] = 0; });
    var subCounts = {};
    items.forEach(function (it) {
      counts[it.category] = (counts[it.category] || 0) + 1;
      var sub = String(it.subcategory || "").toLowerCase().trim();
      if (sub) subCounts[sub] = (subCounts[sub] || 0) + 1;
    });

    var actions = [];
    var over = [], missing = [];

    // 1. Check for overrepresented subcategories (e.g. t-shirts, sneakers) or top-heavy ratio
    var topSub = Object.keys(subCounts).sort(function (a, b) { return subCounts[b] - subCounts[a]; })[0];
    if (topSub && subCounts[topSub] >= 4) {
      var stopMsg = "Stop buying " + topSub + "s: you already have " + subCounts[topSub];
      over.push(stopMsg);
      actions.push({ type: "stop", title: "Stop buying " + topSub + "s", detail: "You already own " + subCounts[topSub] + " " + topSub + "s. Rotate what you have before adding another." });
    } else if (counts.top >= Math.max(4, counts.bottom * 2)) {
      over.push("Tops (" + counts.top + ") outnumber bottoms (" + counts.bottom + ") by more than 2 to 1.");
      actions.push({ type: "stop", title: "Stop buying tops", detail: "You have " + counts.top + " tops for only " + counts.bottom + " bottoms — new tops won't unlock as many fresh outfits as one versatile bottom." });
    }

    // 2. Check missing capsule essentials
    if (counts.outerwear === 0) {
      missing.push("A versatile layering piece (light jacket, overshirt, or blazer)");
      actions.push({ type: "buy", title: "Buy one versatile outer layer", detail: "You have 0 outerwear pieces. One structured jacket or blazer instantly doubles your cool-weather and dinner options." });
    } else if (counts.outerwear < 2 && items.length >= 6) {
      missing.push("A second outer layer to shift between casual and dressier plans");
      actions.push({ type: "buy", title: "Add a second outer layer", detail: "You only have " + counts.outerwear + " outerwear piece. Adding a contrasting layer (like a trench or blazer) opens up more Looks." });
    }

    var smartShoes = items.filter(function (i) { return i.category === "shoes" && FORMALITY.indexOf(i.formality) >= 2; });
    if (counts.shoes === 0) {
      missing.push("Everyday shoes to anchor your outfits");
      actions.push({ type: "buy", title: "Add everyday footwear", detail: "No shoes are logged in your closet yet." });
    } else if (!smartShoes.length) {
      missing.push("A smart-casual shoe (loafers, clean boots, or minimal dress shoes)");
      actions.push({ type: "buy", title: "Buy a smart-casual shoe", detail: "Your " + counts.shoes + " pair" + (counts.shoes === 1 ? "" : "s") + " lean casual. One elevated pair bridges work, dates, and dinner effortlessly." });
    }

    var smartPieces = items.filter(function (i) { return !isExtra(i) && FORMALITY.indexOf(i.formality) >= 3; });
    if (!smartPieces.length && items.length >= 4) {
      missing.push("At least one tailored or business-ready piece");
      actions.push({ type: "buy", title: "Add one tailored piece", detail: "Your closet is mostly casual. One tailored trouser, blazer, or dressy shirt covers work and formal invites." });
    }

    // 3. Check Inspo palette gap
    if (state.profile && state.profile.palette && state.profile.palette.length) {
      var ownedColors = {};
      items.forEach(function (i) { (i.colors || []).forEach(function (c) { ownedColors[colorInfo(c).name] = true; }); });
      var gapColor = state.profile.palette.filter(function (p) { return !ownedColors[colorInfo(p.name).name]; })[0];
      if (gapColor) {
        missing.push(gapColor.name + " piece (shows up in your Inspo board)");
        actions.push({ type: "buy", title: ("Try " + (/^[aeiou]/i.test(gapColor.name) ? "an " : "a ") + gapColor.name.toLowerCase() + " piece"), detail: gapColor.name + " appears in your Inspiration palette, but you don't own anything in that tone yet." });
      }
    }

    // 4. Keep strengths (neutrals / balanced base)
    var neutralItems = items.filter(function (i) { return (i.colors || []).some(function (c) { return colorInfo(c).neutral; }); });
    if (neutralItems.length >= Math.ceil(items.length * 0.5)) {
      actions.push({ type: "keep", title: "Keep your neutral color discipline", detail: neutralItems.length + " of your " + items.length + " pieces sit in easy neutrals, which is why your wardrobe mixes and matches so cleanly." });
    } else {
      actions.push({ type: "keep", title: "Keep your statement color personality", detail: "Your closet has strong color variety — pairing one colorful hero piece with neutral staples keeps it sharp." });
    }

    var extrasCount = counts.bag + counts.accessory + counts.jewelry;
    if (extrasCount === 0 && items.length >= 4) {
      actions.push({ type: "buy", title: "Add 1–2 finishing accessories", detail: "A leather belt, watch, or everyday tote makes simple outfits look styled with almost no effort." });
    } else if (extrasCount >= 2) {
      actions.push({ type: "keep", title: "Keep rotating your accessories", detail: "You have " + extrasCount + " accessories/bags ready for Restack — swap them to refresh familiar outfits for free." });
    }

    // Ensure 3-5 concrete suggestions
    actions = actions.slice(0, 5);
    var headline = actions[0] ? actions[0].title : "Your wardrobe is well balanced";
    var summary = "Based on " + items.length + " pieces (" + counts.top + " tops, " + counts.bottom + " bottoms, " + counts.outerwear + " outerwear, " + counts.shoes + " shoes), you can already build " + fmtNum(outfitCount(items).total) + " outfits.";

    var localRes = {
      headline: headline,
      summary: summary,
      overrepresented: over.map(function (s) { return { item: s, note: "" }; }),
      missing: missing.map(function (s) { return { item: s, note: "" }; }),
      advice: actions.map(function (a) { return { action: a.type, text: a.title + " — " + a.detail }; }),
      actions: actions
    };

    if (!hasGeminiKey()) return delay(200).then(function () { return localRes; });
    return geminiGenerateJSON(
      'Polish this wardrobe gap summary into crisp, encouraging stylist copy. Keep the exact facts and counts. Return JSON {"headline": "...", "summary": "..."}. Input: ' + JSON.stringify({ headline: localRes.headline, summary: localRes.summary, actions: actions })
    ).then(function (g) {
      if (g && g.headline) localRes.headline = String(g.headline);
      if (g && g.summary) localRes.summary = String(g.summary);
      return localRes;
    });
  }

  function aiGaps() { return localGaps(); }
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
    pill.textContent = hasGeminiKey() ? "Demo items" : "Demo";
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
    return "";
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
      '<div class="segmented" role="group" aria-label="Show original or cutout image"><button data-show="original" aria-pressed="' + (!showFlat) + '">Original</button><button data-show="flat" aria-pressed="' + showFlat + '"' + (it.flat ? "" : " disabled") + ">Cutout</button></div>" +
      '<button class="btn btn-sm ' + (it.flat ? "" : "btn-primary") + '" data-iron>' + (it.flat ? "Re-cut background" : "Remove background") + "</button></div>" +
      '<p class="help mt" data-iron-status>On-device cutout removes the background and centers the piece on a clean tile (cannot iron out wrinkles).</p>' +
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
        
        var btn = w.querySelector("[data-iron]");
        var st = w.querySelector("[data-iron-status]");
        btn.disabled = true;
        st.innerHTML = '<span class="spinner"></span> Removing background on your device… (first run downloads ~42 MB model once)';
        aiIron(it).then(function (blob) {
          it.flat = blob; it.preferFlat = true; showFlat = true;
          return saveItem(it);
        }).then(function () { refresh(); renderTab(state.tab); toast("Clean cutout ready"); }, function (err) {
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
        
        var b = w.querySelector("[data-retag]");
        b.disabled = true; b.textContent = "Tagging…";
        aiTag(it).then(function (tags) {
          if (false && it.demo) return; // keep sample tags in demo
          Object.assign(it, tags, { tagged: true });
          return saveItem(it);
        }).then(function () { refresh(); renderTab(state.tab); toast(false && it.demo ? "Demo tags kept" : "Tags updated"); }, function (err) { b.disabled = false; b.textContent = "Re-tag with AI"; toast(err.message, true); });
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
    
    confirmSheet("Clean backgrounds for " + todo.length + " pieces?", "Runs free on-device background removal for each piece and saves the cutout next to your original photo (cannot remove wrinkles).", "Start").then(function (yes) {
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
    
    if (false) { toast("Demo items already have sample tags."); return; }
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
        if (!hasBase && n < 1 && !false) return attempt(n + 1);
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
          demo: false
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
        if (!d) { d = { key: gk, generated: true, itemIds: ids, occasion: "", demo: state.demo && !hasGeminiKey() }; drafts.set(gk, d); }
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
    var main = items.filter(function (i) { return !isExtra(i); });
    var extras = items.filter(isExtra);
    var forms = main.map(function (i) { return FORMALITY.indexOf(i.formality); }).filter(function (n) { return n >= 0; });
    var spread = forms.length ? Math.max.apply(null, forms) - Math.min.apply(null, forms) : 0;
    var hasShoes = items.some(function (i) { return i.category === "shoes"; });
    var loud = items.filter(function (i) { return LOUD_PATTERNS.indexOf(String(i.pattern || "solid").toLowerCase()) >= 0; });
    var harmony = colorHarmonyScore(items);
    var ownedExtras = state.items.filter(function (i) { return isExtra(i) && items.indexOf(i) < 0; });
    var ownedOuters = state.items.filter(function (i) { return i.category === "outerwear" && items.indexOf(i) < 0; });
    var ownedShoes = state.items.filter(function (i) { return i.category === "shoes" && items.indexOf(i) < 0; });

    var res;
    if (!hasShoes && byCat("shoes").length) {
      var pickSh = ownedShoes[0];
      res = {
        verdict: "Finish it with shoes",
        take: "The clothing pieces work together, but there's no footwear picked yet to ground the silhouette.",
        suggestion: pickSh ? "Use Change pieces to add your " + pickSh.name + "." : "Use Change pieces to add shoes that match the outfit's formality."
      };
    } else if (loud.length >= 2) {
      res = {
        verdict: "Two patterns competing",
        take: loud[0].name + " and " + loud[1].name + " both pull focus, which can make the look feel busy.",
        suggestion: "Swap one patterned piece for a solid neutral using Change pieces so the other stands out."
      };
    } else if (spread >= 3) {
      res = {
        verdict: "Mixed levels of dress",
        take: "There is a wide formality gap across your pieces, which can look accidental rather than styled.",
        suggestion: "Swap either the dressiest or most casual piece so everything sits within one level of each other."
      };
    } else if (layerOf(o).length && /Hot/.test(o.weather || "")) {
      res = {
        verdict: "Too warm for hot weather",
        take: "Visually the layering works, but wearing " + layerOf(o)[0].name.toLowerCase() + " in hot weather will feel heavy.",
        suggestion: "Drop the outer layer or carry it just for air-conditioned spaces."
      };
    } else if (!layerOf(o).length && /Cool|Rainy/.test(o.weather || "") && ownedOuters.length) {
      res = {
        verdict: "Needs a weather layer",
        take: "The base outfit is cohesive, but it looks under-dressed for " + (o.weather || "cool").toLowerCase() + " weather.",
        suggestion: "Layer on your " + ownedOuters[0].name + " to add warmth and structure."
      };
    } else if (harmony < 2) {
      res = {
        verdict: "Colors feel slightly disconnected",
        take: "The color temperatures are pulling in different directions instead of anchoring around a neutral.",
        suggestion: "Swap one piece for a black, cream, navy, or stone staple to tie the palette together."
      };
    } else if (!extras.length && ownedExtras.length) {
      res = {
        verdict: "Clean, ready for one finishing touch",
        take: "The colors and proportions are balanced and nothing clashes — it reads sharp, just slightly minimal.",
        suggestion: "Add your " + ownedExtras[0].name + " (or tap Restack) to give it a styled focal point."
      };
    } else {
      res = {
        verdict: "Balanced and genuinely wearable",
        take: "Your proportions, formality, and color harmony all line up cleanly for " + (o.occasion || "everyday").toLowerCase() + ".",
        suggestion: extras.length ? "Play with fit details — a clean tuck or rolled sleeves — or tap Restack to test a different accessory mood." : "Keep the fit crisp and let the clean lines do the work."
      };
    }

    if (!hasGeminiKey()) return delay(200).then(function () { return res; });
    var desc = items.map(function (i) { return i.name + " (" + (i.colors || []).join("/") + ", " + i.formality + ")"; }).join("; ");
    return geminiGenerateJSON(
      'Give a frank, kind stylist Honest Take on this outfit as JSON {"verdict": "under 7 words", "take": "1-2 candid sentences", "suggestion": "1 specific tip"}. Occasion: ' +
      (o.occasion || "Everyday") + ". Weather: " + (o.weather || "Mild") + ". Pieces: " + desc
    ).then(function (g) {
      if (g && g.verdict && g.take) return { verdict: String(g.verdict), take: String(g.take), suggestion: String(g.suggestion || res.suggestion) };
      return res;
    });
  }
  function requestHonest(o, redraw) {
    
    return persistLook(o, {}).then(function (t) {
      t._honestLoading = true;
      if (redraw) redraw();
      return aiHonest(t).then(function (h) {
        delete t._honestLoading;
        h.demo = false;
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
    
    var btn = $('[data-action="analyze-inspo"]');
    if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> Analyzing…'; }
    aiProfile().then(function (p) {
      p.updatedAt = Date.now();
      p.demo = false;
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
        if (g.actions && g.actions.length) html += '<h3 class="subhead section-gap">What to do</h3><div class="gap-list">' + g.actions.map(function (a) { var cls = a.type === "buy" ? "buy" : (a.type === "stop" ? "stop" : "keep"); return '<div class="gap-row"><div class="gap-row-head"><span class="gap-badge ' + cls + '">' + esc(a.type) + '</span><span>' + esc(a.title) + '</span></div><p>' + esc(a.detail) + '</p></div>'; }).join("") + "</div>";
        else if ((g.advice || []).length) html += '<h3 class="subhead section-gap">What to do</h3><div class="advice">' + g.advice.map(function (a) { return '<div class="advice-item"><span class="advice-kind ' + esc(a.action) + '">' + esc(a.action) + "</span><span>" + esc(a.text) + "</span></div>"; }).join("") + "</div>";
        html += '<div class="chart-grid mt">';
        if ((g.overrepresented || []).length) html += '<div class="panel"><h3 class="subhead">Over-represented</h3><ul class="gap-list">' + g.overrepresented.map(function (x) { return "<li>" + esc(typeof x === "string" ? x : (x.category || x.note || "")) + "</li>"; }).join("") + "</ul></div>";
        if ((g.missing || []).length) html += '<div class="panel"><h3 class="subhead">Missing</h3><ul class="gap-list">' + g.missing.map(function (x) { return "<li>" + esc(typeof x === "string" ? x : (x.item || x.reason || "")) + "</li>"; }).join("") + "</ul></div>";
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
          if (!drafts.has(gk)) drafts.set(gk, { key: gk, generated: true, itemIds: ids, demo: state.demo && !hasGeminiKey() });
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
    
    if (state.gapsLoading) return;
    state.gapsLoading = true;
    renderInsights();
    aiGaps().then(function (g) {
      g.demo = false;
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
      if (!drafts.has(gk)) drafts.set(gk, { key: gk, generated: true, itemIds: ids, demo: state.demo && !hasGeminiKey() });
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
    var key = geminiKey();
    var masked = key ? key.slice(0, 6) + "…" + key.slice(-4) : "";
    var html =
      '<div class="panel"><p class="eyebrow">On-device AI (Free &amp; unlimited)</p>' +
      '<p class="help mt">Background removal (<code>ormbg-ONNX</code> ~42 MB, fallback <code>modnet</code> ~6 MB), CLIP auto-tagging (~146 MB), color analysis, styling, and gap checks all run right in your browser with no account and no limits.</p>' +
      '<p class="help mt">Cutout model: <strong>' + esc(MODEL_STATUS.bg) + '</strong> · CLIP model: <strong>' + esc(MODEL_STATUS.clip) + '</strong></p>' +
      '<div class="btn-row mt"><button class="btn btn-sm" id="preloadBgBtn">Preload cutout model</button><button class="btn btn-sm" id="clearModelCacheBtn">Clear model cache</button></div>' +
      '<p class="help mt" id="localAiStatus"></p></div>' +

      '<div class="panel mt"><p class="eyebrow">Optional: Free Google Gemini API key</p>' +
      '<p class="help mt">Not required. Add a free key from <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener noreferrer">Google AI Studio</a> for extra wording polish on outfit notes, Honest takes, and tags. Falls back silently to the on-device engine on any error or daily limit.</p>' +
      '<label class="field mt"><span>' + (key ? "Saved key: " + esc(masked) : "Paste your Gemini key (optional)") + '</span><input type="password" id="geminiKeyInput" autocomplete="off" placeholder="' + (key ? "Leave blank to keep saved key" : "AIza…") + '"></label>' +
      '<label class="field"><span>Gemini model</span><input type="text" id="geminiModelInput" value="' + esc(s.geminiModel || DEFAULT_SETTINGS.geminiModel) + '" list="geminiModels"></label>' +
      '<datalist id="geminiModels"><option value="gemini-3.6-flash"><option value="gemini-3.5-flash-lite"><option value="gemini-3.8-flash"></datalist>' +
      '<div class="btn-row"><button class="btn btn-primary btn-sm" id="saveKeyBtn">Save key</button><button class="btn btn-sm" id="testKeyBtn">Test key</button>' + (key ? '<button class="btn btn-danger btn-sm" id="clearKeyBtn">Remove key</button>' : "") + "</div>" +
      '<p class="help mt" id="keyStatus"></p></div>' +

      '<div class="panel mt"><p class="eyebrow">Wardrobe</p>' +
      '<label class="field mt"><span>Closet title</span><input type="text" id="closetNameInput" value="' + esc(s.closetName || "My wardrobe") + '"></label>' +
      '<label class="check mt"><input type="checkbox" id="autoFlatSetting"' + (s.autoFlat ? " checked" : "") + '><span>Automatically remove background on new photos</span></label>' +
      '<button class="btn btn-primary btn-sm mt" id="saveSettingsBtn">Save preferences</button></div>' +

      '<div class="panel mt"><p class="eyebrow">Demo &amp; backup</p>' +
      '<div class="btn-row mt">' +
      (state.items.some(function (i) { return i.demo; })
        ? '<button class="btn btn-sm" data-remove-demo>Remove demo items</button>'
        : '<button class="btn btn-sm" data-load-demo>Load demo closet</button>') +
      '<button class="btn btn-sm" data-export>Export JSON backup</button>' +
      '<button class="btn btn-sm" data-import>Import backup</button>' +
      '<button class="btn btn-danger btn-sm" data-wipe>Delete all data</button>' +
      '</div><div class="note mt">Your photos, tags, and outfits stay on this device in IndexedDB and local storage. Nothing is uploaded to a server.</div></div>';

    var w = openSheet("Settings", html);
    w.querySelector("#preloadBgBtn").addEventListener("click", function () {
      var st = w.querySelector("#localAiStatus");
      st.innerHTML = '<span class="spinner"></span> Downloading background removal model…';
      callWorker("preload", { bg: true, clip: false }, "Downloading background removal model (~42 MB)").then(function (r) {
        MODEL_STATUS.bg = r.bg || "loaded";
        st.textContent = "Ready: " + MODEL_STATUS.bg + " cached offline.";
      }, function (err) {
        st.textContent = "Could not preload: " + err.message;
      });
    });
    w.querySelector("#clearModelCacheBtn").addEventListener("click", function () {
      if (!window.caches) { toast("Cache API unavailable", true); return; }
      caches.keys().then(function (keys) {
        return Promise.all(keys.filter(function (k) { return k.indexOf("transformers") >= 0; }).map(function (k) { return caches.delete(k); }));
      }).then(function () {
        MODEL_STATUS.bg = "not loaded"; MODEL_STATUS.clip = "not loaded";
        toast("Model cache cleared");
      });
    });
    w.querySelector("#saveKeyBtn").addEventListener("click", function () {
      var v = w.querySelector("#geminiKeyInput").value.trim();
      if (!v) { toast("Paste a Gemini key first.", true); return; }
      lsSet(LS.geminiKey, v);
      s.geminiModel = w.querySelector("#geminiModelInput").value.trim() || DEFAULT_SETTINGS.geminiModel;
      saveSettings();
      toast("Optional Gemini key saved");
      closeSheet(); openSettings();
    });
    w.querySelector("#testKeyBtn").addEventListener("click", function () {
      var st = w.querySelector("#keyStatus");
      var typed = w.querySelector("#geminiKeyInput").value.trim() || geminiKey();
      var mod = w.querySelector("#geminiModelInput").value.trim() || DEFAULT_SETTINGS.geminiModel;
      st.innerHTML = '<span class="spinner"></span> Testing Gemini connection…';
      testGeminiKey(typed, mod).then(function (r) {
        st.textContent = "Connected (" + r.model + ").";
      }, function (err) {
        st.textContent = err.message + " — App still works 100% locally.";
      });
    });
    var clr = w.querySelector("#clearKeyBtn");
    if (clr) clr.addEventListener("click", function () { lsDel(LS.geminiKey); toast("Gemini key removed"); closeSheet(); openSettings(); });
    w.querySelector("#saveSettingsBtn").addEventListener("click", function () {
      s.geminiModel = w.querySelector("#geminiModelInput").value.trim() || DEFAULT_SETTINGS.geminiModel;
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
