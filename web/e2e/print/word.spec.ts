// SPDX-License-Identifier: AGPL-3.0-or-later
// Export as Word… (ADR 0142): the note as print draws it, saved as a .docx in Word's own styles.
//
// Promises in scope, and the test that covers each:
//  1. The note's menu offers "Export as Word…" in Read mode, and a .docx named by the note's title downloads → "word #1"
//  2. Headings, tasks, tables, footnotes, maths, callouts and code come out as Word's own → "word #1"
//  3. The Mermaid diagram is drawn as a picture; the properties stay out → "word #1"
// Left out: how Word lays it out (Word's own drawing), the manuscript's button (the same export of another element).
import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { expect, test } from "../support/test";

const noteUrl = (path: string) => `/notes/${path.replace(/^\//, "").split("/").map(encodeURIComponent).join("/")}`;

async function openNote(page: Page, path: string) {
  await page.goto(noteUrl(path));
  await expect(page.getByRole("button", { name: "Show this note in the file tree" })).toBeVisible();
  const notNow = page.getByRole("button", { name: "Not now" });
  if (await notNow.isVisible()) await notNow.click();
}

const report = [
  "---",
  "title: Quarterly report",
  "owner: Secret Owner",
  "---",
  "# Report",
  "",
  "Sales grew[^1] by $\\frac{a}{b}$ this quarter #growth.",
  "",
  "- [x] Count the stock",
  "- [ ] Write the summary",
  "",
  "> [!note]- Folded away",
  "> The folded text.",
  "",
  "| Month | Sales |",
  "| --- | --- |",
  "| May | 12 |",
  "",
  "```js",
  "let total = 12;",
  "```",
  "",
  "```mermaid",
  "flowchart LR",
  "  Sensor --> Pump",
  "```",
  "",
  "[^1]: Against the last quarter.",
  "",
].join("\n");

test.afterEach(async ({ aliceApi, folder }) => {
  await aliceApi.deleteNote(`/Work/${folder}/Report.md`).catch(() => undefined);
});

test("word #1: Export as Word… saves the note as print draws it, in Word's own styles @print", async ({ page, aliceApi, folder }, testInfo) => {
  test.skip(testInfo.project.name.endsWith("phone"), "the same menu item");
  const path = `/Work/${folder}/Report.md`;
  await aliceApi.putNote(path, report);
  await openNote(page, path);
  await page.getByRole("button", { name: "Note actions" }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "Export as Word…" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("Quarterly report.docx");
  const saved = await file.path();
  if (process.env.E2E_WORD_DOCX) await file.saveAs(process.env.E2E_WORD_DOCX);

  const parts = unzipSync(new Uint8Array(await readFile(saved)));
  const document = strFromU8(parts["word/document.xml"]);
  const text = document.replace(/<[^>]+>/g, "");
  expect(document).toContain('<w:pStyle w:val="Heading1"/>');
  expect(text).toContain("Report");
  expect(text).toContain("#growth");
  expect(text).toContain("The folded text.");
  expect(text).not.toContain("Secret Owner");
  expect(document).toContain("<m:oMath>");
  expect(document.match(/<w14:checkbox>/g)).toHaveLength(2);
  expect(document).toContain("<w:tbl>");
  expect(document).toContain('<w:footnoteReference w:id="1"/>');
  expect(strFromU8(parts["word/footnotes.xml"])).toContain("Against the last quarter.");
  expect(document).toContain('w:ascii="Courier New"');
  expect(document).toContain('w:fill="F2F2F2"');
  // The diagram, as a PNG.
  expect(document).toContain("<w:drawing>");
  expect(Object.keys(parts).some((p) => /^word\/media\/.+\.png$/.test(p))).toBe(true);
  expect(strFromU8(parts["docProps/core.xml"])).toContain("<dc:title>Quarterly report</dc:title>");
  // The note is as it was.
  await expect(page.locator("[data-print-root]")).toHaveCount(0);
});
