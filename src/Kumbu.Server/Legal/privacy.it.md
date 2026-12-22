# Informativa sulla privacy

Questa informativa dice che cosa questo server Kumbu² conserva su di te, perché e per quanto tempo. Kumbu² è software libero; questo server è gestito dal gestore indicato nelle note legali, titolare del trattamento dei tuoi dati ai sensi del Regolamento generale sulla protezione dei dati (GDPR).

<!-- if:contact -->
Per domande e richieste sui tuoi dati, scrivi a {{contact}}.
<!-- end -->
<!-- if:nocontact -->
Per domande e richieste sui tuoi dati, rivolgiti al gestore indicato nelle note legali.
<!-- end -->

## Che cosa si conserva, e perché

**Il tuo account.** Il tuo nome utente, il nome visualizzato, il tuo ruolo, quando è stato creato l’account e quando hai fatto l’ultimo accesso. La tua password non viene mai conservata, solo quanto serve per verificarla. Serve a fornire il servizio che usi (art. 6, par. 1, lett. b GDPR).

**Le tue note e i tuoi file.** Sono conservati cifrati, con chiavi che possono aprire solo la tua password, le tue sessioni e le chiavi e connessioni che crei. Il loro contenuto, i nomi e i percorsi non sono leggibili nel database, nemmeno dal gestore. Chi condivide un vault con chi, e da quando, è conservato in chiaro, perché la condivisione funzioni.

**Unità.** Se aggiungi un’unità, questo server recupera i suoi file dal tuo server WebDAV, per esempio un Nextcloud, con l’accesso che hai salvato, e ne conserva solo un indice cifrato. Se consenti anche le modifiche, conserva una copia cifrata di ciò che vi modifica o elimina, per 30 giorni o, se lo scegli, fino a 90; puoi eliminare queste copie subito. Un registro di queste modifiche (quando, quale file, da parte di chi) viene conservato finché non elimini il tuo account. Solo tu puoi leggere le copie e il registro, non il gestore.

**Le tue sessioni.** L’accesso imposta un cookie, `__Host-kumbu_session`. Contiene un segreto casuale ed è strettamente necessario per l’accesso. Una sessione termina dopo 30 minuti senza uso e al massimo dopo 12 ore; se scegli di restare connesso, dopo 7 giorni senza uso e al massimo dopo 30 giorni. Per ogni sessione il server conserva quando è stata usata l’ultima volta e il tipo di browser e di sistema («Firefox on Linux»), ricavato da ciò che invia il tuo browser, che non viene conservato, così puoi vedere e chiudere le tue sessioni nelle Impostazioni.

<!-- if:publish -->
**Note pubblicate.** Aprire il link di una nota o di una skill pubblicata imposta un cookie, `kumbu_reader` o `kumbu_skill`, che contiene solo il codice del link e viene inviato solo a quella pagina.
<!-- end -->

**Attività.** Per ogni vault il server conta quanti file hanno scritto ogni ora le sue persone e i loro agenti, per {{activityDays}} giorni. I conteggi sono cifrati con la chiave del vault: li può leggere solo chi ha accesso al vault.

**Indirizzi IP.** Kumbu² non tiene alcun registro degli accessi e non scrive indirizzi IP su disco. Tiene il tuo indirizzo in memoria per pochi minuti per limitare gli accessi falliti e tentativi simili, il che protegge gli account da chi tira a indovinare (art. 6, par. 1, lett. f GDPR).

<!-- if:accessrequests -->
**Richieste di accesso.** Se chiedi l’accesso con il modulo della pagina di accesso, il server conserva il tuo nome, il tuo indirizzo e-mail e il tuo messaggio, perché un amministratore decida se invitarti (art. 6, par. 1, lett. b GDPR). Solo gli amministratori possono leggerli. Una richiesta con risposta viene eliminata subito, una senza risposta dopo {{accessRequestDays}} giorni. Se vieni invitato, il tuo nome diventa la nota dell’invito, e l’amministratore ti scrive dalla propria posta.
<!-- end -->

**Sul tuo dispositivo.** L’app conserva le tue scelte (lingua, tema, dimensione del testo, larghezza dei pannelli, come hai ordinato una tabella o chiuso un blocco) nella memoria del browser, e i propri file nella cache del browser, per avviarsi in fretta. Se attivi la modalità offline (Impostazioni, Questo dispositivo), una copia cifrata dei vault che scegli resta nel tuo browser.
<!-- if:python -->
I blocchi Python girano solo nel tuo browser: il loro codice e i loro dati non vanno né al server né altrove.
<!-- end -->

