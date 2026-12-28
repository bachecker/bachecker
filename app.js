"use strict";
// BA Checker (version Netlify) : tout tourne dans ton navigateur.
// Le serveur ne fait qu'une chose : /api/check vérifie UN pseudo sur UNE plateforme.
// Aucune donnée n'est envoyée ailleurs : hits, réglages et code d'accès restent sur cet appareil.

const $ = (s) => document.querySelector(s);
const view = $("#view");

// ───────── Utilitaires ─────────

const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (_) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} },
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (v === true) el.setAttribute(k, "");
    else if (v !== false && v != null) el.setAttribute(k, v);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

let toastTimer;
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 2800);
}

const fmtTime = (s) => (s >= 60 ? Math.floor(s / 60) + " min " + (s % 60) + " s" : s + " s");
function timeAgo(ts) {
  const s = Math.max(0, Math.floor(Date.now() / 1000 - ts));
  if (s < 60) return "à l'instant";
  if (s < 3600) return "il y a " + Math.floor(s / 60) + " min";
  if (s < 86400) return "il y a " + Math.floor(s / 3600) + " h";
  return "il y a " + Math.floor(s / 86400) + " j";
}
const copy = (text, btn, back) => {
  if (navigator.clipboard) navigator.clipboard.writeText(text).catch(() => {});
  btn.textContent = "Copié";
  setTimeout(() => (btn.textContent = back), 1500);
};

// ───────── Plateformes (mêmes règles que la fonction serveur) ─────────

const PLATFORMS = [
  { id: "discord", label: "Discord", rx: /^[A-Za-z0-9_.]{2,32}$/, rps: 0.3 },
  { id: "minecraft", label: "Minecraft", rx: /^[A-Za-z0-9_]{3,16}$/, rps: 1 },
  { id: "roblox", label: "Roblox", rx: /^[A-Za-z0-9_]{3,20}$/, rps: 2 },
  { id: "twitch", label: "Twitch", rx: /^[A-Za-z0-9_]{4,25}$/, rps: 2 },
  { id: "reddit", label: "Reddit", rx: /^[A-Za-z0-9_-]{3,20}$/, rps: 0.5 },
  { id: "steam", label: "Steam", rx: /^[A-Za-z0-9_-]{3,32}$/, rps: 1 },
  { id: "youtube", label: "YouTube", rx: /^[A-Za-z0-9_.-]{3,30}$/, rps: 1 },
  { id: "tiktok", label: "TikTok", rx: /^[A-Za-z0-9_.]{2,24}$/, rps: 0.3 },
  { id: "chesscom", label: "Chess.com", rx: /^[A-Za-z0-9_-]{3,25}$/, rps: 2 },
  { id: "lichess", label: "Lichess", rx: /^[A-Za-z0-9_-]{2,20}$/, rps: 1 },
];
const PMAP = Object.fromEntries(PLATFORMS.map((p) => [p.id, p]));
const MULT = { slow: 0.5, normal: 1, fast: 2 };
const MAX_NAMES = 1000;
const NAME_RE = /^[A-Za-z0-9_.\-]{2,32}$/;
const WILD = { "?": "abcdefghijklmnopqrstuvwxyz", "#": "0123456789", "*": "abcdefghijklmnopqrstuvwxyz0123456789" };
const CHARSETS = { az: "abcdefghijklmnopqrstuvwxyz", "09": "0123456789", _: "_", ".": "." };
const PAUSE_MS = window.__PAUSE_MS || 45000;   // (les window.__ ne servent qu'aux tests)
const RETRY_MS = window.__RETRY_MS || 2000;

// ───────── Génération des pseudos ─────────

