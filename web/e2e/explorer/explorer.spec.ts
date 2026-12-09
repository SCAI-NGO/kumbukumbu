// SPDX-License-Identifier: AGPL-3.0-or-later
// The explorer's search and order (flags report, hand-test checklist 10–13; spec §3).
import type { Locator, Page, TestInfo } from "@playwright/test";
import { encodePath } from "../support/api";
import { expect, onPhone, shot, test } from "../support/test";

const FILES = ["Pump/Certificate.md", "Pump/Valve.md", "Diary/Day.md"];

/** Seeds the three notes below the test's folder and opens the first in the app, so that Work's tree shows. */
async function open(page: Page, seedAs: (from: string, to: string) => Promise<string[]>, folder: string, files = FILES) {
  for (const file of files) await seedAs(`tags/explorer/${file}`, `/Work/${folder}/${file}`);
  await page.goto(`/notes/Work/${encodePath(`${folder}/Pump/Certificate.md`)}`);
  await expect(page.getByRole("button", { name: "Show this note in the file tree" })).toBeVisible();
  const notNow = page.getByRole("button", { name: "Not now" });
  if (await notNow.isVisible()) await notNow.click();
}

/** The file tree: docked on the desktop, a drawer on the phone. */
async function openTree(page: Page, testInfo: TestInfo): Promise<Locator> {
  if (!onPhone(testInfo)) return page.getByRole("complementary", { name: "File tree" });
  const drawer = page.getByRole("dialog", { name: "File tree" });
  if (!(await drawer.isVisible())) await page.getByRole("button", { name: "Open file tree" }).click();
  await expect(drawer).toBeVisible();
  return drawer;
}

/** A tree row of a folder (its name and count) or of a note (its title, a flag's name after it). */
const folderRow = (tree: Locator, name: string) => tree.getByRole("button", { name: new RegExp(`^${name}\\b`) });

/** The orders the tests use, as the tree's Sort… names them (UX package: a choice of six in the vault's ⋯). */
const SORTED = { name: "Name, A to Z", changed: "Modified, newest first" } as const;

/**
 * The tree's Sort…, in the vault's ⋯: the order `shown` is the one ticked ("either": name or last changed, whichever);
 * with `then`, that one is chosen, unless it is ticked already.
 */
async function sort(page: Page, tree: Locator, shown: keyof typeof SORTED | "either", then?: keyof typeof SORTED) {
  const tools = tree.getByRole("group", { name: "Tools for this vault" });
  await tools.getByRole("button", { name: /^Actions for / }).click();
  const menu = page.getByRole("menu", { name: /^Actions for / });
  await menu.getByRole("menuitem", { name: /^Sort…/ }).click();
  const order = (key: keyof typeof SORTED) => menu.getByRole("menuitemradio", { name: SORTED[key], exact: true });
  if (shown === "either") await expect(menu.getByRole("menuitemradio", { checked: true })).toHaveAccessibleName(new RegExp(`^(${SORTED.name}|${SORTED.changed})$`));
  else await expect(order(shown)).toHaveAttribute("aria-checked", "true");
  if (then && (await order(then).getAttribute("aria-checked")) !== "true") await order(then).click();
  // Escape closes the open choice first, then the menu.
  for (let i = 0; i < 3 && (await menu.isVisible()); i++) await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
}

/** Opens the tree's search and types `words`. */
async function find(tree: Locator, words: string) {
  await tree.getByRole("button", { name: "Find in this vault" }).click();
  await tree.getByRole("searchbox", { name: "Find by name" }).fill(words);
}

