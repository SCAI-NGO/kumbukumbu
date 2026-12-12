# Vault kinds: colour, symbol and grouping

- **Date:** 2026-12-12
- **Status:** Accepted (Chris, 2026-12-12); the colours are provisional, the model and the grouping are not
- **Decision record:** [ADR 0174](../../adr/0174-a-vaults-kind-shows-as-a-symbol-on-the-right-with-a-colour-beside-it.md)
- **Preview:** the design canvas "Vault kinds: colour, symbol and grouping" (legend, switcher on a computer, sheet on a phone)

## 1. What

Kumbu² is getting vaults of several kinds: her own, those shared with her, mount vaults from web sources (Wikipedia
in 1.1.0, Zotero later), WebDAV mounts and, with 2.0.0, organisation vaults. Each must say what it is wherever it is
chosen, and the vault list must stay readable with all of them. This design gives every kind a symbol and a colour, and
the switcher's list a group per kind.

## 2. UX review

Walked through with Chris on 2026-12-12 on the canvas, point by point (the mount vaults' UX review, finding 7, split
off into this design).

1. **Her emoji stays on the left; the kind's symbol goes on the right.** The emoji is hers (vault icons design), another
   problem domain, and isn't reused for the kind.
   Because: one slot each, so neither has to give way.
2. **Her own vaults are the norm and carry neither colour nor symbol.** Only what differs is marked.
   Because: a mark on every row marks nothing; and a colour on her own vaults would meet the accent colour, which
   marks the current vault, in some of the 17 schemes.
3. **"Shared by me" is a state, not a kind.** Her own vault that others reach too keeps no colour (it is still hers)
   and shows a muted people symbol.
4. **A vault shared with her shows an inbox symbol, in blue.** Chris chose the inbox over a pair of arrows in and out.
   The two symbols must differ in shape, not only colour, because in Favourites no group heading tells them apart.
5. **Web sources (Wikipedia, Zotero) are green, with a letter in a rounded square: W, Z.** A plain letter in our own
   type, never the sources' logos, which are their trademarks. A user has at most one of each; they are read-only for
   ever.
6. **WebDAV mounts are not sources: they are "Drives", a group and a colour of their own (warm pink), with a server
   symbol.** Decided by Chris: a WebDAV mount may well be used like an ordinary vault, not as a pure source, and a user
   may have 0..n of them, while each web source is 0..1 and read-only. Warm pink rather than teal, as teal and the
   sources' green are hard to tell apart with red-green colour blindness.
7. **Organisation vaults (2.0.0) are purple, with a building symbol,** grouped under the organisation's name.
8. **Colour never speaks alone** (WCAG 1.4.1): the symbol and the group say the same. Amber and yellow stay the
   discreet vaults', red stays warnings', and no kind takes its scheme's accent hue (where it would, as purple in
   Catppuccin Latte, the kind takes another hue in that scheme).
9. **The groups run from the closest to the furthest:** Favourites · Yours · Drives · Sources · Organisation · Shared
   with you (each owner's together under her name, as now). A group without vaults isn't shown. Chris: "traumhaft".
   Because: what is hers and used like her own comes first; what others own comes last.
10. **The current vault shows its symbol in the switcher's title, and a thin line in its kind's colour below it;** her
    own vaults show no line. On a phone the sheet's group headings stay in sight while the list scrolls.
11. **Inside a source vault, the source's articles carry the kind's colour in the tree; her own notes there keep the
    normal colour.** Decided by Chris in the mount vaults' design: her own, editable notes may live in the Wikipedia
    vault beside the articles (later Zotero's items too). Because: what came from the source and what she wrote are
    told apart at a glance. As everywhere (finding 8), the colour isn't alone: an article's row also shows the
    source's letter (W, Z) on its right (Claude's proposal, to confirm).

## 3. Where it shows

Wherever a vault is named to choose or find it, as the emoji is (vault icons design, finding 3): the switcher's title
and its list, Your vaults, the palette's vault rows and the vault's page. In a source vault's tree, its articles too
(finding 11). After an offline start the list stays one
list ("On this device"), as now; each vault keeps its symbol.

## 4. What the client knows

No server change is needed for 1.1.0. `VaultView` already says it (`src/Kumbu.Server/Api/NoteApi.cs`):

| Kind | From `VaultView` |
| --- | --- |
| Hers | `owner` null, `shared` false |
| Hers, shared by her | `owner` null, `shared` true |
| Shared with her | `owner` set |
| Web source, drive | `kind` (`wikipedia` comes with the mount vaults; `zotero`, `webdav` with theirs) |

The Skills vault (`kind` `skills`) is hers and shows as hers.

## 5. Colour tokens

Each kind's colour is a token of every scheme, beside the flag colours: `--kind-shared`, `--kind-source`, `--kind-drive`,
`--kind-org`, in `web/src/index.css` and `web/src/theme/schemes.ts` (kept in step by `apply.test.ts`). Each holds
at least 3:1 against `--surface` and `--surface-2` (WCAG 1.4.11, a graphic, not text), avoids the scheme's accent hue,
amber, yellow and red, and the four differ in lightness or hue far enough to be told apart with red-green colour
blindness. A test checks the contrast in every scheme.

## 6. What 1.1.0 builds

The groups, symbols and tokens for what 1.1.0 has: her own vaults, those she shares, those shared with her, and
Wikipedia. Drives, Zotero and organisation vaults are decided here and built with their features, so no code waits for
a kind that doesn't exist yet.