function genNames(sets, count) {
  let total = 1;
  for (const s of sets) total *= s.length;
  if (!isFinite(total) || total > 1e15) total = Infinity;
  count = Math.max(1, Math.min(count, MAX_NAMES, total));
  const build = (idx) => {
    let out = "";
    for (const set of sets) { out += set[idx % set.length]; idx = Math.floor(idx / set.length); }
    return out;
  };
  if (total <= 300000) {                      // tirage sans doublon exact
    const a = Array.from({ length: total }, (_, i) => i);
    for (let i = 0; i < count; i++) {
      const j = i + Math.floor(Math.random() * (total - i));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a.slice(0, count).map(build);
  }
  const seen = new Set();                     // énorme espace : tirage au hasard, doublons écartés
  let tries = 0;
  while (seen.size < count && tries++ < count * 30) {
    seen.add(sets.map((s) => s[Math.floor(Math.random() * s.length)]).join(""));
  }
  return [...seen];
}

function buildNames(cfg) {
  let names;
  if (cfg.mode === "combo") {
    const chars = Object.keys(CHARSETS).filter((k) => cfg.cs.has(k)).map((k) => CHARSETS[k]).join("");
    if (!chars) throw new Error("Choisis au moins un type de caractères.");
    if (!(cfg.len >= 2 && cfg.len <= 6)) throw new Error("Longueur : de 2 à 6 caractères.");
    names = genNames(Array(cfg.len).fill(chars), cfg.count);
  } else if (cfg.mode === "pattern") {
    const pat = cfg.pattern.trim().replace(/^@/, "");
    if (!/^[A-Za-z0-9_.\-?#*]{2,32}$/.test(pat)) throw new Error("Motif invalide (2-32 caractères : lettres, chiffres, _ . - et ? # *).");
    if (!/[?#*]/.test(pat)) throw new Error("Ajoute au moins un joker : ? = lettre, # = chiffre, * = lettre ou chiffre.");
    names = genNames([...pat].map((c) => WILD[c] || c), cfg.count);
  } else {
    const seen = new Set();
    names = [];
    for (let x of cfg.names.split(/\r?\n|,/)) {
      x = x.trim().replace(/^@/, "");
      if (NAME_RE.test(x) && !seen.has(x.toLowerCase())) { seen.add(x.toLowerCase()); names.push(x); }
    }
    names = names.slice(0, MAX_NAMES);
  }
  const p = PMAP[cfg.plat];
  names = names.filter((n) => p.rx.test(n));
  if (!names.length) throw new Error("Aucun pseudo valide pour " + p.label + " : vérifie la longueur et les caractères.");
  return names;
}

// ───────── Appel à la fonction Netlify ─────────

async function apiCheck(platform, name) {
  const headers = {};
  const code = LS.get("code", "");
  if (code) headers["x-access-code"] = code;
  try {
    const r = await fetch("/api/check?platform=" + encodeURIComponent(platform) + "&name=" + encodeURIComponent(name), { headers });
    if (r.status === 401) return { status: "auth" };
    if (!r.ok) return { status: "unknown", detail: "HTTP " + r.status };
    return await r.json();
  } catch (_) {
    return { status: "unknown", detail: "réseau" };
  }
}

// ───────── Moteur de session (dans le navigateur) ─────────

let run = null;

const HOOK_RE = /^https:\/\/(?:www\.)?(?:discord|discordapp)\.com\/api\/(?:v\d+\/)?webhooks\/\d+\/[\w-]+$/;
function sendHook(name, platform) {
  const url = LS.get("webhook", "");
  if (!url || !HOOK_RE.test(url)) return Promise.resolve(false);
  return fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      username: "BA Checker",
      embeds: [{ title: "Pseudo disponible : " + name, description: "Libre sur : " + PMAP[platform].label, color: 0x22c55e }],
    }),
  }).then((r) => r.ok).catch(() => false);
}

function saveHit(name, platform) {
  const hits = LS.get("hits", []);
  if (!hits.some((x) => x.name === name && x.platform === platform)) {
    hits.unshift({ name, platform, ts: Math.floor(Date.now() / 1000) });
    LS.set("hits", hits.slice(0, 500));
  }
}

async function slot(r) {
  const now = Date.now();
  const t = Math.max(now, r.nextSlot, r.pausedUntil);
  r.nextSlot = t + r.interval;
  if (t > now) await sleep(t - now);
}

async function verify(r, name) {
  for (let attempt = 0; attempt < 3 && !r.stop; attempt++) {
    const d = await apiCheck(r.platform, name);
    if (d.status === "auth") {
      r.status = "blocked";
      r.message = "Code d'accès requis ou incorrect : renseigne-le dans Réglages.";
      r.stop = true;
      return "unknown";
    }
    if (d.status === "available" || d.status === "taken") return d.status;
    if (d.status === "invalid") return "taken";
    r.reason = d.detail || "Pas de réponse";
    if (attempt < 2) { await sleep(RETRY_MS * (attempt + 1)); await slot(r); }
  }
  return "unknown";
}

function record(r, name, st) {
  r.checked++;
  if (st === "available") {
    r.consec = 0;
    r.hits.push({ name, ts: Date.now() });
    saveHit(name, r.platform);
    sendHook(name, r.platform);
  } else if (st === "taken") {
    r.taken++;
    r.consec = 0;
  } else {                                   // réponse jamais claire : compté « pris », jamais annoncé libre
    r.taken++;
    r.consec++;
    if (r.consec >= 6 && r.status !== "blocked") {
      r.consec = 0;
      r.pauses++;
      if (r.pauses >= 4) {
        r.status = "blocked";
        r.message = "La plateforme bloque ce serveur : trop de réponses sans résultat. Les pseudos non confirmés sont comptés comme pris. Réessaie plus tard.";
        r.stop = true;
      } else {
        r.pausedUntil = Date.now() + PAUSE_MS;
        r.status = "paused";
        r.message = "La plateforme ralentit les requêtes : pause de " + PAUSE_MS / 1000 + " s.";
      }
    }
  }
}

async function worker(r) {
  while (!r.stop && r.i < r.names.length) {
    const name = r.names[r.i++];
    await slot(r);
    if (r.stop) break;
    r.current = name;
    let st = await verify(r, name);
    if (st === "available") {                // double vérification avant de parler de hit
      await slot(r);
      const st2 = await verify(r, name);
      if (st2 !== "available") st = st2;
    }
    if (r.status === "blocked" && st === "unknown" && r.stop) continue;   // arrêt sur code d'accès refusé : rien à enregistrer
    record(r, name, st);
  }
}

async function startRun(cfg) {
  const names = buildNames(cfg);
  const mult = MULT[cfg.speed] || 1;
  const r = {
    platform: cfg.plat, names, i: 0, checked: 0, taken: 0, hits: [], current: "", reason: "",
    status: "running", message: "", started: Date.now(), ended: null, stop: false,
    interval: 1000 / (PMAP[cfg.plat].rps * mult * (window.__RPS || 1)), nextSlot: 0, pausedUntil: 0, consec: 0, pauses: 0,
  };
  run = r;
  let lock = null;
  try { if (navigator.wakeLock) lock = await navigator.wakeLock.request("screen"); } catch (_) {}
  const n = mult > 1 ? 3 : 2;
  Promise.all(Array.from({ length: n }, () => worker(r))).then(() => {
    r.ended = Date.now();
    if (r.status !== "blocked") r.status = r.stop ? "stopped" : "done";
    try { lock && lock.release(); } catch (_) {}
    document.title = "BA Checker";
  });
}

function runState() {
  const r = run;
  if (r.status === "paused" && Date.now() >= r.pausedUntil) { r.status = "running"; r.message = ""; }
  const el = Math.floor(((r.ended || Date.now()) - r.started) / 1000);
  return { ...r, elapsed: el, rate: el > 2 ? Math.round((r.checked / el) * 100) / 100 : 0 };
}

// ───────── Pages ─────────

function pageHome() {
  view.replaceChildren(
    h("section", { class: "hero" },
      h("h1", {}, "Trouve le pseudo qui fera ta légende."),
      h("p", { class: "lead" }, "Lance une session : BA Checker teste des centaines de pseudos pour toi, en direct, et t'envoie les libres sur Discord."),
      h("div", { class: "actions" }, h("a", { class: "btn primary", href: "#/checkers" }, "Lancer une session"))),
    h("div", { class: "grid" },
      h("div", { class: "card" }, h("h3", {}, PLATFORMS.length + " plateformes"), h("p", {}, PLATFORMS.map((p) => p.label).join(", ") + ".")),
      h("div", { class: "card" }, h("h3", {}, "Résultats fiables"), h("p", {}, "Jamais « libre » sans preuve : confirmé deux fois avant d'être annoncé.")),
      h("div", { class: "card" }, h("h3", {}, "Alertes Discord"), h("p", {}, "Tes trouvailles envoyées en direct sur ton serveur via un webhook."))));
}

let tick = null;

function pageCheckers() {
  const st = { plat: "minecraft", mode: "combo", len: 3, cs: new Set(["az", "09"]), count: 200, names: "", pattern: "", speed: "normal" };
  const root = h("div", {});
  view.replaceChildren(h("h2", {}, "Checkers"), root);

  function drawSetup() {
    const plat = PMAP[st.plat];
    const info = h("p", { class: "muted" });
    const comboInfo = h("p", { class: "muted" });
    const patInfo = h("p", { class: "muted" });
    const err = h("div", { class: "err" });
    const go = h("button", { class: "btn primary", type: "submit" }, "Lancer la session");
    const chip = (label, on, fn) => h("button", { type: "button", class: "chip" + (on ? " on" : ""), onclick: fn }, label);
    const csLabels = { az: "a-z", "09": "0-9", _: "_", ".": "." };

    const upd = () => {
      const chars = Object.keys(CHARSETS).filter((k) => st.cs.has(k)).reduce((a, k) => a + CHARSETS[k].length, 0);
      const combos = Math.pow(chars, st.len);
      const pCombos = [...st.pattern].reduce((a, c) => a * (WILD[c] ? WILD[c].length : 1), 1);
      const hasWild = /[?#*]/.test(st.pattern);
      const n = st.mode === "combo" ? Math.min(st.count, combos, MAX_NAMES)
        : st.mode === "pattern" ? (hasWild ? Math.min(st.count, pCombos, MAX_NAMES) : 0)
        : st.names.split(/\r?\n|,/).filter((x) => x.trim()).length;
      comboInfo.textContent = combos.toLocaleString("fr-FR") + " combinaisons possibles, tirées au hasard.";
      patInfo.textContent = hasWild ? pCombos.toLocaleString("fr-FR") + " combinaisons possibles pour ce motif."
        : "? = une lettre · # = un chiffre · * = lettre ou chiffre. Exemple : ba?? teste ba + 2 lettres.";
      const rps = plat.rps * MULT[st.speed];
      info.textContent = "Vitesse : ~" + Math.round(rps * 100) / 100 + " pseudo/s sur " + plat.label +
        (n ? " · durée estimée : " + fmtTime(Math.ceil(n / rps)) : "");
    };

    const numInput = (get, set, min, max) => h("input", { type: "number", min, max, value: get(), oninput: (e) => { set(+e.target.value); upd(); } });
    const combo = h("div", {},
      h("label", {}, "Longueur du pseudo"), numInput(() => st.len, (v) => (st.len = v || 3), "2", "6"),
      h("label", {}, "Caractères"),
      h("div", { class: "chips" }, Object.keys(csLabels).map((k) => chip(csLabels[k], st.cs.has(k), () => { st.cs.has(k) ? st.cs.delete(k) : st.cs.add(k); drawSetup(); }))),
      h("label", {}, "Nombre de pseudos à tester (1000 max)"), numInput(() => st.count, (v) => (st.count = v || 1), "1", "1000"),
      comboInfo);
    const pattern = h("div", {},
      h("label", {}, "Motif"),
      h("input", { value: st.pattern, placeholder: "ex : ba??", maxlength: "32", autocapitalize: "off", autocorrect: "off", spellcheck: "false", oninput: (e) => { st.pattern = e.target.value.trim(); upd(); } }),
      h("label", {}, "Nombre de pseudos à tester (1000 max)"), numInput(() => st.count, (v) => (st.count = v || 1), "1", "1000"),
      patInfo);
    const list = h("div", {},
      h("label", {}, "Tes pseudos (un par ligne, 1000 max)"),
      h("textarea", { autocapitalize: "off", autocorrect: "off", spellcheck: "false", oninput: (e) => { st.names = e.target.value; upd(); } }, st.names));

    const form = h("form", { class: "card", onsubmit: async (e) => {
      e.preventDefault(); err.textContent = "";
      try { await startRun(st); showLive(); } catch (x) { err.textContent = x.message; }
    } },
      h("label", {}, "Plateforme"),
      h("div", { class: "chips" }, PLATFORMS.map((p) => chip(p.label, st.plat === p.id, () => { st.plat = p.id; drawSetup(); }))),
      h("label", {}, "Mode"),
      h("div", { class: "chips" },
        chip("Combinaisons", st.mode === "combo", () => { st.mode = "combo"; drawSetup(); }),
        chip("Motif", st.mode === "pattern", () => { st.mode = "pattern"; drawSetup(); }),
        chip("Ma liste", st.mode === "list", () => { st.mode = "list"; drawSetup(); })),
      st.mode === "combo" ? combo : st.mode === "pattern" ? pattern : list,
      h("label", {}, "Vitesse"),
      h("div", { class: "chips" }, [["slow", "Lent"], ["normal", "Normal"], ["fast", "Rapide"]].map(([k, l]) => chip(l, st.speed === k, () => { st.speed = k; drawSetup(); }))),
      st.speed === "fast" ? h("p", { class: "muted" }, "Rapide : plus de risque que la plateforme bloque la connexion.") : null,
      info,
      h("p", { class: "muted" }, "Garde cette page ouverte pendant la session : elle s'arrête si tu quittes ou fermes la page."),
      h("div", { class: "row", style: "margin-top:8px" }, go), err);
    upd();
    root.replaceChildren(form);
  }

  function showLive() {
    clearInterval(tick);
    const statusB = h("span", { class: "badge unknown" }, "…");
    const bar = h("div", { class: "bar-in" });
    const stat = (label, key) => h("div", { class: "stat" }, h("div", { class: "stat-n", id: "st-" + key }, "0"), h("div", { class: "muted" }, label));
    const hitsBox = h("div", { class: "hits" });
    const msg = h("div", { class: "err" });
    const cur = h("div", { class: "mono muted" }, "");
    const info = h("div", { class: "muted", id: "st-info" });
    const actions = h("div", { class: "row", style: "margin-top:12px" });
    const emptyMsg = h("p", { class: "muted" }, "Aucun pour l'instant… ça arrive.");
    hitsBox.append(emptyMsg);
    const allHits = [];
    const copyAll = h("button", { class: "btn small", onclick: (ev) => copy(allHits.join("\n"), ev.target, "Copier tout") }, "Copier tout");
    root.replaceChildren(
      h("div", { class: "card" },
        h("div", { class: "head" }, h("h3", {}, "Session en direct"), statusB),
        h("div", { class: "bar" }, bar),
        h("div", { class: "stats" }, stat("Testés", "checked"), stat("Libres", "hits"), stat("Pris", "taken")),
        info, cur, msg, actions),
      h("div", { class: "card" }, h("div", { class: "head" }, h("h3", {}, "Pseudos libres trouvés"), copyAll), hitsBox));

    const LBL = { running: ["En cours", "available"], paused: ["En pause", "unknown"], done: ["Terminée", "invalid"], stopped: ["Arrêtée", "invalid"], blocked: ["Bloquée", "taken"] };
    const set = (id, v) => { const n = document.getElementById(id); if (n) n.textContent = v; };
    let shown = 0, lastStatus = "";

    function draw() {
      const r = runState();
      const [lbl, cls] = LBL[r.status];
      statusB.textContent = lbl; statusB.className = "badge " + cls;
      bar.style.width = (r.names.length ? (100 * r.checked) / r.names.length : 0) + "%";
      set("st-checked", r.checked + " / " + r.names.length); set("st-hits", r.hits.length); set("st-taken", r.taken);
      info.textContent = PMAP[r.platform].label + " · " + fmtTime(r.elapsed) + (r.rate ? " · " + r.rate + "/s" : "") +
        (r.rate && r.status === "running" && r.names.length > r.checked ? " · reste ~" + fmtTime(Math.ceil((r.names.length - r.checked) / r.rate)) : "");
      document.title = (r.hits.length ? "(" + r.hits.length + ") " : "") + "BA Checker";
      const active = r.status === "running" || r.status === "paused";
      cur.textContent = r.status === "running" && r.current ? "→ " + r.current : "";
      msg.textContent = r.message || "";
      if (r.hits.length > shown) emptyMsg.remove();
      for (; shown < r.hits.length; shown++) {
        const name = r.hits[shown].name;
        allHits.push(name);
        hitsBox.prepend(h("div", { class: "hit" }, h("span", { class: "name" }, name),
          h("button", { class: "btn small", onclick: (ev) => copy(name, ev.target, "Copier") }, "Copier")));
      }
      if (r.status !== lastStatus) {               // les boutons ne changent que si le statut change
        lastStatus = r.status;
        actions.replaceChildren(...(active
          ? [h("button", { class: "btn danger", onclick: () => { run.stop = true; } }, "Arrêter")]
          : [h("button", { class: "btn primary", onclick: () => { clearInterval(tick); drawSetup(); } }, "Nouvelle session"),
             h("a", { class: "btn", href: "#/hits" }, "Voir tous mes hits")]));
      }
      if (!active) clearInterval(tick);
    }
    draw();
    tick = setInterval(draw, 700);
  }

  if (run) showLive();
  else drawSetup();
}

function pageHits() {
  const hits = LS.get("hits", []);
  const draw = () => {
    const rows = LS.get("hits", []);
    const body = rows.length
      ? h("div", { class: "hits" }, rows.map((r) => h("div", { class: "hit" },
          h("div", {}, h("span", { class: "name" }, r.name), h("div", { class: "muted" }, (PMAP[r.platform] || {}).label + " · " + timeAgo(r.ts))),
          h("button", { class: "btn small", onclick: (ev) => copy(r.name, ev.target, "Copier") }, "Copier"))))
      : h("p", { class: "muted" }, "Aucun hit pour l'instant. Lance une session dans Checkers.");
    view.replaceChildren(h("h2", {}, "Hits"), h("div", { class: "card" }, body),
      rows.length ? h("div", { class: "row", style: "margin-top:12px" },
        h("button", { class: "btn small", onclick: (ev) => copy(rows.map((r) => r.name).join("\n"), ev.target, "Copier tout") }, "Copier tout"),
        h("button", { class: "btn danger small", onclick: () => { if (confirm("Vider tous tes hits ?")) { LS.set("hits", []); draw(); } } }, "Vider")) : null,
      h("p", { class: "muted", style: "margin-top:12px" }, "Les hits sont gardés sur cet appareil, dans ce navigateur."));
  };
  draw();
}

function pageSettings() {
  const hook = h("input", { value: LS.get("webhook", ""), placeholder: "https://discord.com/api/webhooks/…", autocomplete: "off", autocapitalize: "off", autocorrect: "off" });
  const code = h("input", { type: "password", value: LS.get("code", ""), placeholder: "Seulement si tu en as défini un sur Netlify", autocomplete: "off" });
  const err = h("div", { class: "err" });
  view.replaceChildren(
    h("h2", {}, "Réglages"),
    h("form", { class: "card", onsubmit: (e) => {
      e.preventDefault(); err.textContent = "";
      const url = hook.value.trim();
      if (url && !HOOK_RE.test(url)) { err.textContent = "URL de webhook Discord invalide (https://discord.com/api/webhooks/...)."; return; }
      LS.set("webhook", url); LS.set("code", code.value.trim()); toast("Réglages enregistrés");
    } },
      h("h3", {}, "Alertes Discord"),
      h("p", {}, "Dans ton serveur : Paramètres du salon → Intégrations → Webhooks → Copier l'URL."),
      h("label", {}, "URL du webhook"), hook,
      h("h3", { style: "margin-top:18px" }, "Code d'accès"),
      h("p", {}, "Protège ta fonction Netlify : si tu as créé la variable ACCESS_CODE sur Netlify, entre ici le même code."),
      h("label", {}, "Code"), code,
      h("div", { class: "row", style: "margin-top:14px" },
        h("button", { class: "btn primary", type: "submit" }, "Enregistrer"),
        h("button", { class: "btn", type: "button", onclick: async () => {
          const url = hook.value.trim();
          if (!HOOK_RE.test(url)) { err.textContent = "Enregistre d'abord une URL de webhook valide."; return; }
          LS.set("webhook", url);
          toast((await sendHook("test", "discord")) ? "Message de test envoyé" : "Échec de l'envoi : vérifie l'URL");
        } }, "Tester le webhook")),
      err));
}

// ───────── Neige de Noël ─────────

function snowOn() { return LS.get("snow", "on") !== "off"; }
function drawSnow() {
  const box = $("#snow");
  box.replaceChildren();
  if (!snowOn()) return;
  const n = window.innerWidth < 600 ? 28 : 48;
  for (let i = 0; i < n; i++) {
    const f = h("span", { class: "flake" }, i % 5 === 0 ? "❄" : "•");
    f.style.left = Math.random() * 100 + "%";
    f.style.fontSize = 8 + Math.random() * 14 + "px";
    f.style.opacity = 0.4 + Math.random() * 0.5;
    f.style.animationDuration = 9 + Math.random() * 12 + "s, " + (2 + Math.random() * 3) + "s";
    f.style.animationDelay = -Math.random() * 20 + "s, " + -Math.random() * 3 + "s";
    box.append(f);
  }
}
function snowButton() {
  const b = h("button", { class: "snow-toggle", type: "button" }, snowOn() ? "Désactiver la neige" : "Activer la neige");
  b.addEventListener("click", () => {
    LS.set("snow", snowOn() ? "off" : "on");
    drawSnow(); b.textContent = snowOn() ? "Désactiver la neige" : "Activer la neige";
  });
  document.querySelector(".foot").append(b);
}

// ───────── Routeur ─────────

const routes = { "": pageHome, "/": pageHome, "/checkers": pageCheckers, "/hits": pageHits, "/settings": pageSettings };

function route() {
  clearInterval(tick);
  const path = (location.hash.slice(1) || "/").split("?")[0];
  if (!(run && run.ended === null)) document.title = "BA Checker";
  document.querySelectorAll("#nav a").forEach((a) => a.classList.toggle("on", a.getAttribute("href") === "#" + path));
  (routes[path] || pageHome)();
  window.scrollTo(0, 0);
}

drawSnow();
snowButton();
window.addEventListener("hashchange", route);
route();
