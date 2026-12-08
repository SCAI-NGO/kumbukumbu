# Languages and text size: design

Status: implemented in the pull request "Speak English, German, French and Japanese; set text sizes under Appearance" (1.0.0).
Decided overnight without the maintainer: every decision below carries its reason, and §9 lists what is open for review.

## 1. Goal

The web app's words become keys, English stays their source, and the app speaks English, German, French and Japanese at
1.0.0. Settings › Appearance gains the language and three sizes: the interface's zoom, the text of Read mode and the
text of Write mode.

## 2. Languages

- **Library: i18next with react-i18next.** The standard for React; it brings plural rules from `Intl.PluralRules`
  (French's `many`, Japanese's single form), interpolation, `<Trans>` for words around elements, and typed keys. A
  home-made `t()` would need all of that again.
- **One resource, one file per folder of `src/`** (`src/i18n/locales/<lang>/<folder>.ts`), keys `folder.component.what`.
  Files per folder keep a change and its words together, and let work in different folders proceed without conflicts.
  `common` holds the few words many screens share (Cancel, Close, …).
- **TypeScript, not JSON:** English is `as const`, so the compiler checks every key and its `{{values}}`; every other
  language `satisfies Messages<typeof en>`, so a missing or misspelt key fails the build. `i18n.test.ts` checks what
  types can't: every plural form a language needs, no key English lacks, the same `{{values}}` and `<tags>`.
- **English is in the bundle, the others load when chosen** (a chunk each): nobody downloads seven languages they never
  read. The chosen language loads before the first render; one that fails to load leaves English.
- **The choice follows the browser until one is made, and is kept in this browser only** (`kumbu.language`), as the
  theme is: the first of `navigator.languages` the app speaks, by its main tag (`de-AT` is German), else English. A
  per-account setting would need the server and would follow a user onto a shared computer; it can come later.
- **Dates and numbers** follow the interface's language through `formatLocale()` (`en-GB`, `de-DE`, `fr-FR`, `es-ES`, `it-IT`, `uk-UA`, `bg-BG`, `ja-JP`),
  where they used `en-GB` before. Sorting (`textOrder.ts`) stays as it is: an order that changes with the language
  would move notes under people's hands.
- **`<html lang>`** is set to the language: screen readers, hyphenation and the Japanese rules below depend on it.
- **Out of scope:** the server's messages (errors, mails) stay English, and Settings says so; notes are never
  translated; the Obsidian plugin keeps its own words.

### 2.1 How the words are written

- A component that shows words calls `useTranslation()`; it re-renders when the language changes. Helpers outside
  components take `t` or call `i18n.t` while a component renders; a constant at module level holds keys, never
  translated text, as it would keep the language of the start.
- Whole sentences are keys, never pieced together from parts: word order differs between the languages. Counts use
  plurals (`notes_one`, `notes_other`), never `n === 1 ? …`.
- Words around a link or emphasis use `<Trans>` with named tags (`<link>…</link>`).
- What is not words stays as it is: Markdown syntax, keyboard keys (`⌘K`), names of products and file formats, test ids,
  `data-*` values, URLs, and values sent to the server.
- Accessible names (`aria-label`, `title`, `alt`) are words too.

### 2.2 Register

- **German: "du".** Kumbu² is a personal tool, and its English addresses the reader directly and plainly; "Sie" would
  make it formal where English isn't. Gender-neutral where it costs nothing ("Mitglieder", "Personen"), no gender
  colon or star. Typographic quotes („…“) and the ellipsis with a space where words are left out ("Wird geladen …").
- **French: "vous"**, the norm in French software. Non-breaking space before `: ; ! ? %` and inside « … ».
- **Spanish: "tú"; Italian: "tu"**, for the same reason as German's "du", and as the large consumer software in both
  languages does. Spanish of Spain (`es-ES`). Added on 2026-12-07 (ADR 0088).
- **Ukrainian: "ви"; Bulgarian: "Вие"-style address**, the norm in software in both languages, where the familiar form
  reads as careless. Ukrainian quotes « … », Bulgarian „…“; Ukrainian writes all four plural forms (`_one` covers 21 and
  31 too, so it keeps the count). Added on 2026-12-07 (ADR 0088).
