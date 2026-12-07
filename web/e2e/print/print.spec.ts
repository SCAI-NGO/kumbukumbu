// SPDX-License-Identifier: AGPL-3.0-or-later
// Print or save as PDF… (ADR 0094): the note shown in Read mode, alone, light, with what waits on screen drawn first.
//
// Promises in scope, and the test that covers each:
//  1. The note's menu offers "Print or save as PDF…" in Read mode → "print #1"
//  2. When the dialog opens, the note is marked, its folded callouts are open, its Mermaid diagram is drawn → "print #1"
//  3. On paper only the note shows: no file tree, no top bar, no buttons; dark text on white → "print #1"
//  4. After the dialog, the note is as it was → "print #1"
// Left out: the dialog itself and the PDF it saves (the browser's), the margin boxes (Chromium's own drawing).
import type { Page } from "@playwright/test";
import { expect, test } from "../support/test";

const noteUrl = (path: string) => `/notes/${path.replace(/^\//, "").split("/").map(encodeURIComponent).join("/")}`;

async function openNote(page: Page, path: string) {
  await page.goto(noteUrl(path));
  await expect(page.getByRole("button", { name: "Show this note in the file tree" })).toBeVisible();
  const notNow = page.getByRole("button", { name: "Not now" });
  if (await notNow.isVisible()) await notNow.click();
}

const report = [
  "# Report",
  "",
  "> [!note]- Folded away",
  "> The folded text.",
  "",
  "| Month | Sales |",
  "| --- | --- |",
  "| May | 12 |",
  "",
  "```mermaid",
  "flowchart LR",
  "  Sensor --> Pump",
  "```",
  "",
].join("\n");

test.afterEach(async ({ aliceApi, folder }) => {
  await aliceApi.deleteNote(`/Work/${folder}/Report.md`).catch(() => undefined);
});

test("print #1: Print or save as PDF… prints the note alone and light, its callout open and its diagram drawn @print", async ({ page, aliceApi, folder }, testInfo) => {
  test.skip(testInfo.project.name.endsWith("phone"), "the same menu item; the layout on paper is the desktop's");
  const path = `/Work/${folder}/Report.md`;
  await aliceApi.putNote(path, report);
  // The dialog would stop the page: what it would print is read where it would open, and the page kept as it is then.
  await page.addInitScript(() => {
    window.print = () => {
      const root = document.querySelector("[data-print-root]");
      (window as unknown as { printed: unknown }).printed = {
        root: !!root,
        open: !!root?.querySelector("details[open]"),
        diagram: !!root?.querySelector('img[alt^="Diagram"]'),
        pending: !!root?.querySelector("[data-print-pending]"),
      };
    };
  });
  await openNote(page, path);
  await page.getByRole("button", { name: "Note actions" }).click();
  await page.getByRole("menuitem", { name: "Print or save as PDF…" }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { printed?: unknown }).printed)).toEqual({ root: true, open: true, diagram: true, pending: false });

  await page.emulateMedia({ media: "print" });
  await expect(page.getByRole("heading", { name: "Report", level: 1 })).toBeVisible();
  await expect(page.getByText("The folded text.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Show this note in the file tree" })).toBeHidden();
  await expect(page.getByRole("button", { name: "Note actions" })).toBeHidden();
  const colours = await page.evaluate(() => ({ ground: getComputedStyle(document.documentElement).backgroundColor, text: getComputedStyle(document.querySelector("article")!).color }));
  expect(colours).toEqual({ ground: "rgb(255, 255, 255)", text: "rgb(39, 39, 42)" });
  if (process.env.E2E_PRINT_PDF) await page.pdf({ path: process.env.E2E_PRINT_PDF, format: "A4" });

  await page.emulateMedia({ media: "screen" });
  await page.evaluate(() => dispatchEvent(new Event("afterprint")));
  await expect(page.locator("[data-print-root]")).toHaveCount(0);
  await expect(page.getByText("The folded text.")).toBeHidden();
});
