// SPDX-License-Identifier: AGPL-3.0-or-later
// The command palette and favourites (spec 2026-11-18-command-palette-design.md; PRs #237, #248), as levels since the
// UX package (spec 2026-12-04-ux-package-design.md §9: Kumbu² › a vault › the open note), and a note's actions (spec
// 2026-11-18-note-actions-design.md; PR #238). The hidden discreet vault's rows and favourites are e2e/discreet/'s.
//
// Promises in scope, and the test that covers each:
// - Ctrl+P opens the palette and closes it again, in Write mode too, focus back where it was ...... palette #1
// - the star in the top bar ("Favourites and commands (Ctrl+P)") opens it; Esc, a click outside and, on the
//   phone, ✕ close it; on the phone a sheet from below with the field under the list ............... palette #1
// - Ctrl+P doesn't open over a dialog; the arrow keys move the highlight ............................ palette #2
// - settings pages, vaults and their views, notes by title, case ignored; a note's place is shown,
//   not searched ..................................................................................... palette #2
// - the last row "Search note contents for “…”" hands the text to search .......................... palette #2
// - the empty palette: favourites, then Recent (the notes opened lately, newest first); the hint
//   without favourites ............................................................................. palette #3, #4
//   (whether a starred note also stands in Recent is the builder's choice: not asserted)
// - a row's star and Ctrl+D make a favourite that stays on top, also after a reload ................ palette #3 (@serial)
// - a note's "Add to favourites" / "Remove from favourites" in its menu ........................... palette #4 (@serial)
// - Shift+F10 opens the palette at the note's level (Kumbu² › Work › Harbour), with the items that fit the
//   mode; ⌫ on the empty field climbs a level ..................................................... palette #7
// - the note's level: the menu's items, no star, Ctrl+D does nothing; the row runs what the menu runs .. palette #5
// - Duplicate: "Copy of …" beside it without the calendar's keys, then "… 2"; the original stays open,
//   the notice's Open goes to the copy ............................................................ palette #6
// - Esc clears the field, then closes the palette with the focus and caret where they were ......... palette #8
// - Duplicate in Write mode saves the unsaved text first, and the copy holds it ................... palette #11
// Left out: Cmd+P on a Mac (the projects are Linux Chromium; Vitest covers it); the cap of a group while searching
// and the ranking within one (Vitest, and other tests' notes in Work would make counts fragile); stale favourites and
// the 409 retry (need a second device's write timed against the tree; xUnit and Vitest cover them); the context-menu
// key (Chromium in Playwright doesn't deliver a ContextMenu keydown the same way on every platform; Shift+F10 is the
// same handler); Duplicate's "not for _archive/ notes, not without write" and a card keeping `column` and losing
// `rank` and `moved` (Vitest, duplicate.test.ts and useNoteActions; an archived note and a read-only vault need a
// set-up of their own). Gone with the UX package: palette #9 and #10, where the keyboard's note menu opened and how it
// fitted the window (F-13, F-14): Shift+F10 opens the palette now, the menu only from the dock's ⋯.
import type { Locator, Page } from "@playwright/test";
import { dismissInstallHint } from "../calendar/helpers";
import { encodePath, type Api } from "../support/api";
import { secrets } from "../support/env";
import { reservePassword } from "../support/session";
import { expect, onPhone, shot, test } from "../support/test";
import { expectSource, selectSource, sourceSelection } from "../support/source";

const noteUrl = (path: string) => `/notes/${encodePath(path)}`;

async function openNote(page: Page, path: string) {
  // Dismissed before the page starts: a hint still up when the phone's sheet opens can't be clicked away (the shell
  // behind a window is inert), so the locator handler alone left palette #1 failing now and then.
  await dismissInstallHint(page);
  await page.goto(noteUrl(path));
  await expect(page.getByRole("button", { name: "Show this note in the file tree" })).toBeVisible();
}

const palette = (page: Page) => page.getByRole("dialog", { name: "Favourites and commands" });
const field = (page: Page) => palette(page).getByRole("combobox", { name: "Find a command, vault or note" });
const group = (page: Page, name: string) => palette(page).getByRole("group", { name, exact: true });
const option = (page: Page, name: string) => palette(page).getByRole("option", { name, exact: true });
const starButton = (page: Page) => page.getByRole("banner").getByRole("button", { name: "Favourites and commands (Ctrl+P)" });