- **Portuguese of Brazil: "você"**, friendly and direct as Brazilian software writes, never European Portuguese
  (arquivo, tela, celular, salvar, excluir); quotes “…”; `_one`, `_many` and `_other`. **Korean: 해요체** in sentences,
  as Korean apps speak, nouns on buttons (저장, 삭제). **Chinese of Taiwan: Traditional characters and Taiwan's words**
  (檔案, 資料夾, 預設, 設定, 程式碼; 列 a row and 欄 a column), "你", 「…」 quotes, a half-width space between Chinese and
  Latin letters or digits, examples set in Taiwan. Added on 2026-12-08 (ADR 0132).
- **Swahili: Kiswahili sanifu**, clear and warm as software in Nairobi and Dar es Salaam writes, "wewe"; established
  Swahili terms where people use them (faili, folda, nenosiri), never stiff coinages; a vault is *ghala* (so that
  *hifadhi* only ever means save); where the noun behind a placeholder is unknown, sentences are rephrased so that no
  noun-class agreement depends on it. Added on 2026-12-08 (ADR 0134).
- **Japanese: polite です/ます** in sentences, short noun phrases for labels and buttons (保存, 削除), no trailing 。 on
  labels. Full-width punctuation（、。「」）in Japanese text, half-width around Latin words and numbers.

## 3. Settings › Appearance

Three sections, in this order: **Language**, **Theme** (as before), **Text size**. Everything applies at once and is
kept on this device only, as the theme is, and the page says so.

- **Language:** a select. Its first option, "Browser's language (Deutsch)", names what following the browser means
  now; the languages are listed in their own names (English, Deutsch, Français, 日本語), as a person who can't read the
  current language must still find theirs. A note under it: notes stay as written; the server's messages are English.
- **Text size:** three sliders, each with its value beside the label ("125 %", "18 px") and as `aria-valuetext`. Read and
  Write mode each show a sample line in their size, so the choice is visible before leaving Settings. "Back to the
  defaults" is disabled while nothing differs from them.

### 3.1 UX review (findings, for discussion one by one)

1. Sliders over a select for the sizes: the value is continuous in feel and seen at once; a select hides the next
   step. Keyboard users get arrow keys; the value is announced.
2. The zoom moves in steps (80, 90, 100, 110, 125, 150, 175, 200 %), not in percent: in-between values blur the pixel
   grid of icons and lines, and these are the steps browsers use.
3. Read and Write mode are in pixels at 100 %: people know "16 px"; the zoom scales them as it scales everything.
4. The interface zoom at 200 % on a phone leaves little room. It is the user's choice and applies at once, so it is as
   easily undone; no warning.
5. Language as the first section: someone who chose a language they can't read finds the way back at the top, by its
   name in its own script.
6. Not done: a per-account language (§2), a font family choice, a line-width setting. Candidates after 1.0.0.

## 4. Text size

- **Interface zoom scales the root's size:** `html { font-size: calc(var(--ui-zoom) * 100%) }`. Every rem follows it,
  and it starts from the browser's own text size (before, the root was fixed at 16 px, which overrode a person's
  browser setting). CSS `zoom` on the root was tried and rejected: in Chromium it scales viewport units (`100dvh`
  becomes 1.5 × the screen at 150 %) and the coordinates of fixed menus, which would break the shell and every popover.
- **Pixels became rem:** the app's 547 fixed sizes of text and spacing (`text-[13px]`, `px-[22px]`) became rem
  (`text-[0.8125rem]`). Borders, radii and underline offsets stay in pixels: a line should stay a line. SVG charts and
  the graph scale with their boxes.
- **Fields keep at least 16 px** (`text-[max(1rem,16px)]`): Safari on iOS zooms into a field with smaller text; below
  100 % zoom they would otherwise shrink under 16 px. Write mode does the same on touch screens only
  (`pointer-coarse:`), so a desktop can still choose 12 px.
- **Read mode:** the rendered note's root takes `--reader-size`, and its headings, code and tables are in `em`, so they
  keep their proportions. Blocks with their own controls (queries, charts, Python output) follow the interface zoom.
  The published page (`s.html`) and the skill page (`k.html`) are for visitors and keep the default.
- **Write mode:** the textarea takes `--write-size`. The CodeMirror 6 editor planned for Write mode takes the same
  variable.
- Kept as `kumbu.textSize` (`{ zoom, reader, write }`), each part checked when read: zoom one of the steps, Read mode
  13–26 px, Write mode 12–24 px.

## 5. Japanese

- IBM Plex has no kana or kanji. Under `:lang(ja)` the font stacks put the systems' Japanese faces (Hiragino, Noto Sans
  JP, Yu Gothic, Meiryo) before the generic fallback, which on some systems picks a Chinese face for shared characters.
  No Japanese web font is bundled: one is several megabytes, and every system that runs a browser has one.
