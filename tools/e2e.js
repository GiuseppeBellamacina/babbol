/*
 * Test end-to-end di Babbol nel Chromium headless (viewport da telefono), con Supabase simulato.
 *
 *   docker run --rm -v "$PWD":/app babbol-build node tools/e2e.js          (FULL=1 per giocare tutte le lezioni)
 *
 * Verifica:
 *  - nessun errore JS e nessuna emoji visibile in nessuna schermata
 *  - accesso obbligatorio: registrazione con conferma email, errori di login, login, logout
 *  - ogni tipo di step giocato cliccando davvero (risposte giuste e sbagliate)
 *  - test di unità: bocciatura e superamento con sblocco dell'unità successiva; esami e test d'ingresso
 *  - ripasso, errori, allenamenti per abilità, risorse, profilo, tema scuro
 *  - sincronizzazione dei progressi (anche con conflitto tra dispositivi) e delta dei contenuti
 *  - numero di richieste a Supabase contenuto
 *  - contratto con il ponte Android simulato (voce, riconoscimento, deep link)
 *  - screenshot in build/shots
 */
const { chromium } = require("playwright");
const path = require("path");
const fs = require("fs");

const ROOT = path.resolve(__dirname, "..");
const SHOTS = path.join(ROOT, "build", "shots");
fs.mkdirSync(SHOTS, { recursive: true });
const PAGE = "file://" + path.join(ROOT, "www", "index.html");
const API = "https://xmitklupdqpnzcviimvx.supabase.co";
const FULL = !!process.env.FULL;
const EMOJI = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}]/u;
// testo visibile senza le immagini-emoji dei vocaboli (le uniche emoji ammesse)
const TEXT_NO_PICS = () => { const c = document.body.cloneNode(true); c.querySelectorAll(".emoji-pic").forEach((e) => e.remove()); return c.textContent; };

let failures = 0;
function ok(cond, msg) {
  if (cond) console.log("  ok  " + msg);
  else { failures++; console.log("  FALLITO: " + msg); }
}