/** The rows' names as a screen reader reads them: name, then place. */
const labels = (rows: Locator) => rows.evaluateAll((all) => all.map((r) => r.getAttribute("aria-label")));

/** Opens the palette with Ctrl+P and waits for its field to have the focus. */
async function openPalette(page: Page) {
  await page.keyboard.press("Control+p");
  await expect(field(page)).toBeFocused();
}

type Favourites = { favourites: { kind: string; id?: string; vault?: string; path?: string; added: string }[]; version: string };
const favourites = (api: Api) => api.json<Favourites>("GET", "/api/account/favourites");
const keyOf = (f: { kind: string; id?: string; vault?: string; path?: string }) => (f.kind === "command" ? `command:${f.id}` : f.kind === "note" ? `note:${f.vault}/${f.path}` : `${f.kind}:${f.vault}`);

/** Takes the entries keyed `keys` off Alice's list, whatever the test got to: favourites are per account. */
async function removeFavourites(api: Api, keys: string[]) {
  const now = await favourites(api);
  const kept = now.favourites.filter((f) => !keys.includes(keyOf(f)));
  if (kept.length === now.favourites.length) return;
  await api.json("PUT", "/api/account/favourites", { favourites: kept.map(({ kind, id, vault, path }) => ({ kind, id, vault, path })), version: now.version });
}

// Every note a test here makes, by name in its folder.
const made = ["Harbour", "Harbour light", "Other", "Beacon", "Lantern", "Copy of Harbour", "Copy of Harbour 2"];

test.afterEach(async ({ aliceApi, folder }) => {
  for (const name of made) await aliceApi.deleteNote(`/Work/${folder}/${name}.md`).catch(() => undefined);
});

test("palette #1: Ctrl+P and the star open the palette, Ctrl+P, Esc and ✕ close it, in Write mode too @palette @phone", async ({ page, aliceApi, folder }, testInfo) => {
  const path = `/Work/${folder}/Harbour.md`;
  await aliceApi.putNote(path, "# Harbour\n\nThe lighthouse.\n");
  await openNote(page, path);

  await openPalette(page);
  await expect(palette(page)).toBeVisible();
  await page.keyboard.press("Control+p");
  await expect(palette(page)).toHaveCount(0);

  await starButton(page).click();
  await expect(field(page)).toBeFocused();
  await shot(page, testInfo, "palette");
  if (onPhone(testInfo)) {
    // A sheet from below, once it has slid up, with the field near the thumb: below the list.
    await expect.poll(async () => Math.round(await palette(page).evaluate((d) => d.getBoundingClientRect().bottom)), "flush with the bottom").toBe(page.viewportSize()!.height);
    await expect(palette(page).getByRole("heading", { name: "Favourites and commands" })).toBeVisible();
    // The list scrolls inside its own box, which may be taller than it shows: the field starts below the list's top and
    // sits in the screen's lower part.
    const list = (await palette(page).getByRole("listbox", { name: "Favourites and commands" }).boundingBox())!;
    const box = (await field(page).boundingBox())!;
    expect(box.y, "the field below the list").toBeGreaterThan(list.y);
    expect(box.y + box.height, "the field near the thumb").toBeGreaterThan(page.viewportSize()!.height * 0.8);
    await palette(page).getByRole("button", { name: "Close" }).click();
  } else await page.keyboard.press("Escape");
  await expect(palette(page)).toHaveCount(0);
  await expect(starButton(page), "the focus back on the star").toBeFocused();

  // A click outside it closes it too: beside the panel on the desktop, on the strip above the sheet on the phone.
  await openPalette(page);
  await page.mouse.click(10, 10);
  await expect(palette(page)).toHaveCount(0);

  // Write mode: Ctrl+P is the palette's there too, not the editor's or Print; Esc gives the editor the focus back.
  await page.getByRole("button", { name: "Write" }).click();
  const source = page.getByRole("textbox", { name: "Markdown source", exact: true });
  await expect(source).toBeVisible();
  await source.focus();
  await openPalette(page);
  await page.keyboard.press("Escape");
  await expect(palette(page)).toHaveCount(0);
  await expect(source).toBeFocused();
  await expectSource(source, "# Harbour\n\nThe lighthouse.\n");
});