- `line-break: strict` (no break before small kana and closing marks) and `word-break: auto-phrase` (Chromium breaks
  between phrases instead of anywhere; other browsers ignore it and break as before).

## 6. Tests

- The existing tests run in English (`test-setup.ts` loads the i18n module before anything else); their assertions on
  English text keep checking the words.
- `i18n.test.ts`: completeness of every language (§2), the browser's language, the stored choice.
- `Appearance.test.tsx`: the three sections, choosing German, the sliders and the reset. `textSize.test.ts`: reading
  the stored sizes.

## 7. Glossary

The words that recur, so that every screen says the same. English as the app uses it.

| English | Deutsch | Français | 日本語 |
|---|---|---|---|
| note | Notiz | note | ノート |
| vault | Vault | coffre | 保管庫 |
| folder | Ordner | dossier | フォルダー |
| attachment | Anhang | pièce jointe | 添付ファイル |
| Read mode / Write mode | Lesemodus / Schreibmodus | mode lecture / mode écriture | 閲覧モード / 編集モード |
| property | Eigenschaft | propriété | プロパティ |
| tag | Tag | tag | タグ |
| link / backlink | Link / Rückverweis | lien / rétrolien | リンク / バックリンク |
| query | Abfrage | requête | クエリ |
| board / card | Board / Karte | tableau / carte | ボード / カード |
| callout | Callout | encadré | コールアウト |
| checkpoint | Checkpoint | point de sauvegarde | チェックポイント |
| history | Verlauf | historique | 履歴 |
| skill | Skill | skill | スキル |
| agent | Agent | agent | エージェント |
| connector | Connector | connecteur | コネクター |
| access key | Zugangsschlüssel | clé d’accès | アクセスキー |
| recovery key | Wiederherstellungsschlüssel | clé de récupération | 復元キー |
| discreet vault | diskreter Vault | coffre discret | ディスクリート保管庫 |
| share / published | teilen / veröffentlicht | partager / publié | 共有 / 公開済み |
| member / owner | Mitglied / Besitzer | membre / propriétaire | メンバー / オーナー |
| invitation | Einladung | invitation | 招待 |
| sign in / sign out | anmelden / abmelden | se connecter / se déconnecter | サインイン / サインアウト |
| device | Gerät | appareil | 端末 |
| offline copy | Offline-Kopie | copie hors ligne | オフラインコピー |
| palette (command palette) | Befehlspalette | palette de commandes | コマンドパレット |
| console | Konsole | console | コンソール |
| graph | Graph | graphe | グラフ |
| semantic search | semantische Suche | recherche sémantique | セマンティック検索 |
| fetch (curl blocks) | Abruf | récupération | 取得 |
| flag | Markierung | drapeau | フラグ |
| template | Vorlage | modèle | テンプレート |

Decisions behind the less obvious ones: German keeps **Vault**, as the people who use Obsidian and Kumbu² say it, where
"Tresor" would suggest a safe; it is a masculine noun ("der Vault"). Owner in German is **Besitzer** (gender-neutral
forms only where they read naturally). Japanese **保管庫** for vault follows Obsidian's Japanese edition.

### 7.1 Places, as the menus name them

| English | Deutsch | Français | 日本語 |
|---|---|---|---|
| Settings | Einstellungen | Réglages | 設定 |
| Appearance | Darstellung | Apparence | 外観 |
| This device | Dieses Gerät | Cet appareil | この端末 |
| Access | Zugriff | Accès | アクセス |
| Account › Privacy | Konto › Datenschutz | Compte › Confidentialité | アカウント › プライバシー |
| Danger | Gefahr | Zone de danger | 危険な操作 |
| Me | Ich | Moi | 自分 |
| What's on | Was ansteht | Au programme | 予定 |
| pane | Bereich | volet | ペイン |
| API key | API-Schlüssel | clé API | API キー |

The rest, decided slice by slice, is in the locale files; a term that recurs follows its first file.

## 8. Decisions recorded

[ADR 0082](../../adr/0082-the-interface-speaks-several-languages.md) records §2, [ADR 0083](../../adr/0083-the-interface-zooms-by-its-root-size.md) §4's zoom.

## 9. Open for the maintainer

- German "du" (§2.2) and "Vault" over "Tresor" (§7).
- Whether the language should later be kept per account as well.
- The UX findings of §3.1.
