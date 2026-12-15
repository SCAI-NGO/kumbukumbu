// SPDX-License-Identifier: AGPL-3.0-or-later
// Zen mode (spec 2026-12-12-zen-mode-design.md, PR #668): reading the title and the text alone, with Back, Forward,
// Outline and Leave.
//
// Promises in scope, and the test that covers each:
// - Zen mode is in the note bar in Read mode; it shows the title and the text, not the tree or the properties (§1, §2) → "zen #1" (@phone)
// - a link followed opens its note in zen mode; Back and Forward go through the history, Back dimmed at its start (§7)
//   → "zen #1" (@phone)
// - the outline opens as a sheet (§3) → "zen #2"
// - Escape closes the outline first, then ends zen mode (§9) → "zen #2"
// - Leave ends it, on the note it shows → "zen #1" (@phone)
// Left out: the fading bar (timing), full screen (the browser's), read aloud (voice is off in the suite's stack), Write
// mode by Ctrl/⌘+E (Vitest, Zen.test.tsx), a mounted article's attribution (needs Wikipedia: by hand).
import type { Page } from "@playwright/test";
import { encodePath } from "../support/api";
import { expect, test } from "../support/test";

const url = (path: string) => `/notes/${encodePath(path)}`;

async function openNote(page: Page, path: string) {
  const hint = page.getByRole("region", { name: "Install Kumbu² as an app" });
  await page.addLocatorHandler(hint, async () => {
    await hint.getByRole("button", { name: "Not now" }).click();
  });
  await page.goto(url(path));
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
}

const bar = (page: Page) => page.getByRole("toolbar", { name: "Zen mode" });

test("zen #1: the text alone, links followed in zen mode, Back and Forward, Leave @phone", async ({ page, aliceApi, folder }) => {
  const first = `/Work/${folder}/Reading.md`;
  await aliceApi.putNote(first, "---\nstatus: draft\n---\n# Reading\n\nOn to [the next one](Next.md).\n");
  await aliceApi.putNote(`/Work/${folder}/Next.md`, "# Next\n\nThe second note.\n");
  await openNote(page, first);
  await page.getByRole("button", { name: "Zen mode" }).click();

  await expect(bar(page)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Reading" })).toBeVisible();
  await expect(page.getByText("draft"), "no properties").toHaveCount(0);
  // The shell stays mounted under zen mode: nothing of it is on top, where the tree would be.
  const onTop = await page.evaluate(() => document.elementFromPoint(100, 300)?.closest("aside, nav, header") === null);
  expect(onTop, "no tree, no top bar").toBe(true);
  await expect(bar(page).getByRole("button", { name: "Back" }), "Back dimmed at its start").toBeDisabled();

  await page.getByRole("link", { name: "the next one" }).click();
  await expect(page.getByRole("heading", { name: "Next" })).toBeVisible();
  await expect(bar(page), "still in zen mode").toBeVisible();

  await bar(page).getByRole("button", { name: "Back" }).click();
  await expect(page.getByRole("heading", { name: "Reading" })).toBeVisible();
  await bar(page).getByRole("button", { name: "Forward" }).click();
  await expect(page.getByRole("heading", { name: "Next" })).toBeVisible();

  await bar(page).getByRole("button", { name: "Leave zen mode" }).click();
  await expect(bar(page)).toBeHidden();
  await expect(page.getByRole("button", { name: "Note actions" })).toBeVisible();
  expect(decodeURIComponent(new URL(page.url()).pathname), "on the note it showed").toBe(`/notes/Work/${folder}/Next.md`);
});

test("zen #2: the outline as a sheet, and Escape closes it before it ends zen mode", async ({ page, aliceApi, folder }) => {
  const path = `/Work/${folder}/Long.md`;
  await aliceApi.putNote(path, "# Long\n\n## First part\n\nText.\n\n## Second part\n\nMore text.\n");
  await openNote(page, path);
  await page.getByRole("button", { name: "Zen mode" }).click();
  await bar(page).getByRole("button", { name: "Outline" }).click();
  const sheet = page.getByRole("dialog", { name: "Outline" });
  await expect(sheet.getByText("Second part")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(bar(page), "the first Escape closed only the outline").toBeVisible();
  await page.keyboard.press("Escape");
  await expect(bar(page)).toBeHidden();
});