test("palette #2: commands, vaults and notes are found by their titles, and the last row hands the text to search @palette", async ({ page, aliceApi, folder }) => {
  const path = `/Work/${folder}/Harbour light.md`;
  await aliceApi.putNote(path, "# Harbour light\n");
  await openNote(page, path);

  // Not over a dialog: Rename or move's question keeps Ctrl+P.
  await page.getByRole("button", { name: "Note actions" }).click();
  await page.getByRole("menuitem", { name: "Rename or move…" }).click();
  const rename = page.getByRole("dialog", { name: /^Rename or move/ });
  await expect(rename).toBeVisible();
  await page.keyboard.press("Control+p");
  await expect(rename).toBeVisible();
  await expect(palette(page)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(rename).toHaveCount(0);

  // A settings page by its title, case ignored.
  await openPalette(page);
  await field(page).fill("VAULTS");
  await expect(group(page, "Everywhere").getByRole("option").first()).toHaveAccessibleName("Vaults, Settings");
  // The arrows move the highlight, and back.
  const rows = palette(page).getByRole("option");
  await expect(rows.first()).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowDown");
  await expect(rows.nth(1)).toHaveAttribute("aria-selected", "true");
  await expect(rows.first()).toHaveAttribute("aria-selected", "false");
  await page.keyboard.press("ArrowUp");
  await expect(rows.first()).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/settings\/vaults$/);
  await expect(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
  // Escape again if the first came before the window took the focus.
  await expect(async () => {
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "Settings" })).toHaveCount(0, { timeout: 1_000 });
  }).toPass({ timeout: 10_000 });

  // A vault, and its board among the vaults' views.
  await openPalette(page);
  await field(page).fill("work");
  await expect(group(page, "Vaults").getByRole("option", { name: "Work, Vault", exact: true })).toBeVisible();
  await field(page).fill("board");
  await option(page, "Board, Work").click();
  await expect(page).toHaveURL(/\/board\/Work$/);

  // A note by its title, its place shown beside it; the place itself isn't searched (UX package spec §9.4).
  await openNote(page, path);
  await openPalette(page);
  await field(page).fill("harbour LIGHT");
  await expect(option(page, `Harbour light, Work / ${folder}`)).toBeVisible();
  await field(page).fill(folder);
  await expect(palette(page).getByRole("option", { name: new RegExp(`, Work / ${folder}$`) })).toHaveCount(0);

  // The last row, always there once something is typed: search with the text as its query.
  const words = `${folder} harbour nowhere`;
  await field(page).fill(words);
  const last = palette(page).getByRole("option").last();
  await expect(last).toHaveAccessibleName(`Search note contents for “${words}”`);
  await last.click();
  await expect(palette(page)).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: "Search" }).getByRole("searchbox", { name: "Search" })).toHaveValue(words);
});

test("palette #3: the star and Ctrl+D make favourites that stay on top, also after a reload, and go again @palette @serial", async ({ page, aliceApi, folder }) => {
  const path = `/Work/${folder}/Harbour.md`;
  const mine = ["command:settings.appearance", `note:Work/${folder}/Harbour.md`];
  await aliceApi.putNote(path, "# Harbour\n");
  expect((await favourites(aliceApi)).favourites, "no favourite left by another test").toEqual([]);
  try {
    await openNote(page, path);
    await openPalette(page);
    // Without favourites, one line in their place.
    await expect(palette(page).getByText("Star anything here to keep it on top.")).toBeVisible();
    await expect(group(page, "Favourites")).toHaveCount(0);

    // Ctrl+D on the highlighted row: General › Appearance, the first and only row.
    await field(page).fill("appearance");
    await expect(palette(page).getByRole("option").first()).toHaveAccessibleName("General › Appearance, Settings");
    await expect(palette(page).getByRole("option").first()).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Control+d");
    await field(page).fill("");
    await expect.poll(() => labels(group(page, "Favourites").getByRole("option"))).toEqual(["General › Appearance, Settings"]);
    await expect(group(page, "Favourites").getByRole("button", { name: "Remove General › Appearance from favourites" })).toHaveAttribute("aria-pressed", "true");

    // A note's star, shown on hover.
    await field(page).fill("harbour");
    const harbour = option(page, `Harbour, Work / ${folder}`);
    await harbour.hover();
    await harbour.getByRole("button", { name: "Add Harbour to favourites" }).click();
    await field(page).fill("");
    await expect.poll(() => labels(group(page, "Favourites").getByRole("option"))).toEqual(["General › Appearance, Settings", `Harbour, Work / ${folder}`]);

    // Kept on the server, in the order added, and shown so after a reload.
    await expect.poll(async () => (await favourites(aliceApi)).favourites.map(keyOf)).toEqual(mine);
    await page.keyboard.press("Escape");
    await page.reload();
    await expect(page.getByRole("button", { name: "Show this note in the file tree" })).toBeVisible();
    await openPalette(page);
    await expect.poll(() => labels(group(page, "Favourites").getByRole("option"))).toEqual(["General › Appearance, Settings", `Harbour, Work / ${folder}`]);
    await expect(palette(page).getByText("Star anything here to keep it on top.")).toHaveCount(0);

    // Off again: Ctrl+D on the first, the star on the second.
    await page.keyboard.press("Control+d");
    await expect.poll(() => labels(group(page, "Favourites").getByRole("option"))).toEqual([`Harbour, Work / ${folder}`]);
    await group(page, "Favourites").getByRole("button", { name: "Remove Harbour from favourites" }).click();
    await expect(group(page, "Favourites")).toHaveCount(0);
    await expect(palette(page).getByText("Star anything here to keep it on top.")).toBeVisible();
    await expect.poll(async () => (await favourites(aliceApi)).favourites).toEqual([]);
  } finally {
    await removeFavourites(aliceApi, mine);
  }
});

