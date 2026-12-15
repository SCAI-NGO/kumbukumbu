// SPDX-License-Identifier: AGPL-3.0-or-later
// Recent changes (the flags report's hand-test checklist, steps 14-17; spec 2026-11-14-flags-explorer-photo-design.md §4).
// The page is paged and shared by every test in Work: each test narrows to its own folder with the words filter.
// Since the UX package (2026-12-04-ux-package-design.md) Recent changes opens from the tree's account links, its rows
// are a list view (pages of 50, a search field, Open on each row) and an empty search says "No changes match …".
import type { Locator, Page, TestInfo } from "@playwright/test";
import { encodePath } from "../support/api";
import { endHidden, revealDiscreet, hideDiscreet } from "../support/session";
import { openSection } from "../support/drawer";
import { expect, onPhone, shot, test } from "../support/test";

/** Opens a note by its address; the install hint is answered with Not now, as a person would. */
async function openNote(page: Page, path: string) {
  const hint = page.getByRole("region", { name: "Install Kumbu² as an app" });
  await page.addLocatorHandler(hint, async () => {
    await hint.getByRole("button", { name: "Not now" }).click();
  });
  await page.goto(`/notes/${encodePath(path.replace(/^\//, ""))}`);
  await expect(page.getByRole("button", { name: "Show this note in the file tree" })).toBeVisible();
}

/** The file tree: docked on the desktop, a drawer on the phone. */
async function openTree(page: Page, testInfo: TestInfo): Promise<Locator> {
  if (!onPhone(testInfo)) return page.getByRole("complementary", { name: "File tree" });
  const drawer = page.getByRole("dialog", { name: "File tree" });
  if (!(await drawer.isVisible())) await page.getByRole("button", { name: "Open file tree" }).click();
  await expect(drawer).toBeVisible();
  return drawer;
}

/** The phone's drawer closed again (the pill sits under it); on the desktop the tree is docked. */
async function closeDrawer(page: Page) {
  const drawer = page.getByRole("dialog", { name: "File tree" });
  if (await drawer.isVisible()) await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
}

/** From the tree's account links to the page, as a person does it (the page stays loaded: no reload). */
async function toRecent(page: Page, testInfo: TestInfo) {
  const tree = await openTree(page, testInfo);
  if (onPhone(testInfo)) await openSection(tree, "Me & settings");
  await tree.getByRole("navigation", { name: "Account" }).getByRole("link", { name: "Recent changes", exact: true }).click();
  await expect(page).toHaveURL(/\/recent$/);
  await expect(page.getByRole("dialog", { name: "Recent changes" })).toBeVisible();
}

const changes = (page: Page) => page.getByRole("dialog", { name: "Recent changes" }).getByRole("region", { name: "Changes" });
const rows = (page: Page) => changes(page).getByRole("listitem");
const words = (page: Page) => changes(page).getByRole("searchbox", { name: "Search changes" });
const nothing = (page: Page) => changes(page).getByText(/^No changes match/);
const vaultChips = (page: Page) => page.getByRole("group", { name: "Vaults" });

test("flags #14: Recent changes lists the newest first with path, who, when and flag @recent @serial @phone", async ({ page, aliceApi, seedAs, folder }, testInfo) => {
  // The older note first, the flagged certificate after it.
  await aliceApi.putNote(`/Work/${folder}/Pump/Valve.md`, "# Valve\n\nThe pump's valve.\n");
  // Read back before the second is written, so that the order of the two writes is settled.
  await aliceApi.getNote(`/Work/${folder}/Pump/Valve.md`);
  await seedAs("tags/recent/Pump/Certificate.md", `/Work/${folder}/Pump/Certificate.md`);
  await openNote(page, `/Work/${folder}/Pump/Certificate.md`);
  await toRecent(page, testInfo);

  await words(page).fill(folder);
  await expect(rows(page)).toHaveCount(2);
  const [newer, older] = [rows(page).nth(0), rows(page).nth(1)];
  await expect(newer).toHaveAccessibleName("Certificate");
  await expect(newer).toContainText(new RegExp(`Work/${folder}/Pump · You · (just now|.+ ago)`));
  await expect(newer.getByRole("img", { name: "Red flag" })).toBeVisible();
  await expect(older).toHaveAccessibleName("Valve");
  await expect(older).toContainText(new RegExp(`Work/${folder}/Pump · You · (just now|.+ ago)`));
  await expect(older.getByRole("img")).toHaveCount(0);
  await shot(page, testInfo, "recent");
});

