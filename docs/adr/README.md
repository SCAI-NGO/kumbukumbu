# Architecture decision records

Each file here records one decision that shapes Kumbu²'s architecture, security model, data format or a lasting behaviour: its context, the decision, why, and what follows. [0001](0001-record-architecture-decisions.md) says why we keep them.

## How to add one

1. Copy [`template.md`](template.md) to `NNNN-short-title.md`, with the next free number.
2. Fill it in while the decision is fresh, the reasons and the options that lost included. One decision per record; link the spec for the detail.
3. Add it to the list below, in the same pull request as the change it decides.
4. A decision that changes an earlier one is a new record: mark the earlier one `Superseded by [NNNN](…)`, and leave its text as it was.

Records are public. A security decision says what we do and why, never which confidential review finding led to it.

## Records

| # | Decision | Status |
|---|---|---|
| [0001](0001-record-architecture-decisions.md) | Record architecture decisions | Accepted |
| [0002](0002-eidolon-core-as-a-host-agnostic-package.md) | Build the client's data layer as the Eidolon core, a host-agnostic package | Accepted |
| [0003](0003-the-browser-syncs-as-an-obsidian-device.md) | Treat the browser's copy exactly as an Obsidian device | Accepted |
| [0004](0004-offline-is-opt-in-per-device.md) | Make offline opt-in per device | Accepted |
| [0005](0005-offline-unlock-by-password.md) | Unlock the offline copy with the password, never a PIN | Accepted |
| [0006](0006-argon2id-through-a-kdf-port.md) | Derive the offline wrap with Argon2id, through a KDF port | Accepted |
| [0007](0007-a-version-counter-for-sealed-records.md) | Protect the offline copy's records against rollback with a version counter | Accepted |
| [0008](0008-password-change-keeps-other-devices-copies.md) | Keep other devices' offline copies on a password change, and show them | Accepted |
| [0009](0009-password-to-remove-a-copy-with-pending-changes.md) | Ask for the password before removing another device's copy with changes waiting | Superseded by [0042](0042-removing-another-devices-copy-always-asks-for-the-password.md) |
| [0010](0010-embeddings-stay-on-the-server.md) | Keep embeddings on the server; offline searches by words | Accepted |
| [0011](0011-large-attachments-on-demand.md) | Fetch large attachments on demand | Accepted |
| [0012](0012-no-move-or-rename-offline.md) | No moving or renaming while offline in 0.7.0 | Accepted |
| [0013](0013-discreet-vaults-are-never-mirrored.md) | Never keep a discreet vault offline | Accepted |
| [0014](0014-not-related-as-a-note-property.md) | Store "Not related" as a note property | Accepted |
| [0015](0015-unconfirmed-members-see-similarity.md) | Show similarity to vault members who haven't confirmed the embedding provider | Accepted |
| [0016](0016-synthesize-knowledge-as-a-system-skill.md) | Ship synthesize-knowledge as a system skill | Accepted |
| [0017](0017-published-is-a-window-of-its-own.md) | Published is a window of its own, with the bar's actions | Accepted |
| [0018](0018-compare-a-copy-by-its-note-version.md) | Compare a published copy by the note version it was made from | Proposed |
| [0019](0019-deactivation-removes-offline-copies.md) | Deactivating a user removes their offline copies | Proposed |
| [0020](0020-another-users-token-is-refused-not-wiped.md) | Answer a contact with another user's token with a refusal, not a wipe | Proposed |
| [0021](0021-the-service-worker-checks-what-it-serves.md) | Let the service worker serve a kept file only while its bytes are the build's | Superseded by [0043](0043-the-worker-answers-with-its-own-headers.md) |
| [0022](0022-one-module-wires-the-offline-mode.md) | One module wires the offline mode together | Proposed |
| [0023](0023-queries-run-whatever-the-browser-says.md) | Queries and mutations run whatever the browser says about the network | Proposed |
| [0024](0024-the-browsers-offline-closes-the-socket.md) | The browser's "offline" closes the sync socket | Proposed |
| [0025](0025-publishing-keeps-the-copied-version.md) | Publishing a note keeps the version it copied | Accepted |
| [0026](0026-a-query-is-a-note-its-arguments-bound-into-this.md) | A query is a note, its arguments bound into `this` | Accepted |
| [0027](0027-query-properties-are-parsed-once-per-content.md) | Queries run in memory over the unlocked vault, each note's properties parsed once per content | Accepted |
| [0028](0028-hubs-without-tag-count-only-kept-links.md) | `graph --hubs --without-tag` counts only the links of the notes kept | Accepted |
| [0029](0029-every-contact-checks-the-copys-owner-at-the-slot-port.md) | Every contact checks the copy's owner at the slot port, just before it goes out | Accepted |
| [0030](0030-depth-0-shows-its-list-too.md) | The publish dialog lists the note at depth 0 too, and keeps 0 as "this note only" | Accepted |
| [0031](0031-offline-words-search-scans-the-copy-in-memory.md) | Offline words search scans the copy's texts in memory | Accepted |
| [0032](0032-orphans-without-tag-count-only-kept-links.md) | `graph --orphans --without-tag` counts only the links of the notes kept | Accepted |
| [0033](0033-the-sign-in-page-asks-after-every-copy-kept-here.md) | The sign-in page asks after every copy kept here, whoever's it is | Accepted |
| [0034](0034-offline-queries-match-regular-expressions-in-linear-time.md) | Offline queries match regular expressions in linear time | Accepted |
| [0035](0035-summary-and-description-are-embedded-in-every-vault.md) | A note's `summary` and `description` are embedded in every vault | Superseded in part by [0054](0054-any-text-property-can-be-semantic.md) |
| [0036](0036-meaning-enters-a-query-through-its-frontmatter.md) | Meaning enters a query through its frontmatter, as a score the base can read | Accepted |
| [0037](0037-eidolon-is-published-from-the-kumbu-repository.md) | Eidolon is published from the Kumbu² repository, under the LGPL | Accepted |
| [0038](0038-what-1-0-promises.md) | What Kumbu² 1.0 promises | Accepted |
| [0039](0039-bases-follow-obsidian.md) | Bases follow Obsidian's semantics; Kumbu² only adds diagnostics | Superseded in part by [0041](0041-kumbu-doesnt-copy-obsidians-bugs.md) |
| [0040](0040-query-work-is-bounded-and-regexes-are-a-common-subset.md) | A query's work is bounded, and its regular expressions are a common subset | Accepted |
| [0041](0041-kumbu-doesnt-copy-obsidians-bugs.md) | Kumbu² doesn't copy Obsidian's bugs | Accepted |
| [0042](0042-removing-another-devices-copy-always-asks-for-the-password.md) | Removing another device's copy always asks for the password | Accepted |
| [0043](0043-the-worker-answers-with-its-own-headers.md) | Let the service worker answer a kept file with headers of its own | Accepted |
| [0044](0044-each-adoption-of-a-vault-has-its-own-epoch.md) | Give each adoption of a vault into the copy its own epoch | Accepted |
| [0045](0045-the-last-note-is-kept-in-the-copy-or-under-the-users-hash.md) | Keep the last note opened in the copy, or under the user's hash | Accepted |
| [0046](0046-a-transaction-never-ends-on-a-callers-token.md) | End no transaction on a caller's cancellation token | Accepted |
| [0047](0047-queries-run-in-memory-over-the-unlocked-vault.md) | Queries run in memory over the unlocked vault, never over a database index | Superseded by [0027](0027-query-properties-are-parsed-once-per-content.md) |
| [0048](0048-a-function-lives-where-its-domain-is.md) | A function lives where its domain is; frequency only shortens the way | Accepted |
| [0049](0049-the-editor-toolbar-writes-only-markdown.md) | The editor toolbar writes only Markdown | Accepted |
| [0050](0050-a-block-editor-writes-back-only-what-changed.md) | A block editor writes back only what changed, as plain Markdown | Accepted |
| [0051](0051-a-note-is-presented-as-slides-cut-at-its-thematic-breaks.md) | A note is presented as slides cut at its thematic breaks | Accepted |
| [0052](0052-a-table-keeps-its-settings-in-a-comment-and-raw-values-in-its-cells.md) | A table keeps its settings in a comment above it, and raw values in its cells | Accepted |
| [0053](0053-a-query-runs-where-its-vaults-data-is.md) | A query runs where its vault's data is | Accepted |
| [0054](0054-any-text-property-can-be-semantic.md) | Any text property can be semantic, flagged in Kumbu²'s own configuration | Accepted |
| [0055](0055-synthesis-ends-with-the-users-yes-to-its-links.md) | A synthesis run ends with the user's yes to its links | Superseded in part by [0069](0069-turned-down-synthesis-links-are-marked-not-left-as-proposed.md) |
| [0056](0056-a-chart-is-drawn-from-its-tables-settings.md) | A chart is drawn from its table's settings, by Kumbu²'s own SVG | Accepted |
| [0057](0057-the-agents-replace-is-the-web-apps-replace-across-notes.md) | The agents' replace is the web app's replace across notes | Accepted |
| [0058](0058-a-table-computes-columns-in-bases-language-and-writes-their-values-into-its-cells.md) | A table computes columns in Bases' language, and writes their values into its cells | Accepted |
| [0059](0059-python-runs-in-a-worker-that-connects-nowhere.md) | Python in a note runs in the browser, in a Worker that connects nowhere | Accepted |
| [0060](0060-the-server-fetches-only-from-sites-a-person-allowed.md) | The server fetches only from sites a person allowed, with that person's own keys | Superseded in part by [0071](0071-a-persons-fetch-sites-open-only-with-her-own-credentials.md) |
| [0061](0061-write-keeps-data-files-as-text.md) | `write` keeps data files as text, besides notes | Superseded in part by [0152](0152-write-keeps-python-scripts-anywhere.md) |
| [0062](0062-edit-appends-lines-to-a-data-file.md) | `edit` appends lines to a data file | Accepted |
| [0063](0063-a-query-view-keeps-its-chart-in-a-chart-key.md) | A query view keeps its chart in a `chart` key of the view | Accepted |
| [0064](0064-a-chart-reads-dates-as-people-write-them.md) | A chart reads dates as people write them | Accepted |
| [0065](0065-only-a-persons-requests-count-as-the-sessions-use.md) | Only a person's requests count as the session's use | Accepted |
| [0066](0066-the-vaults-property-types-are-its-structure.md) | The vault's property types are part of its structure | Accepted |
| [0067](0067-a-source-someone-else-wrote-runs-once-its-runner-confirmed-it.md) | A source someone else wrote runs only once the person running it confirmed that version | Accepted |
| [0068](0068-a-fetch-without-a-vault-is-its-own-apps.md) | A fetch without a vault is seen by its own app and the person's session | Accepted |
| [0069](0069-turned-down-synthesis-links-are-marked-not-left-as-proposed.md) | Turned-down synthesis links are marked, not left as proposed | Accepted |
| [0070](0070-the-device-key-at-rest-is-left-to-obsidian-for-1-0.md) | The device key at rest is left to Obsidian for 1.0 | Accepted |
| [0071](0071-a-persons-fetch-sites-open-only-with-her-own-credentials.md) | A person's fetch sites open only with her own credentials | Accepted |
| [0072](0072-every-folder-holds-its-marker.md) | Every folder holds its marker | Accepted |
| [0073](0073-the-access-feed-holds-the-owners-side.md) | The access feed holds the owner's side | Accepted |
| [0074](0074-a-session-keeps-its-device-name.md) | A session keeps its device's name, and each can be signed out | Accepted |
| [0075](0075-write-counts-per-vault-and-hour.md) | Count writes per vault and hour, without content | Superseded by [0078](0078-write-counts-sealed-under-the-vault-key.md) |
| [0076](0076-embeddings-from-the-operators-ollama.md) | Embeddings can come from the operator's Ollama, over plain http in its own network | Accepted |
| [0077](0077-write-mode-keeps-formula-values-current.md) | Write mode keeps the table formulas' values current | Accepted |
| [0078](0078-write-counts-sealed-under-the-vault-key.md) | Seal the write counts under the vault key, one document per vault | Accepted |
| [0079](0079-keep-output-marker-names-the-run.md) | Keep output's end marker names the time of its run | Accepted |
| [0080](0080-a-line-chart-may-have-a-second-value-axis.md) | A line or XY chart may draw series against a second value axis | Accepted |
| [0081](0081-a-pie-may-be-turned.md) | A pie chart may be turned by whole degrees | Accepted |
| [0082](0082-the-interface-speaks-several-languages.md) | The interface speaks several languages, English its source | Superseded by [0088](0088-the-interface-speaks-eight-languages.md) |
| [0083](0083-the-interface-zooms-by-its-root-size.md) | The interface zooms by its root's size, its sizes in rem | Proposed |
| [0084](0084-the-lightbox-shows-text-formats-as-text.md) | The lightbox shows common text formats as their text | Accepted |
| [0085](0085-write-mode-may-run-on-codemirror.md) | Write mode may run on CodeMirror, on trial beside the textarea | Superseded by [0118](0118-write-mode-runs-on-codemirror-only.md) |
| [0086](0086-a-table-names-its-source-in-its-settings.md) | A table names its named source in its settings, and Update from source replaces its rows | Accepted |
| [0087](0087-import-filters-run-in-pyodide-on-the-server.md) | Import filters run in Pyodide on the server, one Deno process per run | Superseded in part by [0160](0160-an-import-filter-escape-meets-a-server-that-is-not-dumpable.md) |
| [0088](0088-the-interface-speaks-eight-languages.md) | The interface speaks eight languages, English its source | Superseded by [0132](0132-the-interface-speaks-eleven-languages.md) |
| [0089](0089-sorting-and-filtering-a-table-is-a-view.md) | Sorting and filtering a table in Read mode is a view, kept on the device | Accepted |
| [0090](0090-vault-icons-are-each-persons-own-and-sealed.md) | A vault's icon is each person's own, sealed under her user key | Accepted |
| [0091](0091-a-chart-embeds-a-table-by-its-block-id.md) | A chart is a `kumbu:chart` comment above an embed of its table | Accepted |
| [0092](0092-the-operator-shows-an-imprint-and-a-privacy-statement.md) | The operator shows an imprint and a privacy statement, without a cookie banner | Accepted |
| [0093](0093-strangers-may-request-access-with-a-proof-of-work.md) | Strangers may request access, checked by a proof of work of our own | Accepted |
| [0094](0094-a-note-prints-in-the-browser.md) | A note prints, and becomes a PDF, in the browser | Accepted |
| [0095](0095-an-embedded-svg-is-rebuilt-from-an-allowlist.md) | An embedded SVG is drawn inline, rebuilt from an allowlist | Accepted |
| [0096](0096-template-dates-are-named-in-the-interfaces-language.md) | A template's days and months are named in the interface's language, as Moment names them | Accepted |
| [0097](0097-an-apps-first-fetch-is-allowed-in-one-window.md) | An app's first fetch is allowed in one window | Accepted |
| [0098](0098-webdav-reports-checksums-for-rclone.md) | WebDAV reports SHA-1 and MD5 checksums the ownCloud way | Accepted |
| [0099](0099-voice-reaches-elevenlabs-without-a-key-in-the-browser.md) | Voice reaches ElevenLabs without a key in the browser, and under quotas | Proposed |
| [0100](0100-a-note-is-handed-to-the-agent-in-its-frontmatter.md) | A note is handed to the agent in its frontmatter | Superseded in part by [0157](0157-a-hand-off-is-ones-own-only-when-no-one-else-wrote-its-task.md) |
| [0101](0101-a-published-copy-may-follow-its-notes.md) | A published copy may follow its notes | Accepted |
| [0102](0102-a-written-note-settles-before-it-is-embedded.md) | A written note settles before it is embedded | Accepted |
| [0103](0103-a-copy-into-another-vault-stands-on-its-own.md) | A copy or move into another vault stands on its own there | Accepted |
| [0105](0105-a-kept-output-names-its-code-its-sources-and-what-made-it.md) | A kept output names its code, its sources and what made it | Accepted |
| [0106](0106-python-output-shows-only-the-output-where-a-note-is-read.md) | ```python output shows only the output where a note is read | Accepted |
| [0108](0108-lazy-pyodide-packages-load-on-import.md) | scipy loads when a block imports it, from the one Pyodide folder | Accepted |
| [0109](0109-the-page-inspects-the-idle-python-session.md) | The page inspects the note's Python while it is idle | Accepted |
| [0110](0110-a-column-header-names-its-unit-in-square-brackets.md) | A column header names its unit in square brackets | Accepted |
| [0111](0111-limit-lines-and-events-are-chart-keys.md) | Limit lines and events are keys of a chart's section | Accepted |
| [0112](0112-a-chart-draws-a-csv-file-thinned-with-lttb.md) | A chart draws a CSV file, thinned with LTTB | Accepted |
| [0113](0113-dataframes-become-tables-and-live-charts.md) | DataFrames become tables and live charts of the note | Accepted |
| [0114](0114-a-notebook-becomes-a-note-in-the-browser.md) | A notebook becomes a note in the browser, once, through Keep output's writer | Accepted |
| [0115](0115-an-image-embed-is-sized-as-obsidian-sizes-it.md) | An image embed is sized as Obsidian sizes it | Accepted |
| [0116](0116-folded-sections-and-hidden-properties-are-kept-per-device.md) | Folded sections and hidden properties are kept per device | Accepted |
| [0117](0117-other-tools-blocks-are-shown-never-run.md) | Other tools' blocks are shown, never run | Accepted |
| [0118](0118-write-mode-runs-on-codemirror-only.md) | Write mode runs on CodeMirror only | Accepted |
| [0119](0119-spell-check-is-the-browsers-per-paragraph-language.md) | Spell check is the browser's, per paragraph's language, switched on per note and device | Accepted |
| [0120](0120-a-vaults-home-note-is-kept-as-obsidians-homepage-plugin-keeps-it.md) | A vault's home note is kept as Obsidian's Homepage plugin keeps it | Accepted |
| [0121](0121-dates-in-plain-words-are-a-fixed-set-written-as-day-note-links.md) | Dates in plain words are a fixed set, written as day-note links | Accepted |
| [0122](0122-a-folders-default-template-is-its-template-note.md) | A folder's default template is its `_template.md` | Accepted |
| [0123](0123-day-and-week-notes-start-from-the-vaults-templates.md) | Day and week notes start from the vault's Daily and Weekly templates | Accepted |
| [0124](0124-shared-items-land-in-a-vaults-inbox.md) | Shared items land in a vault's Inbox, kept by the worker until signed in | Superseded in part by [0162](0162-a-share-is-saved-only-on-a-tap.md) and [0169](0169-a-share-lands-in-the-note-she-picks.md) |
| [0125](0125-a-comment-is-a-callout-and-mentions-resolve-per-viewer.md) | A comment is a callout, and a mention resolves per viewer | Accepted |
| [0126](0126-a-changeset-is-reverted-in-one-transaction-around-later-changes.md) | A changeset is reverted in one transaction, around later changes | Accepted |
| [0127](0127-a-tag-is-renamed-through-a-previewed-plan.md) | A tag is renamed through a previewed plan | Accepted |
| [0128](0128-a-published-link-may-expire-and-ask-for-a-password.md) | A published link may expire and ask for a reader password | Accepted |
| [0129](0129-history-since-last-keeps-a-cursor-per-credential.md) | `history --since last` keeps a cursor per credential | Accepted |
| [0130](0130-oauth-clients-may-sign-in-with-private-key-jwt.md) | OAuth clients by metadata document may sign in with private_key_jwt | Superseded in part by [0158](0158-client-assertion-jtis-are-kept-in-mongodb.md) |
| [0131](0131-a-folder-compiles-into-one-manuscript-in-the-browser.md) | A folder compiles into one manuscript in the browser | Accepted |
| [0132](0132-the-interface-speaks-eleven-languages.md) | The interface speaks eleven languages, by region where it matters | Superseded by [0134](0134-the-interface-speaks-swahili-too.md) |
| [0133](0133-pandoc-citation-keys-become-chips-in-read-mode.md) | Pandoc citation keys become chips in Read mode | Accepted |
| [0137](0137-tasks-are-read-from-the-notes-on-demand.md) | Tasks are read from the notes on demand, and a tick writes only the checkbox | Accepted |
| [0134](0134-the-interface-speaks-swahili-too.md) | The interface speaks Swahili too, twelve languages in all | Accepted |
| [0135](0135-a-second-factor-is-a-totp-code-sealed-under-the-user-key.md) | A second factor is a TOTP code, its secret sealed under the user key | Accepted |
| [0136](0136-sensitive-actions-take-the-code-instead-of-the-password.md) | Sensitive actions take the code instead of the password | Accepted |
| [0138](0138-tabs-are-places-that-follow-the-windows-history.md) | Tabs are places of the editor area that follow the window's history | Accepted |
| [0139](0139-a-person-watches-notes-and-folders-for-others-changes.md) | A person watches notes and folders for others' changes | Accepted |
| [0140](0140-a-chart-zooms-to-a-window-on-this-device.md) | A chart zooms to a window, kept on this device | Accepted |
| [0141](0141-colab-form-parameters-are-controls-in-the-block-bar.md) | Colab's form parameters are controls in a python block's bar | Accepted |
| [0142](0142-word-export-reads-the-printed-note-in-the-browser.md) | Word export reads the printed note in the browser | Accepted |
| [0143](0143-a-click-beside-a-dialog-closes-it.md) | A click beside a dialog closes it, unless something typed would be lost | Accepted |
| [0144](0144-a-vault-can-be-marked-not-for-ai.md) | A vault can be marked Not for AI, as advice that warns | Accepted |
| [0145](0145-the-apps-own-folders-fold-under-one-row.md) | The app's own folders fold under one row at the top of the tree | Accepted |
| [0146](0146-the-phones-write-bar-opens-its-tools-in-groups.md) | The phone's Write mode bar opens its tools in groups | Accepted |
| [0147](0147-read-only-is-a-sealed-flag-enforced-in-the-store.md) | Read-only is a sealed mark, enforced once in the store | Accepted |
| [0148](0148-not-for-ai-on-files-hides-them-from-agents-in-the-store.md) | Not for AI on a file hides it from agents, in the store | Superseded in part by [0164](0164-an-agents-checkpoint-holds-the-files-hidden-from-her.md) |
| [0149](0149-member-and-fetch-slots-wrap-with-p-256-and-ml-kem-768.md) | Member and fetch slots wrap with P-256 and ML-KEM-768 together | Accepted |
| [0150](0150-languages-are-picked-beside-their-flags.md) | Languages are picked beside their flags, served by Kumbu² itself | Accepted |
| [0151](0151-agents-learn-to-program-kumbu-from-help-code.md) | Agents learn to program Kumbu² from `help --code` | Accepted |
| [0152](0152-write-keeps-python-scripts-anywhere.md) | `write` keeps Python scripts anywhere in a vault | Accepted |
| [0153](0153-a-checkpoint-seals-the-not-for-ai-marks-of-its-files.md) | A checkpoint seals the Not for AI marks of its files | Accepted |
| [0155](0155-a-fetch-slot-is-wrapped-only-to-a-pinned-key.md) | A fetch slot is wrapped only to a public key her fetch key pinned | Superseded in part by [0170](0170-an-app-without-a-pinned-key-gets-no-fetch-slot.md) |
| [0157](0157-a-hand-off-is-ones-own-only-when-no-one-else-wrote-its-task.md) | A hand-off is one's own only when no one else wrote its task | Accepted |
| [0158](0158-client-assertion-jtis-are-kept-in-mongodb.md) | Client assertions' `jti`s are kept in MongoDB | Accepted |
| [0159](0159-a-filter-run-from-the-shell-answers-within-45-seconds.md) | A filter run from the shell answers within 45 seconds | Accepted |
| [0160](0160-an-import-filter-escape-meets-a-server-that-is-not-dumpable.md) | An import filter's escape meets a server that is not dumpable, in a container without capabilities | Accepted |
| [0161](0161-the-offline-copy-opens-with-the-password-alone.md) | The offline copy opens with the password alone, also with a second factor on | Accepted |
| [0162](0162-a-share-is-saved-only-on-a-tap.md) | A share is saved only on a tap | Accepted |
| [0163](0163-master-holds-released-code-development-and-fixes-have-their-own-branches.md) | `master` holds released code; development and fixes have branches of their own | Accepted |
| [0164](0164-an-agents-checkpoint-holds-the-files-hidden-from-her.md) | An agent's checkpoint holds the files hidden from her | Accepted |
| [0165](0165-the-server-runs-on-dotnet-11.md) | The server runs on .NET 11 | Accepted |
| [0166](0166-ls-l-shows-rights-as-a-posix-mode-with-owner-and-group.md) | `ls -l` shows rights as a POSIX mode, with owner and group | Accepted |
| [0167](0167-a-path-pasted-from-the-output-is-read-as-the-note-it-names.md) | A path pasted from the output is read as the note it names | Accepted |
| [0168](0168-an-agent-task-key-is-eight-letters-in-the-notes-frontmatter.md) | An agent task key is eight letters in the note's frontmatter | Accepted |
| [0169](0169-a-share-lands-in-the-note-she-picks.md) | A share lands in the note she picks | Accepted |
| [0170](0170-an-app-without-a-pinned-key-gets-no-fetch-slot.md) | An app without a pinned key gets no fetch slot, whatever she switches | Accepted |
| [0171](0171-agent-writes-into-shared-vaults-and-skills-wait-for-a-persons-approval.md) | Agent writes into shared vaults and skills wait for a person's approval | Superseded in part by [0208](0208-what-isnt-the-persons-own-vault-changes-by-propose-approve-check-keep-write.md) |
| [0172](0172-table-formulas-call-pure-python-functions-from-the-vaults-own-library.md) | Table formulas call pure Python functions from the vault's own Library | Accepted |
| [0173](0173-double-colon-is-kept-for-function-namespaces.md) | `::` is kept for function namespaces | Accepted |
| [0174](0174-a-vaults-kind-shows-as-a-symbol-on-the-right-with-a-colour-beside-it.md) | A vault's kind shows as a symbol on the right, with a colour beside it | Accepted |
| [0175](0175-a-mount-vault-is-a-copy-that-never-leaves-its-owners-kumbu.md) | A mount vault is a copy that never leaves its owner's Kumbu² | Proposed |
| [0176](0176-a-sources-note-is-written-by-its-source-and-placed-by-its-person.md) | A source's note is written by its source and placed by its person | Proposed |
| [0177](0177-a-wikipedia-article-is-its-wikidata-item.md) | A Wikipedia article is its Wikidata item | Proposed |
| [0178](0178-ai-actions-call-the-provider-from-the-server-with-the-persons-own-key.md) | AI actions call the provider from the server, with the person's own key | Proposed |
| [0179](0179-ai-action-levels-are-a-model-and-an-effort-remembered-per-action.md) | AI action levels are a model and an effort, remembered per action | Proposed; superseded in part by [0185](0185-a-level-is-auto-by-score-or-pinned.md) |
| [0180](0180-glossaries-and-fixed-translations-are-tables-in-the-vault.md) | Glossaries and fixed translations are tables in the vault | Proposed |
| [0181](0181-custom-prompts-are-notes-in-prompts-without-parameters.md) | Custom prompts are notes in `Prompts/`, without parameters | Proposed; superseded in part by [0213](0213-a-prompt-others-can-change-runs-once-its-exact-text-is-accepted.md) |
| [0182](0182-one-ai-entry-point-the-bee-menu.md) | One AI entry point: the bee menu | Proposed |
| [0183](0183-upstreams-are-an-ordered-list-that-resolves-models-offered-more-than-once.md) | Upstreams are an ordered list that resolves models offered more than once | Proposed |
| [0184](0184-a-shipped-model-registry-with-maker-qualified-ids-scores-and-quirks-as-data.md) | A shipped model registry with maker-qualified ids, scores and quirks as data | Superseded in part by [0207](0207-only-curated-models-are-offered-except-on-the-admins-own-server.md) |
| [0185](0185-a-level-is-auto-by-score-or-pinned.md) | A level is Auto by score, or pinned | Proposed |
| [0186](0186-adult-vaults-keep-restricted-makers-out-and-hold-a-hard-line-on-minors.md) | Adult vaults keep restricted makers out and hold a hard line on minors | Proposed |
| [0187](0187-each-ai-upstream-has-a-mode-of-its-own-apart-from-the-embeddings.md) | Each AI upstream has a mode of its own, apart from the embeddings | Superseded by 0196 |
| [0188](0188-an-article-from-a-source-is-an-external-note-in-any-vault.md) | An article from a source is an external note in any vault | Proposed |
| [0189](0189-obsidian-is-a-migration-path-not-a-first-class-client.md) | Obsidian is a migration path, not a first-class client | Proposed |
| [0190](0190-clients-without-per-file-read-only-dont-see-external-notes.md) | Clients without per-file read-only don't see external notes | Proposed |
| [0191](0191-a-setting-about-the-person-lives-on-the-account.md) | A setting about the person lives on the account | Accepted |
| [0192](0192-a-zotero-item-is-one-external-note-per-work-with-everyones-annotations.md) | A Zotero item is one external note per work, with everyone's annotations | Accepted |
| [0193](0193-zotero-is-read-with-each-persons-own-key.md) | Zotero is read with each person's own key | Accepted |
| [0194](0194-zotero-annotations-and-notes-tagged-private-stay-out-of-shared-vaults.md) | Zotero annotations and notes tagged private stay out of shared vaults | Accepted |
| [0195](0195-provider-keys-entered-by-an-admin-are-sealed-under-a-key-outside-the-database.md) | Provider keys entered by an admin are sealed under a key outside the database | Proposed |
| [0196](0196-connections-deliver-capabilities-and-each-pairing-has-a-server-key-and-an-own-key-switch.md) | Connections deliver capabilities, and each pairing has a server-key and an own-key switch | Proposed |
| [0197](0197-a-capability-configured-in-the-environment-is-locked-in-the-admin-page.md) | A capability configured in the environment is locked in the admin page | Proposed |
| [0198](0198-budgets-are-per-capability-in-its-own-unit-for-the-servers-keys-only.md) | Budgets are per capability, in its own unit, for the server's keys only | Superseded in part by [0215](0215-semantic-search-on-a-server-key-has-a-rate-and-its-budgets-may-pause-indexing.md) |
| [0199](0199-models-carry-hand-assigned-price-groups-and-server-keys-reach-up-to-one.md) | Models carry hand-assigned price groups, and server keys reach up to one | Proposed |
| [0200](0200-a-wikipedia-articles-free-images-are-stored-with-it-as-the-sources-attachments.md) | A Wikipedia article's free images are stored with it, as the source's attachments | Proposed |
| [0201](0201-a-drive-is-a-live-view-kumbu-keeps-only-its-listing-and-a-sealed-index.md) | A drive is a live view: Kumbu² keeps only its listing and a sealed index | Superseded in part by [0208](0208-what-isnt-the-persons-own-vault-changes-by-propose-approve-check-keep-write.md) and [0209](0209-a-drive-is-written-through-one-path-that-keeps-before-it-writes.md) |
| [0202](0202-a-drive-connects-over-https-to-public-addresses-unless-the-admin-names-a-private-network.md) | A drive connects over HTTPS to public addresses, unless the admin names a private network | Proposed |
| [0203](0203-a-drive-is-its-persons-alone-and-never-leaves-her-kumbu.md) | A drive is its person's alone and never leaves her Kumbu² | Proposed; superseded in part by [0227](0227-agents-read-a-drive-only-where-its-owner-allows-it.md) |
| [0204](0204-nextcloud-sign-in-runs-login-flow-v2-on-the-server.md) | Nextcloud sign-in runs Login Flow v2 on the server | Proposed |
| [0205](0205-a-vault-names-its-embeddings-provider-by-type-and-the-page-picks-the-connection.md) | A vault names its embeddings provider by type, and the page picks the connection | Proposed |
| [0206](0206-an-agent-may-write-a-drives-text-into-a-vault.md) | An agent may write a drive's text into a vault | Proposed |
| [0207](0207-only-curated-models-are-offered-except-on-the-admins-own-server.md) | Only curated models are offered, except on the admin's own server | Proposed |
| [0208](0208-what-isnt-the-persons-own-vault-changes-by-propose-approve-check-keep-write.md) | What isn't the person's own vault changes by propose, approve, check, keep, write | Accepted |
| [0209](0209-a-drive-is-written-through-one-path-that-keeps-before-it-writes.md) | A drive is written through one path that keeps before it writes | Accepted |
| [0210](0210-a-drive-takes-writes-only-while-its-server-honours-conditions.md) | A drive takes writes only while its server honours conditions | Accepted |
| [0211](0211-kept-versions-and-the-record-are-the-persons-and-outlive-the-drive.md) | Kept versions and the record are the person's and outlive the drive | Accepted |
| [0212](0212-every-agent-write-to-a-drive-is-a-proposal-of-one-file.md) | Every agent write to a drive is a proposal of one file | Superseded by [0227](0227-agents-read-a-drive-only-where-its-owner-allows-it.md) |
| [0213](0213-a-prompt-others-can-change-runs-once-its-exact-text-is-accepted.md) | A prompt others can change runs once its exact text is accepted | Proposed |
| [0214](0214-a-vaults-owner-may-narrow-the-models-of-ai-actions.md) | A vault's owner may narrow the models of AI actions | Proposed |
| [0215](0215-semantic-search-on-a-server-key-has-a-rate-and-its-budgets-may-pause-indexing.md) | Semantic search on a server key has a rate, and its budgets may pause indexing | Accepted |
| [0216](0216-a-link-into-another-vault-is-its-web-address.md) | A link into another vault is its web address, and tells nobody about a vault they can't open | Accepted |
| [0217](0217-an-article-carries-a-short-list-of-facts-from-its-wikidata-item.md) | An article carries a short list of facts from its Wikidata item | Proposed |
| [0218](0218-background-jobs-are-read-from-where-they-run-and-never-recorded.md) | Background jobs are read from where they run and never recorded | Proposed |
| [0219](0219-notes-from-a-pdf-are-a-background-job-whose-draft-the-person-saves.md) | Notes from a PDF are a background job whose draft the person saves | Accepted |
| [0220](0220-ai-actions-read-files-as-pictures-kumbu-renders.md) | AI actions read files as pictures Kumbu² renders | Accepted |
| [0221](0221-links-between-two-notes-hold-again-once-both-have-moved.md) | Links between two notes hold again once both have moved to another vault | Accepted |
| [0222](0222-several-proposals-are-decided-together-once-each-was-shown.md) | Several proposals are decided together once each was shown | Accepted |
| [0223](0223-every-route-command-and-tool-is-tested-against-another-account.md) | Every route, command and tool is tested against another account | Accepted |
| [0224](0224-a-link-from-another-vault-brings-nothing-along.md) | A link that came from another vault brings no file along, and is not mended back home | Accepted |
| [0225](0225-what-the-sync-makes-anew-keeps-not-for-ai.md) | What the sync makes anew stays Not for AI | Accepted |
| [0226](0226-a-write-that-takes-most-of-a-note-away-keeps-what-was-there.md) | A write that takes most of a note away keeps what was there | Accepted |
| [0227](0227-agents-read-a-drive-only-where-its-owner-allows-it.md) | Agents read a drive only where its owner allows it, and never change one | Accepted |
| [0228](0228-text-goes-to-an-outside-provider-only-after-the-person-was-asked.md) | Text goes to an outside provider only after the person was asked | Accepted |

0002 to 0016 were recorded after the fact, on 2026-11-23, from the decisions of the 0.7.0 weekend; their dates are the days they were taken.