test("palette #4: a note's menu adds it to the favourites and removes it, and the empty palette lists it above Recent @palette @serial", async ({ page, aliceApi, folder }) => {
  const harbour = `/Work/${folder}/Harbour.md`;
  const beacon = `/Work/${folder}/Beacon.md`;
  const lantern = `/Work/${folder}/Lantern.md`;
  const mine = [`note:Work/${folder}/Harbour.md`];
  await aliceApi.putNote(harbour, "# Harbour\n");
  await aliceApi.putNote(beacon, "# Beacon\n");
  await aliceApi.putNote(lantern, "# Lantern\n");
  expect((await favourites(aliceApi)).favourites, "no favourite left by another test").toEqual([]);
  try {
    // Recent is this tab's: Beacon by its address, then Lantern and Harbour from the palette, in the app.
    await openNote(page, beacon);
    for (const name of ["Lantern", "Harbour"]) {
      await openPalette(page);
      await field(page).fill(name);
      await option(page, `${name}, Work / ${folder}`).click();
      await expect(page).toHaveURL(new RegExp(`/notes/Work/${folder}/${name}\\.md$`));
      await expect(page.locator("article").getByRole("heading", { name, level: 1 })).toBeVisible();
    }
    await page.getByRole("button", { name: "Note actions" }).click();
    await page.getByRole("menuitem", { name: "Add to favourites" }).click();
    await expect.poll(async () => (await favourites(aliceApi)).favourites.map(keyOf)).toEqual(mine);

    // Empty: the favourite, then Recent with the notes opened lately, newest first. Whether the starred Harbour
    // also stands in Recent is the builder's choice; the others' order is the spec's.
    await openPalette(page);
    await expect.poll(() => labels(group(page, "Favourites").getByRole("option"))).toEqual([`Harbour, Work / ${folder}`]);
    const recent = async () => (await labels(group(page, "Recent").getByRole("option"))).filter((l) => l?.endsWith(`Work / ${folder}`) && !l.startsWith("Harbour,"));
    await expect.poll(recent).toEqual([`Lantern, Work / ${folder}`, `Beacon, Work / ${folder}`]);
    // The note's own actions are its level's, not the top's.
    await expect(palette(page).getByRole("option", { name: "Duplicate, Harbour", exact: true })).toHaveCount(0);
    await page.keyboard.press("Escape");

    await page.getByRole("button", { name: "Note actions" }).click();
    await page.getByRole("menuitem", { name: "Remove from favourites" }).click();
    await expect.poll(async () => (await favourites(aliceApi)).favourites).toEqual([]);
    await page.getByRole("button", { name: "Note actions" }).click();
    await expect(page.getByRole("menuitem", { name: "Add to favourites" })).toBeVisible();
    await page.keyboard.press("Escape");
  } finally {
    await removeFavourites(aliceApi, mine);
  }
});

/** The levels in the palette's breadcrumb, from the top down. */
const crumbs = (page: Page) => palette(page).getByRole("navigation", { name: "Palette level" }).getByRole("button").allTextContents();

