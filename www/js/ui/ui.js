/*
 * Shell dell'interfaccia: barra superiore, tab bar, pila di pagine, modali, toast.
 * Le schermate stanno in home.js / practice.js / resources.js / profile.js (e auth.js per l'accesso)
 * e si registrano con B.ui.register(nome, funzioneDiRender).
 */
(function (B) {
  "use strict";
  var h = B.h;

  var TABS = [
    { id: "home", icon: "path", label: "Percorso" },
    { id: "practice", icon: "review", label: "Ripasso" },
    { id: "resources", icon: "library", label: "Risorse" },
    { id: "profile", icon: "user", label: "Profilo" }
  ];

  var views = {};            // nome tab -> () => HTMLElement
  var tab = "home";
  var stack = [];            // pagine "dettaglio": { title, render, opts }
  var els = {};
  var firstHome = true;

  var UI = B.ui = {
    register: function (name, fn) { views[name] = fn; },

    init: function () {
      var app = document.getElementById("app");
      app.innerHTML = "";
      els = {};
      UI.applyTheme();
      if (!B.cloud.loggedIn()) {
        // accesso obbligatorio: finché non c'è una sessione si vede solo la schermata di login
        app.appendChild(views.auth());
        return;
      }
      els.top = h("div", { class: "topbar" });
      els.screen = h("main", { class: "screen" });
      els.tabs = h("nav", { class: "tabbar" }, TABS.map(function (t) {
        return h("button", { class: "tab", "data-tab": t.id, onclick: function () { UI.goTab(t.id); } },
          B.icon(t.icon, 24, "tab-icon"), h("span", { class: "tab-label" }, t.label));
      }));
      app.appendChild(els.top); app.appendChild(els.screen); app.appendChild(els.tabs);
      tab = "home"; stack = []; firstHome = true;
      UI.pullToRefresh(els.screen);
      UI.refresh(true);
    },

    // scroll verso il basso dalla cima della schermata: scarica i progressi dal server e ridisegna
    pullToRefresh: function (screen) {
      var y0 = null, dy = 0, busy = false, hint = h("div", { class: "ptr" }, "Tira per aggiornare");
      document.getElementById("app").appendChild(hint);
      function reset() { hint.style.opacity = "0"; hint.style.transform = "translate(-50%, -30px)"; y0 = null; dy = 0; }
      reset();
      screen.addEventListener("touchstart", function (e) { y0 = !busy && screen.scrollTop <= 0 ? e.touches[0].clientY : null; dy = 0; }, { passive: true });
      screen.addEventListener("touchmove", function (e) {
        if (y0 == null) return;
        dy = e.touches[0].clientY - y0;
        if (dy <= 0 || screen.scrollTop > 0) { reset(); return; }
        hint.textContent = dy > 90 ? "Rilascia per aggiornare" : "Tira per aggiornare";
        hint.style.opacity = String(Math.min(1, dy / 90)); hint.style.transform = "translate(-50%, " + Math.min(dy / 2, 50) + "px)";
      }, { passive: true });
      screen.addEventListener("touchend", function () {
        var go = y0 != null && dy > 90;
        if (!go) return reset();
        busy = true; hint.textContent = "Aggiorno...";
        B.cloud.refresh().then(function () { UI.toast("Aggiornato"); }, function () { UI.toast("Non riesco a collegarmi"); })
          .then(function () { busy = false; reset(); if (!(B.session && B.session.isOpen())) UI.refresh(); });
      }, { passive: true });
    },

    applyTheme: function () {
      var t = B.store.settings().theme;
      if (t === "light" || t === "dark") document.documentElement.setAttribute("data-theme", t);
      else document.documentElement.removeAttribute("data-theme");
      var meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute("content", UI.isDark() ? "#121a20" : "#ffffff");
      if (window.AndroidBridge && window.AndroidBridge.setStatusBar) {
        try { window.AndroidBridge.setStatusBar(UI.isDark()); } catch (e) { /* ignorato */ }
      }
    },
    isDark: function () {
      var t = B.store.settings().theme;
      return t === "dark" || (t !== "light" && window.matchMedia && matchMedia("(prefers-color-scheme: dark)").matches);
    },

    goTab: function (id) {
      B.speech.stop();
      tab = id; stack = [];
      firstHome = true;
      UI.refresh(true);
    },
    push: function (title, render, opts) {
      stack.push({ title: title, render: render, opts: opts || {} });
      UI.refresh(true);
    },
    pop: function () {
      if (!stack.length) return false;
      B.speech.stop();
      stack.pop(); UI.refresh(true); return true;
    },

    // Ridisegna la schermata corrente. fromTop=true => parte dall'alto, altrimenti conserva lo scroll.
    refresh: function (fromTop) {
      if (!els.screen) return;
      var st = els.screen.scrollTop;
      var page = stack.length ? stack[stack.length - 1] : null;
      els.screen.innerHTML = "";
      els.screen.appendChild(page ? page.render() : views[tab]());
      els.screen.scrollTop = fromTop ? 0 : st;
      UI.drawTop(page);
      Array.prototype.forEach.call(els.tabs.children, function (b) { b.classList.toggle("active", b.getAttribute("data-tab") === tab); });
      if (tab === "home" && !page && fromTop && firstHome) {
        firstHome = false;
        var cur = els.screen.querySelector(".unit-card.current");
        if (cur) setTimeout(function () { cur.scrollIntoView({ block: "center" }); }, 30);
      }
    },

    drawTop: function (page) {
      var S = B.store;
      els.top.innerHTML = "";
      if (page) {
        els.top.appendChild(h("button", { class: "icon-btn", "aria-label": "Indietro", onclick: UI.pop }, B.icon("back", 22)));
        els.top.appendChild(h("div", { class: "top-title" }, page.title));
        els.top.appendChild(h("div", { class: "spacer" }));
        return;
      }
      els.top.appendChild(h("div", { class: "brand" }, "Babbol"));
      var cefr = B.path.cefr();
      els.top.appendChild(h("div", { class: "pills" },
        h("button", { class: "pill level", onclick: function () { UI.goTab("profile"); } }, cefr.current),
        h("button", { class: "pill streak" + (S.streak() ? "" : " off"), onclick: UI.explainStreak }, B.icon("flame", 18), " " + S.streak(), S.shields() ? h("span", { class: "shield-n" }, B.icon("shield", 14), S.shields()) : null),
        h("button", { class: "pill time", onclick: UI.explainGoal }, B.icon("clock", 18), " " + S.minutesToday() + "/" + S.get().goal + "'")));
    },

    explainStreak: function () {
      var s = B.store.streak();
      UI.alert("Serie giornaliera", (s
        ? "Studi da " + B.pluralize(s, "giorno", "giorni") + " di fila. Basta una sessione al giorno per non interromperla."
        : "Completa una sessione oggi per iniziare la tua serie.") +
        " Protettori: ne guadagni uno a 3 giorni di serie e uno a 6 (al massimo 2). Se salti un giorno se ne consuma uno: la serie non si azzera e riparte il giorno dopo. Ora ne hai " + B.store.shields() + ".");
    },
    explainGoal: function () {
      var S = B.store;
      UI.alert("Obiettivo di oggi", "Hai studiato " + S.minutesToday() + " minuti su " + S.get().goal + ". " +
        "Per passare da A2 a B2 servono circa 300-400 ore di studio: con un'ora al giorno sono 10-12 mesi. Puoi cambiare l'obiettivo dal Profilo.");
    },

    // ---------- tasto indietro di Android ----------
    back: function () {
      if (document.getElementById("modal").classList.contains("open")) { UI.closeModal(false); return true; }
      if (B.session.isOpen()) { B.session.back(); return true; }
      if (UI.pop()) return true;
      if (els.tabs && tab !== "home") { UI.goTab("home"); return true; }
      if (views.auth && views.auth.back && views.auth.back()) return true;
      return false; // lascia chiudere l'app
    },

    // ---------- modali ----------
    _resolve: null,
    modal: function (opts) {
      var m = document.getElementById("modal");
      m.innerHTML = "";
      var sheet = h("div", { class: "sheet" + (opts.center ? " center" : "") + (opts.tall ? " tall" : "") });
      if (opts.icon) sheet.appendChild(h("div", { class: "sheet-icon" }, B.icon(opts.icon, 40)));
      sheet.appendChild(h("h3", null, opts.title));
      if (opts.body) sheet.appendChild(typeof opts.body === "string" ? h("p", { class: "sheet-text" }, opts.body) : opts.body);
      var actions = h("div", { class: "sheet-actions" });
      (opts.buttons || []).forEach(function (b) {
        actions.appendChild(h("button", { class: "btn " + (b.cls || "ghost"), onclick: function () { UI.closeModal(b.value); } }, b.label));
      });
      sheet.appendChild(actions);
      m.appendChild(sheet);
      m.classList.add("open");
      m.onclick = function (e) { if (e.target === m) UI.closeModal(false); };
      return new Promise(function (res) { UI._resolve = res; });
    },
    closeModal: function (val) {
      var m = document.getElementById("modal");
      m.classList.remove("open");
      m.innerHTML = "";
      var r = UI._resolve; UI._resolve = null;
      if (r) r(val);
    },
    confirm: function (o) {
      return UI.modal({ title: o.title, body: o.text, center: true, buttons: [
        { label: o.cancel || "ANNULLA", value: false, cls: "primary" },
        { label: o.ok || "OK", value: true, cls: o.danger ? "danger-outline" : "ghost" }
      ] });
    },
    /**
     * Conferma "pesante" per azioni distruttive: bisogna tenere premuto il tasto per o.seconds secondi
     * e, se c'è o.phrase, scrivere prima quella frase (in inglese) mostrata nella finestra.
     */
    holdConfirm: function (o) {
      var secs = o.seconds || 3, timer = null, t0 = 0;
      var inp = o.phrase ? h("input", { class: "answer", type: "text", placeholder: o.phrase, autocomplete: "off", autocapitalize: "none", autocorrect: "off", spellcheck: "false" }) : null;
      var err = h("div", { class: "auth-err" });
      var fill = h("div", { class: "hold-fill" });
      var btn = h("button", { class: "btn danger-outline hold-btn", type: "button", oncontextmenu: function (e) { e.preventDefault(); } },
        fill, h("span", { class: "hold-label" }, (o.ok || "ELIMINA") + " (tieni premuto " + secs + " s)"));
      function stop() { if (timer) cancelAnimationFrame(timer); timer = null; fill.style.width = "0"; }
      function tick() {
        var p = Math.min(1, (Date.now() - t0) / (secs * 1000));
        fill.style.width = Math.round(p * 100) + "%";
        if (p < 1) { timer = requestAnimationFrame(tick); return; }
        timer = null;
        if (inp && inp.value.trim().toLowerCase() !== o.phrase.toLowerCase()) { err.textContent = "La frase non coincide: scrivila esattamente come sopra."; stop(); return; }
        UI.closeModal(true);
      }
      function start(e) { e.preventDefault(); if (timer) return; err.textContent = ""; t0 = Date.now(); timer = requestAnimationFrame(tick); }
      ["pointerup", "pointercancel", "pointerleave"].forEach(function (ev) { btn.addEventListener(ev, stop); });
      btn.addEventListener("pointerdown", start);
      var body = h("div", null, h("p", { class: "sheet-text" }, o.text),
        o.phrase ? h("p", { class: "sheet-text" }, "Per continuare scrivi questa frase: ", h("b", null, o.phrase)) : null, inp, err, btn);
      return UI.modal({ title: o.title, body: body, center: true, buttons: [{ label: o.cancel || "ANNULLA", value: false, cls: "primary" }] });
    },
    alert: function (title, text) {
      return UI.modal({ title: title, body: text, center: true, buttons: [{ label: "OK", value: true, cls: "primary" }] });
    },
    toast: function (msg) {
      var t = h("div", { class: "toast" }, msg);
      document.body.appendChild(t);
      setTimeout(function () { t.classList.add("out"); }, 2200);
      setTimeout(function () { t.remove(); }, 2700);
    },

    // piccole componenti riusabili
    sectionTitle: function (text, sub) {
      return h("div", { class: "section-title" }, h("h3", null, text), sub ? h("p", { class: "muted" }, sub) : null);
    },
    speakable: function (en, it, cls) {
      return h("div", { class: "speakable " + (cls || ""), onclick: function () { B.speech.speak(en); B.sfx.tap(); } },
        h("div", { class: "sp-en" }, en, " ", B.icon("speaker", 15, "mini")), it ? h("div", { class: "sp-it" }, it) : null);
    },
    rowCard: function (icon, title, sub, right, onclick, cls) {
      return h("button", { class: "card row-card" + (cls ? " " + cls : ""), onclick: onclick },
        h("div", { class: "row-icon" }, B.icon(icon, 24)),
        h("div", { class: "grow" }, h("div", { class: "row-title" }, title), sub ? h("div", { class: "muted" }, sub) : null),
        right == null ? h("div", { class: "chev" }, B.icon("chevron", 18)) : right);
    }
  };

  window.__back = function () { return UI.back(); };
})(window.B);
