/* Posta: premi speciali (monete, carte, messaggio) mandati dal server. Si riscattano da qui e poi spariscono dal server (cloud.js). */
(function (B) {
  "use strict";
  var h = B.h, UI = B.ui, C = B.cloud;

  function claim(m) {
    var a = m.animal && B.album.byId[m.animal], dup = !!(a && B.album.owned()[a.id]);
    if (!C.claimMail(m)) return;
    B.sfx.win();
    B.badges.check();
    if (a) {
      UI.modal({ title: m.title, body: h("div", { class: "reveal done" }, B.album.card(a, { big: true, dup: dup })), center: true, buttons: [{ label: "OK", value: true, cls: "primary" }] });
      B.speech.speak(a.en);
    } else UI.toast("+" + m.coins + " gettoni");
    UI.refresh();
  }

  function row(m) {
    var a = m.animal && B.album.byId[m.animal];
    return h("div", { class: "card mail-row" },
      h("div", { class: "row-title" }, m.title),
      m.message ? h("div", { class: "mail-msg" }, m.message) : null,
      a ? h("div", { class: "mail-card" }, B.album.card(a)) : null,
      h("button", { class: "btn primary", onclick: function () { claim(m); } },
        "RISCATTA" + (m.coins ? " +" + m.coins + " gettoni" : "") + (a ? " + " + a.en : "")));
  }

  function page() {
    var list = C.mail(), root = h("div", { class: "list" });
    if (!list.length) root.appendChild(h("p", { class: "muted center" }, "Nessun premio da riscattare."));
    list.forEach(function (m) { root.appendChild(row(m)); });
    return root;
  }

  // card nella schermata del percorso: compare solo se c'è posta
  B.mailCard = function () {
    var n = C.mail().length;
    if (!n) return null;
    return h("button", { class: "card row-card mail-card-btn", onclick: function () { UI.push("Posta", page); } },
      h("div", { class: "row-icon" }, B.icon("mail", 26)),
      h("div", { class: "grow" },
        h("div", { class: "row-title" }, "Hai un premio!"),
        h("div", { class: "muted small" }, B.pluralize(n, "messaggio da aprire", "messaggi da aprire"))),
      h("div", { class: "score" }, String(n)));
  };
})(window.B);