/** Shift+F10: the palette at the open note's level (UX package spec §9.1). */
async function noteLevel(page: Page) {
  await page.keyboard.press("Shift+F10");
  await expect(field(page)).toBeFocused();
}

/** The owner's password if the publish dialog asks for it (only when the session's window has closed). */
async function givePassword(dialog: Locator, submit: Locator) {
  const password = dialog.getByLabel("Your password", { exact: true });
  await expect(async () => {
    if (await password.isVisible()) {
      await reservePassword("alice");
      await password.fill(secrets().passwords.alice);
    }
    await expect(submit).toBeEnabled({ timeout: 1_000 });
  }).toPass({ timeout: 10_000 });
}

test("palette #5: the note's level offers its menu's items: no star, Ctrl+D does nothing, and Publish… publishes @palette", async ({ page, aliceApi, folder }) => {
  const path = `/Work/${folder}/Harbour.md`;
  await aliceApi.putNote(path, "# Harbour\n");
  try {
    await openNote(page, path);
    await noteLevel(page);
    // The rest of the menu is there, with the menu's labels, placed with the note's title.
    for (const name of ["Find in note", "Note history…", "Duplicate", "Rename or move…", "Move to trash", "Add to favourites"])
      await expect(option(page, `${name}, Harbour`)).toBeVisible();

    await field(page).fill("pub");
    const publish = option(page, "Publish…, Harbour");
    await expect(group(page, "Publish").getByRole("option").first()).toHaveAccessibleName("Publish…, Harbour");
    await expect(publish.getByRole("button")).toHaveCount(0);
    await page.keyboard.press("Control+d");
    // Nothing starred: the note's own item still offers to add it, and the server holds nothing of this folder.
    await field(page).fill("favourites");
    await expect(option(page, "Add to favourites, Harbour")).toBeVisible();
    expect((await favourites(aliceApi)).favourites.filter((f) => (f.path ?? "").startsWith(`${folder}/`)), "no favourite of this folder").toEqual([]);

    await field(page).fill("pub");
    await expect(publish).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Enter");
    await expect(palette(page)).toHaveCount(0);
    const dialog = page.getByRole("dialog", { name: "Publish this note" });
    await expect(dialog).toBeVisible();
    const submit = dialog.getByRole("button", { name: "Publish", exact: true });
    await givePassword(dialog, submit);
    await submit.click();
    // Not an assertion on the link itself: it would print it.
    await expect(dialog.getByRole("button", { name: "Copy link" })).toBeVisible();
    await dialog.getByRole("button", { name: "Done" }).click();
    await expect(dialog).toHaveCount(0);
    const listed = await aliceApi.console(`publish ls /Work/${folder}`);
    expect(listed.isError).toBe(false);
    expect(listed.text).toContain(`/Work/${folder}/Harbour.md`);
  } finally {
    await aliceApi.send("DELETE", `/api/publications/${encodePath(path)}`).catch(() => undefined);
  }
  const after = await aliceApi.console(`publish ls /Work/${folder}`);
  expect(after.text, "withdrawn again").not.toContain(`/Work/${folder}/Harbour.md`);
});

test("palette #6: Duplicate makes Copy of … beside the note without its date, the original stays open, and Open goes to the copy @palette", async ({ page, aliceApi, folder }) => {
  const path = `/Work/${folder}/Harbour.md`;
  const text = "---\ntags: [harbour]\nwhen: 2026-12-01 10:00\nuntil: 11:00\nkeeper: Ada\n---\n# Harbour\n\nThe lighthouse.\n";
  const copyText = "---\ntags: [harbour]\nkeeper: Ada\n---\n# Harbour\n\nThe lighthouse.\n";
  await aliceApi.putNote(path, text);
  await openNote(page, path);

  await page.getByRole("button", { name: "Note actions" }).click();
  await page.getByRole("menuitem", { name: "Duplicate" }).click();
  const notice = page.getByRole("status", { name: "Copy created" });
  await expect(notice).toHaveText(/^Copy of Harbour\.md created/);
  await expect(page).toHaveURL(new RegExp(`${noteUrl(path).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`));
  expect((await aliceApi.getNote(`/Work/${folder}/Copy of Harbour.md`)).content, "the text without the calendar's keys").toBe(copyText);
  expect((await aliceApi.getNote(path)).content, "the original as it was").toBe(text);

  // Again: the name is taken, so the next number. Through the palette this time.
  await noteLevel(page);
  await field(page).fill("dupl");
  await page.keyboard.press("Enter");
  await expect(notice).toHaveText(/^Copy of Harbour 2\.md created/);
  expect((await aliceApi.getNote(`/Work/${folder}/Copy of Harbour 2.md`)).content).toBe(copyText);

  await notice.getByRole("button", { name: "Open" }).click();
  await expect(page).toHaveURL(new RegExp(`/notes/Work/${folder}/Copy%20of%20Harbour%202\\.md$`));
  await expect(page.locator("article").getByRole("heading", { name: "Harbour", level: 1 })).toBeVisible();
  await expect(notice).toHaveCount(0);
});

