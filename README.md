# Babbol - dall'A2 al B2, partendo dall'italiano

App Android per adulti italiani che vogliono passare da un inglese "scolastico" (A2) a un B2 vero, nelle quattro abilità: lettura, ascolto, scrittura e parlato.
Account e progressi su Supabase. Anche i contenuti delle lezioni stanno su Supabase e si aggiornano senza pubblicare una nuova versione dell'app.

**APK**: `dist/babbol-debug.apk` (firmato con chiave di debug, Android 6.0+), generato da `build.sh`.
La chiave di firma (`android/debug.keystore`, gitignored) e gli altri segreti stanno nel database Supabase del progetto, tabella `private.secrets`: come recuperarli e dove metterli in [docs/SECRETS.md](docs/SECRETS.md) (da leggere prima di buildare da un altro PC).

## Il corso

| Area | Contenuto |
|---|---|
| **Test d'ingresso** | Stabilisce il livello di partenza (A2, B1 o B2). Le unità precedenti restano aperte e facoltative. |
| **Percorso** | 3 livelli (A2, B1, B2) da 10 unità ciascuno; vedi [docs/CURRICULUM.md](docs/CURRICULUM.md). |
| **Ogni unità** | 7 lezioni: grammatica, lessico, lettura, ascolto, situazione reale, scrittura e parlato, test. Si passa all'unità successiva con il 70% al test, che si può fare anche subito per saltare l'unità. |
| **Esami** | Simulazioni in stile A2 Key, B1 Preliminary e B2 First, con parti a tempo, punteggio per parte e stima indicativa della scala Cambridge. |
| **Esercizi** | Scelta multipla, completamento, traduzione scritta, frasi da riordinare, key word transformation, word formation, correzione di errori, cloze (a scelta, aperto, word formation), testi con domande, ascolti a più voci, dettati, dialoghi da completare, frasi da ripetere a voce, risposte orali libere, testi scritti con autovalutazione e testo modello. |
| **Ripasso** | Ripetizione spaziata delle parole (intervalli di 1, 3, 7, 14, 30 e 60 giorni), esercizi sbagliati da rifare, allenamento per abilità. |
| **Risorse** | Schede di grammatica (dalle lezioni), dizionario, flashcard, verbi irregolari, phrasal verbs, falsi amici, modi di dire, connettivi, pronuncia per italiani; in più 24 liste di parole per tema (480 parole nuove), collocazioni, errori tipici degli italiani, come si dicono numeri/orari/prezzi, frasi utili per situazione e «Descrivi la foto» (stile Cambridge, con due foto da confrontare al B2). Ogni elenco ha un quiz veloce. Le parole hanno i sinonimi (carte, lezioni, suggerimento, dizionario); le flashcard sono a rotazione (parole delle unità sbloccate; quelle delle liste per tema dopo 5 unità superate del loro livello): mazzi da 20 divisi tra i tipi di parola, prima le mai viste e quelle viste da più tempo, mai le stesse carte in due mazzi di fila. |
| **Missioni e creature** | Ogni giorno 3 missioni (più un premio per averle fatte tutte), ogni settimana e ogni mese altre, scalate sul livello. I premi sono gettoni: 30 gettoni aprono una **scatola a sorpresa** con una creatura da collezionare (circa 78: animali, fantastici e mitologici, con qualche strizzata d'occhio alla cultura pop). Sei rarità: comune (bianco), non comune (verde), raro (azzurro), epico (viola), leggendario (oro), mitico (rosso con effetti). Ogni carta ha pronuncia, traduzione e una frase da imparare. Illustrazioni Noto Emoji (Apache 2.0, vedi [CREDITS.md](CREDITS.md)). |
| **Promemoria** | Una notifica al giorno (default 19:00, scelta e on/off dal Profilo), solo se non hai ancora studiato: serie in pericolo, a che punto sei, missione del giorno. Notifiche locali, nessun server; dopo 14 giorni senza studiare smettono. |
| **Foto e schemi** | Circa 100 foto libere (Wikimedia Commons, incluse nell'app, ridotte a circa 25 KB l'una) per parole, testi di lettura e descrizioni; 13 schemi SVG (linee del tempo, strutture) nelle note di grammatica. Crediti in [CREDITS.md](CREDITS.md) e nel Profilo. Scelta e criteri in [docs/IMAGES.md](docs/IMAGES.md). |
| **Progressi** | Minuti di studio al giorno, serie, punteggio per abilità, livello stimato, traguardi. Niente vite e niente attese: si studia quanto si vuole. |
| **Voce** | Text-to-Speech del telefono (gratuito): nei dialoghi ogni speaker ha una voce maschile o femminile a seconda del nome (o del genere indicato nei contenuti), con accenti diversi; riconoscimento vocale per il parlato. Nessuna API a pagamento. |
| **Durante gli esercizi** | Tasto **INDIETRO** per tornare ai passi precedenti (la risposta e il punteggio vengono annullati), tasto **suggerimento** per aprire grammatica, parole con traduzione ed esempi e frasi utili dell'unità (non nei test e negli esami), regolatori della voce: velocità normale, velocità della tartaruga e pausa tra le parole; la tartaruga dice una parola alla volta, ben staccata, anche negli ascolti. Negli ascolti il lettore ha pausa/riprendi, frase avanti e indietro e uno slider di posizione; se cambi velocità mentre ascolti, la frase in corso riparte subito con la nuova velocità (negli esami restano gli ascolti contati e non si naviga a ascolti finiti). |

**Quanto ci vuole.** Cambridge stima circa 200 ore guidate per livello CEFR: da A2 a B2 sono 300-400 ore. Con 1 ora al giorno servono 10-12 mesi; con 2 ore circa 6. Il corso contiene circa 67 ore di materiale nuovo più 7 di esami: è lo scheletro completo, da affiancare a molta esposizione all'inglese (serie, podcast, letture) e da arricchire nel tempo con nuove unità pubblicate su Supabase.

Il riconoscimento vocale e l'autovalutazione aiutano, ma non sostituiscono un insegnante per scrittura e parlato. Per questo ci sono i testi modello e le checklist.

## Architettura

```text
www/                       l'app (HTML/CSS/JS senza dipendenze), caricata nella WebView
  content/course.js        snapshot dei contenuti incluso nell'APK (GENERATO da tools/content.js)
  img/v/*.svg              scene illustrate (paesaggi, situazioni); gli oggetti semplici usano un'emoji
  js/core/
    repo.js                unico accesso ai contenuti: snapshot + delta da Supabase in cache
    store.js               progressi (localStorage) + merge tra dispositivi
    cloud.js               Supabase: login, sincronizzazione, aggiornamento contenuti (solo fetch)
    engine.js              lezioni/test/esami/ripasso -> sequenze di step
    speech.js              voce: ponte Android o fallback del browser
  js/ui/                   schermate (auth, percorso, ripasso, risorse, profilo) e runner delle sessioni
content/                   SORGENTE dei contenuti (JSON): unità, esami, test d'ingresso, risorse
android/                   guscio nativo: WebView + TTS + riconoscimento vocale + deep link delle email + aggiornamento dell'app
supabase/migrations/       schema del database (applicato al progetto "babbol")
tools/                     content.js (valida/pubblica), e2e.js (test), make-icon.js (icone dalla mascotte), svg-preview.js, docker/Dockerfile
docs/                      CONTENT_SCHEMA.md, CURRICULUM.md, AUTHORING.md, DATA_MODEL.md
```

### Supabase (progetto `babbol`, eu-central-1, piano gratuito)

| Elemento | Scopo |
|---|---|
| `content` | Una riga per unità, lezione, esame, test d'ingresso, risorsa. Ogni modifica prende un nuovo `rev`. |
| `get_course_changes(since)` | Restituisce solo ciò che è cambiato dopo `since`, in una richiesta. |
| `user_progress` | Una riga per utente (stato JSON), protetta da RLS. |
| `save_progress(state, base_rev)` | Salva i progressi; se un altro dispositivo ha salvato nel frattempo, restituisce lo stato del server e l'app unisce. |
| `delete_my_account()` | Cancellazione dell'account (richiesta da Google Play). |
| `publish_content(key, rows)` | Pubblicazione dal repository: solo un utente autenticato registrato in `private.publishers` e con la chiave segreta. L'avviso dell'advisor su questa funzione è atteso. |

**Sicurezza** (migrazioni 007 e 008): chi non ha fatto l'accesso non ha nessun permesso su tabelle, sequenze e funzioni; chi l'ha fatto legge i contenuti, legge e scrive solo la propria riga dei progressi e può solo inviare segnalazioni (mai leggerle). Le cose create in futuro non ricevono permessi automatici. RLS è attivo su ogni tabella; non è forzato sul proprietario perché le funzioni `security definer` ne hanno bisogno. Gli avvisi dell'advisor su `delete_my_account`, `report_issue` e `publish_content` sono attesi: devono essere eseguibili dagli utenti autenticati, e ognuna controlla chi la chiama.

**Richieste per utente**:
- token rinnovato solo quando scade
- contenuti controllati al massimo una volta al giorno (solo delta)
- progressi letti al login e al massimo ogni 6 ore, salvati solo se cambiati e al massimo ogni 3 minuti, più all'uscita.

In pratica 5-15 richieste al giorno.

## Lavorare al progetto (tutto in Docker, niente da installare)

```bash
docker build -t babbol-build tools/docker                                        # una volta
docker run --rm -v "$PWD":/app babbol-build node tools/content.js validate       # controlla i contenuti
docker run --rm -v "$PWD":/app babbol-build node tools/content.js publish        # carica su Supabase + snapshot
docker run --rm -v "$PWD":/app babbol-build node tools/e2e.js                    # test end-to-end (FULL=1 per tutte le lezioni)
docker run --rm -v "$PWD":/app babbol-build node tools/svg-preview.js            # anteprima delle illustrazioni
docker run --rm -v "$PWD":/app babbol-build ./build.sh                           # -> dist/babbol-debug.apk
```

Su Windows con Git Bash usa `MSYS_NO_PATHCONV=1` e `"$(pwd -W)"` al posto di `"$PWD"`.
Screenshot e APK finiscono nella cartella del progetto (`build/shots/`, `dist/`).

## Aggiornamento dell'app dall'app

All'avvio l'app (solo su Android) chiede a GitHub l'ultima release, con una sola richiesta e senza account. Se la versione è più recente di quella installata, mostra una finestra con le novità: **AGGIORNA ORA** scarica `babbol.apk`, ne controlla dimensione e SHA-256 e apre l'installatore di Android, che chiede conferma. **PIÙ TARDI** rimanda per 12 ore la stessa versione. Dal Profilo, **Cerca aggiornamenti** controlla a richiesta.

- **Come pubblicare una versione** che le app riconoscono: tag uguale al numero di versione (`1.2.1`), allegato chiamato esattamente `babbol.apk`, versione del manifest (`android:versionName`, `versionCode` più alto) e di `www/js/core/boot.js` coerenti: `build.sh` si ferma se non lo sono.
- **Note della release**: sono quelle mostrate nella finestra (elenco con `- `, grassetto con `**`). Il testo dopo `**Installazione` non viene mostrato.
- **Sicurezza**: Android installa l'aggiornamento solo se l'APK è firmato con la stessa chiave di quello installato (`android/debug.keystore`, vedi sotto). Il guscio scarica solo da `github.com/GiuseppeBellamacina/babbol/releases/download/`.
- **Primo aggiornamento**: chi ha una versione senza questa funzione (fino alla 1.1.x) deve installare a mano la prima volta; da lì in poi si aggiorna dall'app.
- **Permesso**: la prima volta Android chiede di consentire a Babbol di installare app; l'app apre da sola la schermata giusta.
- Se l'installazione automatica non riesce, c'è il pulsante per scaricare l'APK dal browser.

## Aggiornare i contenuti senza aggiornare l'app

**Dal repository (consigliato).** Modifica i JSON in `content/` seguendo [docs/AUTHORING.md](docs/AUTHORING.md), poi lancia `content.js publish`.
- Vengono caricate solo le righe cambiate.
- Ciò che hai tolto viene segnato come eliminato.
- Le app scaricano le modifiche entro 24 ore.

Servono due cose, entrambe in `.secrets/` (fuori da git): la chiave di pubblicazione (`publish-key`) e l'account publisher (`publisher-login`: email e password su due righe; l'utente deve essere registrato in `private.publishers`). Se mancano su un PC nuovo, si recuperano dal database (tabella `private.secrets`, vedi [docs/SECRETS.md](docs/SECRETS.md)); in alternativa si passano come variabili d'ambiente `BABBOL_PUBLISH_KEY`, `BABBOL_PUBLISHER_EMAIL`, `BABBOL_PUBLISHER_PASSWORD`.