// ---------------------------------------------------------------- Supabase finto
function bundleRows() {
  const src = fs.readFileSync(path.join(ROOT, "www", "content", "course.js"), "utf8");
  return JSON.parse(src.slice(src.indexOf("=") + 1).trim().replace(/;$/, ""));
}
function makeServer() {
  const base = bundleRows();
  // come dopo una vera pubblicazione: il server ha le stesse righe dello snapshot, con lo stesso rev
  if (!base.rev) throw new Error("lo snapshot deve avere rev >= 1 (node tools/content.js bundle 1, o publish)");
  const content = base.items.map((r) => Object.assign({}, r, { rev: base.rev, deleted: false }));
  const S = {
    users: {}, progress: {}, content, calls: [], conflictOnce: false,
    session(u) { return { access_token: "tok-" + u.id + "-" + Date.now(), refresh_token: "ref-" + u.id, expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: u.id, email: u.email } }; },
    maxRev() { return Math.max(0, ...S.content.map((r) => r.rev)); },
    touch(id, fn) { const r = S.content.find((x) => x.id === id); fn(r); r.rev = S.maxRev() + 1; },
    uid(req) { const a = req.headers()["authorization"] || ""; const m = /tok-(u\d+)-/.exec(a); return m ? m[1] : null; }
  };
  S.handle = async (route) => {
    const req = route.request(), url = new URL(req.url()), p = url.pathname, method = req.method();
    if (method === "OPTIONS") return route.fulfill({ status: 204, headers: cors() });
    S.calls.push(method + " " + p + url.search);
    const body = req.postData() ? JSON.parse(req.postData()) : null;
    const json = (status, obj) => route.fulfill({ status, contentType: "application/json", headers: cors(), body: obj == null ? "" : JSON.stringify(obj) });
    if (p === "/auth/v1/signup") {
      if (Object.values(S.users).some((u) => u.email === body.email)) return json(200, { id: "x", email: body.email, identities: [] });
      const id = "u" + (Object.keys(S.users).length + 1);
      S.users[id] = { id, email: body.email, password: body.password, confirmed: false };
      return json(200, { id, email: body.email, identities: [{ id: "i" }] });
    }
    if (p === "/auth/v1/token") {
      const gt = url.searchParams.get("grant_type");
      if (gt === "password") {
        const u = Object.values(S.users).find((x) => x.email === body.email && x.password === body.password);
        if (!u) return json(400, { error_code: "invalid_credentials", msg: "Invalid login credentials" });
        if (!u.confirmed) return json(400, { error_code: "email_not_confirmed", msg: "Email not confirmed" });
        return json(200, S.session(u));
      }
      const u = S.users[(body.refresh_token || "").replace("ref-", "")];
      return u ? json(200, S.session(u)) : json(400, { error_code: "refresh_token_not_found" });
    }
    if (p === "/auth/v1/user") { const u = S.users[S.uid(req)]; return u ? json(200, { id: u.id, email: u.email }) : json(401, { msg: "bad jwt" }); }
    if (p === "/auth/v1/logout") return json(204, null);
    if (p === "/auth/v1/recover" || p === "/auth/v1/resend") return json(200, {});
    const uid = S.uid(req);
    if (p.startsWith("/rest/") && !uid) return json(401, { message: "JWT required" });
    if (p === "/rest/v1/rpc/get_course_changes") {
      const since = body.p_since || 0;
      const items = S.content.filter((r) => r.rev > since && (since > 0 || !r.deleted)).sort((a, b) => a.rev - b.rev)
        .map((r) => ({ id: r.id, kind: r.kind, parent: r.parent, position: r.position, data: r.deleted ? null : r.data, deleted: r.deleted }));
      return json(200, { rev: S.maxRev(), items });
    }
    if (p === "/rest/v1/user_progress") { const pr = S.progress[uid]; return json(200, pr ? [{ state: pr.state, rev: pr.rev }] : []); }
    if (p === "/rest/v1/rpc/save_progress") {
      const cur = S.progress[uid];
      if (S.conflictOnce && cur) {
        // un "altro dispositivo" ha salvato nel frattempo con più XP e un badge in più
        S.conflictOnce = false;
        cur.state = Object.assign({}, cur.state, { xp: (cur.state.xp || 0) + 1000, badges: Object.assign({ other_device: 1 }, cur.state.badges) });
        cur.rev++;
      }
      if (!cur) { S.progress[uid] = { state: body.p_state, rev: 1 }; return json(200, { ok: true, rev: 1 }); }
      if (cur.rev !== body.p_base_rev) return json(200, { ok: false, rev: cur.rev, state: cur.state });
      cur.state = body.p_state; cur.rev++;
      return json(200, { ok: true, rev: cur.rev });
    }
    if (p === "/rest/v1/rpc/report_issue") {
      if (S.failReports) return json(503, { message: "down" });
      (S.reports = S.reports || []).push(body);
      return json(200, null);
    }
    if (p === "/rest/v1/rpc/get_mail") return json(200, S.mail || []);
    if (p === "/rest/v1/rpc/claim_mail") {
      const i = (S.mail || []).findIndex((m) => m.id === body.p_id);
      if (i < 0) return json(200, null);
      const m = S.mail.splice(i, 1)[0];
      return json(200, { id: m.id, coins: m.coins, animal: m.animal });
    }
    if (p === "/rest/v1/rpc/delete_my_account") { delete S.users[uid]; delete S.progress[uid]; return json(200, null); }
    return json(404, { message: "not mocked " + p });
  };
  return S;
}
function cors() { return { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" }; }

// ---------------------------------------------------------------- solver delle sessioni
async function solveStep(page, mode) {
  // mode: "right" | "wrong" | "mixed"
  const st = await page.evaluate(() => {
    const s = B.session._state();
    if (!s) return null;
    return { phase: s.phase, step: s.step, quiet: !!s.cfg.quiet };
  });
  if (!st) return "closed";
  const main = page.locator(".s-foot .btn:not(.back)");
  if (st.phase === "done") { await main.click(); return "closed"; }
  if (st.phase === "feedback") { await main.click(); return "next"; }
  const s = st.step;
  const wrong = mode === "wrong" || (mode === "mixed" && Math.random() < 0.3);
  const body = page.locator(".s-body");
  const clickOpt = async (scope, label) => scope.locator(".opt", { hasText: label }).filter({ hasText: new RegExp("^" + esc(label) + "$") }).first().click();
  const pickWrong = (opts, a) => opts.find((_, i) => i !== a);
  const fill = async (sel, value) => { const el = body.locator(sel).first(); await el.fill(value); };
  switch (s.t) {
    case "learn": case "note": case "partIntro":
      await main.click(); return "next";
    case "mc": case "gap":
      await clickOpt(body, wrong ? pickWrong(s.opts, s.a) : s.opts[s.a]); break;
    case "type": case "transform": case "wordform":
      await fill(".answer", wrong ? "zzz" : s.answers[0]); break;
    case "fix":
      await fill(".answer", wrong ? s.s : s.answers[0]); break;
    case "dictation":
      await fill(".answer", wrong ? "nothing" : s.en); break;
    case "order": {
      const words = s.en.replace(/[.!?]+$/, "").split(/\s+/);
      if (wrong) await body.locator(".bank .tok:not(.ghost)").first().click();
      else for (const w of words) await body.locator(".bank button.tok", { hasText: new RegExp("^" + esc(w) + "$") }).first().click();
      break;
    }
    case "match": {
      if (wrong) {
        // errore voluto: il primo inglese con il secondo italiano
        await body.locator(".col").nth(0).locator(".opt", { hasText: new RegExp("^" + esc(s.pairs[0][0]) + "$") }).click();
        await body.locator(".col").nth(1).locator(".opt", { hasText: new RegExp("^" + esc(s.pairs[1][1]) + "$") }).click();
        await page.waitForTimeout(460);
      }
      for (const [en, it] of s.pairs) {
        await body.locator(".col").nth(0).locator(".opt", { hasText: new RegExp("^" + esc(en) + "$") }).click();
        await body.locator(".col").nth(1).locator(".opt", { hasText: new RegExp("^" + esc(it) + "$") }).click();
      }
      await page.waitForTimeout(450);
      return "next";
    }
    case "dialog": {
      const choices = s.lines.filter((l) => typeof l[1] === "object");
      const bubbles = body.locator(".bubble.choice");
      for (let i = 0; i < choices.length; i++) {
        const c = choices[i][1];
        await clickOpt(bubbles.nth(i), wrong ? pickWrong(c.opts, c.a) : c.opts[c.a]);
      }
      break;
    }
    case "read": case "listen": {
      const boxes = body.locator(".qbox");
      for (let i = 0; i < s.qs.length; i++) {
        const q = s.qs[i];
        if (q.answers) await boxes.nth(i).locator(".answer").fill(wrong ? "zzz" : q.answers[0]);
        else await clickOpt(boxes.nth(i), wrong ? pickWrong(q.opts, q.a) : q.opts[q.a]);
      }
      break;
    }
    case "cloze": {
      const f = body.locator(".cloze-text .gap-sel, .cloze-text .answer");
      for (let i = 0; i < s.gaps.length; i++) {
        const g = s.gaps[i];
        if (s.mode === "mc") await f.nth(i).selectOption(String(wrong ? (g.a + 1) % g.opts.length : g.a));
        else await f.nth(i).fill(wrong ? "zzz" : g.answers[0]);
      }
      break;
    }
    case "speak":
      await body.locator(".btn.primary", { hasText: "FATTO" }).click(); return "next";
    case "speakTask":
      await body.locator(".btn.blue", { hasText: "CONFRONTA" }).click();
      await body.locator(".self-rate .btn").nth(wrong ? 2 : 0).click();
      return "next";
    case "write": {
      // errore voluto: testo inviabile ma sotto la lunghezza minima
      const all = (s.model + " ").repeat(3).split(/\s+/).filter(Boolean);
      const words = all.slice(0, wrong ? Math.ceil(Math.max(10, s.min * 0.6)) + 1 : s.min + 2).join(" ");
      await fill("textarea.answer", words);
      await body.locator(".btn.blue", { hasText: "HO FINITO" }).click();
      if (!wrong) { const boxes = body.locator(".check-row input"); for (let i = 0; i < await boxes.count(); i++) await boxes.nth(i).check(); }
      await body.locator(".btn.primary", { hasText: "CONFERMA" }).click();
      return "next";
    }
    default:
      throw new Error("tipo di step non gestito dal test: " + s.t);
  }
  await main.click();
  return "next";
}
function esc(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }

async function play(page, cfgExpr, mode, seen, arg) {
  await page.evaluate(cfgExpr, arg);
  let guard = 0, emojiFound = null;
  for (;;) {
    if (++guard > 400) throw new Error("sessione infinita");
    const t = await page.evaluate(() => { const s = B.session._state(); return s && s.step ? s.step.t : null; });
    if (t && seen) seen[t] = (seen[t] || 0) + 1;
    const txt = await page.evaluate(TEXT_NO_PICS);
    if (EMOJI.test(txt) && !emojiFound) emojiFound = txt.match(EMOJI)[0];
    if ((await solveStep(page, mode)) === "closed") break;
  }
  return emojiFound;
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined });
  const server = makeServer();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 800 }, deviceScaleFactor: 2, locale: "it-IT" });
  // niente riconoscimento vocale del browser: gli step "parla" vanno in modalità manuale (FATTO)
  await ctx.addInitScript(() => { delete window.webkitSpeechRecognition; delete window.SpeechRecognition; });
  await ctx.route(API + "/**", server.handle);
  const gh = { tag: "1.1.2", calls: 0 };
  const ghHandler = (route) => {
    gh.calls++;
    const rel = (t) => "https://github.com/GiuseppeBellamacina/babbol/releases/download/" + t + "/babbol.apk";
    route.fulfill({ status: 200, contentType: "application/json", headers: cors(), body: JSON.stringify({
      tag_name: gh.tag, html_url: "https://github.com/GiuseppeBellamacina/babbol/releases/tag/" + gh.tag,
      body: "## Novità\n\n- **Voci** diverse per ogni speaker.\n- Tartaruga più chiara.\n\n**Installazione:** scarica babbol.apk sul telefono e aprilo.",
      assets: [{ name: "notes.txt", browser_download_url: "https://example.invalid/x" }, { name: "babbol.apk", browser_download_url: rel(gh.tag), size: 571924, digest: "sha256:" + "a".repeat(64) }]
    }) });
  };
  await ctx.route("https://api.github.com/**", ghHandler);
  // repository su GitHub: serve la foto "remote-only" (solo lì), niente per le altre
  await ctx.route("https://raw.githubusercontent.com/**", (route) => {
    if (/remote-only\.webp$/.test(route.request().url())) route.fulfill({ status: 200, contentType: "image/webp", headers: cors(), body: fs.readFileSync(path.join(ROOT, "www", "img", "p", "passport.webp")) });
    else route.abort();
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/status of (400|401|404|503)|net::ERR_FILE_NOT_FOUND|net::ERR_FAILED/.test(m.text())) errors.push("console: " + m.text()); });
  page.on("dialog", (d) => d.dismiss());
  const shot = (name) => page.screenshot({ path: path.join(SHOTS, name + ".png") });
  const noEmoji = async (where) => {
    const txt = await page.evaluate(TEXT_NO_PICS);
    const m = txt.match(EMOJI);
    ok(!m, "nessuna emoji fuori dalle immagini dei vocaboli: " + where + (m ? " (trovata " + m[0] + ")" : ""));
  };

  await page.goto(PAGE);

  // ---------------------------------------------------------------- contenuti inclusi
  console.log("Contenuti");
  const c = await page.evaluate(() => ({ units: B.repo.units().length, lessons: B.repo.allLessons().length, words: B.repo.allWords().length, rev: B.repo.rev(), res: B.repo.resources().length }));
  ok(c.units >= 1 && c.lessons === c.units * 7, "unità caricate dallo snapshot (" + c.units + " unità, " + c.lessons + " lezioni, " + c.words + " parole)");

  // ---------------------------------------------------------------- accesso
  console.log("Accesso obbligatorio");
  await page.waitForSelector(".auth");
  ok(await page.locator(".tabbar").count() === 0, "senza login non si vede l'app, solo la schermata di accesso");
  await shot("01-login");
  await noEmoji("login");
  await page.locator(".link-btn", { hasText: "Registrati" }).click();
  const inputs = page.locator(".auth-form input");
  await inputs.nth(0).fill("mario@example.com"); await inputs.nth(1).fill("short"); await inputs.nth(2).fill("short");
  await page.locator(".auth-form .btn").click();
  ok(/almeno 8 caratteri/.test(await page.locator(".auth-err").first().innerText()), "password debole rifiutata lato app");
  await inputs.nth(1).fill("Password123"); await inputs.nth(2).fill("Password123");
  await page.locator(".auth-form .btn").click();
  await page.waitForSelector(".auth-mail");
  ok(true, "dopo la registrazione: schermata «conferma la tua email»");
  await shot("02-check-email");
  await page.locator(".btn", { hasText: "HO CONFERMATO" }).click();
  await page.locator(".auth-form input").nth(0).fill("mario@example.com");
  await page.locator(".auth-form input").nth(1).fill("Password123");
  await page.locator(".auth-form .btn").click();
  await page.waitForSelector(".auth-mail");
  ok(true, "login prima della conferma: rimanda a «conferma la tua email»");
  server.users.u1.confirmed = true;
  await page.locator(".btn", { hasText: "HO CONFERMATO" }).click();
  await page.locator(".auth-form input").nth(1).fill("Sbagliata1");
  await page.locator(".auth-form .btn").click();
  await page.waitForFunction(() => /non corretti/.test(document.querySelector(".auth-err").textContent));
  ok(true, "password sbagliata: messaggio in italiano");
  await page.locator(".auth-form input").nth(1).fill("Password123");
  await page.locator(".auth-form .btn").click();
  await page.waitForSelector(".tabbar");
  ok(await page.evaluate(() => B.store.owner() === "u1"), "login riuscito: i progressi appartengono all'utente");
  ok(server.calls.some((x) => x.includes("get_course_changes")) && server.calls.some((x) => x.includes("user_progress")), "al login: progressi e contenuti letti dal server");

  // ---------------------------------------------------------------- percorso
  console.log("Percorso");
  await page.waitForSelector(".today");
  ok(await page.locator(".pill.hearts").count() === 0 && !/cuori|vite/i.test(await page.evaluate(() => document.body.innerText)), "niente cuori né vite");
  await shot("03-home");
  await noEmoji("home");
  const hasPlacement = await page.evaluate(() => !!B.repo.placement());
  if (hasPlacement) {
    ok(await page.locator(".placement").count() === 1, "nuovo utente: proposta del test d'ingresso");
    await play(page, () => B.session.start(B.engine.placementSession()), "right");
    ok(await page.evaluate(() => B.store.get().placement && B.store.get().placement.level === "B2"), "test d'ingresso tutto giusto -> parte da B2");
    await page.evaluate(() => { B.store.setPlacement("A2", {}); B.ui.refresh(); });
  } else {
    console.log("  (test d'ingresso non ancora presente nei contenuti)");
    await page.evaluate(() => { B.store.setPlacement("A2", {}); B.ui.refresh(); });
  }
  ok(await page.evaluate(() => B.store.get().placement.level === "A2"), "livello di partenza A2");

  const units = await page.evaluate(() => B.repo.units().map((u) => u.id));
  const firstUnit = units[0];
  await page.locator(".unit-card").first().click();
  await shot("04-unit");
  await noEmoji("pagina unità");
  await page.evaluate(() => B.ui.pop());

  // gioca tutte le lezioni della prima unità (o di tutte con FULL=1)
  const seen = {};
  const toPlay = FULL ? units : [firstUnit];
  let emojiInSessions = null;
  for (const uid of toPlay) {
    const lessons = await page.evaluate((u) => B.repo.lessons(u).map((l) => l.id), uid);
    for (const lid of lessons) {
      const mode = lid.endsWith("-test") ? "right" : "mixed";
      const e = await play(page, (id) => B.session.start(B.engine.lessonSession(id)), mode, seen, lid);
      emojiInSessions = emojiInSessions || e;
    }
  }
  ok(true, "lezioni giocate: " + toPlay.length + " unità");
  ok(!emojiInSessions, "nessuna emoji (fuori dalle immagini dei vocaboli) durante le sessioni" + (emojiInSessions ? " (" + emojiInSessions + ")" : ""));
  console.log("  tipi di step visti: " + JSON.stringify(seen));
  ["note", "learn", "mc", "gap", "type", "transform", "wordform", "fix", "order", "match", "dialog", "read", "listen", "cloze", "dictation", "speak", "speakTask", "write"]
    .forEach((t) => ok(seen[t] > 0, "step «" + t + "» giocato"));
  ok(await page.evaluate((u) => B.repo.lessons(u).every((l) => B.store.lessonDone(l.id)), firstUnit), "tutte le lezioni della prima unità registrate");
  ok(await page.evaluate((u) => B.path.unitPassed(B.repo.unit(u)), firstUnit), "test dell'unità superato con risposte giuste");
  ok(await page.evaluate(() => Object.keys(B.store.get().words).length > 0), "le parole entrano nella ripetizione spaziata");
  ok(await page.evaluate(() => B.store.openMistakes().length > 0), "gli esercizi sbagliati finiscono tra gli errori da rifare");

  // test bocciato: non sblocca
  if (units.length > 1 && !FULL) {
    const u2 = units[1];
    await play(page, (id) => B.session.start(B.engine.lessonSession(id + "-test")), "wrong", null, u2);
    ok(!(await page.evaluate((u) => B.path.unitPassed(B.repo.unit(u)), u2)), "test sbagliato: unità non superata");
    ok(!(await page.evaluate((u) => B.path.unitUnlocked(B.repo.units()[B.repo.unit(u).index + 1] || B.repo.unit(u)), u2)) || units.length === 2, "unità successiva ancora bloccata");
  }

  // ---------------------------------------------------------------- sessione: controlli specifici
  console.log("Sessioni");
  await page.evaluate((u) => B.session.start(B.engine.lessonSession(u + "-grammar")), firstUnit);
  await page.waitForSelector(".note-step");
  await shot("05-note");
  await page.evaluate(() => B.session._state().close());
  // un esercizio sbagliato in lezione torna in coda e mostra la spiegazione
  await page.evaluate(() => B.session.start({ mode: "practice", title: "t", steps: [{ t: "gap", s: "She ___ here.", opts: ["works", "work"], a: 0, why: "Terza persona: -s." }], xpPer: 1, retry: true }));
  await page.locator(".opt", { hasText: /^work$/ }).click();
  await page.locator(".s-foot .btn:not(.back)").click();
  ok(/Terza persona/.test(await page.locator(".fb").innerText()), "correzione con spiegazione in italiano");
  await shot("06-feedback-wrong");
  await page.locator(".s-foot .btn:not(.back)").click();
  ok(await page.evaluate(() => B.session._state().step._retry === true), "l'esercizio sbagliato torna in coda una volta");
  await page.evaluate(() => B.session._state().close());

  // ---------------------------------------------------------------- indietro, suggerimento, velocità
  console.log("Indietro, suggerimento, velocità");
  ok(await page.evaluate(() => B.store.settings().roast === false), "gli insulti sono spenti di default");
  const FOOT = ".s-foot .btn:not(.back)";
  // INDIETRO: torna al passo precedente e annulla il punteggio di quello a cui si era risposto
  await page.evaluate(() => B.session.start({ mode: "practice", title: "t", xpPer: 1, retry: true, steps: [
    { t: "note", title: "Teoria", body: "Testo della nota." },
    { t: "gap", s: "I ___ tea.", opts: ["like", "likes"], a: 0, why: "Con I niente -s." },
    { t: "gap", s: "She ___ coffee.", opts: ["likes", "like"], a: 0 },
    { t: "gap", s: "We ___ milk.", opts: ["want", "wants"], a: 0 }] }));
  ok(await page.locator(".s-actions .btn.back").isHidden(), "INDIETRO non c'è al primo passo");
  await page.locator(FOOT).click();                                              // continua dalla nota
  ok(await page.locator(".s-actions .btn.back").isVisible(), "dal secondo passo compare INDIETRO");
  await shot("15-back-button");
  await page.locator(".opt", { hasText: /^like$/ }).click(); await page.locator(FOOT).click();      // giusta
  await page.locator(FOOT).click();                                              // continua
  await page.locator(".opt", { hasText: /^like$/ }).click(); await page.locator(FOOT).click();      // sbagliata (she like)
  ok(await page.evaluate(() => { const S = B.session._state(); return S.right === 1 && S.items === 2 && S.wrongSteps === 1; }), "prima di tornare indietro: 1 giusta su 2");
  await page.locator(".s-actions .btn.back").click();                            // dalla correzione: annulla la risposta e torna al passo prima
  ok(await page.evaluate(() => { const S = B.session._state(); return S.step.s === "I ___ tea." && S.phase === "question" && S.right === 0 && S.items === 0 && S.wrongSteps === 0 && S.queue.every((q) => !q._retry); }),
    "INDIETRO dalla correzione: torna al passo precedente, punteggio e ripetizione in coda annullati");
  await page.locator(".opt", { hasText: /^likes$/ }).click(); await page.locator(FOOT).click();      // ora sbagliata
  await page.locator(".s-actions .btn.back").click();                            // torna alla nota
  ok(await page.locator(".note-step").count() === 1, "si può tornare a rileggere la teoria");
  await page.evaluate(() => B.session._state().close());

  // gap con due spazi: un'opzione = una parte per spazio ("an / an"), ognuna nel suo spazio; la voce legge la frase completa
  await page.evaluate(() => {
    window.__spoken = []; const orig = B.speech.speak; B.speech.speak = function (t) { window.__spoken.push(String(t)); };
    window.__origSpeak = orig;
    B.session.start({ mode: "practice", title: "t", xpPer: 1, retry: false, steps: [
      { t: "gap", s: "I had ___ egg and ___ apple for breakfast.", opts: ["an / a", "a / an", "an / an"], a: 2, it: "A colazione ho mangiato un uovo e una mela.", why: "Egg e apple iniziano con un suono vocalico: an." }] });
  });
  await page.locator(".opt", { hasText: /^a \/ an$/ }).click();
  const filled = await page.locator(".q-text.sentence .blank").allInnerTexts();
  ok(filled.length === 2 && filled[0].trim() === "a" && filled[1].trim() === "an", "gap con due spazi: ogni parte nel suo spazio (" + JSON.stringify(filled.map((x) => x.trim())) + ")");
  await page.locator(".opt", { hasText: /^an \/ an$/ }).click();
  ok((await page.locator(".q-text.sentence .blank").allInnerTexts()).every((x) => x.trim() === "an"), "scegliendo \"an / an\" entrambi gli spazi diventano «an»");
  await page.locator(".s-foot .btn:not(.back)").click();
  await page.waitForTimeout(500);
  const said = await page.evaluate(() => window.__spoken.slice());
  ok(said.some((t) => t === "I had an egg and an apple for breakfast.") && said.every((t) => !/_/.test(t)), "la voce legge la frase completa, senza «underscore» (" + JSON.stringify(said) + ")");
  await page.evaluate(() => { B.speech.speak = window.__origSpeak; B.session._state().close(); });

  // il suggerimento: nelle lezioni c'è, nei test e negli esami no
  await page.evaluate((u) => B.session.start(B.engine.lessonSession(u + "-reading")), firstUnit);
  ok(await page.locator(".hint-btn").count() === 1, "nelle lezioni c'è il tasto suggerimento");
  await page.locator(".hint-btn").click();
  await page.waitForSelector(".hint");
  ok(await page.locator(".hint .note-card").count() > 0 && /Present simple/i.test(await page.locator(".hint").innerText()), "scheda Grammatica: la teoria dell'unità con tabelle ed esempi");
  await page.waitForTimeout(400); await shot("12-hint-grammar");
  await page.locator(".hint .seg-b", { hasText: "Parole" }).click();
  ok(await page.locator(".hint-word").count() >= 12 && /colleague/.test(await page.locator(".hint").innerText()), "scheda Parole: lessico con traduzione ed esempio d'uso");
  await page.waitForTimeout(200); await shot("13-hint-words");
  await page.locator(".hint .seg-b", { hasText: "Frasi utili" }).click();
  ok(await page.locator(".hint .note-card").count() > 0, "scheda Frasi utili: frasi della situazione reale");
  await page.evaluate(() => B.ui.closeModal(true));
  ok(await page.evaluate(() => B.session.isOpen()), "chiudendo il suggerimento si torna all'esercizio");
  await page.evaluate(() => B.session._state().close());
  await page.evaluate((u) => B.session.start(B.engine.lessonSession(u + "-test")), firstUnit);
  ok(await page.locator(".hint-btn").count() === 0, "nei test il suggerimento non c'è");
  await page.evaluate(() => B.session._state().close());

  // rivedi il testo: solo nelle letture, e si torna alla domanda
  await page.evaluate(() => B.session.start({ mode: "practice", title: "t", xpPer: 1, steps: [
    { t: "read", title: "Letto", text: "Anna has a red bag.", qs: [{ q: "What colour is the bag?", opts: ["red", "blue"], a: 0 }] },
    { t: "gap", s: "She ___ here.", opts: ["works", "work"], a: 0 }] }));
  ok(await page.locator(".text-btn").isVisible(), "nelle letture c'è il tasto per rivedere il testo");
  await page.locator(".qbox .opt, .qbox button").first().click().catch(() => {});
  await page.locator(".text-btn").click();
  await page.waitForSelector(".passage");
  ok(/red bag/.test(await page.locator("#modal .passage").innerText()), "il pannello mostra il testo della lettura");
  await page.evaluate(() => B.ui.closeModal(true));
  ok(await page.evaluate(() => B.session.isOpen() && B.session._state().phase === "question" && B.session._state().step.t === "read"), "chiuso il testo si resta sulla stessa domanda");
  await page.evaluate(() => B.session._state().close());
  await page.evaluate(() => B.session.start({ mode: "practice", title: "t", xpPer: 1, steps: [{ t: "gap", s: "She ___ here.", opts: ["works", "work"], a: 0 }] }));
  ok(!(await page.locator(".text-btn").isVisible()), "negli altri esercizi il tasto del testo non c'è");
  await page.evaluate(() => B.session._state().close());

  // posta: premio con messaggio, monete e carta; si elimina dal server solo una volta riscattato
  console.log("Posta");
  server.mail = [{ id: "m1", title: "Regalo", message: "Ciao \u{1F389}\nBuon studio", coins: 50, animal: "cat", at: "2026-01-01" }];
  const rw0 = await page.evaluate(() => JSON.stringify(B.store.get().rewards));
  const bal0 = await page.evaluate(() => B.missions.balance());
  await page.evaluate(() => B.cloud.checkMail());
  ok(await page.evaluate(() => B.cloud.mail().length === 1), "la posta arriva dal server");
  await page.evaluate(() => { B.ui.goTab("home"); B.ui.refresh(); });
  await page.locator(".mail-card-btn").click();
  await page.waitForSelector(".mail-row");
  ok(/Ciao \u{1F389}/u.test(await page.locator(".mail-msg").innerText()), "il messaggio supporta le emoji");
  await page.locator(".mail-row .btn.primary").click();
  await page.waitForSelector("#modal.open");
  await page.evaluate(() => B.ui.closeModal(true));
  ok(await page.evaluate((b) => B.missions.balance() >= b + 50 && B.album.owned().cat && B.album.owned().cat.n >= 1, bal0), "riscattato: +50 gettoni e la carta nella collezione");
  await page.waitForTimeout(300);
  ok(server.mail.length === 0, "dopo il riscatto il premio è eliminato dal server");
  const bal1 = await page.evaluate(() => B.missions.balance());
  server.mail = [{ id: "m1", title: "Regalo", message: "", coins: 50, animal: "cat", at: "2026-01-01" }];   // cancellazione fallita: stessa riga ancora lì
  await page.evaluate(() => B.cloud.checkMail());
  await page.waitForTimeout(300);
  ok(await page.evaluate((b) => B.cloud.mail().length === 0 && B.missions.balance() === b, bal1) && server.mail.length === 0, "un premio già riscattato non si dà due volte e viene ripulito dal server");
  await page.evaluate((r) => { const rw = B.store.get().rewards, o = JSON.parse(r); rw.claimed = o.claimed; rw.animals = o.animals; B.ui.pop(); }, rw0);   // le prove successive (scatole, album) partono da zero

  // protettori della serie
  const sh = await page.evaluate(() => {
    const S = B.store, st = S.get(), keep = JSON.stringify({ streak: st.streak, lastDay: st.lastDay, bestStreak: st.bestStreak, shields: st.shields });
    const out = {};
    st.shields = { earned: 2, used: 0 }; st.streak = 7; st.lastDay = B.daysAgo(2);
    out.alive = S.streak();                                   // un giorno saltato e 2 protettori: serie viva
    S.addXp(1, 1); out.kept = S.streak(); out.left = S.shields();
    st.shields = { earned: 1, used: 0 }; st.streak = 7; st.lastDay = B.daysAgo(3);
    out.dead = S.streak(); S.addXp(1, 1); out.reset = S.streak();   // due giorni saltati, un solo protettore: si riparte
    st.shields = { earned: 0, used: 0 }; st.streak = 2; st.lastDay = B.daysAgo(1);
    S.addXp(1, 1); out.g3 = S.shields();
    st.lastDay = B.daysAgo(1); st.streak = 5; S.addXp(1, 1); out.g6 = S.shields();
    delete st.shields; st.streak = 7; st.lastDay = B.daysAgo(1); S.absorb(null, st.rev); out.mig = S.shields();
    const k = JSON.parse(keep); st.streak = k.streak; st.lastDay = k.lastDay; st.bestStreak = k.bestStreak; st.shields = k.shields || { earned: 0, used: 0 };
    return out;
  });
  ok(sh.alive === 7 && sh.kept === 8 && sh.left === 1, "un giorno saltato: il protettore salva la serie (7 -> 8) e ne resta 1");
  ok(sh.dead === 0 && sh.reset === 1, "due giorni saltati con un solo protettore: la serie riparte da 1");
  ok(sh.g3 === 1 && sh.g6 === 2, "un protettore a 3 giorni di serie e il secondo a 6");
  ok(sh.mig === 2, "chi ha già una serie di 7 giorni parte con due protettori");

  // velocità: foglio con due slider; la tartaruga e la voce normale sono indipendenti
  await page.evaluate(() => B.session.start({ mode: "practice", title: "t", xpPer: 1, steps: [{ t: "speak", en: "Nice to meet you." }] }));
  await page.locator(".audio-row .speaker.tiny").click();
  await page.waitForSelector(".speed");
  ok(await page.locator(".speed input[type=range]").count() === 3, "tre regolatori: voce normale, velocità della tartaruga, pausa tra le parole");
  await page.waitForTimeout(400); await shot("14-speed");
  await page.locator(".speed input[type=range]").nth(1).evaluate((el) => { el.value = "0.3"; el.dispatchEvent(new Event("input")); el.dispatchEvent(new Event("change")); });
  ok(await page.evaluate(() => Math.abs(B.store.settings().slowRate - 0.3) < 0.001 && Math.abs(B.store.settings().rate - 0.95) < 0.001), "la velocità lenta si regola da sola (0.3) senza toccare la normale");
  await page.evaluate(() => B.ui.closeModal(true));
  await page.evaluate(() => B.session._state().close());
  await page.evaluate(() => B.store.setSetting("slowRate", 0.55));

  // ---------------------------------------------------------------- ripasso e abilità
  console.log("Ripasso");
  await page.evaluate(() => B.ui.goTab("practice"));
  await shot("07-review");
  await noEmoji("ripasso");
  await play(page, () => B.session.start(B.engine.reviewSession(true)), "right");
  ok(true, "ripasso giocato");
  for (const sk of ["grammar", "vocab", "reading", "listening", "speaking", "writing"]) {
    const has = await page.evaluate((k) => !!B.engine.skillSession(k), sk);
    ok(has, "allenamento disponibile: " + sk);
    if (has) await play(page, (k) => B.session.start(B.engine.skillSession(k)), "mixed", null, sk);
  }

  // ---------------------------------------------------------------- esami
  const levels = await page.evaluate(() => B.repo.LEVELS.filter((l) => !!B.repo.exam(l)));
  for (const lv of levels) {
    await page.evaluate(() => B.store.setSetting("unlockAll", true));
    await play(page, (l) => B.session.start(B.engine.examSession(l)), "right", seen, lv);
    ok(await page.evaluate((l) => B.path.examPassed(l), lv), "simulazione " + lv + " superata con risposte giuste");
    await page.evaluate(() => B.store.setSetting("unlockAll", false));
  }

  // ---------------------------------------------------------------- risorse e profilo
  console.log("Risorse e profilo");
  await page.evaluate(() => B.ui.goTab("resources"));
  await shot("08-resources");
  await noEmoji("risorse");
  const resCards = await page.locator(".screen .row-card").count();
  for (let i = 0; i < resCards; i++) {
    await page.locator(".screen .row-card").nth(i).click();
    await noEmoji("risorsa " + i);
    if (i === 0) await shot("09-grammar-sheets");
    await page.evaluate(() => B.ui.pop());
  }
  await page.evaluate(() => B.ui.goTab("profile"));
  await shot("10-profile");
  await noEmoji("profilo");
  await page.evaluate(() => { B.store.setSetting("theme", "dark"); B.ui.applyTheme(); B.ui.goTab("home"); });
  await shot("11-home-dark");
  await page.evaluate(() => { B.store.setSetting("theme", "auto"); B.ui.applyTheme(); });

  // ---------------------------------------------------------------- nuove risorse
  console.log("Nuove risorse");
  await page.evaluate(() => B.ui.goTab("resources"));
  ok(await page.locator(".screen .row-card").count() <= 20, "scheda Risorse: gli elenchi dello stesso tipo sono raggruppati (" + (await page.locator(".screen .row-card").count()) + " righe)");
  const kindsInfo = await page.evaluate(() => { const by = {}; B.repo.resources().forEach((r) => { (by[r.kind] = by[r.kind] || []).push(r.id); }); return by; });
  for (const kind of ["words", "collocations", "mistakes", "sayit", "phrases"]) {
    const ids = kindsInfo[kind];
    if (!ids) { console.log("  (nessuna risorsa di tipo " + kind + " ancora presente)"); continue; }
    await page.evaluate((id) => { B.ui.goTab("resources"); B.resources.open(id); }, ids[0]);
    await page.waitForSelector(".res-body");
    await noEmoji("risorsa " + kind);
    ok(await page.locator(".res-body .card").count() > 5, kind + ": elenco con le voci (" + (await page.locator(".res-body .card").count()) + ")");
    if (kind === "words") await shot("21-words-list");
    await page.locator(".btn.blue", { hasText: "Quiz veloce" }).click();
    await page.waitForSelector(".session");
    let guard = 0; while ((await solveStep(page, "right")) !== "closed") { if (++guard > 60) throw new Error("quiz infinito " + kind); }
    ok(true, kind + ": quiz veloce giocato fino in fondo");
  }
  // ogni lista di parole: nessuna parola ripetuta nelle unità (lo controlla il validatore) e ogni foto/emoji mostrata
  if (kindsInfo.words) {
    const wl = await page.evaluate(() => B.repo.resources().filter((r) => r.kind === "words").map((r) => r.items.length));
    ok(wl.length >= 20 && wl.every((n) => n >= 15), "parole per tema: " + wl.length + " liste, " + wl.reduce((a, b) => a + b, 0) + " parole");
  }
  // "Descrivi la foto": una foto (A2/B1) e due foto da confrontare (B2), con le foto visibili nella sessione
  const photoIds = kindsInfo.photos || [];
  for (const id of photoIds) {
    const info = await page.evaluate((i) => { const r = B.repo.resource(i); return { two: !!(r.items[0].photos), n: r.items.length }; }, id);
    await page.evaluate((i) => { B.ui.goTab("resources"); B.resources.open(i); }, id);
    await page.waitForSelector(".card.photo-task");
    ok(await page.locator(".card.photo-task").count() === info.n, "Descrivi la foto: " + info.n + " consegne con anteprima (" + id + ")");
    await page.locator(".card.photo-task").first().click();
    await page.waitForSelector(".session .photos");
    await page.waitForFunction(() => Array.from(document.querySelectorAll(".session .photos img.photo")).every((i) => i.complete && i.naturalWidth > 0), null, { timeout: 8000 });
    ok(await page.locator(".session .photos img.photo").count() === (info.two ? 2 : 1) && (!info.two || (await page.locator(".session .photos .tag").allInnerTexts()).join("") === "AB"), "consegna con " + (info.two ? "due foto A/B" : "una foto") + " caricata");
    if (id === photoIds[photoIds.length - 1] || photoIds.indexOf(id) === 0) await shot("22-photo-task-" + id);
    let g2 = 0; while ((await solveStep(page, "right")) !== "closed") { if (++g2 > 20) throw new Error("sessione foto infinita"); }
  }
  // schemi di grammatica: visibili nelle note e nelle schede
  await page.evaluate(() => { const ss = B.engine.lessonSession("a2-01-grammar"); ss.steps = ss.steps.filter((x) => x.svg); B.session.start(ss); });
  ok(await page.locator(".note-step .note-svg").count() === 1, "schema di grammatica nella nota (linea del tempo)");
  await page.waitForFunction(() => { const i = document.querySelector(".note-step .note-svg"); return i && i.complete && i.naturalWidth > 0; });
  await shot("23-grammar-diagram");
  await page.evaluate(() => B.session._state().close());
  // lettura con foto di apertura
  await page.evaluate(() => B.session.start(B.engine.lessonSession("a2-02-reading")));
  await page.waitForSelector(".reading .photos img.photo");
  await page.waitForFunction(() => { const i = document.querySelector(".reading .photos img.photo"); return i && i.complete && i.naturalWidth > 0; });
  ok(true, "testo di lettura con la foto di apertura");
  await shot("24-reading-photo");
  await page.evaluate(() => B.session._state().close());

  // flashcard: mazzi a rotazione senza ripetizioni consecutive, tipi di parola mescolati, sinonimi sul retro
  console.log("Flashcard");
  await page.evaluate(() => B.store.setSetting("unlockAll", true));   // con una sola unità aperta non ci sono 40 carte diverse
  await page.evaluate(() => B.ui.goTab("resources"));
  await page.locator(".screen .row-card", { hasText: "Flashcard" }).first().click();
  const playDeck = async (shotName) => {
    const seen = [], pos = [];
    let syn = 0;
    await page.waitForSelector(".fcard");
    for (let g = 0; g < 40; g++) {
      if (await page.locator(".end").count()) break;
      await page.locator(".fcard").click();
      seen.push((await page.locator(".fcard .fc-main").innerText()).trim().toLowerCase());
      if (await page.locator(".fcard .fc-syn").count()) syn++;
      if (shotName && seen.length === 1) await shot(shotName);
      await page.locator(".btn.primary", { hasText: "LA SAPEVO" }).click();
    }
    return { seen, syn };
  };
  const deck1 = await playDeck("25-flashcard-back");
  ok(deck1.seen.length === 20 && new Set(deck1.seen).size === 20, "flashcard: mazzo di 20 carte diverse (" + deck1.seen.length + ")");
  await page.locator(".btn.ghost", { hasText: "UN ALTRO MAZZO" }).click();
  const deck2 = await playDeck();
  ok(deck2.seen.length === 20 && deck2.seen.filter((x) => deck1.seen.includes(x)).length === 0, "flashcard: il mazzo successivo non ripete nessuna carta del precedente");
  const kinds = await page.evaluate((ws) => { const all = B.repo.allWords().concat(B.repo.resources().filter((r) => r.kind === "words").flatMap((r) => r.items)); return new Set(ws.map((w) => (all.find((x) => x.en.toLowerCase() === w) || {}).pos)).size; }, deck1.seen.concat(deck2.seen));
  ok(kinds >= 3, "flashcard: carte di più tipi di parola (nomi, verbi, aggettivi...) mescolate (" + kinds + " tipi)");
  ok(deck1.syn + deck2.syn > 0, "flashcard: sul retro compaiono i sinonimi (" + (deck1.syn + deck2.syn) + " carte su 40)");
  await page.locator(".btn.primary", { hasText: "FINITO" }).click();
  await page.evaluate(() => B.store.setSetting("unlockAll", false));
  await page.evaluate(() => B.ui.goTab("resources"));

  // segnalazione di un errore: pulsante nelle lezioni, non nei test; in coda se il server non risponde
  // missioni, gettoni, scatole e album
  console.log("Missioni e creature");
  const mi = await page.evaluate(() => {
    const M = B.missions, S = B.store, out = {};
    const a1 = M.list("d").map((m) => m.key + m.target).join(), a2 = M.list("d").map((m) => m.key + m.target).join();
    out.same = a1 === a2;
    const d1 = M.list("d", Date.now()), d2 = M.list("d", Date.now() + 86400000 * 3);
    out.otherDay = d1[0].key !== d2[0].key;
    out.counts = [M.list("d").length, M.list("w").length, M.list("m").length];
    // il progresso viene dai contatori del giorno
    const skill = M.list("d")[1].metric.slice(6);
    for (let i = 0; i < 30; i++) S.recordSkill(skill, 1, 1);
    const day = S.get().days[B.dayKey()];
    out.counters = day.a >= 30 && day.k[skill] >= 30;
    const done = M.list("d").filter((m) => m.done && !m.bonus);
    out.doneSome = done.length >= 1;
    out.pending = M.pending().length >= 1;
    const before = M.balance(), m0 = done[0];
    out.claim1 = M.claim(m0); out.claim2 = M.claim(M.list("d").filter((m) => m.key === m0.key)[0]);
    out.coins = M.balance() - before === m0.reward;
    // scatola deterministica e garanzie
    out.det = B.album.pickAt(7).id === B.album.pickAt(7).id;
    // garanzia: in 400 tiri mai più di 4 senza non comune, 11 senza raro, 24 senza epico, 59 senza leggendario, 149 senza mitico
    out.pity5 = (() => { const lim = [[1, 4], [2, 11], [3, 24], [4, 59], [5, 149]], run = [0, 0, 0, 0, 0]; let okp = true;
      for (let i = 0; i < 400; i++) { const r = B.album.pickAt(i).r; lim.forEach((l, q) => { run[q] = r >= l[0] ? 0 : run[q] + 1; if (run[q] > l[1]) okp = false; }); }
      return okp; })();
    out.all = B.album.list.length >= 70 && [0, 1, 2, 3, 4, 5].every((r) => B.album.list.some((a) => a.r === r));
    // unione tra due telefoni
    const A = JSON.parse(JSON.stringify(S.snapshot())), Bb = JSON.parse(JSON.stringify(S.snapshot()));
    A.rewards = { claimed: { x: { t: 5, c: 5 } }, boxes: 2, animals: { cat: { n: 1, at: 9 } }, gift: 50 };
    Bb.rewards = { claimed: { x: { t: 3, c: 5 }, y: { t: 7, c: 8 } }, boxes: 1, animals: { cat: { n: 3, at: 4 }, dog: { n: 1, at: 8 } }, gift: 0 };
    A.days["2030-01-01"] = { xp: 1, s: 10, a: 5, k: { vocab: 2 } }; Bb.days["2030-01-01"] = { xp: 3, s: 5, w: 4, k: { vocab: 7, reading: 1 } };
    const mg = S.merge(A, Bb), d = mg.days["2030-01-01"];
    out.merge = mg.rewards.boxes === 2 && mg.rewards.claimed.x.t === 3 && !!mg.rewards.claimed.y && mg.rewards.animals.cat.n === 3 && !!mg.rewards.animals.dog && mg.rewards.gift === 50
      && d.xp === 3 && d.s === 10 && d.a === 5 && d.w === 4 && d.k.vocab === 7 && d.k.reading === 1;
    // le parole che non contano: liste per tema e unità non sbloccate
    const seen0 = S.seenCount();
    S.get().words["rw:test"] = { b: 5, due: "2000-01-01", ok: 1, ko: 0 };
    S.get().words["b2-10-w01"] = { b: 5, due: "2000-01-01", ok: 1, ko: 0 };
    out.countable = !S.countable("rw:test") && !S.countable("b2-10-w01") && S.countable("a2-01-w01");
    out.seenIgnores = S.seenCount() === seen0;
    delete S.get().words["rw:test"]; delete S.get().words["b2-10-w01"];
    return out;
  });
  ok(mi.same && mi.otherDay, "missioni: uguali a parità di giorno (stesso seme), diverse in un altro giorno");
  ok(mi.counts.join() === "4,4,4", "missioni: 3 più il premio per aver finito tutte, per giorno, settimana e mese (" + mi.counts + ")");
  ok(mi.counters && mi.doneSome && mi.pending, "missioni: il progresso viene dai contatori del giorno e quelle finite risultano da riscattare");
  ok(mi.claim1 === true && mi.claim2 === false && mi.coins, "missioni: il premio si riscatta una volta sola e aggiunge i gettoni");
  ok(mi.det && mi.pity5 && mi.all, "scatole: stessa scatola = stessa creatura; garanzie di rarità ogni 5/12/25/60/150; tutte le 6 rarità presenti");
  ok(mi.merge, "unione tra dispositivi: riscatti, scatole, creature e contatori dei giorni (massimo per campo)");
  ok(mi.countable && mi.seenIgnores, "parole viste/consolidate: le liste per tema e le unità non sbloccate non contano");
  const th = await page.evaluate(() => {
    const S = B.store, P = B.path, out = {};
    out.closed = !P.themeOpen("A2") && !S.countable("rw:armchair");
    S.setSetting("unlockAll", true);
    out.open = P.themeOpen("A2") && S.countable("rw:armchair");
    out.noReview = !S.dueWords().some((w) => w.id.indexOf("rw:") === 0);
    S.setSetting("unlockAll", false);
    return out;
  });
  ok(th.closed && th.open && th.noReview, "parole per tema: chiuse finché non hai superato 5 unità del livello, poi contano e vanno nelle flashcard (mai nel ripasso)");
  await page.evaluate(() => { B.store.takeGift(); B.ui.goTab("home"); });
  await page.waitForSelector(".mission-card");
  await page.locator(".mission-card").click();
  await page.waitForSelector(".coins");
  ok(await page.locator(".mission").count() === 4, "pagina Missioni: tre missioni più il premio finale");
  await page.locator(".seg-b", { hasText: "Settimana" }).click();
  ok(await page.locator(".mission").count() === 4, "pagina Missioni: scheda Settimana");
  await shot("26-missioni");
  const bx0 = await page.evaluate(() => ({ boxes: B.store.get().rewards.boxes, bal: B.missions.balance() }));
  await page.locator(".coins .btn.primary").click();
  await page.waitForSelector(".reveal.done .ccard", { timeout: 8000 });
  const bx1 = await page.evaluate(() => ({ boxes: B.store.get().rewards.boxes, bal: B.missions.balance(), n: B.album.count() }));
  ok(bx1.boxes === bx0.boxes + 1 && bx1.n === 1 && bx1.bal === bx0.bal - 30, "aprire una scatola: costa 30 gettoni e aggiunge una creatura all'album");
  await shot("27-scatola");
  await page.locator(".modal .btn.primary", { hasText: "OK" }).click();
  await page.evaluate(() => B.album.page());
  await page.waitForSelector(".album-grid");
  ok(await page.locator(".album-grid .mini").count() === await page.evaluate(() => B.album.list.length) && await page.locator(".album-grid .mini:not(.locked)").count() === 1, "album: una sagoma per creatura, una sola già trovata");
  await shot("28-album");
  await page.evaluate(() => { B.ui.goTab("home"); });
  // carte per rarità (immagini ed effetti): controllo visivo
  await page.evaluate(() => { const g = document.createElement("div"); g.id = "gallery"; g.style.cssText = "position:fixed;inset:0;z-index:200;background:var(--bg);overflow:auto;padding:12px;display:grid;grid-template-columns:1fr 1fr;gap:10px"; [0, 1, 2, 3, 4, 5].forEach((r) => g.appendChild(B.album.card(B.album.list.filter((a) => a.r === r)[0], { big: true }))); document.body.appendChild(g); });
  const imgsOk = await page.waitForFunction(() => [...document.querySelectorAll("#gallery img")].every((i) => i.complete && i.naturalWidth > 0), null, { timeout: 6000 }).then(() => true, () => false);
  await page.waitForTimeout(700);
  await shot("29-rarita");
  ok(imgsOk, "carte: tutte le illustrazioni si caricano");
  await page.evaluate(() => document.getElementById("gallery").remove());

  console.log("Segnalazioni");
  await page.evaluate(() => B.session.start(B.engine.lessonSession("a2-01-vocab")));
  await page.waitForSelector(".session .report-btn");
  await page.locator(".session .report-btn").click();
  await page.waitForSelector(".modal.open textarea");
  await page.locator(".modal textarea").fill("La traduzione non mi convince");
  await page.locator(".modal .btn.primary", { hasText: "INVIA" }).click();
  await page.waitForFunction(() => document.querySelector(".toast"));
  ok(await page.evaluate(() => { const r = document.querySelector(".toast").getBoundingClientRect(); return Math.abs((r.left + r.right) / 2 - innerWidth / 2) < 2; }), "il messaggio entra già al centro (non da destra)");
  const rep = server.reports || [];
  ok(rep.length === 1 && rep[0].p_ref === "a2-01-vocab" && rep[0].p_note === "La traduzione non mi convince" && rep[0].p_step.length > 2, "segnalazione inviata con lezione, esercizio e nota");
  server.failReports = true;
  await page.locator(".session .report-btn").click();
  await page.waitForSelector(".modal.open textarea");
  await page.locator(".modal .btn.primary", { hasText: "INVIA" }).click();
  await page.waitForFunction(() => /salvata/.test((document.querySelector(".toast") || {}).textContent || ""), null, { timeout: 8000 });
  ok(await page.evaluate(() => B.cloud.pendingReports()) === 1 && (server.reports || []).length === 1, "server giù: la segnalazione resta in coda");
  server.failReports = false;
  await page.evaluate(() => B.cloud.wake());
  await page.waitForFunction(() => B.cloud.pendingReports() === 0, null, { timeout: 8000 });
  ok((server.reports || []).length === 2, "tornata la rete la segnalazione in coda parte da sola");
  await page.evaluate(() => B.session._state().close());
  await page.evaluate(() => B.session.start(B.engine.lessonSession("a2-01-test")));
  await page.waitForSelector(".session");
  ok(await page.locator(".session .report-btn").count() === 0, "nei test il pulsante di segnalazione non c'è");
  await page.evaluate(() => B.session._state().close());

  // ---------------------------------------------------------------- foto
  console.log("Foto");
  const loaded = (sel) => page.waitForFunction((q) => { const i = document.querySelector(q); return i && i.complete && i.naturalWidth > 0; }, sel, { timeout: 8000 });
  await page.evaluate(() => { const d = document.createElement("div"); d.id = "photo-test"; document.body.appendChild(d); d.appendChild(B.photo("market", "t-local")); d.appendChild(B.photo("remote-only", "t-remote")); d.appendChild(B.photo("nowhere", "t-missing")); });
  await loaded("#photo-test img.t-local");
  ok(await page.evaluate(() => document.querySelector("#photo-test img.t-local").getAttribute("src") === "img/p/market.webp"), "foto: si usa il file incluso nell'app");
  await loaded("#photo-test img.t-remote");
  ok(await page.evaluate(() => /raw\.githubusercontent\.com\/.*\/remote-only\.webp$/.test(document.querySelector("#photo-test img.t-remote").src)), "foto mancante nell'app: ripiego sul repository su GitHub");
  await page.waitForSelector("#photo-test .photo-ph.t-missing");
  ok(await page.evaluate(() => !document.querySelector("#photo-test img.t-missing") && /non disponibile/.test(document.querySelector("#photo-test .photo-ph").innerText)), "foto introvabile ovunque: segnaposto al posto dell'immagine rotta");
  await page.evaluate(() => { document.getElementById("photo-test").remove(); });
  // coppia A/B e foto singola
  await page.evaluate(() => { const d = document.createElement("div"); d.id = "photo-test"; document.body.appendChild(d); d.appendChild(B.photoBlock({ photos: ["market", "commuters"] })); d.appendChild(B.photoBlock({ photo: "passport" })); });
  ok(await page.evaluate(() => { const t = Array.from(document.querySelectorAll("#photo-test .photos.n2 .tag")).map((x) => x.textContent).join(""); return t === "AB" && document.querySelectorAll("#photo-test .photos.n1 .tag").length === 0; }), "due foto da confrontare con le etichette A e B; una sola foto senza etichette");
  await page.evaluate(() => { document.getElementById("photo-test").remove(); });
  // esercizio con foto (domanda con immagine) e parola con foto nella scheda delle parole
  await page.evaluate(() => B.session.start({ mode: "practice", title: "t", xpPer: 1, steps: [
    { t: "mc", q: "Che cos'è?", photo: "passport", opts: ["passport", "ticket", "wallet"], a: 0 },
    { t: "learn", words: [{ id: "x1", en: "passport", it: "passaporto", ipa: "ˈpɑːspɔːt", pos: "n", photo: "passport", ex: ["Show your passport.", "Mostra il passaporto."] }] }] }));
  await loaded(".q-pic img.photo");
  await shot("18-photo-question");
  await page.locator(".opt", { hasText: /^passport$/ }).click(); await page.locator(".s-foot .btn:not(.back)").click(); await page.locator(".s-foot .btn:not(.back)").click();
  await loaded(".word-pic img.photo");
  await shot("19-photo-word");
  await page.evaluate(() => B.session._state().close());
  // crediti nel Profilo
  await page.evaluate(() => B.ui.goTab("profile"));
  await page.locator(".set-row", { hasText: "Crediti delle foto" }).click();
  await page.waitForSelector(".card.credit");
  ok(await page.locator(".card.credit").count() >= 4 && /Wilfredor/.test(await page.locator(".screen").innerText()) && /CC0/.test(await page.locator(".screen").innerText()), "Profilo > Crediti delle foto: titolo, autore e licenza di ogni foto");
  await shot("20-credits");
  await page.evaluate(() => B.ui.pop());

  // ---------------------------------------------------------------- sincronizzazione
  console.log("Sincronizzazione");
  const before = server.calls.length;
  await page.evaluate(() => B.cloud.sync(true));
  ok(server.progress.u1 && server.progress.u1.state.xp === (await page.evaluate(() => B.store.get().xp)), "progressi salvati sul server");
  ok(!(await page.evaluate(() => B.store.get().dirty)), "dopo il salvataggio lo stato non è più «da salvare»");
  await page.evaluate(() => B.store.bump("sessions"));
  server.conflictOnce = true;
  const xpBefore = await page.evaluate(() => B.store.get().xp);
  await page.evaluate(() => B.cloud.sync(true));
  ok((await page.evaluate(() => B.store.get().xp)) === xpBefore + 1000 && (await page.evaluate(() => B.store.hasBadge("other_device"))), "conflitto tra dispositivi: stati uniti senza perdere nulla");
  ok(server.progress.u1.state.xp === xpBefore + 1000, "lo stato unito torna sul server");
  const r1 = server.calls.length;
  await page.evaluate(() => B.cloud.sync(false));
  await page.evaluate(() => B.cloud.sync(false));
  ok(server.calls.length === r1, "senza modifiche nessuna richiesta di salvataggio");
  await page.evaluate(() => B.store.bump("sessions"));
  await page.evaluate(() => B.cloud.sync(false));
  ok(server.calls.length === r1, "salvataggio limitato: al massimo uno ogni 3 minuti");
  await page.evaluate(() => B.cloud.checkContent(false));
  ok(server.calls.length === r1, "contenuti: niente richieste se controllati da meno di 24 ore");
  console.log("  richieste totali finora: " + server.calls.length + " (" + (server.calls.length - before) + " in questa fase)");

  // ---------------------------------------------------------------- delta dei contenuti
  console.log("Aggiornamento contenuti");
  server.touch(firstUnit + "-vocab", (r) => { r.data = Object.assign({}, r.data, { title: "Lessico (dal server)" }); });
  const revBefore = await page.evaluate(() => B.repo.rev());
  const n = await page.evaluate(() => B.cloud.checkContent(true));
  ok(n === 1, "scaricata solo la lezione cambiata (" + n + ")");
  ok((await page.evaluate((u) => B.repo.lesson(u + "-vocab").title, firstUnit)) === "Lessico (dal server)", "la lezione aggiornata è in uso");
  ok((await page.evaluate(() => B.repo.rev())) > revBefore, "il rev locale avanza");
  await page.reload();
  await page.waitForSelector(".tabbar");
  ok((await page.evaluate((u) => B.repo.lesson(u + "-vocab").title, firstUnit)) === "Lessico (dal server)", "dopo il riavvio i contenuti aggiornati restano (cache offline)");
  const lastTouched = server.content.find((r) => r.id === firstUnit + "-vocab");
  lastTouched.deleted = true; lastTouched.rev = server.maxRev() + 1;
  await page.evaluate(() => B.cloud.checkContent(true));
  ok(!(await page.evaluate((u) => !!B.repo.lesson(u + "-vocab"), firstUnit)), "una lezione segnata come eliminata sparisce");
  lastTouched.deleted = false; lastTouched.rev = server.maxRev() + 1;
  await page.evaluate(() => B.cloud.checkContent(true));
  const storage = await page.evaluate(() => { let n = 0; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); n += k.length + localStorage.getItem(k).length; } return { total: n, cache: B.repo._cacheSize() }; });
  ok(storage.total < 1000000, "localStorage ben sotto il limite della WebView (" + storage.total + " caratteri, cache contenuti " + storage.cache + ")");

  // ---------------------------------------------------------------- logout e nuovo dispositivo
  console.log("Logout e secondo dispositivo");
  await page.evaluate(() => B.cloud.signOut());
  await page.waitForSelector(".auth");
  ok(await page.evaluate(() => B.store.get().xp === 0 && !B.store.owner()), "dopo il logout i dati locali sono cancellati");
  const ctx2 = await browser.newContext({ viewport: { width: 390, height: 800 } });
  await ctx2.route(API + "/**", server.handle);
  const p2 = await ctx2.newPage();
  await p2.goto(PAGE);
  await p2.locator(".auth-form input").nth(0).fill("mario@example.com");
  await p2.locator(".auth-form input").nth(1).fill("Password123");
  await p2.locator(".auth-form .btn").click();
  await p2.waitForSelector(".tabbar");
  await p2.waitForFunction(() => B.store.get().xp > 0);
  ok(await p2.evaluate((u) => B.path.unitPassed(B.repo.unit(u)), firstUnit), "su un nuovo dispositivo si ritrovano i progressi");

  // ---------------------------------------------------------------- deep link (conferma email / recupero password)
  console.log("Link dall'email");
  await p2.evaluate(() => B.cloud.signOut());
  await p2.waitForSelector(".auth");
  const s = server.session(server.users.u1);
  await p2.evaluate((x) => window.__onAuthCallback("babbol://auth-callback#access_token=" + x.access_token + "&refresh_token=" + x.refresh_token + "&expires_in=3600&type=recovery"), s);
  await p2.waitForSelector(".tabbar");
  await p2.waitForSelector(".modal.open");
  ok(/nuova password/i.test(await p2.locator(".modal").innerText()), "link di recupero: accesso fatto e richiesta della nuova password");
  await p2.evaluate(() => B.ui.closeModal(false));
  await p2.evaluate(() => window.__onAuthCallback("babbol://auth-callback#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid"));
  await p2.waitForSelector(".modal.open");
  ok(/scaduto/.test(await p2.locator(".modal").innerText()), "link scaduto: messaggio chiaro");
  await ctx2.close();

  // ---------------------------------------------------------------- ponte Android simulato
  console.log("Ponte Android");
  const ctx3 = await browser.newContext({ viewport: { width: 390, height: 800 } });
  await ctx3.route(API + "/**", server.handle);
  await ctx3.route("https://api.github.com/**", ghHandler);
  ok(gh.calls === 0, "senza il guscio Android (browser) l'app non controlla gli aggiornamenti: nessuna richiesta a GitHub");
  await ctx3.addInitScript(() => {
    window.__bridge = [];
    window.AndroidBridge = {
      speak: (t, l, r) => window.__bridge.push(["speak", t, l]),
      speakQueued: (t, l, r) => window.__bridge.push(["speakQueued", t, l]),
      speakVoice: (t, l, r, p, id, q, g, v) => { window.__bridge.push(["speakVoice", t, l, p, id, q, g, v, r]); window.__lastId = id; if (id && !window.__hold) setTimeout(() => window.__onTtsDone(id), 5); },
      silence: (ms) => window.__bridge.push(["silence", ms]),
      stopSpeaking: () => window.__bridge.push(["stop"]),
      listen: (l) => { window.__bridge.push(["listen", l]); setTimeout(() => window.__onSpeech(JSON.stringify({ ok: true, results: [window.__say || ""] })), 10); },
      setStatusBar: (d) => window.__bridge.push(["bar", d]),
      getVersionName: () => "1.1.2",
      downloadUpdate: (u, sha) => window.__bridge.push(["downloadUpdate", u, sha]),
      cancelUpdate: () => window.__bridge.push(["cancelUpdate"]),
      openReleasePage: (u) => window.__bridge.push(["openReleasePage", u]),
      scheduleReminders: (j) => window.__bridge.push(["sched", j]),
      cancelReminders: () => window.__bridge.push(["unsched"]),
      notificationsAllowed: () => true,
      askNotificationPermission: () => window.__bridge.push(["askNotif"]),
      testReminder: (t, x, s) => window.__bridge.push(["test", t, x, s]),
      openAppSettings: () => window.__bridge.push(["appsettings"])
    };
  });
  const p3 = await ctx3.newPage();
  const err3 = [];
  p3.on("pageerror", (e) => err3.push(e.message));
  await p3.goto(PAGE);
  await p3.locator(".auth-form input").nth(0).fill("mario@example.com");
  await p3.locator(".auth-form input").nth(1).fill("Password123");
  await p3.locator(".auth-form .btn").click();
  await p3.waitForSelector(".tabbar");
  await p3.evaluate(() => B.speech.playLines([["Tom", "Hello there."], ["Sarah", "Hi, how are you?"], ["Tom", "Fine, thanks."]]));
  const calls = await p3.evaluate(() => window.__bridge.filter((c) => c[0] === "speakVoice"));
  ok(calls.length === 3 && calls[0][6] === "m" && calls[1][6] === "f" && calls[2][6] === "m", "dialoghi: voce maschile per Tom, femminile per Sarah");
  ok(calls[0][7] === calls[2][7] && calls[0][3] < 1 && calls[1][3] > 1, "stesso speaker = stessa voce; tono più grave per lui e più acuto per lei (se manca una voce del genere giusto)");
  ok(calls[2][4] && calls[2][5] === true, "l'ultima frase porta l'id per sapere quando l'audio finisce");
  await p3.evaluate(() => { window.__bridge.length = 0; B.speech.playLines([["Receptionist", "Good morning."], ["Mr Doyle", "Hello."], ["Woman", "Hi."], ["Man", "Hey."]]); });
  const g2 = await p3.evaluate(() => window.__bridge.filter((c) => c[0] === "speakVoice").map((c) => c[6]).join(""));
  ok(g2 === "fmfm", "ruolo sconosciuto (Receptionist) -> il genere che manca; Mr Doyle maschile, Woman femminile, Man maschile (" + g2 + ")");
  await p3.evaluate(() => { window.__bridge.length = 0; B.speech.playLines([["Anna", "Where is it?", "m"], ["Luca", "It is here.", "f"]]); });
  const g3 = await p3.evaluate(() => window.__bridge.filter((c) => c[0] === "speakVoice").map((c) => c[6]).join(""));
  ok(g3 === "mf", "il genere indicato nei contenuti ha la precedenza sul nome (" + g3 + ")");
  // lettore navigabile: una frase alla volta, pausa, avanti/indietro, velocità cambiata a metà ascolto
  const spoken = () => p3.evaluate(() => window.__bridge.filter((c) => c[0] === "speakVoice").map((c) => c[1] + "@" + c[8]));
  await p3.evaluate(() => {
    window.__hold = true; window.__bridge.length = 0;
    window.__tr = B.speech.track([["Tom", "Hello there. How are you?"], ["Sarah", "Fine, thanks. See Mr. Doyle at 9.30."]]);
    window.__tr.play();
  });
  ok(await p3.evaluate(() => window.__tr.n === 4), "lettore: il testo è diviso in 4 frasi (Mr. e 9.30 non spezzano)");
  ok((await spoken()).length === 1 && (await spoken())[0].startsWith("Hello there."), "lettore: parte dalla prima frase");
  await p3.evaluate(() => window.__onTtsDone(window.__lastId));
  ok((await p3.evaluate(() => window.__tr.i)) === 1 && (await spoken()).length === 2, "lettore: finita una frase passa alla successiva");
  await p3.evaluate(() => { window.__bridge.length = 0; window.__tr.pause(); });
  ok((await p3.evaluate(() => window.__tr.state)) === "paused" && (await p3.evaluate(() => window.__bridge.some((c) => c[0] === "stop"))), "lettore: pausa ferma la voce");
  await p3.evaluate(() => window.__onTtsDone("seq-vecchio"));
  ok((await p3.evaluate(() => window.__tr.i)) === 1, "lettore: un avviso di fine vecchio non fa avanzare");
  await p3.evaluate(() => { window.__bridge.length = 0; window.__tr.seek(3); });
  ok((await p3.evaluate(() => window.__tr.i)) === 3 && (await spoken()).length === 0, "lettore: in pausa lo slider sposta la posizione senza parlare");
  await p3.evaluate(() => window.__tr.play());
  ok((await spoken())[0].startsWith("See Mr. Doyle at 9.30."), "lettore: riprende dalla frase scelta");
  await p3.evaluate(() => { window.__bridge.length = 0; window.__tr.seek(0); });
  ok((await spoken()).length === 1 && (await spoken())[0].startsWith("Hello there."), "lettore: spostandosi mentre parla riparte dalla nuova frase");
  await p3.evaluate(() => { window.__bridge.length = 0; B.store.setSetting("rate", 1.3); B.speech.refresh(); });
  await p3.waitForTimeout(400);
  const live = await spoken();
  ok(live.length === 1 && live[0] === "Hello there.@1.3", "lettore: cambiando velocità mentre ascolta, la frase riparte subito a 1.3 (" + live.join("|") + ")");
  await p3.evaluate(() => { window.__bridge.length = 0; window.__tr.slow = true; window.__tr.refresh(); });
  await p3.waitForTimeout(400);
  ok(await p3.evaluate(() => window.__bridge.filter((c) => c[0] === "speakVoice").length === 2), "lettore: passando a Lento mentre ascolta, la frase riparte parola per parola");
  await p3.evaluate(() => { window.__hold = false; window.__tr.slow = false; window.__tr.seek(3); });
  await p3.waitForTimeout(100);
  ok((await p3.evaluate(() => window.__tr.state)) === "done", "lettore: arrivato in fondo è finito");
  await p3.evaluate(() => { window.__tr.dispose(); window.__bridge.length = 0; B.store.setSetting("rate", 0.95); });
  // lo stesso lettore dentro un esercizio di ascolto: pausa/riprendi, frase avanti e indietro, slider
  await p3.evaluate(() => { window.__hold = true; B.session.start(B.engine.lessonSession("a2-01-listening")); });
  await p3.waitForSelector(".listening .player .btn.play");
  const pb = p3.locator(".listening .player .btn.play");
  ok(!(await p3.locator(".player-nav").isVisible()), "ascolto: prima di partire non c'è la barra di posizione");
  await pb.click();
  ok(/^pausa$/i.test((await pb.innerText()).trim()) && await p3.locator(".player-nav").isVisible(), "ascolto: dopo il via il pulsante diventa Pausa e compare la barra");
  await pb.click();
  ok(/^riprendi$/i.test((await pb.innerText()).trim()), "ascolto: in pausa il pulsante dice Riprendi");
  await p3.locator(".player-nav .btn").nth(1).click();
  ok(/Frase 2 di/.test(await p3.locator(".listening .player .muted.small").first().innerText()), "ascolto: il pulsante avanti passa alla frase 2");
  await p3.locator(".player-nav .btn").nth(0).click();
  ok(/Frase 1 di/.test(await p3.locator(".listening .player .muted.small").first().innerText()), "ascolto: il pulsante indietro torna alla frase 1");
  await p3.evaluate(() => { const r = document.querySelector(".player-nav .range"); r.value = r.max; r.dispatchEvent(new Event("change")); });
  ok(await p3.evaluate(() => { const r = document.querySelector(".player-nav .range"); return document.querySelector(".player .muted.small").textContent === "Frase " + (+r.max + 1) + " di " + (+r.max + 1); }), "ascolto: lo slider porta all'ultima frase");
  await p3.evaluate(() => { window.__hold = false; B.session._state().close(); });

  // parlato lento: UNA parola alla volta, con pausa in mezzo (più lunga dopo virgola e punto), velocità e pausa regolabili
  await p3.evaluate(() => { window.__bridge.length = 0; B.store.setSetting("slowRate", 0.4); B.store.setSetting("slowGap", 500); B.speech.slow("I would like to book a table for four people please"); });
  const sl = await p3.evaluate(() => window.__bridge.slice());
  const words = sl.filter((c) => c[0] === "speakVoice"), gaps = sl.filter((c) => c[0] === "silence");
  ok(words.length === 11 && words.every((c) => !/\s/.test(c[1])), "tartaruga: 11 parole, ognuna detta da sola (" + words.map((c) => c[1]).join("|") + ")");
  ok(gaps.length === 10 && gaps.every((c) => c[1] === 500), "tartaruga: una pausa di 500 ms (impostata) tra una parola e l'altra");
  ok(words.every((c) => Math.abs(c[8] - 0.4) < 0.001), "tartaruga: usa la velocità regolata dall'utente (0.4)");
  await p3.evaluate(() => { window.__bridge.length = 0; B.speech.slow("Well, I think so. Thanks"); });
  const g4 = await p3.evaluate(() => window.__bridge.filter((c) => c[0] === "silence").map((c) => c[1]));
  ok(JSON.stringify(g4) === JSON.stringify([500 + 250, 500, 500, 500 + 450]), "pause più lunghe dopo la virgola (+250 ms) e dopo il punto (+450 ms) (" + JSON.stringify(g4) + ")");
  await p3.evaluate(() => { window.__bridge.length = 0; B.store.setSetting("slowGap", 0); B.speech.slow("one two three"); });
  ok(await p3.evaluate(() => window.__bridge.filter((c) => c[0] === "silence").length === 0 && window.__bridge.filter((c) => c[0] === "speakVoice").length === 3), "pausa 0: parole separate ma senza silenzio in mezzo");
  await p3.evaluate(() => { window.__bridge.length = 0; B.store.setSetting("slowGap", 350); B.speech.playLines([["Tom", "Could you repeat that, please?"], ["Sarah", "Of course."]], null, { slow: true }); });
  const ls = await p3.evaluate(() => window.__bridge.filter((c) => c[0] === "speakVoice").map((c) => c[1] + ":" + c[6]));
  ok(ls.join(" ") === "Could:m you:m repeat:m that,:m please?:m Of:f course.:f", "ascolti con la tartaruga: ogni parola separata, e la voce resta quella dello speaker (" + ls.join(" ") + ")");
  await p3.evaluate(() => { B.store.setSetting("slowRate", 0.55); });
  await p3.evaluate(() => { window.__bridge.length = 0; B.speech.speak("Hello"); });
  ok(await p3.evaluate(() => Math.abs(window.__bridge.filter((c) => c[0] === "speakVoice")[0][8] - B.store.settings().rate) < 0.001), "la voce normale usa la velocità normale, indipendente da quella lenta");
  await p3.evaluate(() => B.session.start({ mode: "practice", title: "t", steps: [{ t: "speak", en: "Nice to meet you." }], xpPer: 1 }));
  await p3.evaluate(() => { window.__say = "nice to meet you"; });
  await p3.locator(".mic").click();
  await p3.waitForSelector(".s-foot.good");
  ok(true, "riconoscimento vocale nativo: frase giusta accettata");
  await p3.evaluate(() => B.session._state().close());
  // ---------------------------------------------------------------- aggiornamento dall'app
  console.log("Aggiornamento dall'app");
  const modalOpen = () => p3.evaluate(() => document.getElementById("modal").classList.contains("open"));
  const modalText = () => p3.locator(".modal").innerText();
  const clickBtn = (t) => p3.locator(".modal .btn", { hasText: t }).click();
  const bridge = (name) => p3.evaluate((n) => window.__bridge.filter((c) => c[0] === n), name);
  ok(gh.calls >= 1 && !(await modalOpen()), "stessa versione di GitHub: una richiesta all'avvio e nessuna finestra");
  ok(await p3.evaluate(() => B.update.newer("1.10.0", "1.9.9") && B.update.newer("1.1.3", "1.1.2") && B.update.newer("2.0", "1.9.9") && !B.update.newer("1.1.2", "1.1.2") && !B.update.newer("1.1", "1.1.0") && !B.update.newer("1.0.9", "1.1")), "confronto delle versioni (1.10.0 > 1.9.9, uguali e più vecchie no)");
  ok(await p3.evaluate(() => B.update.version() === "1.1.2"), "la versione installata arriva dal guscio Android (manifest)");

  // versione più vecchia su GitHub: niente
  gh.tag = "1.0.0";
  await p3.evaluate(() => B.update.checkAtStart());
  ok(!(await modalOpen()), "versione più vecchia su GitHub: nessuna finestra");

  // versione nuova: finestra con le novità (senza il testo sull'installazione) e pulsante per aggiornare
  gh.tag = "9.9.9";
  await p3.evaluate(() => B.update.checkAtStart());
  await p3.waitForSelector(".modal.open");
  const t1 = await modalText();
  ok(/Nuova versione disponibile/.test(t1) && /9\.9\.9/.test(t1) && /1\.1\.2/.test(t1) && /0\.5 MB/.test(t1), "versione nuova: finestra con numero, versione installata e dimensione");
  ok(/Voci/.test(t1) && /Tartaruga più chiara/.test(t1) && !/Installazione/.test(t1) && !/scarica babbol\.apk/.test(t1), "mostra le novità della release, senza le istruzioni di installazione manuale");
  await p3.waitForTimeout(300); await p3.screenshot({ path: path.join(SHOTS, "16-update-prompt.png") });
  await clickBtn("AGGIORNA ORA");
  await p3.waitForSelector(".modal .bar");
  const d1 = await bridge("downloadUpdate");
  ok(d1.length === 1 && d1[0][1] === "https://github.com/GiuseppeBellamacina/babbol/releases/download/9.9.9/babbol.apk" && d1[0][2] === "a".repeat(64), "AGGIORNA ORA: il guscio riceve l'indirizzo dell'APK (allegato babbol.apk) e il suo SHA-256");
  await p3.evaluate(() => window.__onUpdateProgress(40));
  ok(await p3.evaluate(() => document.querySelector(".modal .bar-fill").style.width === "40%") && /40%/.test(await modalText()), "barra di avanzamento durante il download (40%)");
  await p3.waitForTimeout(300); await p3.screenshot({ path: path.join(SHOTS, "17-update-progress.png") });
  await clickBtn("ANNULLA");
  ok((await bridge("cancelUpdate")).length === 1 && !(await modalOpen()), "ANNULLA ferma il download e chiude la finestra");

  // download riuscito: la finestra si chiude e Android apre l'installatore
  await p3.evaluate(() => B.update.manualCheck());
  await p3.waitForSelector(".modal.open"); await clickBtn("AGGIORNA ORA");
  await p3.evaluate(() => window.__onUpdateReady());
  ok(!(await modalOpen()) && /installazione/i.test(await p3.locator(".toast", { hasText: "installazione" }).innerText()), "download finito: si chiude la finestra e si chiede di confermare l'installazione");

  // errori: permesso, rete/file (alternativa dal browser), riprova
  await p3.evaluate(() => B.update.manualCheck());
  await p3.waitForSelector(".modal.open"); await clickBtn("AGGIORNA ORA");
  await p3.evaluate(() => window.__onUpdateError("permission"));
  await p3.waitForSelector(".modal .btn");
  const te = await modalText();
  ok(/installare app/.test(te) && /RIPROVA/.test(te) && !/BROWSER/.test(te), "senza il permesso di installare app: spiega cosa attivare e offre RIPROVA");
  const dlBefore = (await bridge("downloadUpdate")).length;
  await clickBtn("RIPROVA");
  ok((await bridge("downloadUpdate")).length === dlBefore + 1, "RIPROVA rilancia il download");
  await p3.evaluate(() => window.__onUpdateError("checksum"));
  await p3.waitForSelector(".modal .btn", { hasText: "SCARICA DAL BROWSER" });
  ok(/non corrisponde/.test(await modalText()), "file non valido (checksum): messaggio chiaro");
  await clickBtn("SCARICA DAL BROWSER");
  const op = await bridge("openReleasePage");
  ok(op.length === 1 && op[0][1] === "https://github.com/GiuseppeBellamacina/babbol/releases/tag/9.9.9", "alternativa: apre la pagina della release nel browser");

  // PIÙ TARDI: per la stessa versione non richiede subito, ma dal Profilo si può controllare
  await p3.evaluate(() => { localStorage.removeItem("babbol.update.v1"); B.update.checkAtStart(); });
  await p3.waitForSelector(".modal.open"); await clickBtn("PIÙ TARDI");
  ok(!(await modalOpen()), "PIÙ TARDI chiude la finestra");
  await p3.evaluate(() => B.update.checkAtStart()); await p3.waitForTimeout(300);
  ok(!(await modalOpen()), "dopo PIÙ TARDI non richiede la stessa versione all'avvio successivo (per 12 ore)");
  gh.tag = "9.9.10";
  await p3.evaluate(() => B.update.checkAtStart());
  await p3.waitForSelector(".modal.open");
  ok(/9\.9\.10/.test(await modalText()), "se esce una versione ancora più nuova, avvisa di nuovo");
  await clickBtn("PIÙ TARDI");

  // Profilo: versione installata e controllo a richiesta
  await p3.evaluate(() => B.ui.goTab("profile"));
  ok(/Cerca aggiornamenti/.test(await p3.locator(".screen").innerText()) && /Versione installata: 1.1.2/.test(await p3.locator(".screen").innerText()), "Profilo: «Cerca aggiornamenti» con la versione installata");
  gh.tag = "1.1.2";
  await p3.locator(".set-row", { hasText: "Cerca aggiornamenti" }).click();
  await p3.waitForSelector(".toast", { hasText: "ultima versione" });
  ok(/ultima versione \(1\.1\.2\)/.test(await p3.locator(".toast", { hasText: "ultima versione" }).innerText()) && !(await modalOpen()), "controllo a richiesta senza novità: «Hai già l'ultima versione»");
  gh.tag = "9.9.11";
  await p3.locator(".set-row", { hasText: "Cerca aggiornamenti" }).click();
  await p3.waitForSelector(".modal.open");
  ok(/9\.9\.11/.test(await modalText()), "controllo a richiesta con una versione nuova: mostra la finestra anche se rimandata prima");
  await clickBtn("PIÙ TARDI");
  // il guscio rifiuta indirizzi che non siano di una release del progetto (verificato nel codice Java: RELEASES + "download/")

  // promemoria: una notifica al giorno, mai oggi se ha già studiato, ora configurabile, spenta = annullata
  const lastSched = () => p3.evaluate(() => JSON.parse((window.__bridge.filter((c) => c[0] === "sched").pop() || [0, "[]"])[1]));
  await p3.evaluate(() => { window.__bridge.length = 0; B.remind.refresh(); });
  const sc = await lastSched();
  ok(sc.length >= 13 && sc.length <= 14 && sc.every((r) => new Date(r.at).getHours() === 19 && r.h === 19 && /^\d{4}-\d{2}-\d{2}$/.test(r.day) && r.title && r.text && r.at > Date.now()), "promemoria: 13-14 giorni, tutti alle 19:00 (con giorno e ora per seguire il fuso) e nel futuro (" + sc.length + ")");
  ok(new Set(sc.map((r) => new Date(r.at).toDateString())).size === sc.length, "promemoria: una sola notifica al giorno");
  await p3.evaluate(() => { B.store.get().lastDay = B.dayKey(); window.__bridge.length = 0; B.remind.setHour(21); });
  const sc2 = await lastSched();
  ok(sc2.length > 0 && sc2.every((r) => new Date(r.at).getHours() === 21) && !sc2.some((r) => new Date(r.at).toDateString() === new Date().toDateString()), "promemoria: ora cambiata a 21:00 e niente per oggi se ha già studiato");
  await p3.evaluate(() => { window.__bridge.length = 0; B.remind.setOn(false); });
  ok(await p3.evaluate(() => window.__bridge.some((c) => c[0] === "unsched") && !window.__bridge.some((c) => c[0] === "sched")), "promemoria spenti: annullati nel guscio");
  await p3.evaluate(() => { B.store.get().lastDay = "2020-01-01"; window.__bridge.length = 0; B.remind.setOn(true); });
  ok((await lastSched()).length === 0, "promemoria: dopo più di 14 giorni senza studiare si smette");
  await p3.evaluate(() => B.ui.goTab("profile"));
  ok(await p3.locator(".section-title", { hasText: "Promemoria" }).count() === 1, "Profilo: sezione Promemoria (solo con il guscio Android)");
  await p3.evaluate(() => { window.__bridge.length = 0; });
  await p3.locator(".set-row", { hasText: "Non ti arrivano?" }).click();
  ok(await p3.evaluate(() => window.__bridge.some((c) => c[0] === "appsettings")), "«Non ti arrivano?» apre le impostazioni dell'app nel guscio");
  ok(err3.length === 0, "nessun errore con il ponte nativo " + (err3.length ? JSON.stringify(err3) : ""));
  await ctx3.close();

  // ---------------------------------------------------------------- riepilogo richieste
  const perKind = {};
  server.calls.forEach((x) => { const k = x.replace(/\?.*/, ""); perKind[k] = (perKind[k] || 0) + 1; });
  console.log("Richieste a Supabase in tutto il test: " + server.calls.length + " " + JSON.stringify(perKind));
  ok(errors.length === 0, "nessun errore JS " + (errors.length ? JSON.stringify(errors.slice(0, 5)) : ""));

  await browser.close();
  console.log(failures ? "\n" + failures + " CONTROLLI FALLITI" : "\nTUTTO OK");
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
