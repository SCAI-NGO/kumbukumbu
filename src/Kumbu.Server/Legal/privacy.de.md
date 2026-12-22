# Datenschutzerklärung

Diese Erklärung sagt, was dieser Kumbu²-Server über dich speichert, wozu und wie lange. Kumbu² ist freie Software; diesen Server betreibt die im Impressum genannte Betreiberin oder der dort genannte Betreiber, verantwortlich für deine Daten im Sinne der Datenschutz-Grundverordnung (DSGVO).

<!-- if:contact -->
Für Fragen und Anliegen zu deinen Daten schreib an {{contact}}.
<!-- end -->
<!-- if:nocontact -->
Für Fragen und Anliegen zu deinen Daten wende dich an den im Impressum genannten Betrieb.
<!-- end -->

## Was gespeichert wird, und wozu

**Dein Konto.** Dein Benutzername, dein Anzeigename, deine Rolle, wann das Konto angelegt wurde und wann du dich zuletzt angemeldet hast. Dein Passwort selbst wird nie gespeichert, nur was nötig ist, um es zu prüfen. Das ist nötig, um den Dienst zu erbringen, den du nutzt (Art. 6 Abs. 1 lit. b DSGVO).

**Deine Notizen und Dateien.** Sie werden verschlüsselt gespeichert, unter Schlüsseln, die nur dein Passwort, deine Sitzungen und die Schlüssel und Verbindungen öffnen, die du anlegst. Ihr Inhalt, ihre Namen und Pfade sind in der Datenbank nicht lesbar, auch nicht für den Betrieb. Wer einen Vault mit wem teilt, und seit wann, ist im Klartext gespeichert, damit das Teilen funktioniert.

**Laufwerke.** Wenn du ein Laufwerk hinzufügst, holt dieser Server dessen Dateien mit der von dir gespeicherten Anmeldung von deinem WebDAV-Server, etwa einer Nextcloud, und bewahrt davon nur einen verschlüsselten Index auf. Erlaubst du auch Änderungen, bewahrt er eine verschlüsselte Kopie dessen auf, was er dort ändert oder löscht, 30 Tage lang oder, wenn du es so einstellst, bis zu 90; du kannst diese Kopien jederzeit sofort löschen. Ein Protokoll dieser Änderungen (wann, welche Datei, durch wen) bleibt, bis du dein Konto löschst. Kopien und Protokoll kannst nur du lesen, nicht der Betreiber.

**Deine Sitzungen.** Die Anmeldung setzt ein Cookie, `__Host-kumbu_session`. Es enthält ein zufälliges Geheimnis und ist für die Anmeldung unbedingt erforderlich. Eine Sitzung endet nach 30 Minuten ohne Nutzung und spätestens nach 12 Stunden; wenn du angemeldet bleiben willst, nach 7 Tagen ohne Nutzung und spätestens nach 30 Tagen. Zu jeder Sitzung speichert der Server, wann sie zuletzt genutzt wurde, und die Art von Browser und System („Firefox on Linux“), ermittelt aus dem, was dein Browser sendet, das selbst nicht gespeichert wird, damit du deine Sitzungen in den Einstellungen sehen und beenden kannst.

<!-- if:publish -->
**Veröffentlichte Notizen.** Wer den Link einer veröffentlichten Notiz oder eines Skills öffnet, bekommt ein Cookie, `kumbu_reader` oder `kumbu_skill`, das nur den Code des Links enthält und nur an diese Seite geht.
<!-- end -->

**Aktivität.** Für jeden Vault zählt der Server, wie viele Dateien seine Leute und ihre Agenten pro Stunde geschrieben haben, {{activityDays}} Tage lang. Die Zählungen sind unter dem Schlüssel des Vaults verschlüsselt: Lesen können sie nur, die Zugang zum Vault haben.

**IP-Adressen.** Kumbu² führt kein Zugriffsprotokoll und schreibt keine IP-Adresse auf die Platte. Es hält deine Adresse ein paar Minuten im Speicher, um fehlgeschlagene Anmeldungen und ähnliche Versuche zu begrenzen; das schützt die Konten vor dem Erraten (Art. 6 Abs. 1 lit. f DSGVO).

<!-- if:accessrequests -->
**Zugangsanfragen.** Wenn du über das Formular auf der Anmeldeseite um Zugang bittest, speichert der Server deinen Namen, deine E-Mail-Adresse und deine Nachricht, damit ein Admin entscheiden kann, ob du eingeladen wirst (Art. 6 Abs. 1 lit. b DSGVO). Lesen können sie nur Admins. Eine beantwortete Anfrage wird sofort gelöscht, eine unbeantwortete nach {{accessRequestDays}} Tagen. Wirst du eingeladen, wird dein Name zur Notiz der Einladung, und der Admin schreibt dir aus dem eigenen E-Mail-Programm.
<!-- end -->

**Auf deinem Gerät.** Die App speichert deine Einstellungen (Sprache, Farbschema, Schriftgröße, die Breite von Leisten, wie du eine Tabelle sortiert oder einen Block eingeklappt hast) im Speicher deines Browsers und ihre eigenen Dateien im Cache des Browsers, damit sie schnell startet. Wenn du den Offline-Modus einschaltest (Einstellungen, Dieses Gerät), bleibt eine verschlüsselte Kopie der Vaults, die du wählst, in deinem Browser.
<!-- if:python -->
Python-Blöcke laufen allein in deinem Browser: Ihr Code und ihre Daten gehen weder an den Server noch sonst wohin.
<!-- end -->