// Exception to roles and labels: the tree exposes no aria-level, so the nesting is read from the rows' indent.
/** The titles of the rows below `folder`'s own row, as the tree nests them (the rows of other test folders stay out). */
async function rowsOf(tree: Locator, folder: string): Promise<string[]> {
  const all = await tree.locator("[data-tree-row]").evaluateAll((rows) =>
    rows.map((r) => ({ title: r.querySelector("span.truncate")?.textContent?.trim() ?? "", depth: parseInt((r.closest("li") as HTMLElement | null)?.style.paddingLeft ?? "0", 10) })),
  );
  const at = all.findIndex((r) => r.title === folder);
  if (at < 0) return [];
  const below: string[] = [];
  for (const row of all.slice(at + 1)) {
    if (row.depth <= all[at].depth) break;
    below.push(row.title);
  }
  return below;
}

test("flags #10: the tree search keeps only Pump › Certificate, opened @explorer @phone", async ({ page, seedAs, folder }, testInfo) => {
  await open(page, seedAs, folder);
  const tree = await openTree(page, testInfo);
  await find(tree, "pump cert");

  // Pump is opened by the search; the test folder is the way to it. Other test folders may show theirs: only this one's rows count.
  const mine = folderRow(tree, folder);
  await expect(mine).toHaveAttribute("aria-expanded", "true");
  await expect.poll(() => rowsOf(tree, folder)).toEqual(["Pump", "Certificate"]);
  await expect(tree.getByRole("button", { name: /^(Valve|Day|Diary)\b/ })).toHaveCount(0);
  await shot(page, testInfo, "explorer");
});

test("flags #11: flag chips narrow the tree; no match offers Search the contents @explorer", async ({ page, seedAs, folder }, testInfo) => {
  await open(page, seedAs, folder);
  const tree = await openTree(page, testInfo);
  // The test folder's name is the word, so that other folders' flagged notes stay out of it.
  await find(tree, folder);
  const chips = tree.getByRole("group", { name: "Find by flag" });

  await expect.poll(() => rowsOf(tree, folder)).toHaveLength(5); // Diary, Day, Pump, Certificate, Valve
  await chips.getByRole("button", { name: "Red" }).click();
  await expect(chips.getByRole("button", { name: "Red" })).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => rowsOf(tree, folder)).toEqual(["Pump", "Certificate"]);

  await chips.getByRole("button", { name: "Any flag" }).click();
  await expect.poll(() => rowsOf(tree, folder)).toEqual(["Pump", "Certificate", "Valve"]);
  await chips.getByRole("button", { name: "Any flag" }).click(); // lets go

  // Red alone, with nothing typed: the test folder's red note is among the vault's.
  const box = tree.getByRole("searchbox", { name: "Find by name" });
  await box.fill("");
  await chips.getByRole("button", { name: "Red" }).click();
  await expect.poll(() => rowsOf(tree, folder)).toEqual(["Pump", "Certificate"]);
  await chips.getByRole("button", { name: "Red" }).click(); // lets go

  await box.fill("zzqxj nothing");
  const nothing = tree.getByRole("search", { name: "Find in this vault" }).getByRole("status");
  await expect(nothing).toHaveText("Nothing called that here.");
  // Search the contents… follows the message.
  await expect(nothing.locator("xpath=following-sibling::*[1]")).toHaveText("Search the contents…");
  await tree.getByRole("button", { name: "Search the contents…" }).click();
  const sheet = page.getByRole("dialog", { name: "Search" });
  await expect(sheet.getByRole("searchbox", { name: "Search" })).toHaveValue("zzqxj nothing");
});