test("palette #7: Shift+F10 opens the palette at the note's level, with Read mode's items in Read mode and Write mode's in Write mode; ⌫ climbs @palette", async ({ page, aliceApi, folder }) => {
  const path = `/Work/${folder}/Harbour.md`;
  await aliceApi.putNote(path, "# Harbour\n\nThe lighthouse.\n");
  await openNote(page, path);

  await noteLevel(page);
  expect(await crumbs(page)).toEqual(["Kumbu²", "Work", "Harbour"]);
  for (const name of ["Find in note", "Note history…", "Duplicate"]) await expect(option(page, `${name}, Harbour`)).toBeVisible();
  // ⌫ on the empty field climbs a level, then another.
  await page.keyboard.press("Backspace");
  await expect.poll(() => crumbs(page)).toEqual(["Kumbu²", "Work"]);
  await page.keyboard.press("Backspace");
  await expect.poll(() => crumbs(page)).toEqual(["Kumbu²"]);
  await page.keyboard.press("Escape");
  await expect(palette(page)).toHaveCount(0);

  // Write mode leaves out what acts on the saved text.
  await page.getByRole("button", { name: "Write" }).click();
  const source = page.getByRole("textbox", { name: "Markdown source", exact: true });
  await expect(source).toBeVisible();
  await source.focus();
  await noteLevel(page);
  await expect(option(page, "Duplicate, Harbour")).toBeVisible();
  for (const name of ["Find in note", "Note history…", "Publish…", "Add property…"]) await expect(option(page, `${name}, Harbour`)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(palette(page)).toHaveCount(0);
});

test("palette #8: Esc clears the field first, then closes the palette with the caret where it was @palette", async ({ page, aliceApi, folder }) => {
  const path = `/Work/${folder}/Harbour.md`;
  await aliceApi.putNote(path, "# Harbour\n\nThe lighthouse.\n");
  await openNote(page, path);
  await page.getByRole("button", { name: "Write" }).click();
  const source = page.getByRole("textbox", { name: "Markdown source", exact: true });
  await expect(source).toBeVisible();
  await source.focus();
  await selectSource(source, 5);

  await noteLevel(page);
  await field(page).fill("dupl");
  await page.keyboard.press("Escape");
  await expect(field(page), "the first Esc clears the field").toHaveValue("");
  await expect(palette(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(palette(page), "the second closes the palette").toHaveCount(0);
  await expect(source).toBeFocused();
  expect(await sourceSelection(source), "the caret where it was").toEqual([5, 5]);
});

test("palette #11: Duplicate in Write mode saves the unsaved text first, and the copy holds it @palette", async ({ page, aliceApi, folder }) => {
  const path = `/Work/${folder}/Harbour.md`;
  await aliceApi.putNote(path, "# Harbour\n");
  await openNote(page, path);
  await page.getByRole("button", { name: "Write" }).click();
  const source = page.getByRole("textbox", { name: "Markdown source", exact: true });
  await expect(source).toBeVisible();
  await source.focus();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("\nThe keeper winds the clockwork.");

  // From the note's level, chosen with the mouse.
  await noteLevel(page);
  await option(page, "Duplicate, Harbour").click();
  await expect(page.getByRole("status", { name: "Copy created" })).toHaveText(/^Copy of Harbour\.md created/);
  expect((await aliceApi.getNote(`/Work/${folder}/Copy of Harbour.md`)).content, "the copy holds the typed line").toContain("The keeper winds the clockwork.");
  expect((await aliceApi.getNote(path)).content, "the original saved first").toContain("The keeper winds the clockwork.");
  // Still writing the original.
  await expect(page).toHaveURL(new RegExp(`/notes/Work/${folder}/Harbour\\.md$`));
  await expect(page.getByRole("button", { name: "Done" })).toBeVisible();
});
