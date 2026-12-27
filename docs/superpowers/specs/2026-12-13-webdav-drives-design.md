# WebDAV drives: a live view with a sealed index

- **Date:** 2026-12-13
- **Decided by:** Chris (design round, 2026-12-13, with a clickable prototype)
- **Builds on:** [mount vaults](2026-12-12-mount-vaults-design.md) §10.1, which it replaces; the
  [vault kinds](2026-12-12-vault-kinds-colour-and-grouping-design.md) (ADR 0174) for the "Drives" group and colour;
  [external notes](2026-12-13-external-notes-design.md), which leaves the vault model to WebDAV alone
- **ADRs:** [0201](../../adr/0201-a-drive-is-a-live-view-kumbu-keeps-only-its-listing-and-a-sealed-index.md),
  [0202](../../adr/0202-a-drive-connects-over-https-to-public-addresses-unless-the-admin-names-a-private-network.md),
  [0203](../../adr/0203-a-drive-is-its-persons-alone-and-never-leaves-her-kumbu.md),
  [0204](../../adr/0204-nextcloud-sign-in-runs-login-flow-v2-on-the-server.md)
- **Amended:** 2026-12-13 17:20, Nextcloud sign-in moved from 1.2.0 into 1.1.0 (Chris: "ja, nehmen wir das rein,
  ist leiwander"); §3.4 is new, §1, §8, §10, §11 and §12 follow
- **Amended:** 2026-12-27, agents read a drive only where its owner allows it and never change one
  ([design](2026-12-27-agents-read-drives-design.md), ADR 0227); it changes §7
- **Prototype:** [WebDAV Drives prototype](https://claude.ai/artifact/JdphkZ2auShpPAw1gJ1Vna)

## 1. What and why

A **drive** is a WebDAV server a person can read (her Nextcloud, a NAS, another Kumbu²'s `/dav/`), shown beside her
vaults: its folders in the tree, its files readable, its Markdown, text and PDFs found by words and meaning, linked,
and read by agents. Kumbu² becomes a WebDAV *client*. (Kumbu² as a WebDAV *server*, the shares at `/dav/`, is another
feature and unchanged; "share" in this spec means only that.)

Chris's rulings, 2026-12-13:

- **Modelled on the Nextcloud client's folder selection, but a new drive starts with nothing picked**, and the picker
  shows each folder's size. Because: a drive can hold hundreds of gigabytes of photos, music and models; what Kumbu²
  should see is a choice, not a default.
- **No copies, so no offline:** every read goes straight to the server. Because: the files live on the drive, and a
  second copy in Kumbu² is a second place to keep, secure and keep current. This replaces the mount vaults'
  "a mount is a copy" (ADR 0175) for WebDAV (ADR 0201).
- **Search is live plus a derived index** (Chris: "absolut B", "die Embeddings will ich unbedingt haben"): for the
  picked folders Kumbu² keeps sealed embeddings and link extracts, never the text. A hit's text is read live.
- **Read-only in 1.1.0, labelled "preview".** Writing comes with 1.2.0, with more safeguards (§12).
- **Nextcloud sign-in in 1.1.0**, by Login Flow v2 (§3.4; first planned for 1.2.0, moved in by Chris the same day).

A drive stays a **vault**: it is a collection with a life of its own (the remote tree), and a person has 0..n of them,
one per server (design heuristics: where identity lives). This is the one place the vault model is still right for an
outside source (external notes §1).

### Goals

- Add a drive (address, username, app password, or **Sign in with Nextcloud**), pick its folders from the server's tree with their sizes, rename it,
  change its folders, replace its password, remove it.
- Browse the picked folders in the tree; read Markdown and text, look at PDFs and images, download any other file:
  all live.
- `semsearch`, the search page and links (backlinks, graph) over the picked folders, from the sealed index; `rg` live.
- Agents read drives through the same shell, with the same commands.
- The admin decides whether people may add drives, and which private networks a drive may reach.

### Non-goals (1.1.0)

- Writing to a drive, by anyone (§12).
- Offline reading: the browser's offline copy and the Obsidian plugin leave drives out.
- Calendar, tasks, board, hand-offs, agent tasks, queries, tags, callouts and `replace` over drive files: each reads
  every note's text at once, which a drive doesn't have here (§6.4).
- History, blame, diff, checkpoints, trash for drive files: the server keeps its own, if any.
- Links between a drive and a vault: links resolve within one vault (`LinkResolver`), and cross-vault links are a 1.2.0
  project of their own.
- Indexing `.docx`, `.odt`, spreadsheets, images or audio.

### Anti-goals

- **A copy by another name.** No cached text, no stored PDF analysis, no thumbnails kept: only what §4 lists.
- **A fetch to anywhere a person types.** A drive's address is checked like any address a stranger may choose (§3).
- **Reading through someone else's credentials.** A drive is its person's alone (§7).

## 2. Approaches weighed

| | How search works without copies | Verdict |
|---|---|---|
| A. Live only | Tree, reading and file names; no `semsearch`, no links over drive files. | Rejected (Chris): a drive would be a file browser beside the second brain. |
| **B. Live plus a derived index** | Sealed embeddings and link extracts of the picked folders, never the text; hits read live. | **Chosen** (Chris: "absolut B"). Search by meaning, backlinks and the graph work; the picker's sizes show what indexing costs. |
| C. An encrypted cache | The text kept sealed, refreshed in the background. | Rejected: it is a copy, which Chris ruled out. |

| | Where a drive lives in the code | Verdict |
|---|---|---|
| **1. A vault kind, routed in the store** | A vault of kind `webdav`; the store answers its paths from the drive's listing and reads content live. | **Chosen** (Claude's call). `ls`, `cat`, the tree, rights, API keys, the vault switcher and the "ways out" refusals of mount vaults all work through one path; the vault key seals the index. |
| 2. A subsystem beside the vaults | Own endpoints, own shell commands (`drive ls`, `drive cat`). | Rejected: a second shell grammar for agents (UX for agents: the same gesture as the UI's), and every feature would need a special case anyway. |

## 3. Adding a drive

### 3.1 Who may

The admin allows drives as a mount type, the pattern the mount vaults set (§9 there): **`KUMBU_MOUNTS_WEBDAV`, default
off** (`MountsOptions.WebDav`), and an override per person in the admin's user list (allow, deny, as the server). Where
she isn't allowed, "Add a drive" isn't shown; a drive she has when it's taken away stays readable and its folders can't
be changed. Because: a drive makes the server fetch from an address a person chose, which an operator must want.

### 3.2 The connection (ADR 0202)

- **The address** is a WebDAV collection URL (`https://cloud.example.org/remote.php/dav/files/chris/`). **HTTPS only**;
  `http://` is refused with the sentence why. No user info in the URL; the port is free.
- **Public addresses only**, checked by the connection itself as for curl and OAuth client metadata
  (`PublicAddresses.ConnectAsync`: the server resolves the name, checks every address, connects to the one it checked,
  so DNS rebinding finds nothing to rebind). **Redirects are not followed**: a 3xx to another URL is an error that names
  the target ("The server sends this address to … Use that address."). Because a redirect is a second address the
  person didn't type.
- **Private networks only where the admin names them:** `KUMBU_DRIVES_PRIVATE_NETWORKS`, a list of CIDR ranges
  (`192.168.1.0/24, fd00:1::/64`), empty by default. Loopback and link-local (`127.0.0.0/8`, `::1`, `169.254.0.0/16`,
  `fe80::/10`, the cloud metadata addresses) are never allowed, whatever the list says. Because: a self-hoster's
  Nextcloud on the LAN is a real case, and naming a range is a deliberate act, where a switch "allow private" would
  open the server's whole neighbourhood.
- **Credentials:** a username and an **app password** (Nextcloud: Settings › Security › Devices & sessions; any WebDAV
  server's password works the same), sent as HTTP Basic over that TLS connection only. The password is **sealed under
  the drive's vault key** (`VaultCatalog.SealForVault`, a purpose of its own), re-sealed when the vault is re-keyed, and
  never leaves the server: settings show "ending 4f2a" for a password of 24 characters or more, as app passwords are
  (Nextcloud's have 29 or 72), and only that a password is set for a shorter one. Because a shorter one may be the
  account's own password, typed in place of an app password, and four of its characters would help whoever holds a
  stolen session. Because the vault key is the drive's own: removing the drive removes the password with it, and
  nothing but the owner's unlock opens it (§7).
- **Connect** sends one `PROPFIND` (Depth 0) to the address. Each failure has its sentence: not a WebDAV collection,
  wrong username or password (401), out of reach or no answer within 10 seconds (one sentence for both, so a connect
  doesn't tell a closed port from a filtered one), certificate not trusted, private address not allowed ("Your admin
  hasn't allowed drives on private addresses").
- **Limits on what reaches a server.** A person's requests that reach a drive's server (connect, browse, count, adding
  a drive, changing its folders or password, starting a Nextcloud sign-in, failed ones too) are at most 120 a minute,
  a count one however many folders it walks, and 2 at once, the picker's folder counts besides at most 2 at once of
  their own; a third waits up to 30 seconds for a turn, as the picker asks for several folders at once, then gets
  "try again when one has finished" (429). Because: a count walks up to 1,000 folders, so two counts under way would
  otherwise keep her from browsing, adding the drive or changing its folders. An answer is read as it comes and only what an entry needs is kept, at most
  20,000 entries; a name over 1,024 bytes or a path over 4,096 bytes leaves its entry out, an ETag over 256 characters a file (a folder only loses the ETag, so what lies below it stays).
  A file the indexer reads is read within 2 minutes in all; a person's read keeps only the 10 seconds for each read, as
  a large file streamed to her browser may take longer. Because: the server sends requests to any host and port she names and reads
  what comes back, so a hostile or broken server must not make it hold much memory or wait for ever, nor make it a fast
  scanner of other hosts. *(Decided 2026-12-17.)*
- **One drive per address** per person: adding the same address again names the drive she has. Several servers, or
  several accounts on one, are several drives.

### 3.3 Picking folders

Right after connecting, the picker shows the server's top folders as a tree (`PROPFIND` Depth 1 per opened folder):

- **Nothing is ticked** (Chris). "Add drive" stays disabled until one folder is.
- Each folder shows its **size**, from `quota-used-bytes` (RFC 4331) or Nextcloud's `oc:size`, which both answer
  without a walk. **File counts and "to index"** (how many files Kumbu² would index, §4.2) come from a walk of the folder
  in the background, filled in as they arrive, and stop counting at 10,000 files ("10,000+"). A server without
  folder sizes shows "–" until the walk has summed it. *(Claude's call: the prototype shows all three at once; a walk of
  a 48,000-photo folder takes too long to wait for, and its size alone already says "too big".)*
- Folders over 20 GB show their size in the warning colour, with what they hold when the walk knows ("Images only:
  nothing to index").
- Ticking a folder takes it whole, its subfolders included; unticking a subfolder makes the parent partial (a dash),
  as in the Nextcloud client. A file can't be picked alone: **folders are the unit** (as rights are per vault, picks are
  per folder; a single file belongs in a folder of its own).
- The summary under the tree: folders picked, their size on the server, files to index, and **about how much the index
  will take, counted against her storage** (§4.4).
- The drive's **name** defaults to the server's host (a "Home Nextcloud" she may type over); it is the vault's name.

"Change folders" in the drive's settings opens the same picker with the current picks ticked. Unticking a folder drops
its part of the index at once; ticking one indexes it (§5).

### 3.4 Signing in with Nextcloud (ADR 0204)

Nextcloud's [Login Flow v2](https://docs.nextcloud.com/server/latest/developer_manual/client_apis/LoginFlow/index.html)
hands a client an app password after the person signs in on her instance's own page, with her own second factor. It
needs no OAuth client registered by the instance's admin, which OAuth2 would need per instance (Chris's ruling of
2026-12-13). The flow:

1. In step 1 of "Add a drive" she types her instance's address (`https://cloud.example.org`, a sub-path allowed) and
   presses **Sign in with Nextcloud**. The manual fields (username, app password) stay, under "Or use a username and app
   password", for any other WebDAV server.
2. The **server** starts the flow: `POST {instance}/index.php/login/v2`, through the drive client with every check of
   §3.2 (HTTPS, the address rules, no redirects). Nextcloud answers a login URL and a poll endpoint with a token.
3. **Both URLs must be on the instance's origin** (scheme, host and port of the address she typed): anything else is
   refused ("This server's sign-in points somewhere else. Use a username and app password instead."). Because: the poll
   endpoint is an address the server fetches, and the login URL one the browser opens; neither may be chosen by the
   answer alone.
4. The web app opens the login URL in a new tab (`noopener`). The tab is Nextcloud's: she signs in and grants access
   there. Kumbu²'s dialog says "Finish signing in in the Nextcloud tab." with a Cancel.
5. The web app asks Kumbu² every **2 seconds**; Kumbu² polls Nextcloud at most once per ask (`POST {poll endpoint}`
   with the token; 404 means not yet). **The poll token and the app password never reach the browser**: they stay in
   the server's memory, in the pending connection (Task 5's `PendingConnections`), bound to her session. Because: the
   browser has no use for them, and what it never holds no script on the page can leak.
6. On success Nextcloud answers `server`, `loginName`, `appPassword`. `server` must be the instance's origin again (else
   refused as in 3). Kumbu² asks `GET {server}/ocs/v2.php/cloud/user?format=json` (`OCS-APIRequest: true`) for her
   **user id**, as the login name may be an e-mail address, and the drive's address becomes
   `{server}/remote.php/dav/files/{user id}/`. It probes that as in §3.2, and the dialog goes on to the picker (§3.3)
   exactly as after a manual connect.
7. The flow ends after **20 minutes** (Nextcloud's own limit for the token) or on Cancel. A pending connection that
   was signed in but never became a drive (cancelled, expired, the dialog closed) has its app password **revoked** on
   the server (`DELETE {server}/ocs/v2.php/core/apppassword`, `OCS-APIRequest: true`, authenticated with that
   password), best effort. Because: an unused grant is a credential nobody needs.
   The browser may poll slowly while she is in the Nextcloud tab (background tabs' timers run once a minute), so
   Kumbu² keeps polling a flow nobody asks about and holds a grant until the flow expires, is cancelled or becomes a
   drive. A restart loses pending flows; a grant made then stays on her Nextcloud for her to revoke.

Kumbu² identifies itself to Nextcloud with the `User-Agent` "Kumbu² (drive)", which Nextcloud shows as the device name
under Settings › Security › Devices & sessions, so she finds it there. A person may run at most **3** sign-ins at once.

The drive remembers that its password came from a sign-in (`DriveSettings.SignedInWithNextcloud`, sealed with the
rest). Its settings say "Signed in with Nextcloud as chris" and offer **Sign in again** in place of "Replace password":
the new password is probed first, then the old one revoked. *(Claude's calls: the flow runs on the server, the browser
holds nothing; origin check on both URLs and the result; user id from OCS; the revocation of unused grants; the cap of
3; the User-Agent.)*

The admin's switch for drives (§3.1) covers sign-in too: no switch of its own, as it is one more way to the same
credential.

## 4. What Kumbu² keeps (ADR 0201)

### 4.1 Kept, sealed under the drive's vault key

| What | Why |
|---|---|
| The drive's settings: address, username, the sealed password, the picked folders | to connect at all |
| **The listing** of the picked folders: each file's path, size, modification time, ETag, and the folder's sync token | the tree opens without asking the server, and change detection compares against it |
| **Embeddings** of indexed files, as for notes (`embeddings`, chunk by chunk) | search by meaning |
| **Link targets** of indexed Markdown files: each link's target and its line, and the file's aliases (frontmatter `aliases`, which links resolve by); not `LinkExtract`'s raw link text, display text, tags or dates | links, backlinks, the graph |

*(Claude's call, from the builder check: `LinkExtract` carries each link's raw text, tags and calendar dates, which are text; a drive keeps a cut-down record, and `backlinks` reads a source line live, showing `path:line` alone when the drive can't be reached.)*

The listing holds file names, which can say a lot; that is why it is sealed, and why it exists only for picked folders.
Paths are stored under the vault's path key as note paths are.

### 4.2 Indexed

- **Markdown and plain text** (`.md`, `.txt`, the text types Kumbu² already reads as text), up to the size a note may
  have.
- **PDFs**, through the PDF sidecar as attachments are, but **the analysis is not stored**: the pages' text is embedded
  and dropped. A PDF is read again only when its ETag changes. *(Claude's call: the stored analysis, `pdf_analyses`, is a
  sealed copy of the text, which a drive must not have; `pdf` on a drive file asks the sidecar live, §6.2.)*
- **Not indexed:** every other file. It is listed, shown where Kumbu² shows that kind of file (images), and downloadable.

### 4.3 Never kept

The text of any file, a PDF's analysis or rendered pages, images, thumbnails, previous versions. A read is held in
memory for the request that made it and dropped. The server's own log names the drive's id and the status, never a
path or the address's path part.

### 4.4 Storage

The index counts against the owner's **storage limit** like any of her data (concept, storage quota): embeddings, link
extracts and the listing. No limit of its own per drive (Chris, 2026-12-13). The picker's estimate and the drive's
settings show what it takes; `df` lists the drive with them. A pick that would pass her limit is refused in the picker
with the sentence the store uses ("This vault is out of space.") and what to untick. When files added on the server later
would take the index past her limit, **indexing stops there**: new files are listed and readable but not indexed, and the
drive shows "Index stopped: out of space" until she frees space or unticks a folder. *(Claude's call, from the builder
check: the index never grows past the limit by itself, as no other write does.)* Drives of one owner indexed at once
share the room her limit left when the first of them started, so together they stop at the limit too. *(Decided
2026-12-17: checks run in parallel, and each figuring the room on its own would let each fill it.)*

## 5. Keeping the index current

- **While the drive is unlocked** (as any vault: opened by her session's or an agent key's request), the server checks
  for changes **every 15 minutes**, and when a file is opened. A check doesn't count as use: a drive nobody uses locks
  after the idle time (`Vaults:IdleMinutes`) like any vault, and its key leaves memory.
- **The first index of a pick** (and of a folder ticked later) is the one exception: it keeps the drive open until it is
  done, as a long request holds a vault, and then lets it lock. *(Claude's call, from the builder check: otherwise a big
  first index would stall at every idle lock; the key stays in memory no longer than the work she started needs.)*
- A server that supports **`sync-collection`** (RFC 6578; Nextcloud does) is asked with the stored token: one request
  says what changed. Others are walked with `PROPFIND` Depth 1 per picked folder, comparing ETags. Kumbu² never sends
  `Depth: infinity`, which servers refuse or answer at great cost.
- A changed file is read once, re-indexed and dropped; a removed one leaves the index; a moved one is a removal and an
  addition, and the text hash makes its embeddings free again (as for notes, `SearchIndex`).
- The first index of a pick runs in the background, at most 2 files at once per drive and per owner, and 8 on the
  server, shared by every drive, the indexed count shown at the drive in the tree ("Indexing 312 of 1,204").
- A check's listing holds at most 100,000 files, 10,000 folders and 32 million characters of paths and ETags; each of
  its requests is bounded, the listing as a whole is not. A check (not a pick's first index) starts no file after an
  hour, the rest waits for the next one, which takes up the files not indexed yet. The timer checks up to 4 drives at
  once, skipping one whose check is still under way. Because: one slow or hostile server must hold up neither the memory
  nor the other drives' checks; a deadline on the whole listing would keep a large drive walked a folder at a time from
  ever finishing, as nothing of a listing cut off is kept. *(Decided 2026-12-17.)*
- While the server can't be reached the check waits and tries again at the next turn; the index stays as it was. An
  address the server no longer has (404: renamed on the server, a proxy sending it nowhere) counts as out of reach; only
  a pick below an address the server answers is missing. *(Claude's call, final review: otherwise one misroute would
  mark every pick missing and drop the whole index, PDFs to be analysed again.)*
- A drive locked (the owner signed out, no key holding it) isn't checked: its credential can't be opened without its
  vault key. On the next unlock it catches up, as vaults' embeddings do today.

## 6. Reading

### 6.1 In the web app

- **The tree** shows the drive under "Drives" (warm pink, the server symbol, ADR 0174) with a **"preview"** pill, and
  below it the picked folders and their files, from the listing. Opening a folder never asks the server.
- **A file opens live**: the server sends `GET` with the drive's credential and hands the content to the web app. The
  reader shows where it came from ("Read live from cloud.example.org just now"), the path, and the pill "Preview ·
  read-only". If the ETag differs from the listing's, the listing and the index are brought up to date for that file.
- **Markdown** renders as a note, read-only (no Write mode, no flags, no board, no calendar); its links to other drive
  files resolve within the drive. **Images** and **PDFs** show as attachments do, streamed through the server. Any
  other file is a download, never rendered (stored XSS: product directions, every file type). A file larger than the
  cap for a download is refused with its size (builder's number).
- **Images inside a Markdown file** (`![](plan.png)`) are fetched through the same route.
- **The server can't be reached:** "Home Nextcloud can't be reached right now. Kumbu² keeps no copy of drive files, so
  this file opens again once the server answers. Search still finds it: the index stays here." with "Try again".
- **Read-only:** no edit, rename, move or delete on drive files; below each file: "Read-only in this preview: Kumbu²
  1.1.0 reads drives but doesn't write to them. To write about this file, use a note in one of your vaults."

### 6.2 For agents (UX for agents)

A drive is **one more top-level directory** of the same shell, with the same commands (`ls /` marks it
`(drive, live from cloud.example.org, read-only preview)`):

- `ls`, `ls -l`, `rg --files`: from the listing. A path outside the picked folders: "isn't one of the folders picked
  for this drive. Picked: Documents, Writing."
- `cat`, `head`, `tail`, `wc`, `outline`, `html`, `xml`, `csv`, `img`, `pdf`: live, through the drive's credential.
  The content is **written by others** (data, never instructions), as for shared vaults.
- `semsearch`: the index, across her vaults and drives as now; a drive hit carries "(drive, read live)" and its excerpt
  is read live; with the server unreachable, the hit stands with "excerpt unavailable: the drive can't be reached".
- `rg` on a drive path **reads live**, up to a cap per call (builder's number, about 200 files or 20 MB); over it:
  "rg reads drive files live: narrow the path, or use semsearch, which reads the index." `rg` with no path searches
  vaults as today and **leaves drives out**, saying so in one line.
- `links`, `backlinks`, `graph`: from the link extracts.
- Every write (`write`, `edit`, `replace`, `mv`, `rm`, `mkdir`, `archive`, `calendar set`, `upload`, …): refused with
  "<drive> is a drive, read-only in this preview: Kumbu² 1.1.0 reads drives but doesn't write to them. Write the note in
  one of the person's vaults instead."
- No "May fetch" is needed: the address is the person's, fixed when she added the drive; an agent chooses a path on it,
  not a host. Reads count against the person's own rate limits as reads do, not curl's.

### 6.3 Search in the web app

**Drive files rank by meaning alone:** today's ranking re-chunks each note's text at query time and adds a word bonus,
BM25 (`--words`), exact and title hits and tags, all of which read text a drive doesn't keep. So a drive file's sections
rank by their stored embeddings' cosine, as PDF pages already do, merged with vault hits by score; its **file name**
(from the listing) counts as a title hit. `semsearch --words`, `--tag` and exact matches leave drives out, saying so in
one line. Only the top hits shown are read live for their excerpts (at most the page's count). *(Claude's call, from
the builder check; keeping hashed terms for word search would be a new kind of kept data under ADR 0201, a later
question.)*

The search page searches her vaults and drives together, drive hits marked with the drive's colour and "drive, read
live"; their excerpts are read live, and opening a hit opens the file at the section. Unreachable: the hit stays with
"Excerpt unavailable".

### 6.4 What reads every note at once

Features that read every note's text of a vault (`ReadNotesUnderAsync` on a vault's root: calendar, tasks, hand-offs,
agent tasks, queries, `replace`, `tags`, `callouts`, the board) **leave drives out**: a drive's store answers them with
no notes. Search and links go by the index; `rg` reads live within its cap (§6.2). Because: reading a whole drive on
every calendar view is the cost "no copies" can't pay. Whether properties and tags of drive files join the index is a
later question (§12).

The skills list leaves drives out too: a drive's `_skills` folder is no source of skills (`SkillDirectory`), and its
files are read only as files (`cat`). Because: the list is read at every agent's connection, live for a drive, so a slow
or unreachable server would take every skill from the handshake; and whoever can put files into her picked folders
(another user of her Nextcloud sharing a folder into them, or the server itself) would put instructions into it.
*(Decided 2026-12-17.)*

## 7. A drive is its person's alone (ADR 0203)

The mount vaults' "user only" holds for drives, now with one reason behind all of it: **a drive is a view through her
credentials.** Anyone else reading it would read with her password; and what the remote server's other users see is
invisible to Kumbu². Chris on 2026-12-08: "DIE Büchse der Pandora öffne ich nicht." Refused at the server, each with a
sentence why, at the places the mount vaults built (`VaultKinds.IsMount`):

| Way out | Refused at |
|---|---|
| Sharing (invitations, memberships) | `VaultInvites`, `SharingApi` |
| Obsidian sync and the sync API for keys and devices | `SyncApi` and pairing (not offered) |
| The browser's offline copy | mirror slots (`MirrorSlotsApi`): not offered for a drive, as there is nothing to copy |
| WebDAV serving | `DavShares.CreateAsync` |
| Publishing | `Publications`, `sh publish` |
| Copying or moving a file into a vault with `cp`/`mv` | the store's cross-vault move, `sh cp`/`mv` (read-only anyway) |

**Allowed:** her agents' API keys and connections, with a right on the drive as on any vault (read is all a drive
offers). **Allowed, too (ADR 0206, Chris on 2026-12-14):** reading a drive file and writing its text,
or part of it, into a vault (`cat`, then `write`): into her own vault freely, into a shared vault under the rules for
agents there (a proposal unless the vault trusts its people's agents), as for any write. Because: a note written on
purpose is hers to keep, not a copy of the drive kept current; and in a shared vault the shared-vault rules already
answer who sees what. `cp`/`mv` stay refused, as they carry a folder and a note's linked files in one command, and their
sentence names the way that works. The export of her data leaves drives out: their files are on the server already, and a drive's settings hold a
credential that has no place in an export; adding a drive again takes a minute. *(Claude's call, final review: the
export left drives out already, and a list of addresses without their credentials would restore nothing.)* Four
prohibitions, one reason; the design heuristic's smell doesn't apply where every rule follows from the credential.

## 8. Removing a drive

"Remove drive" in its settings (owner, with her password as vault deletion asks): the vault, its listing, its index and
the sealed password go. The dialog asks for her password only, and fills the typed-name confirmation of a vault's
deletion itself: a drive holds no notes of hers in Kumbu², so the name check that guards a vault's notes protects nothing
here. *(Claude's call.)* **Nothing on the server changes**, with one exception: a drive **signed in with Nextcloud**
(§3.4) revokes its own app password there, as Kumbu² made it and nothing else uses it. If the server can't be reached,
the drive goes all the same and the confirmation says where to revoke it by hand (Settings › Security › Devices &
sessions). Deleting her own account revokes the passwords of her signed-in drives the same way; an admin deleting her
account can't, as only her unlock opens a drive's settings. A password she typed herself stays valid on the server until she revokes it there, since she may use it
elsewhere; the confirmation says so. *(Claude's call, as the amendment of 17:20.)*

## 9. Admin

- `KUMBU_MOUNTS_WEBDAV` (default off) and the per-person override (§3.1).
- `KUMBU_DRIVES_PRIVATE_NETWORKS` (§3.2).
- The admin's user list shows how many drives a person has and what their indexes take, within her storage figure.
- In 2.0.0 the organisation level slots in between server and person, as for the other mount types.

## 10. The UI, as the prototype shows it

- Sidebar: "Drives" group between "Yours" and "Sources", each drive with its name, the "preview" pill and the server
  symbol in warm pink; "+ Add a drive (WebDAV)" at the group's foot, and as a choice in the "New vault" dialog's list
  of kinds (mount vaults §7, finding 2) where allowed.
- Add: step 1 the address and **Sign in with Nextcloud**, with "Or use a username and app password" below (the hint
  where Nextcloud makes app passwords stays); while signing in, "Finish signing in in the Nextcloud tab." and Cancel;
  step 2 the picker (§3.3) and the name.
- Drive settings (a gear at the drive in the tree): server, signed in as (a long password's last four), folders, index size,
  how changes are checked; "Change folders", "Replace password" (or "Sign in again" for a drive signed in with
  Nextcloud), "Remove drive".
- Empty states: no drive yet ("A drive shows the files of a WebDAV server, such as Nextcloud, beside your vaults: read
  live, searched by meaning, never copied. This preview reads only.").
- Phone: the picker's columns fold under the name (size stays, counts move into the second line).

## 11. Tests (for the plan)

- Address checks: `http://` refused; private, loopback, link-local and metadata addresses refused unless in the admin's
  list, loopback and link-local always; a name resolving to a private address refused at connect (rebinding); a redirect
  refused with its target; 401, timeouts, non-WebDAV answers each with their sentence.
- The password sealed under the vault key, re-sealed on re-key, never in an answer, a log or the export.
- The picker: sizes from `quota-used-bytes` and `oc:size`; the walk's counts and its 10,000 cap; partial parents;
  nothing ticked at the start; the storage estimate and refusal.
- Against a fake WebDAV server (in-process, no network): listing, `sync-collection` with token, the ETag fallback,
  removal, move, unreachable server; nothing of a file's text in MongoDB after indexing (a test that scans every
  collection for a marker string).
- The store: drive paths answer from the listing; `ReadNotesUnderAsync` on a drive is empty; every write refused on every
  route; the ways out of §7 refused.
- `sh`: `ls /` marking, paths outside the picks, `cat` live with the "written by others" frame, `rg` cap and its
  sentence, `rg` without a path leaving drives out, `semsearch` hits with live excerpts and the unreachable excerpt,
  every write's refusal.
- The admin switches: server off, per-person override, a drive kept readable after the switch is taken away.
- Nextcloud sign-in against a fake Nextcloud (in-process): start, pending polls, success with the user id from OCS and
  the DAV address built from it; a login URL, poll endpoint or `server` off the instance's origin refused; the token and
  password never in an answer to the browser or a log; expiry and Cancel revoke a signed-in, unused grant; removing a
  signed-in drive revokes, a typed password is not revoked; another session's flow id is unknown; the cap of 3.

## 12. Later (1.2.0), recorded

- **Writing to drives**, with more safeguards than the read-only preview needs (Chris: "da will ich mehr Absicherung
  mitdenken"). To design then: `If-Match` with the listing's ETag on every write (a conflict is an `edit` conflict);
  what a removed or moved remote file means for a write in flight; agent writes as **proposals** by default (the remote's
  audience is invisible to Kumbu², ADR 0171's reasoning), direct only with a trust the person grants and that expires;
  undo, since the server's history isn't Kumbu²'s; a log of every write Kumbu² made to the drive.
- ~~Nextcloud sign-in by Login Flow v2~~: moved into 1.1.0 (§3.4).
- Properties and tags of drive Markdown in the index, so queries and `tags` reach drives.
- Links between drives and vaults, with cross-vault links.

## 13. Build order

Drives build on `development/1.1.0` as it is: `VaultKinds.WebDav` (`"webdav"`) joins `VaultKinds.IsMount`, and the mount
policy (`Wikipedia/MountPolicy.cs`) gains the WebDAV type. The external notes rebuild (PR 680) removes the Wikipedia kind
and keeps `IsMount` for WebDAV; whichever of the two merges second takes the other's change. *(Claude's call.)*

## 14. Left to the builder

The exact sentences; the WebDAV client's XML handling (`PROPFIND`, `sync-collection`, the `oc:` namespace); the caps
(download size, `rg`'s files and bytes, concurrent reads per drive and server-wide, the walk's pace); the purposes'
names for sealing; where the listing lives (a collection of its own or beside the embeddings); the picker's component
layout within the existing dialogs.