test("flags #12: Escape and ✕ bring the full tree back @explorer @phone", async ({ page, seedAs, folder }, testInfo) => {
  await open(page, seedAs, folder);
  const tree = await openTree(page, testInfo);
  const search = tree.getByRole("search", { name: "Find in this vault" });
  const box = tree.getByRole("searchbox", { name: "Find by name" });
  const full = async () => {
    await expect(search).toHaveCount(0);
    await expect(tree.getByRole("button", { name: "Find in this vault" })).toBeVisible();
    // The vault's own rows again: the test folder is closed or open as before, and the other notes are not narrowed away.
    await expect(folderRow(tree, folder)).toBeVisible();
  };

  await find(tree, "pump cert");
  await expect.poll(() => rowsOf(tree, folder)).toHaveLength(2);
  await box.press("Escape");
  await full();
  // The tree itself (the phone's drawer) stays: Escape closed the search alone.
  await expect(tree).toBeVisible();
  await expect.poll(() => rowsOf(tree, folder)).toEqual(["Diary", "Pump", "Certificate", "Valve"]);

  await find(tree, "pump cert");
  await expect.poll(() => rowsOf(tree, folder)).toHaveLength(2);
  await tree.getByRole("button", { name: "Close the search" }).click();
  await full();
  await expect.poll(() => rowsOf(tree, folder)).toEqual(["Diary", "Pump", "Certificate", "Valve"]);
});

test("flags #13: Last changed puts the latest folder first, folders above files, kept on reload and per vault @explorer @serial", async ({ page, aliceApi, seedAs, folder }, testInfo) => {
  // Work/<folder>: Pump (2 notes) and Diary (1) as folders, and a file of its own; Diary is written last.
  await seedAs("tags/explorer/Pump/Certificate.md", `/Work/${folder}/Pump/Certificate.md`);
  await seedAs("tags/explorer/Pump/Valve.md", `/Work/${folder}/Pump/Valve.md`);
  await aliceApi.putNote(`/Work/${folder}/Index.md`, "# Index\n");
  await seedAs("tags/explorer/Diary/Day.md", `/Work/${folder}/Diary/Day.md`);
  await page.goto(`/notes/Work/${encodePath(`${folder}/Index.md`)}`);
  await expect(page.getByRole("button", { name: "Show this note in the file tree" })).toBeVisible();
  const notNow = page.getByRole("button", { name: "Not now" });
  if (await notNow.isVisible()) await notNow.click();
  const tree = await openTree(page, testInfo);

  try {
    // The test folder holds the latest change anywhere in Work, so it is first among Work's folders on Last changed.
    // Calendar and Board, the vault's own folders, stay on top whatever the order, under their Special folders row.
    await sort(page, tree, "name", "changed");
    await sort(page, tree, "changed");
    const firstFolder = async (panel: Locator) =>
      (await panel.locator("[data-tree-row][aria-expanded]").allTextContents()).map((t) => t.trim()).find((t) => !/^(Calendar|Board|Templates)\s*\d+\s+items?$|^Special folders/.test(t)) ?? "";
    await expect.poll(() => firstFolder(tree)).toMatch(new RegExp(`^${folder}`));

    // Inside it: Diary (written last) before Pump, both folders above the file Index.
    const mine = folderRow(tree, folder);
    if ((await mine.getAttribute("aria-expanded")) !== "true") await mine.click();
    await expect.poll(async () => (await rowsOf(tree, folder)).slice(0, 3)).toEqual(["Diary", "Pump", "Index"]);

    // Kept on this device after a reload.
    await page.reload();
    await expect(page.getByRole("button", { name: "Show this note in the file tree" })).toBeVisible();
    if (await page.getByRole("button", { name: "Not now" }).isVisible()) await page.getByRole("button", { name: "Not now" }).click();
    const again = await openTree(page, testInfo);
    await sort(page, again, "changed");
    await expect.poll(() => firstFolder(again)).toMatch(new RegExp(`^${folder}`));

    // Each vault keeps its own order: Welcome is still by name.
    await page.goto("/notes/Welcome");
    await expect(page.getByRole("complementary", { name: "File tree" }).or(page.getByRole("button", { name: "Open file tree" })).first()).toBeVisible();
    const other = await openTree(page, testInfo);
    await expect(other.getByRole("button", { name: /Switch vault: Welcome/ })).toBeVisible();
    await sort(page, other, "name");
  } finally {
    // Back to Name: the choice is this device's, kept per vault.
    await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("kumbu.treeOrder")).forEach((k) => localStorage.removeItem(k)));
  }
});