test("flags #15: chips, words and flags narrow the rows; the next page; rows open notes and the lightbox @recent @serial @phone", async ({ freshSession, aliceApi, seedAs, folder }, testInfo) => {
  test.slow();
  // More rows than a page (50) in the test's folder, then the three files on top of them.
  const filler = Array.from({ length: 52 }, (_, i) => `/Work/${folder}/Bulk/Filler ${String(i + 1).padStart(2, "0")}.md`);
  for (let i = 0; i < filler.length; i += 8) await Promise.all(filler.slice(i, i + 8).map((p) => aliceApi.putNote(p, `# ${p.split("/").pop()}\n`)));
  for (const name of ["Certificate.md", "scan.png", "manual.pdf"]) await seedAs(`tags/recent/Pump/${name}`, `/Work/${folder}/Pump/${name}`);

  const { page } = await freshSession("alice");
  try {
    await openNote(page, `/Work/${folder}/Pump/Certificate.md`);
    if (onPhone(testInfo)) await openTree(page, testInfo);
    await revealDiscreet(page);
    await page.goto("/recent");
    await expect(page.getByRole("dialog", { name: "Recent changes" })).toBeVisible();

    // The vault chips: Home's note is there with All vaults and with Home, gone with Work alone, back again.
    await words(page).fill("Zahnarzt");
    const chip = (name: string) => vaultChips(page).getByRole("button", { name, exact: true });
    await expect(chip("All vaults")).toHaveAttribute("aria-pressed", "true");
    await expect(rows(page).filter({ hasText: "Zahnarzt" })).toHaveCount(1);
    await chip("Work").click();
    await expect(chip("Work")).toHaveAttribute("aria-pressed", "true");
    await expect(nothing(page)).toBeVisible();
    await expect(rows(page)).toHaveCount(0);
    await chip("Home").click();
    await expect(rows(page).filter({ hasText: "Zahnarzt" })).toHaveCount(1);
    await chip("All vaults").click();
    await expect(chip("All vaults")).toHaveAttribute("aria-pressed", "true");

    // Words: "pump cert" within the folder leaves the certificate alone.
    await words(page).fill(`${folder} pump cert`);
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page).first()).toContainText(`Work/${folder}/Pump`);
    await expect(rows(page).first()).toContainText("Certificate");

    // A flag chip: the red ones of the folder, the certificate; Green has none.
    await words(page).fill(folder);
    // 50 is the page size (PAGE in web/src/recent/RecentPage.tsx).
    await expect(rows(page)).toHaveCount(50);
    const flags = page.getByRole("group", { name: "Find by flag" });
    await flags.getByRole("button", { name: "Red flag" }).click();
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page).first().getByRole("img", { name: "Red flag" })).toBeVisible();
    await flags.getByRole("button", { name: "Green flag" }).click();
    await expect(nothing(page)).toBeVisible();
    await expect(rows(page)).toHaveCount(0);
    await flags.getByRole("button", { name: "Green flag" }).click();
    await expect(rows(page)).toHaveCount(50);

    // The next page has the rest: 52 fillers and the three files, 55 in all.
    const pages = changes(page).getByRole("navigation", { name: "Pages" });
    await expect(pages).toContainText("1–50 of 55");
    await pages.getByRole("button", { name: "Next page" }).click();
    await expect(rows(page)).toHaveCount(5);
    await expect(pages.getByRole("button", { name: "Next page" })).toBeDisabled();

    // The rows open: a note as the note, the image and the PDF in the lightbox.
    await words(page).fill(`${folder} scan`);
    await rows(page).filter({ hasText: "scan.png" }).getByRole("button", { name: "Open" }).click();
    await expect(page).toHaveURL(new RegExp(`/view/Work/${folder}/Pump/scan\\.png$`));
    const viewer = page.getByRole("dialog", { name: "scan.png" });
    const image = viewer.getByRole("img", { name: "scan.png" });
    await expect(image).toBeVisible();
    await expect.poll(() => image.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth), "the image loaded").toBeGreaterThan(0);
    await viewer.getByRole("button", { name: "Close" }).click();

    await page.goto("/recent");
    await words(page).fill(`${folder} manual`);
    await expect(rows(page)).toHaveCount(1);
    await rows(page).getByRole("button", { name: "Open" }).click();
    await expect(page).toHaveURL(new RegExp(`/view/Work/${folder}/Pump/manual\\.pdf$`));
    await expect(page.getByRole("dialog", { name: "manual.pdf" })).toBeVisible();
    // The PDF's first page is drawn into a canvas by pdf.js.
    await expect(page.getByRole("dialog", { name: "manual.pdf" }).locator("canvas").first()).toBeVisible();
    await page.getByRole("dialog", { name: "manual.pdf" }).getByRole("button", { name: "Close" }).click();

    await page.goto("/recent");
    await words(page).fill(`${folder} certificate`);
    await expect(rows(page)).toHaveCount(1);
    await rows(page).getByRole("button", { name: "Open" }).click();
    await expect(page).toHaveURL(new RegExp(`/notes/Work/${folder}/Pump/Certificate\\.md$`));
    await expect(page.locator("article").getByRole("heading", { name: "Certificate", level: 1 })).toBeVisible();
  } finally {
    await endHidden(page);
  }
});