<!-- if:novoice -->
**Kein Tracking.** Kumbu² verwendet nur die Cookies oben, die unbedingt erforderlich sind. Es hat keine Analyse, keine Werbung und kein Tracking und lädt nichts von anderen Servern, keine Schriften, Skripte oder Bilder: Der Browser darf sich nur mit diesem Server verbinden. Deshalb fragt es nicht um Einwilligung zu Cookies.
<!-- end -->
<!-- if:voice -->
**Kein Tracking.** Kumbu² verwendet nur die Cookies oben, die unbedingt erforderlich sind. Es hat keine Analyse, keine Werbung und kein Tracking und lädt nichts von anderen Servern, keine Schriften, Skripte oder Bilder: Der Browser verbindet sich nur mit diesem Server und, während du diktierst oder dir eine Notiz vorlesen lässt, mit ElevenLabs (siehe unten). Deshalb fragt es nicht um Einwilligung zu Cookies.
<!-- end -->

## Wann Daten diesen Server verlassen

Nur wenn du oder der Betrieb es so entscheiden:

- **Deine Agenten und Apps.** Ein KI-Assistent oder eine andere App, die du mit einem Schlüssel oder einer Verbindung anbindest, liest und schreibt, was du ihr erlaubst. Was sie mit diesen Daten tut, liegt bei ihrem Anbieter, den du gewählt hast.
- **Teilen.** Einen Vault, den du teilst, können die lesen, mit denen du ihn teilst; eine Notiz, die du veröffentlichst, alle mit ihrem Link.
<!-- if:curl -->
- **Abrufen aus dem Web.** Wenn du einem Agenten erlaubst, aus dem Web abzurufen, fragt dieser Server die Seiten, die du eingetragen hast, mit den Schlüsseln, die du gespeichert hast, nach dem, was der Agent nennt. Die Seiten sehen die Anfrage von diesem Server kommen. Ein Protokoll der Abrufe (wer, wann, welche Seite, wie viel) wird 90 Tage aufbewahrt.
<!-- end -->
<!-- if:embeddings -->
- **Semantische Suche bei einem externen Anbieter.** Standardmäßig läuft die Suche auf diesem Server. Hat die Eigentümerin oder der Eigentümer eines Vaults, oder der Betrieb, für einen Vault einen externen Anbieter gewählt, gehen der Text seiner Notizen und seine Suchanfragen an diesen Anbieter.
<!-- end -->
<!-- if:aiactions -->
- **KI-Aktionen.** Startest du eine KI-Aktion, geht das, womit sie arbeitet, von diesem Server an den Anbieter des Modells, das sie ausführt: der Text einer Notiz oder der markierte Teil, die verlinkten Notizen, die du dazugibst, das Glossar des Vaults und deines, ein Bild oder die Seiten eines PDFs. Bevor du eine startest, geht nichts hinaus. Was der Anbieter damit tut, steht in seiner eigenen Datenschutzerklärung. Der Entwurf der Notizen aus einem PDF wird verschlüsselt gespeichert, sodass nur du ihn öffnen kannst, bis du ihn speicherst oder löschst, höchstens aber 30 Tage nach dem letzten Leseschritt.
<!-- end -->
<!-- if:voice -->
- **Diktieren und Vorlesen.** Während du diktierst, geht der Ton deines Mikrofons von deinem Browser direkt an ElevenLabs (ElevenLabs Inc.), das ihn in Text umwandelt; während du dir eine Notiz vorlesen lässt, geht ihr Text dorthin und kommt als Sprache zurück. Die IP-Adresse deines Browsers geht mit. Solange du keins von beiden tust, geht nichts, und nichts davon läuft über diesen Server.
<!-- end -->
<!-- if:voiceus -->
  ElevenLabs verarbeitet es außerhalb der EU, vor allem in den USA.
<!-- end -->
<!-- if:voiceeu -->
  ElevenLabs verarbeitet es in der EU.
<!-- end -->
<!-- if:voicein -->
  ElevenLabs verarbeitet es in Indien.
<!-- end -->
<!-- if:voicesg -->
  ElevenLabs verarbeitet es in Singapur.
<!-- end -->
<!-- if:voicezero -->
  Der Betrieb lässt ElevenLabs nichts davon speichern (Zero-Retention-Modus).
<!-- end -->
<!-- if:voicelogged -->
  ElevenLabs speichert es, wie seine eigene Datenschutzerklärung sagt.
<!-- end -->
<!-- if:marketplaces -->
- **Skill-Marktplätze.** Wenn du sie durchsiehst, lädt der Server Listen von Skills von GitHub. Über dich wird nichts gesendet.
<!-- end -->

## Wie lange

Deine Daten bleiben, solange dein Konto besteht. Löschst du dein Konto, gehen deine Vaults, Schlüssel, Verbindungen und Sitzungen mit; wenn du willst, behalten die Mitglieder eines Vaults, den du teilst, ihn noch 7 Tage lang, nur zum Lesen. Eine gelöschte Notiz bleibt 30 Tage im Papierkorb, jede Notiz behält ihre letzten 10 Versionen, und Checkpoints bleiben, bis du sie entfernst. Die Sicherungen des Betriebs können Daten so lange enthalten, wie sie aufbewahrt werden.

## Deine Rechte

Du hast das Recht auf Auskunft, Berichtigung, Löschung, Einschränkung der Verarbeitung, Datenübertragbarkeit und Widerspruch (Art. 15 bis 21 DSGVO). Vieles davon kannst du selbst tun: deine Vaults exportieren (Einstellungen, Konto, Daten), Notizen ändern oder löschen und dein Konto löschen. Für alles andere wende dich an den Betrieb. Du hast außerdem das Recht, dich bei einer Datenschutz-Aufsichtsbehörde zu beschweren, insbesondere in dem EU-Mitgliedstaat, in dem du lebst oder arbeitest.
