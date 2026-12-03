/*
 * Store dei progressi: unico punto che legge/scrive lo stato dell'utente.
 *
 * Lo stato vive in localStorage (l'app funziona offline) e viene sincronizzato con Supabase da cloud.js:
 * ogni modifica segna `dirty`; cloud.js salva quando serve e, in caso di conflitto tra dispositivi, usa merge().
 *
 * Contiene: XP, serie, minuti di studio, punteggi di lezioni/esami, ripetizione spaziata delle parole,
 * esercizi sbagliati da ripassare, statistiche per abilità, badge, impostazioni.
 */
(function (B) {
  "use strict";

  var KEY = "babbol.progress.v2";
  var BOX_DAYS = [0, 1, 3, 7, 14, 30, 60]; // intervalli Leitner (box 0..6)
  var SKILLS = ["grammar", "vocab", "reading", "listening", "speaking", "writing"];
  var MAX_MISTAKES = 300;

  function fresh() {
    return {
      v: 2, owner: null, rev: 0, dirty: false, t: 0,
      placement: null,            // { level: "B1", scores: {A2:90,B1:55,B2:20}, at }
      xp: 0, streak: 0, bestStreak: 0, lastDay: null,
      goal: 30,                   // minuti al giorno
      lessons: {},                // id -> { best: 0..100, runs, at }
      exams: {},                  // id -> { best, parts: {partId: pct}, runs, at }
      words: {},                  // id -> { b, due: "AAAA-MM-GG", ok, ko, last: ms dell'ultima volta vista, n: volte viste }
      mistakes: {},               // "lessonId#indice" -> { n, at, fixed }
      skills: {},                 // skill -> [corrette, totali]
      days: {},                   // "AAAA-MM-GG" -> { xp, s (secondi), a (risposte), l (lezioni), w (parole ripassate), k: {abilità: risposte} }
      badges: {},                 // id -> timestamp
      rewards: { claimed: {}, boxes: 0, animals: {}, gift: 0 },   // missioni riscattate {chiave:{t,c}}, scatole aperte, creature {id:{n,at}}, regalo di benvenuto
      stats: { answered: 0, correct: 0, sessions: 0, seconds: 0, spoken: 0, written: 0 },
      settings: { accent: "en-GB", rate: 0.95, slowRate: 0.55, slowGap: 350, sound: true, theme: "auto", roast: false, unlockAll: false, remind: { on: true, hour: 19 } }
    };
  }

  function load() {
    var base = fresh();
    try {
      var raw = localStorage.getItem(KEY);
      if (raw) assign(base, JSON.parse(raw));
    } catch (e) { /* storage non disponibile o corrotto: si riparte puliti */ }
    return base;
  }
  // merge superficiale: i campi nuovi restano ai default
  function assign(base, s) {
    for (var k in s) {
      if (s[k] && typeof s[k] === "object" && !Array.isArray(s[k]) && base[k] && typeof base[k] === "object") Object.assign(base[k], s[k]);
      else base[k] = s[k];
    }
    return base;
  }

  // ---------- protettori della serie ----------
  // Si guadagnano a 3 e a 6 giorni di serie (al massimo 2 insieme). Un giorno saltato ne consuma uno e la serie non si azzera.
  // Contatori che solo crescono (earned, used): l'unione tra dispositivi è il massimo, nessun doppio uso.
  function dayDiff(a, b) { return Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86400000); }
  function shieldsLeft() { var s = state.shields; return s ? Math.max(0, Math.min(2, (s.earned || 0) - (s.used || 0))) : 0; }
  function missedDays() { return state.lastDay ? Math.max(0, dayDiff(state.lastDay, B.dayKey()) - 1) : 0; }
  // chi ha già una serie (primo avvio con i protettori) li riceve in base ai giorni di serie che ha adesso
  function migrateShields() {
    if (state.shields) return;
    var live = state.lastDay === B.dayKey() || state.lastDay === B.daysAgo(1) ? state.streak || 0 : 0;
    state.shields = { earned: live >= 6 ? 2 : live >= 3 ? 1 : 0, used: 0 };
  }
  var shieldNote = null;   // ultimo evento ("gain" | "use") da annunciare a fine sessione

  var state = load();
  migrateShields();
  var listeners = [];
  var saveTimer = null;

  function persist() { clearTimeout(saveTimer); saveTimer = setTimeout(flush, 150); }
  function flush() {
    clearTimeout(saveTimer);
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* ignorato */ }
  }
  // voce del giorno corrente nel registro (minuti, risposte, lezioni, parole...)
  function today() {
    var k = B.dayKey();
    return state.days[k] || (state.days[k] = { xp: 0, s: 0 });
  }
  function touch() { state.dirty = true; state.t = Date.now(); }
  function emit() { listeners.forEach(function (f) { try { f(state); } catch (e) { console.error(e); } }); }
  function commit() { touch(); persist(); emit(); }

  // ---------- unione di due stati (sincronizzazione tra dispositivi) ----------
  function maxMap(a, b, pick) {
    var out = {}, k;
    for (k in a) out[k] = a[k];
    for (k in b) out[k] = out[k] == null ? b[k] : pick(out[k], b[k]);
    return out;
  }
  function mergeDay(x, y) {
    var o = { xp: Math.max(x.xp || 0, y.xp || 0), s: Math.max(x.s || 0, y.s || 0) };
    ["a", "l", "w"].forEach(function (f) { var v = Math.max(x[f] || 0, y[f] || 0); if (v) o[f] = v; });
    var k = maxMap(x.k || {}, y.k || {}, Math.max);
    if (Object.keys(k).length) o.k = k;
    return o;
  }
  function mergeRewards(x, y) {
    return {
      claimed: maxMap(x.claimed || {}, y.claimed || {}, function (p, q) { return (p.t || 0) <= (q.t || 0) ? p : q; }),
      boxes: Math.max(x.boxes || 0, y.boxes || 0),
      animals: maxMap(x.animals || {}, y.animals || {}, function (p, q) { return { n: Math.max(p.n, q.n), at: Math.min(p.at || 0, q.at || 0) }; }),
      gift: x.gift && y.gift ? Math.min(x.gift, y.gift) : (x.gift || y.gift || 0)
    };
  }
  function merge(a, b) {
    var newer = (a.t || 0) >= (b.t || 0) ? a : b;
    var m = assign(fresh(), newer);
    if (a.shields || b.shields) {
      var sa = a.shields || {}, sb = b.shields || {};
      m.shields = { earned: Math.max(sa.earned || 0, sb.earned || 0), used: Math.max(sa.used || 0, sb.used || 0) };
    } else delete m.shields;
    m.xp = Math.max(a.xp || 0, b.xp || 0);
    m.bestStreak = Math.max(a.bestStreak || 0, b.bestStreak || 0);
    var later = (a.lastDay || "") >= (b.lastDay || "") ? a : b;
    m.lastDay = later.lastDay;
    m.streak = a.lastDay === b.lastDay ? Math.max(a.streak || 0, b.streak || 0) : later.streak;   // stesso giorno: vale la serie più lunga
    m.lessons = maxMap(a.lessons || {}, b.lessons || {}, function (x, y) {
      return { best: Math.max(x.best, y.best), runs: Math.max(x.runs, y.runs), at: Math.max(x.at || 0, y.at || 0) };
    });
    m.exams = maxMap(a.exams || {}, b.exams || {}, function (x, y) {
      var r = x.best >= y.best ? x : y;
      return { best: r.best, parts: r.parts, runs: Math.max(x.runs, y.runs), at: Math.max(x.at || 0, y.at || 0) };
    });
    m.words = maxMap(a.words || {}, b.words || {}, function (x, y) {
      var nx = x.ok + x.ko, ny = y.ok + y.ko;
      return nx !== ny ? (nx > ny ? x : y) : (x.due >= y.due ? x : y);
    });
    m.mistakes = maxMap(a.mistakes || {}, b.mistakes || {}, function (x, y) { return (x.at || 0) >= (y.at || 0) ? x : y; });
    m.skills = maxMap(a.skills || {}, b.skills || {}, function (x, y) { return x[1] >= y[1] ? x : y; });
    m.days = maxMap(a.days || {}, b.days || {}, mergeDay);
    m.rewards = mergeRewards(a.rewards || {}, b.rewards || {});
    m.badges = maxMap(a.badges || {}, b.badges || {}, Math.min);
    m.stats = maxMap(a.stats || {}, b.stats || {}, Math.max);
    var pa = a.placement, pb = b.placement;
    m.placement = pa && pb ? (pa.at >= pb.at ? pa : pb) : (pa || pb || null);
    return m;
  }

  var S = B.store = {
    SKILLS: SKILLS,
    get: function () { return state; },
    settings: function () { return state.settings; },
    subscribe: function (f) { listeners.push(f); },
    flush: flush,
    merge: merge,

    // ---------- sincronizzazione (usate da cloud.js) ----------
    owner: function () { return state.owner; },
    // nuovo utente su questo dispositivo: si riparte puliti (le impostazioni restano)
    claim: function (userId) {
      if (state.owner === userId) return;
      var settings = state.settings;
      state = fresh(); state.settings = settings; state.owner = userId;
      flush(); emit();
    },
    // stato arrivato dal server: lo si unisce a quello locale
    absorb: function (remote, rev) {
      var dirty = state.dirty, owner = state.owner;
      state = remote ? merge(state, remote) : state;
      migrateShields();
      state.owner = owner; state.rev = rev; state.dirty = dirty || !!remote;
      flush(); emit();
    },
    // sentT = versione locale inviata: se nel frattempo è cambiato qualcosa resta "dirty"
    markSynced: function (rev, sentT) { state.rev = rev; if (sentT == null || state.t === sentT) state.dirty = false; flush(); },
    snapshot: function () {
      var c = JSON.parse(JSON.stringify(state));
      delete c.dirty; delete c.rev; delete c.owner;
      return c;
    },

    // ---------- XP, serie, tempo ----------
    addXp: function (n, seconds) {
      var today = B.dayKey();
      var d = state.days[today] || { xp: 0, s: 0 };
      d.xp += Math.max(0, n || 0); d.s += Math.max(0, seconds || 0);
      state.days[today] = d;
      state.xp += Math.max(0, n || 0);
      state.stats.seconds += Math.max(0, seconds || 0);
      if (state.lastDay !== today) {
        var miss = missedDays();
        if (state.lastDay === B.daysAgo(1)) state.streak++;
        else if (state.lastDay && miss <= shieldsLeft() && state.streak > 0) {   // giorni saltati coperti: la serie prosegue
          migrateShields(); state.shields.used += miss; state.streak++; shieldNote = { kind: "use", n: miss };
        } else state.streak = 1;
        state.lastDay = today;
        state.bestStreak = Math.max(state.bestStreak, state.streak);
        if (state.streak === 3 || state.streak === 6) { migrateShields(); state.shields.earned++; shieldNote = { kind: "gain", n: 1 }; }
      }
      commit();
    },
    // la serie è "viva" se hai studiato oggi o ieri, o se i giorni saltati sono coperti dai protettori
    streak: function () {
      if (!state.lastDay) return 0;
      return (state.lastDay === B.dayKey() || state.lastDay === B.daysAgo(1) || (state.streak > 0 && missedDays() <= shieldsLeft())) ? state.streak : 0;
    },
    shields: shieldsLeft,
    /** Evento protettore da annunciare (una volta sola): {kind: "gain"|"use", n} o null. */
    takeShieldNote: function () { var n = shieldNote; shieldNote = null; return n; },
    minutesToday: function () { var d = state.days[B.dayKey()]; return d ? Math.round(d.s / 60) : 0; },
    lastDays: function (n) {
      var out = [];
      for (var i = n - 1; i >= 0; i--) {
        var k = B.daysAgo(i), d = state.days[k] || { xp: 0, s: 0 };
        out.push({ key: k, xp: d.xp, min: Math.round(d.s / 60), date: new Date(k + "T12:00:00") });
      }
      return out;
    },
    hoursTotal: function () { return state.stats.seconds / 3600; },

    // ---------- lezioni ed esami ----------
    lessonBest: function (id) { return (state.lessons[id] && state.lessons[id].best) || 0; },
    lessonDone: function (id) { return !!state.lessons[id]; },
    recordLesson: function (id, pct) {
      var cur = state.lessons[id] || { best: 0, runs: 0 };
      cur.best = Math.max(cur.best, pct); cur.runs++; cur.at = Date.now();
      state.lessons[id] = cur;
      var dl = today(); dl.l = (dl.l || 0) + 1;
      commit();
    },
    examResult: function (id) { return state.exams[id] || null; },
    recordExam: function (id, pct, parts) {
      var cur = state.exams[id] || { best: 0, parts: {}, runs: 0 };
      if (pct >= cur.best) { cur.best = pct; cur.parts = parts; }
      cur.runs++; cur.at = Date.now();
      state.exams[id] = cur;
      commit();
    },
    setPlacement: function (level, scores) {
      state.placement = { level: level, scores: scores, at: Date.now() };
      commit();
    },

    // ---------- abilità ----------
    recordSkill: function (skill, right, total) {
      if (!skill || !total) return;
      var s = state.skills[skill] || [0, 0];
      s[0] += right; s[1] += total;
      state.skills[skill] = s;
      state.stats.answered += total; state.stats.correct += right;
      var da = today(); da.a = (da.a || 0) + total; da.k = da.k || {}; da.k[skill] = (da.k[skill] || 0) + total;
      touch(); persist();
    },
    skillPct: function (skill) { var s = state.skills[skill]; return s && s[1] ? Math.round(100 * s[0] / s[1]) : null; },

    // ---------- esercizi sbagliati (ripasso degli errori) ----------
    recordMistake: function (key, wrong) {
      var m = state.mistakes[key];
      if (wrong) m = { n: (m ? m.n : 0) + 1, at: Date.now(), fixed: false };
      else if (m && !m.fixed) m = { n: m.n, at: Date.now(), fixed: true };
      else return;
      state.mistakes[key] = m;
      var keys = Object.keys(state.mistakes);
      if (keys.length > MAX_MISTAKES) {
        keys.sort(function (a, b) { return state.mistakes[a].at - state.mistakes[b].at; })
          .slice(0, keys.length - MAX_MISTAKES).forEach(function (k) { delete state.mistakes[k]; });
      }
      touch(); persist();
    },
    openMistakes: function () {
      return Object.keys(state.mistakes).filter(function (k) { return !state.mistakes[k].fixed; })
        .sort(function (a, b) { return state.mistakes[b].n - state.mistakes[a].n || state.mistakes[a].at - state.mistakes[b].at; });
    },

    // ---------- parole (ripetizione spaziata, Leitner a 7 box) ----------
    word: function (id) { return state.words[id] || null; },
    recordWord: function (id, ok) {
      var w = state.words[id] || { b: 0, due: B.dayKey(), ok: 0, ko: 0 };
      if (ok) { w.b = Math.min(BOX_DAYS.length - 1, w.b + 1); w.ok++; } else { w.b = 0; w.ko++; }
      w.last = Date.now(); w.n = (w.n || 0) + 1;       // serve a ruotare le flashcard (vedi resources.js)
      var dw = today(); dw.w = (dw.w || 0) + 1;
      var d = new Date(); d.setDate(d.getDate() + BOX_DAYS[w.b]);
      w.due = B.dayKey(d);
      state.words[id] = w;
      touch(); persist();
    },
    // una parola conta (viste, consolidate, ripasso) solo se è di un'unità già sbloccata: le liste per tema (rw:) e gli id sconosciuti no
    countable: function (id) {
      if (id.indexOf("rw:") === 0) { var t = B.repo.themeWord(id); return !!t && B.path.themeOpen(t.level); }
      var w = B.repo.word(id), u = w && B.repo.unit(w.unit);
      return !!u && B.path.unitUnlocked(u);
    },
    dueWords: function () {
      var today = B.dayKey(), out = [];
      for (var id in state.words) {
        var w = state.words[id];
        if (id.indexOf("rw:") === 0 || !S.countable(id)) continue;   // le parole per tema: solo flashcard, non entrano nel ripasso
        if (w.due <= today) out.push({ id: id, b: w.b, due: w.due });
      }
      out.sort(function (a, b) { return a.b - b.b || (a.due < b.due ? -1 : 1); });
      return out;
    },
    seenCount: function () { return Object.keys(state.words).filter(S.countable).length; },
    masteredCount: function () {
      var n = 0;
      for (var id in state.words) if (state.words[id].b >= 4 && S.countable(id)) n++;
      return n;
    },

    // ---------- missioni e creature ----------
    rewards: function () { return state.rewards; },
    claimMission: function (key, coins) {
      if (state.rewards.claimed[key]) return;
      state.rewards.claimed[key] = { t: Date.now(), c: coins };
      commit();
    },
    // premio dalla posta: monete e/o carta in un solo salvataggio; la chiave "mail:<id>" impedisce di riscattarlo due volte
    claimMail: function (id, coins, animalId) {
      var rw = state.rewards, key = "mail:" + id;
      if (rw.claimed[key]) return false;
      rw.claimed[key] = { t: Date.now(), c: coins || 0 };
      if (animalId) { var a = rw.animals[animalId] || { n: 0, at: Date.now() }; a.n++; rw.animals[animalId] = a; }
      commit();
      return true;
    },
    mailClaimed: function (id) { return !!state.rewards.claimed["mail:" + id]; },
    takeGift: function () { if (!state.rewards.gift) { state.rewards.gift = Date.now(); commit(); } },
    // l'indice della scatola decide la creatura (vedi album.js): stessa scatola = stessa creatura su ogni telefono
    openedBox: function (animalId) {
      var rw = state.rewards, a = rw.animals[animalId] || { n: 0, at: Date.now() };
      a.n++; rw.animals[animalId] = a; rw.boxes++;
      commit();
    },

    // ---------- statistiche, badge ----------
    bump: function (field, n) { state.stats[field] = (state.stats[field] || 0) + (n || 1); touch(); persist(); },
    hasBadge: function (id) { return !!state.badges[id]; },
    giveBadge: function (id) {
      if (state.badges[id]) return false;
      state.badges[id] = Date.now(); commit(); return true;
    },

    // ---------- impostazioni / reset ----------
    setSetting: function (k, v) { state.settings[k] = v; commit(); },
    setGoal: function (n) { state.goal = n; commit(); },
    reset: function () {
      var keep = { settings: state.settings, owner: state.owner, rev: state.rev };
      state = fresh(); Object.assign(state, keep);
      commit();
    },
    // logout: i dati locali vengono cancellati (restano sul server)
    wipe: function () {
      var settings = state.settings;
      state = fresh(); state.settings = settings;
      flush(); emit();
    }
  };

  window.addEventListener("pagehide", flush);
  document.addEventListener("visibilitychange", function () { if (document.hidden) flush(); });
})(window.B);