test("flags #16: hiding in this tab and from a second tab leaves nothing of Home @recent @serial @phone", async ({ freshSession, seedAs, folder }, testInfo) => {
  await seedAs("tags/recent/Pump/Certificate.md", `/Work/${folder}/Pump/Certificate.md`);
  const { context, page } = await freshSession("alice");
  const note = `/Work/${folder}/Pump/Certificate.md`;
  const pill = (p: Page) => p.getByRole("group", { name: "Discreet vaults shown" });
  // Once, without retrying: a stale Home chip shown for a moment must fail, so it is called after the page has answered.
  const homeGone = async (p: Page) => {
    expect(await vaultChips(p).getByRole("button", { name: "Home" }).count(), "no Home chip").toBe(0);
    // The empty line quotes the words searched for, Zahnarzt among them.
    expect(await p.getByText("Zahnarzt").count() - (await nothing(p).count()), "no Zahnarzt").toBe(0);
  };
  const other = await context.newPage();
  try {
    await openNote(page, note);
    await openNote(other, note);

    // First: reveal, see Home in Recent changes and its chip, hide in this tab.
    if (onPhone(testInfo)) await openTree(page, testInfo);
    await revealDiscreet(page);
    await toRecent(page, testInfo);
    await words(page).fill("Zahnarzt");
    await expect(rows(page).filter({ hasText: "Zahnarzt" })).toHaveCount(1);
    await expect(vaultChips(page).getByRole("button", { name: "Home" })).toBeVisible();
    await page.getByRole("dialog", { name: "Recent changes" }).getByRole("button", { name: "Close" }).click();
    await closeDrawer(page);
    await hideDiscreet(page);
    // The tree and the vault menu (the tree's own check means something because the menu shows no Home), then Recent changes again: nothing of Home.
    const tree = await openTree(page, testInfo);
    await expect(tree.getByText("Zahnarzt")).toHaveCount(0);
    await page.getByRole("button", { name: /^Switch vault/ }).click();
    await expect(page.getByRole("dialog", { name: /vault/i }).getByRole("button", { name: /^Work/ })).toBeVisible();
    await expect(page.getByRole("dialog", { name: /vault/i }).getByText("Home")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await toRecent(page, testInfo);
    await expect(rows(page).first()).toBeVisible();
    await expect(vaultChips(page).getByRole("button", { name: "Work" })).toBeVisible();
    await homeGone(page);
    await words(page).fill("Zahnarzt");
    await expect(nothing(page)).toBeVisible();
    await homeGone(page);

    // Second: reveal again (Home is back), hide from the second tab; the first, on Recent changes, learns of it by itself.
    await page.getByRole("dialog", { name: "Recent changes" }).getByRole("button", { name: "Close" }).click();
    if (onPhone(testInfo)) await openTree(page, testInfo);
    await revealDiscreet(page);
    await toRecent(page, testInfo);
    await words(page).fill("Zahnarzt");
    await expect(rows(page).filter({ hasText: "Zahnarzt" })).toHaveCount(1);
    await expect(vaultChips(page).getByRole("button", { name: "Home" })).toBeVisible();
    await page.evaluate(() => ((window as unknown as { __mark: number }).__mark = 1));

    await other.reload();
    await expect(other.getByRole("button", { name: "Show this note in the file tree" })).toBeVisible();
    await closeDrawer(other);
    await expect(pill(other).first()).toBeVisible();
    // The first tab's read of Recent changes after the hide, without Home (its rows and its vault chips both come from
    // it; the vault list isn't read again).
    const read = page.waitForResponse(async (r) => new URL(r.url()).pathname === "/api/recent" && r.ok() && !/\/Home\b|"Home"|Zahnarzt/.test(await r.text()), {
      timeout: 15_000,
    });
    await hideDiscreet(other);
    await read;

    // The filters start again on a hide (RecentPage): the words are empty once the page has learnt of it.
    await expect(words(page)).toHaveValue("");
    await expect(rows(page).first()).toBeVisible();
    await homeGone(page);
    await words(page).fill("Zahnarzt");
    await expect(nothing(page)).toBeVisible();
    await homeGone(page);
    expect(await page.evaluate(() => (window as unknown as { __mark?: number }).__mark), "no reload").toBe(1);
  } finally {
    await endHidden(page);
  }
});

test("flags #17: Bob sees Work's rows and nothing of Alice's own vaults @recent @serial @phone", async ({ bobPage, seedAs, folder }) => {
  await seedAs("tags/recent/Pump/Certificate.md", `/Work/${folder}/Pump/Certificate.md`);
  await bobPage.goto("/recent");
  await expect(bobPage.getByRole("dialog", { name: "Recent changes" })).toBeVisible();
  await words(bobPage).fill(folder);
  const row = rows(bobPage).filter({ hasText: "Certificate" });
  await expect(row).toHaveCount(1);
  // Another member's name reads as Activity writes it, in quotes (WriterLabels.Quoted); the checklist says Alice (F-04 unclear, see the report).
  await expect(row).toContainText(new RegExp(`Work/${folder}/Pump · "?alice"? · (just now|.+ ago)`, "i"));

  // Home is no chip and no row; Alice's own vaults are not his (his chips are Work and what is his own).
  await words(bobPage).fill("Zahnarzt");
  await expect(nothing(bobPage)).toBeVisible();
  await words(bobPage).fill("");
  await expect(rows(bobPage).first()).toBeVisible();
  await expect(vaultChips(bobPage).getByRole("button", { name: "Work" })).toBeVisible();
  // Bob's chips are exactly his vaults: a leaked vault of Alice's would add one. (Alice's own Welcome and Skills
  // vaults can't be told from his by name; only Home, the discreet one, is named here.)
  await expect(vaultChips(bobPage).getByRole("button")).toHaveText(["All vaults", "Welcome", "Skills", "Work"]);
  await expect(vaultChips(bobPage).getByRole("button", { name: "Home" })).toHaveCount(0);
});
