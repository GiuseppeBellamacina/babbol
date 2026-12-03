/* Scheda "Profilo": livello stimato, ore, abilità, settimana, traguardi, impostazioni, account. */
(function (B) {
  "use strict";
  var h = B.h, S = B.store, R = B.repo, P = B.path, UI = B.ui, E = B.engine;
  var DAYS = ["D", "L", "M", "M", "G", "V", "S"];

  function hero() {
    var c = P.cefr(), hours = S.hoursTotal();
    var user = B.cloud.user();
    var passed = R.units().filter(P.unitPassed).length, total = R.units().length;
    return h("div", { class: "card hero" },
      h("div", { class: "avatar" }, c.current),
      h("div", { class: "grow" },
        h("div", { class: "goal-title" }, c.reached ? "Livello raggiunto: " + c.reached : "In viaggio verso " + c.current),
        h("div", { class: "muted small" }, user ? user.email : ""),
        h("div", { class: "bar thin" }, h("div", { class: "bar-fill", style: { width: Math.round(100 * passed / Math.max(1, total)) + "%" } })),
        h("div", { class: "muted small" }, passed + "/" + total + " unità superate · " + (hours < 10 ? hours.toFixed(1) : Math.round(hours)) + " ore di studio")));
  }

  function skills() {
    var box = h("div", { class: "card" }, h("h4", { class: "no-top" }, "Le tue abilità (risposte giuste)"));
    S.SKILLS.forEach(function (k) {
      var pct = S.skillPct(k), s = S.get().skills[k];
      box.appendChild(h("div", { class: "skill-row" },
        h("span", { class: "skill-name" }, B.icon(E.SKILLS[k].icon, 16), " " + E.SKILLS[k].name),
        h("div", { class: "bar thin grow" }, h("div", { class: "bar-fill", style: { width: (pct || 0) + "%" } })),
        h("span", { class: "skill-val" }, pct == null ? "-" : pct + "%"),
        h("span", { class: "muted small" }, s ? "(" + s[1] + ")" : "")));
    });
    return box;
  }

  function stats() {
    var s = S.get(), st = s.stats;
    var cells = [
      ["star", s.xp, "XP totali"], ["flame", S.streak(), "Serie attuale"], ["medal", s.bestStreak, "Serie migliore"], ["shield", S.shields() + "/2", "Protettori della serie"],
      ["cards", S.seenCount(), "Parole viste"], ["brain", S.masteredCount(), "Parole consolidate"], ["pencil", st.written || 0, "Parole scritte"]
    ];
    return h("div", { class: "stat-grid" }, cells.map(function (c) {
      return h("div", { class: "stat-cell" }, B.icon(c[0], 22, "accent"), h("div", { class: "stat-num" }, c[1]), h("div", { class: "muted small" }, c[2]));
    }));
  }

  function weekChart() {
    var days = S.lastDays(7), goal = S.get().goal;
    var max = Math.max(goal, Math.max.apply(null, days.map(function (d) { return d.min; })));
    var bars = h("div", { class: "chart" });
    days.forEach(function (d, i) {
      var pct = Math.round(100 * d.min / max);
      bars.appendChild(h("div", { class: "chart-col" },
        h("div", { class: "chart-val" }, d.min ? d.min + "'" : ""),
        h("div", { class: "chart-bar-wrap" }, h("div", { class: "chart-bar" + (d.min >= goal ? " hit" : "") + (i === 6 ? " today" : ""), style: { height: Math.max(pct, d.min ? 6 : 0) + "%" } })),
        h("div", { class: "chart-day" }, DAYS[d.date.getDay()])));
    });
    return h("div", { class: "card" }, h("h4", { class: "no-top" }, "Ultimi 7 giorni (minuti di studio)"), bars,
      h("div", { class: "muted center small" }, "Obiettivo: " + goal + " minuti al giorno"));
  }

  function badges() {
    var wrap = h("div", { class: "badges" });
    B.badges.defs.forEach(function (d) {
      var on = S.hasBadge(d.id);
      wrap.appendChild(h("button", { class: "badge" + (on ? " on" : ""), onclick: function () { UI.alert(d.name, d.desc + (on ? "\n\nConquistato." : "")); } },
        B.icon(on ? d.icon : "lock", 26), h("div", { class: "badge-name" }, d.name)));
    });
    return wrap;
  }

  function segmented(options, current, onPick) {
    return h("div", { class: "seg" }, options.map(function (o) {
      return h("button", { class: "seg-b" + (String(o[0]) === String(current) ? " on" : ""), onclick: function () { onPick(o[0]); } }, o[1]);
    }));
  }
  function toggle(label, sub, key) {
    var on = S.settings()[key];
    return h("button", { class: "set-row", onclick: function () { S.setSetting(key, !on); UI.refresh(); } },
      h("div", { class: "grow" }, h("div", { class: "row-title" }, label), sub ? h("div", { class: "muted small" }, sub) : null),
      h("div", { class: "switch" + (on ? " on" : "") }, h("i")));
  }
  function action(label, sub, fn, danger) {
    return h("button", { class: "set-row", onclick: fn },
      h("div", { class: "grow" }, h("div", { class: "row-title" + (danger ? " danger-text" : "") }, label), sub ? h("div", { class: "muted small" }, sub) : null),
      h("div", { class: "chev" }, B.icon("chevron", 18)));
  }

  function settings() {
    var st = S.settings();
    return h("div", { class: "card settings" },
      h("div", { class: "set-block" }, h("div", { class: "row-title" }, "Obiettivo giornaliero"),
        segmented([[15, "15'"], [30, "30'"], [60, "1 ora"], [90, "1h30"], [120, "2 ore"]], S.get().goal, function (v) { S.setGoal(v); UI.refresh(); }),
        h("div", { class: "muted small" }, "Da A2 a B2 servono circa 300-400 ore: 1 ora al giorno = 10-12 mesi, 2 ore = circa 6 mesi.")),
      h("div", { class: "set-block" }, h("div", { class: "row-title" }, "Accento principale della voce"),
        segmented([["en-GB", "Britannico"], ["en-US", "Americano"]], st.accent, function (v) { S.setSetting("accent", v); B.speech.speak("Hello, nice to meet you."); UI.refresh(); }),
        h("div", { class: "muted small" }, "Nei dialoghi le voci si alternano tra i due accenti.")),
      UI.speedControls(),
      h("div", { class: "set-block" }, h("div", { class: "row-title" }, "Tema"),
        segmented([["auto", "Auto"], ["light", "Chiaro"], ["dark", "Scuro"]], st.theme, function (v) { S.setSetting("theme", v); UI.applyTheme(); UI.refresh(); })),
      toggle("Insulti quando sbagli", "In inglese, volgari, con traduzione e consiglio", "roast"),
      toggle("Effetti sonori", "Suoni per risposte giuste e sbagliate", "sound"),
      toggle("Sblocca tutto", "Tutte le unità e gli esami accessibili subito", "unlockAll"));
  }

  function reminders() {
    var c = B.remind.config();
    return h("div", { class: "card settings" },
      h("button", { class: "set-row", onclick: function () { B.remind.setOn(!c.on); UI.refresh(); } },
        h("div", { class: "grow" }, h("div", { class: "row-title" }, "Promemoria di studio"), h("div", { class: "muted small" }, "Una notifica al giorno, solo se non hai ancora studiato")),
        h("div", { class: "switch" + (c.on ? " on" : "") }, h("i"))),
      c.on ? h("div", { class: "set-block" }, h("div", { class: "row-title" }, "A che ora"),
        segmented(B.remind.hours.map(function (x) { return [x, x + ":00"]; }), c.hour, function (v) { B.remind.setHour(v); UI.refresh(); }),
        h("div", { class: "muted small" }, "L'orario può slittare di qualche minuto col risparmio energetico.")) : null,
      c.on && !B.remind.allowed() ? action("Notifiche disattivate", "Attivale nelle impostazioni del telefono per ricevere i promemoria", function () { B.remind.openSettings(); }, true) : null,
      c.on ? action("Prova una notifica", "Arriva tra 5 secondi", function () { B.remind.test(); UI.toast("Arriva tra 5 secondi: esci dall'app per vederla"); }) : null,
      c.on ? action("Non ti arrivano?", "Alcuni telefoni fermano le app chiuse: apri le impostazioni di Babbol e togli le limitazioni alla batteria", function () { B.remind.openSettings(); }) : null);
  }

  function startLevel() {
    var pl = S.get().placement;
    return h("div", { class: "card settings" },
      h("div", { class: "set-block" }, h("div", { class: "row-title" }, "Livello di partenza"),
        segmented([["A2", "A2"], ["B1", "B1"], ["B2", "B2"]], pl ? pl.level : "A2", function (v) { S.setPlacement(v, pl ? pl.scores : {}); UI.refresh(); }),
        h("div", { class: "muted small" }, "Le unità prima del livello di partenza restano aperte e facoltative.")),
      R.placement() ? action("Rifai il test d'ingresso", pl && pl.scores && pl.scores.A2 != null ? "Ultimo: " + Object.keys(pl.scores).map(function (k) { return k + " " + pl.scores[k] + "%"; }).join(", ") : null,
        function () { B.session.start(E.placementSession()); }) : null);
  }

  function changePassword() {
    function f(ph, auto) { return h("input", { class: "answer", type: "password", placeholder: ph, autocomplete: auto }); }
    var cur = f("Password attuale", "current-password"), p1 = f("Nuova password (8+ caratteri, lettere e numeri)", "new-password"), p2 = f("Ripeti la nuova password", "new-password");
    var err = h("div", { class: "auth-err" }), body = h("div", null, cur, p1, p2, err);
    function ask() {
      return UI.modal({ icon: "lock", title: "Cambia password", body: body, buttons: [{ label: "SALVA", value: true, cls: "primary" }, { label: "ANNULLA", value: false }] }).then(function (ok) {
        if (!ok) return;
        if (!cur.value) { err.textContent = "Inserisci la password attuale."; return ask(); }
        if (p1.value.length < 8 || !/[A-Za-z]/.test(p1.value) || !/\d/.test(p1.value)) { err.textContent = "La nuova password deve avere almeno 8 caratteri, con lettere e numeri."; return ask(); }
        if (p1.value !== p2.value) { err.textContent = "Le due password nuove non coincidono."; return ask(); }
        return B.cloud.changePassword(cur.value, p1.value).then(function () { UI.toast("Password aggiornata"); },
          function (e) { err.textContent = e.code === "invalid_credentials" ? "La password attuale non è corretta." : e.message; return ask(); });
      });
    }
    ask();
  }

  function account() {
    return h("div", { class: "card settings" },
      action("Esci", "I progressi restano salvati sul tuo account", function () {
        UI.confirm({ title: "Vuoi uscire?", text: "Al prossimo accesso ritroverai tutti i progressi.", ok: "ESCI", cancel: "ANNULLA" }).then(function (y) {
          if (!y) return;
          B.cloud.signOut().catch(function (e) {
            if (e.code !== "unsynced") return UI.alert("Errore", e.message);
            UI.confirm({ title: "Progressi non salvati", text: e.message + " Se esci ora li perderai. Riprova quando sei online.", ok: "ESCI COMUNQUE", cancel: "RESTA", danger: true })
              .then(function (force) { if (force) B.cloud.signOut(true); });
          });
        });
      }),
      action("Cambia password", "Serve la password attuale", changePassword),
      action("Azzera i progressi", "Ricomincia da capo (le impostazioni restano)", function () {
        UI.holdConfirm({ title: "Azzerare tutto?", text: "Perderai XP, serie, lezioni, esami, ripasso, missioni e collezione di creature, anche sul server.", ok: "AZZERA", cancel: "ANNULLA", seconds: 3 })
          .then(function (y) { if (y) { S.reset(); B.cloud.sync(true).catch(function () {}); UI.toast("Progressi azzerati"); UI.refresh(true); } });
      }, true),
      action("Elimina l'account", "Cancella definitivamente account e progressi", function () {
        UI.holdConfirm({ title: "Eliminare l'account?", text: "L'operazione è definitiva: account e progressi verranno cancellati dal server.", phrase: "I want to delete my account", ok: "ELIMINA", cancel: "ANNULLA", seconds: 5 })
          .then(function (y) {
            if (!y) return;
            B.cloud.deleteAccount().then(function () { UI.toast("Account eliminato"); }, function (e) { UI.alert("Impossibile eliminare l'account", e.message + " Riprova con la connessione attiva."); });
          });
      }, true));
  }

  // autore e licenza di ogni foto (obbligo delle licenze CC BY e CC BY-SA); i link sono in CREDITS.md nel repository
  function credits() {
    var c = B.data.credits || {}, ids = Object.keys(c).sort();
    var root = h("div", { class: "list" }, h("p", { class: "muted" }, "Le foto vengono da Wikimedia Commons, con licenze che ne permettono il riuso. Sono state ridimensionate e convertite; le condizioni di ogni licenza restano quelle dell'originale."));
    root.appendChild(h("div", { class: "card credit" }, h("div", { class: "grow" }, h("div", { class: "row-title" }, "Creature della collezione"),
      h("div", { class: "muted small" }, "Illustrazioni di Noto Emoji (Google), licenza Apache 2.0: github.com/googlefonts/noto-emoji. Le frasi di curiosità sono originali; i riferimenti alla cultura pop sono solo strizzate d'occhio: nessun personaggio o immagine ufficiale."))));
    ids.forEach(function (id) {
      root.appendChild(h("div", { class: "card credit" }, B.photo(id, "credit-pic", c[id][0]),
        h("div", { class: "grow" }, h("div", { class: "row-title" }, c[id][0]), h("div", { class: "muted small" }, c[id][1] + " - " + c[id][2]))));
    });
    return root;
  }

  UI.register("profile", function () {
    var root = h("div", { class: "list profile" });
    root.appendChild(hero());
    root.appendChild(skills());
    root.appendChild(weekChart());
    root.appendChild(stats());
    root.appendChild(UI.sectionTitle("Traguardi", Object.keys(S.get().badges).length + " / " + B.badges.defs.length));
    root.appendChild(badges());
    root.appendChild(UI.sectionTitle("Impostazioni"));
    root.appendChild(settings());
    if (B.remind.available()) { root.appendChild(UI.sectionTitle("Promemoria")); root.appendChild(reminders()); }
    root.appendChild(UI.sectionTitle("Percorso"));
    root.appendChild(startLevel());
    root.appendChild(UI.sectionTitle("Account"));
    root.appendChild(account());
    root.appendChild(UI.sectionTitle("App"));
    root.appendChild(h("div", { class: "card settings" },
      action("Cerca aggiornamenti", "Versione installata: " + B.update.version(), function () { B.update.manualCheck(); }),
      action("Crediti delle foto", Object.keys(B.data.credits || {}).length + " foto da Wikimedia Commons", function () { UI.push("Crediti delle foto", credits); })));
    root.appendChild(h("p", { class: "muted center small" }, "Babbol " + B.update.version() + " · contenuti rev. " + R.rev() + " · " + R.units().length + " unità, " + R.allWords().length + " parole"));
    return root;
  });
})(window.B);