<!-- if:novoice -->
**Nessun tracciamento.** Kumbu² usa solo i cookie qui sopra, strettamente necessari. Non ha statistiche, pubblicità né tracciamento, e non carica nulla da altri server, né font, né script, né immagini: il browser può collegarsi solo a questo server. Per questo non chiede il consenso ai cookie.
<!-- end -->
<!-- if:voice -->
**Nessun tracciamento.** Kumbu² usa solo i cookie qui sopra, strettamente necessari. Non ha statistiche, pubblicità né tracciamento, e non carica nulla da altri server, né font, né script, né immagini: il browser si collega solo a questo server e, mentre detti o ti fai leggere una nota ad alta voce, a ElevenLabs (vedi sotto). Per questo non chiede il consenso ai cookie.
<!-- end -->

## Quando i dati lasciano questo server

Solo quando lo decidi tu o il gestore:

- **I tuoi agenti e le tue app.** Un assistente IA o un’altra app che colleghi con una chiave o una connessione legge e scrive ciò che gli permetti. Che cosa faccia con quei dati dipende dal suo fornitore, che hai scelto tu.
- **Condivisione.** Un vault che condividi lo possono leggere le persone con cui lo condividi; una nota che pubblichi, chiunque abbia il suo link.
<!-- if:curl -->
- **Recupero dal web.** Se permetti a un agente di recuperare dati dal web, questo server chiede ai siti che hai inserito, con le chiavi che hai salvato, ciò che l’agente indica. I siti vedono la richiesta arrivare da questo server. Un registro dei recuperi (chi, quando, quale sito, quanto) viene conservato per 90 giorni.
<!-- end -->
<!-- if:embeddings -->
- **Ricerca semantica presso un fornitore esterno.** Di norma la ricerca gira su questo server. Se il proprietario di un vault, o il gestore, ha scelto un fornitore esterno per un vault, il testo delle sue note e le sue ricerche vanno a quel fornitore.
<!-- end -->
<!-- if:aiactions -->
- **Azioni IA.** Quando avvii un’azione IA, ciò su cui lavora va da questo server al fornitore del modello che la esegue: il testo di una nota o la parte selezionata, le note collegate che hai aggiunto, il glossario del vault e il tuo, un’immagine o le pagine di un PDF. Nulla esce prima che tu ne avvii una. Che cosa ne fa il fornitore lo dice la sua informativa sulla privacy. La bozza delle note ricavate da un PDF viene conservata cifrata, così che solo tu possa aprirla, finché non la salvi o la elimini, e al massimo per 30 giorni dall’ultimo passo della lettura.
<!-- end -->
<!-- if:voice -->
- **Dettatura e lettura ad alta voce.** Mentre detti, il suono del tuo microfono va dal browser direttamente a ElevenLabs (ElevenLabs Inc.), che lo trasforma in testo; mentre ti fai leggere una nota, il suo testo va lì e torna come voce. Con esso va l’indirizzo IP del tuo browser. Finché non fai né l’una né l’altra cosa non parte nulla, e nulla passa per questo server.
<!-- end -->
<!-- if:voiceus -->
  ElevenLabs lo elabora fuori dall’UE, soprattutto negli Stati Uniti.
<!-- end -->
<!-- if:voiceeu -->
  ElevenLabs lo elabora nell’UE.
<!-- end -->
<!-- if:voicein -->
  ElevenLabs lo elabora in India.
<!-- end -->
<!-- if:voicesg -->
  ElevenLabs lo elabora a Singapore.
<!-- end -->
<!-- if:voicezero -->
  Il gestore chiede a ElevenLabs di non conservarne nulla (modalità a conservazione zero).
<!-- end -->
<!-- if:voicelogged -->
  ElevenLabs lo conserva secondo la propria informativa sulla privacy.
<!-- end -->
<!-- if:marketplaces -->
- **Marketplace di skill.** Quando li sfogli, il server scarica elenchi di skill da GitHub. Nulla su di te viene inviato.
<!-- end -->

## Per quanto tempo

I tuoi dati restano finché esiste il tuo account. Eliminare l’account elimina con esso i tuoi vault, chiavi, connessioni e sessioni; se vuoi, i membri di un vault che condividi lo tengono ancora 7 giorni, in sola lettura. Una nota eliminata resta 30 giorni nel cestino, ogni nota tiene le sue ultime 10 versioni, e i punti di ripristino restano finché non li togli. I backup del gestore possono contenere dati per tutto il tempo in cui vengono conservati.

## I tuoi diritti

Hai diritto di accesso, rettifica, cancellazione, limitazione del trattamento, portabilità e opposizione (artt. da 15 a 21 GDPR). Molto puoi farlo da solo: esportare i tuoi vault (Impostazioni, Account, Dati), modificare o eliminare note ed eliminare il tuo account. Per tutto il resto, rivolgiti al gestore. Hai anche il diritto di proporre reclamo a un’autorità di controllo per la protezione dei dati, in particolare nello Stato membro dell’UE in cui vivi o lavori.