**Dal dashboard Supabase.** Si modifica il campo `data` della riga nella tabella `content` (Table Editor).
- Il `rev` si aggiorna da solo.
- Per eliminare qualcosa si imposta `deleted = true`, non si cancella la riga.

Ricordati poi di riportare la modifica in `content/`, altrimenti il prossimo `publish` la sovrascrive.

## Segnalazioni di errori

Ogni esercizio (non test ed esami) ha il pulsante **bandierina** in alto: l'utente descrive il problema e la segnalazione arriva nella tabella `issue_reports` di Supabase (una sola richiesta; se è offline resta in coda e parte da sola).
- Si leggono dal dashboard: Table Editor > `issue_reports`. Il campo `ref` è la lezione, `step` l'esercizio, `note` il testo dell'utente.
- Dopo la correzione si imposta `done = true`.
- Limite: 20 segnalazioni al giorno per utente (funzione `report_issue`, migrazione `006_issue_reports.sql`).

## Posta e premi speciali

Un premio (messaggio con emoji, gettoni e/o una carta) si manda inserendo una riga in `rewards_mail` (SQL editor di Supabase, migrazione `010_mailbox.sql`). L'app la mostra nella card "Hai un premio!" del Percorso; quando l'utente la riscatta la riga viene eliminata dal server.

