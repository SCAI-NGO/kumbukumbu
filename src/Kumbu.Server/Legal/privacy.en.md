# Privacy statement

This statement says what this Kumbu² server stores about you, why, and for how long. Kumbu² is free software; this server is run by the operator named in the imprint, who is the controller of your data under the General Data Protection Regulation (GDPR).

<!-- if:contact -->
For questions and requests about your data, write to {{contact}}.
<!-- end -->
<!-- if:nocontact -->
For questions and requests about your data, contact the operator named in the imprint.
<!-- end -->

## What is stored, and why

**Your account.** Your username, your display name, your role, when the account was created and when you last signed in. Your password itself is never stored, only what is needed to check it. This is needed to provide the service you use (Art. 6(1)(b) GDPR).

**Your notes and files.** They are stored encrypted, under keys that only your password, your sessions and the keys and connections you create can open. Their content, names and paths can't be read in the database, not even by the operator. Who shares a vault with whom, and when, is stored in the clear, so that sharing works.

**Drives.** If you add a drive, this server fetches its files from your WebDAV server, such as a Nextcloud, with the sign-in you saved, and keeps only an encrypted index of them. If you also allow changes, it keeps an encrypted copy of what it changes or deletes there, for 30 days or, if you choose, up to 90; you can delete these copies at once. A record of these changes (when, which file, by whom) is kept until you delete your account. Only you can read the copies and the record, not the operator.

**Your sessions.** Signing in sets one cookie, `__Host-kumbu_session`. It holds a random secret and is strictly necessary for signing in. A session ends after 30 minutes without use and after 12 hours at most; if you choose to stay signed in, after 7 days without use and after 30 days at most. For each session the server keeps when it was last used and the kind of browser and system ("Firefox on Linux"), worked out from what your browser sends and not kept beyond that, so that you can see and end your sessions in Settings.

<!-- if:publish -->
**Published notes.** Opening the link of a published note or skill sets a cookie, `kumbu_reader` or `kumbu_skill`, that holds only the link's code and is sent only to that page.
<!-- end -->

**Activity.** For each vault the server counts how many files its people and their agents wrote per hour, for {{activityDays}} days. The counts are encrypted under the vault's key: only those with access to the vault can read them.

**IP addresses.** Kumbu² keeps no access log and writes no IP address to disk. It holds your address in memory for a few minutes to limit failed sign-ins and similar attempts, which protects the accounts against guessing (Art. 6(1)(f) GDPR).

<!-- if:accessrequests -->
**Requests for access.** If you ask for access with the form on the sign-in page, the server keeps your name, your e-mail address and your message, so that an admin can decide whether to invite you (Art. 6(1)(b) GDPR). Only admins can read them. An answered request is deleted at once, an unanswered one after {{accessRequestDays}} days. If you are invited, your name becomes the invitation's note, and the admin writes to you from their own e-mail.
<!-- end -->

**On your device.** The app keeps your choices (language, theme, text size, the width of panels, how you sorted a table or folded a block) in your browser's storage, and its own files in the browser's cache, so that it starts quickly. If you turn on offline mode (Settings, This device), an encrypted copy of the vaults you choose stays in your browser.
<!-- if:python -->
Python blocks run in your browser alone: their code and data go neither to the server nor anywhere else.
<!-- end -->

<!-- if:novoice -->
**No tracking.** Kumbu² uses only the cookies above, which are strictly necessary. It has no analytics, no advertising and no tracking, and it loads nothing from other servers, no fonts, scripts or images: the browser may connect to this server only. That is why it asks for no consent to cookies.
<!-- end -->
<!-- if:voice -->
**No tracking.** Kumbu² uses only the cookies above, which are strictly necessary. It has no analytics, no advertising and no tracking, and it loads nothing from other servers, no fonts, scripts or images: the browser connects to this server only, and, while you dictate or have a note read aloud, to ElevenLabs (see below). That is why it asks for no consent to cookies.
<!-- end -->

## When data leaves this server

Only when you or the operator decide so:

- **Your agents and apps.** An AI assistant or another app that you connect with a key or a connection reads and writes what you allow it to. What it does with that data is up to its provider, whom you chose.
- **Sharing.** A vault you share can be read by those you share it with; a note you publish, by anyone with its link.
<!-- if:curl -->
- **Fetching from the web.** If you let an agent fetch from the web, this server asks the sites you entered for what the agent names, with the keys you saved. The sites see the request coming from this server. A log of the fetches (who, when, which site, how much) is kept for 90 days.
<!-- end -->
<!-- if:embeddings -->
- **Semantic search with an external provider.** By default search runs on this server. If a vault's owner, or the operator, chose an external provider for a vault, the text of its notes and its search queries go to that provider.
<!-- end -->
<!-- if:aiactions -->
- **AI actions.** When you run an AI action, what it works on goes from this server to the provider of the model that runs it: a note's text or the part you selected, the linked notes you added, the vault's glossary and yours, a picture, or the pages of a PDF. Nothing goes before you start one. What the provider does with it, its own privacy policy says. The draft of notes made from a PDF is stored encrypted, so that only you can open it, until you save or delete it, and for at most 30 days after the reading last went on.
<!-- end -->
<!-- if:voice -->
- **Dictation and reading aloud.** While you dictate, the sound of your microphone goes from your browser straight to ElevenLabs (ElevenLabs Inc.), which turns it into text; while you have a note read aloud, its text goes there and comes back as speech. Your browser's IP address goes with it. Nothing goes while you do neither, and nothing of it passes through this server.
<!-- end -->
<!-- if:voiceus -->
  ElevenLabs processes it outside the EU, mainly in the USA.
<!-- end -->
<!-- if:voiceeu -->
  ElevenLabs processes it in the EU.
<!-- end -->
<!-- if:voicein -->
  ElevenLabs processes it in India.
<!-- end -->
<!-- if:voicesg -->
  ElevenLabs processes it in Singapore.
<!-- end -->
<!-- if:voicezero -->
  The operator has ElevenLabs keep none of it (zero retention mode).
<!-- end -->
<!-- if:voicelogged -->
  ElevenLabs keeps it as its own privacy policy says.
<!-- end -->
<!-- if:marketplaces -->
- **Skill marketplaces.** When you browse them, the server fetches lists of skills from GitHub. Nothing about you is sent.
<!-- end -->

## How long

Your data is kept as long as your account. Deleting your account deletes your vaults, keys, connections and sessions with it; if you choose, the members of a vault you share keep it, read-only, for 7 more days. A deleted note stays in the trash for 30 days, each note keeps its last 10 versions, and checkpoints stay until you remove them. The operator's backups may keep data for as long as they are kept.

## Your rights

You have the right of access, rectification, erasure, restriction of processing, data portability and objection (Art. 15 to 21 GDPR). Much of it you can do yourself: export your vaults (Settings, Account, Data), change or delete notes, and delete your account. For anything else, contact the operator. You also have the right to lodge a complaint with a data protection supervisory authority, in particular in the EU member state where you live or work.
