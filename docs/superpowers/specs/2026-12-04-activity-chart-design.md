# Activity chart: how much was written, per day

- **Date:** 2026-12-04
- **Release:** 0.9.0
- **Record:** [ADR 0075](../../adr/0075-write-counts-per-vault-and-hour.md), superseded for the storage by [ADR 0078](../../adr/0078-write-counts-sealed-under-the-vault-key.md) (2026-12-06, for 1.0.0)

## 1. What it is

A stacked bar chart of how much was written per day: under **Me › Activity** across every vault the session shows, with a
chip per vault to narrow it to one, and on each vault's page (Settings › Vaults › a vault › Overview) for that vault alone.
It goes back `KUMBU_ACTIVITY_DAYS` days (default 90), today on the right, scrollable to the left.

Only writes are counted in this version. Reads, searches and MCP calls are a later item (1.0.0 list), because nothing
records them today and counting them is a separate decision about what the server keeps.

## 2. The three series

Non-overlapping, so that they stack:

- **You:** the viewer's own writes by hand, in the web app or in Obsidian (a device key).
- **Other people:** every other person's writes by hand, in a vault shared with the viewer.
- **Agents:** every write through an API key, an app connection (OAuth) or a WebDAV share, whoever's it is.

*Why:* the ask named "writes user / writes other users incl. agents / writes agents", which overlap and cannot stack.
Agents form one series whoever owns them, because what a person wants to see beside her own work is how much the machines
did. Obsidian counts as the person: it syncs what she typed. The server's own writes (seed, import, welcome vault, folder
markers) aren't counted: nobody wrote them.

## 3. What counts as a write, and what is kept

A **file** (note or attachment) counts once when it is created, restored, moved or trashed, and once per **changeset**
when it is changed: saving the same note again within the writer's open changeset (two idle minutes for a person, ten for
an agent) doesn't count again. *Why:* the editor saves every few seconds; counting saves would make a person's bar a
hundred times taller than an agent's for the same work. A move's link rewrites belong to the move. Folders' markers are
never counted. Permanent deletion from the trash and checkpoints aren't writes of files and aren't counted.

The counts live in the collection `write_counts`, one document per vault, sealed under a key from the vault key (ADR
0078), read, added to and written again after a write commits, still under the vault's gate (best effort: a lost count is
logged, the write stands):

```
{ _id: "<vaultId>", rev: 12, blob: <sealed, padded to 4 KiB steps> }
inside: { "2026-12-04T13": { "o": 4, "a": 12, "<tag>": 1 }, … }
```

The keys inside are the hours (UTC); in each, `a` is the agents' count, `o` the owner's own, and a member's own is under a
hash of her writer id (SHA-256 with a label, 12 bytes, base64url). No content, path, name or writer id. *Why hours:* the
chart shows the viewer's local days (the browser's zone); a UTC day would put a Vienna evening's work on the wrong day.
*Why a hash:* the writer id is sealed in the membership; its hash says only "one member", and unlike a MAC under the vault
key it survives re-keying. *Why sealed (ADR 0078, which replaced 0.9.0's counts in the clear):* in the clear, one dump of
the database held each vault's timeline, hour by hour for three months: when its person writes and sleeps, how much is
agents' work, how many members are active. *Why one document and padding:* per day, the documents would show the days
with writes; unpadded, the size how busy the vault was. *Why under the gate:* writes hold the vault key there already, no
other write changes the document meanwhile, and a re-keying, which holds the gate, never meets a count under the old key;
its finish seals the document again under the new key. Hours more than `KUMBU_ACTIVITY_DAYS` plus one days old (a local
day reaches into the UTC day before it) are dropped at each count. A changed setting applies to the days counted from then
on; the API never shows more days than the setting. Counting started with 0.9.0's deploy and again with 1.0.0's, which
drops the clear counts: nothing is reconstructed from the history, which keeps only ten versions per note.

A deleted vault's counts go in its deletion's transaction.

## 4. The API

`GET /api/write-activity?zone=<IANA>&vault=<name>`, sessions only (it tells writers apart, as the History does).
Without `vault`, every vault the session shows (never a hidden discreet one); with it, that vault, or 404. An unknown zone
is 400; without one, UTC. The answer: `{ days, vaults: [{ name, days: [{ day: "yyyy-MM-dd", you, others, agents }] }] }`,
each vault's days oldest first, every day there (zeros included). "You" is the viewer: the owner's `o`, or her own hash as
a member; everyone else is "others".

## 5. The chart

- Bars of 10 px with 2 px gaps, stacked You (bottom), Other people, Agents, in the theme's flag blue, yellow and purple:
  checked for colour-blind separation on the default dark and the light scheme; every scheme has the three.
- A legend with each series' total over the period, a line above the plot naming the chosen day's counts (today at first;
  pointing at a day or the arrow keys, Home and End change it), a top value on the axis rounded to 1, 2 or 5 times a power
  of ten, and a date under every Monday.
- Every bar carries its counts as its accessible name, so nothing rests on colour alone.
- Offline it says it needs a connection; with nothing written, "Nothing written in this time. Writes are counted from
  Kumbu² 0.9.0 on."

## 6. UX review

1. **Name.** History already has an "Activity" tab (the changesets). Under Me the word is free, so the tab is "Activity";
   on the vault's page the chart sits in the Overview under the heading "Activity" rather than as a tab of its own, so
   that no vault place has two different "Activity"s a click apart.
2. **Chips.** As Access history: "All vaults" and one per vault, single choice, only with more than one vault.
3. **What a bar means** is said in one line above the chart ("a note counts once for each stretch of writing in it"), so
   that a small bar after an hour of typing doesn't look like a bug.
4. **Scrolling** starts at today; the plot scrolls inside its card, the axis stays.

## 7. Later (1.0.0 list)

Reads and searches, MCP calls per app, and a split of the Agents series by app.
