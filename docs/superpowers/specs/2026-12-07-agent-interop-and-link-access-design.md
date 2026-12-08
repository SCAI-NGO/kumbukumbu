# Agent interop and link access (Run 1, WS10)

- **Date:** 2026-12-07
- **Items:** T4 (publish with an expiry and a password), A1 (`history --since last`), A2 (tool schemas for strict clients), and ChatGPT's default sign-in
- **Records:** [0128](../../adr/0128-a-published-link-may-expire-and-ask-for-a-password.md), [0129](../../adr/0129-history-since-last-keeps-a-cursor-per-credential.md), [0130](../../adr/0130-oauth-clients-may-sign-in-with-private-key-jwt.md)

## 1. Tool schemas for strict clients (A2)

**Found.** The MCP SDK describes an optional string parameter as `"type": ["string", "null"], "default": null`. OpenAI's strict mode and Gemini's schema subset refuse a type array and a `null` default; Gemini CLI and Copilot dropped or refused `write`, `edit`, `replace`, `board` and `upload`.

**Decision.** After the app is built, every tool's input schema is narrowed (`PortableSchema.Of`): a type array of one type and `null` becomes that type, a `null` default goes, recursively through `properties` and `items`. A test (`PortableSchemaTests`) fails on any of `anyOf`, `oneOf`, `allOf`, `not`, `$ref`, `$defs`, `definitions`, `additionalProperties`, `patternProperties`, `const`, a type that isn't one string, or a `null` default, so a new tool can't bring them back. *Why:* an optional field left out means the same as `null` to our tools, and the narrowed schema is what every client takes; rewriting the SDK's generator lost, as it would need a fork.

**Hand tests (Chris, 2026-12-08):** ChatGPT (web, default authentication), Gemini CLI, Codex, GitHub Copilot in VS Code, LM Studio. The README's "Other MCP clients" gives each one's configuration.

## 2. ChatGPT's default sign-in (CIMD with private_key_jwt)

**Found** (staging log, 2026-12-07 21:38 UTC): `Client metadata of chatgpt.com refused: not_public_client`. ChatGPT's metadata document declares `token_endpoint_auth_method: private_key_jwt`, RS256, `jwks_uri` on chatgpt.com; Kumbu² took only `none`. DCR worked because it registers a public client.

**Decision** (Chris: "support CIMD properly"): ADR 0130. A document may declare `private_key_jwt` with a same-origin `jwks_uri` and RS256, PS256 or ES256; codes and refresh tokens of such a client are bound to it, and `/token` takes them only with a valid client assertion. The JWKS is fetched with the metadata client (public addresses only, no redirects, 64 KiB, cached an hour). Each refusal of a document now has an honest sentence on the consent page in all eight languages (authentication method, keys, or the document itself with its reason) instead of "the app could not be identified".

## 3. `history <folder> --since last` (A1)

**Decision:** ADR 0129. A cursor per API key, connected app or WebDAV share, per vault and folder, in `history_cursors` (`user`, `credential`, `vault`, `scope`, `at`): `scope` is `/` for the root or the folder's vault-keyed path id, never its name. The call lists writes, moves and removals by others below the folder since the cursor, then sets it to now; the first call only starts it. One note, a session or the dev token: refused with a sentence that names `--since 1h`. Cursors go with the vault and the account, and after a year unused.

## 4. Publish with an expiry and a reader password (T4)

**Decision:** ADR 0128.

**Expiry.** `PublicationDocument.expires` (plain) and `PublicationEntry.ExpiresAt` (sealed record, for the owner's views). Set at publishing (REST `expiresAt`, `sh publish add --expires 12h|30d|2w|<UTC time>`, the dialog's "Link works": until unpublished, a day, a week, 30 or 90 days), changed with `PUT /api/publication-expiry/{vault}/{path}` and `sh publish expires <note> <T>|never`. It must lie ahead. The reader endpoint, files and AI links treat an expired copy as a withdrawn one (`404`, the same sentence); the copy stays. *Why not delete at expiry:* the owner could not bring the same link back.

**Reader password.** `ReaderSlot.Lock` = Argon2id salt and output (`ReaderPasswords`); `PublicationEntry.Locked` for the owner's views. Set at publishing (`readerPassword`, the dialog's "Ask readers for a password"), changed or removed with `PUT /api/publication-password/{vault}/{path}` (Link settings), never by `sh`. The reader endpoint:

1. opens the copy with the code as before (limits, switch, owner active);
2. a locked copy opens with the cookie's proof (`code.proof`, proof = HKDF-SHA256 of the lock's output, salt the code, label `kumbu/v1/publication-reader-proof`), else with `password` in the body;
3. no proof and no password: `403 reader-password-needed`, the cookie cleared;
4. a password: at most 5 tries a minute per publication (keyed by lookup id, from any address), then Argon2id; wrong: `403 reader-password-wrong`, counted as a wrong code, the cookie cleared; right: the copy, and a cookie with the proof.

An update of the copy keeps the slot, so the password and the expiry stay. A new password makes a new lock, which voids every proof.

**Who may change what.** Widening (later expiry or none, a new password or none) takes the password window and the publishing right; narrowing (an earlier expiry, a first password) takes neither, as Unpublish.

**Web.** Publish dialog: "Link works" and "Ask readers for a password" with a password field (8 characters at least, hint to send it another way than the link); after publishing it says when the link stops and that readers need the password. The publication bar adds "link works until …" / "the link expired …" and "asks for a password", and **Link settings** (while publishing is on), a dialog with the expiry and the password. The reader page asks for the password after the code opened a locked link; a reload whose proof is stale asks for the code again (the code is no longer known to the page).

## Manual verification

1. ChatGPT on the web: add a connection's URL with the default authentication; Allow; list vaults.
2. Gemini CLI, Codex, Copilot in VS Code, LM Studio with an API key as in the README: list vaults, write and edit a note.
3. An agent with a key: `history /Work --since last` twice, with a write by someone else between.
4. Publish with "For a day" and a reader password; open the link in a private window, give a wrong password, then the right one, reload; change the password in Link settings and reload the reader (asked again); set "Until you unpublish it".
5. `sh publish add <note> --expires 2h`, `publish ls`, `publish expires <note> never`.