```sql
insert into public.rewards_mail (user_id, title, message, coins, animal_id)
select id, 'Titolo (max 80)', 'Messaggio, anche con emoji (max 500)', 50, null   -- animal_id: id di una creatura in www/js/data/animals.js, facoltativo
from auth.users where email = 'persona@example.com';
```
- Serve almeno `coins > 0` o un `animal_id`; massimo 1000 gettoni per premio.
- L'app controlla la posta all'avvio e al ritorno in primo piano (al massimo ogni 30 minuti): il premio compare solo dopo l'aggiornamento all'1.6.0.

## Da fare nel dashboard Supabase

1. **Authentication > URL Configuration > Redirect URLs**: aggiungi `babbol://auth-callback`. Serve perché i link nelle email aprano l'app.
2. **SQL Editor**: esegui `supabase/migrations/004_delete_my_account.sql`. Il server MCP non permette di applicarla automaticamente.
3. **Email**: il servizio email integrato di Supabase manda le email solo ai membri del team del progetto, e circa 2 all'ora. Prima di aprire l'app ad altri utenti:
   - collega uno SMTP in Authentication > Emails > SMTP Settings (per esempio Brevo, piano gratuito)
   - traduci in italiano i template delle email.

## Scelte e limiti

- **Ibrido (WebView) e non Kotlin/Compose**: la logica e la UI sono testate davvero in un browser headless, e il guscio Java è minimo.
- **Guscio nativo non provato su un telefono vero**: lo si compila nel container, ma non c'è un emulatore (in Docker su Windows servirebbe KVM).
  - Deep link delle email, voci dei dialoghi e microfono vanno provati sul dispositivo.
  - Il contratto JS<->Java è verificato con un ponte simulato.
- **Voce dei dialoghi**: dipende dalle voci inglesi installate sul telefono (Impostazioni > Sintesi vocale). Se manca la voce US, si sente comunque il tono diverso.
- **Chiave di firma**: l'APK è firmato con `android/debug.keystore`, fuori da git perché chi la possiede può firmare finti aggiornamenti dell'app.
  - **Backup**: la chiave sta anche nel database (`private.secrets`, segreto `android-keystore`). Se `android/debug.keystore` manca, `build.sh` si ferma con un errore e non ne crea una nuova (gli APK firmati con una chiave diversa non si installano sopra quelli già sui telefoni: bisogna disinstallare e si perdono i dati locali). Per un progetto nuovo senza utenti: `BABBOL_NEW_KEYSTORE=1 ./build.sh`.
  - Per il Play Store serve una chiave di release, da tenere anch'essa fuori da git.
