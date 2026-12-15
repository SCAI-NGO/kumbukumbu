// SPDX-License-Identifier: AGPL-3.0-or-later
// External notes from Wikipedia (spec 2026-12-13-external-notes-design.md, ADRs 0188 to 0190). @wikipedia asks the real
// Wikipedia, so it is left out of CI (as @tensorx) and run by hand on a stack that reaches it, e.g. a cloud session's
// behind its proxy: `E2E_PROXY_CA=… E2E_SEARCH=1 E2E_EMBEDDINGS_DEFAULT=tensorx pnpm e2e --grep @wikipedia`.
//
// Promises in scope, and the test that covers each:
// - Add from… in a folder's menu takes a Wikidata id and adds the article to that folder → "wikipedia #1"
// - a vault holds each article once: searched again, it is shown where it is → "wikipedia #1"
// - the article reads with its source bar (licence, Open on Wikipedia); Write is off → "wikipedia #1"
// - nobody changes its text: a write is refused → "wikipedia #1"
// - Write about this makes a note beside it that links to it → "wikipedia #1"
// Left out: languages and Update (they ask Wikipedia more often than one run should), Zotero (needs an account).
import { encodePath } from "../support/api";
import { secrets } from "../support/env";
import { reservePassword } from "../support/session";
import { expect, test } from "../support/test";

test("wikipedia #1: an article added from a folder's menu is Wikipedia's to write @wikipedia", async ({ page, aliceApi, folder }) => {
  test.setTimeout(120_000);
  // A vault of its own: a vault holds each article once, so a run again on the same stack starts afresh.
  const vault = folder;
  await aliceApi.json("POST", "/api/vaults", { name: vault });
  try {
    await aliceApi.putNote(`/${vault}/Reading/Start.md`, "# Start\n");
    await page.goto(`/notes/${encodePath(`/${vault}/Reading/Start.md`)}`);
    await page.getByRole("button", { name: "Actions for Reading", exact: true }).click();
    await page.getByRole("menuitem", { name: /Add from/ }).click();
    const dialog = page.getByRole("dialog", { name: "Add from" });
    const search = dialog.getByPlaceholder("Search Wikipedia or paste a link");
    // A Wikidata id is taken as given, already ticked.
    await search.fill("Q22670");
    await search.press("Enter");
    await dialog.getByRole("button", { name: "Add 1 article" }).click();
    await expect(dialog.getByText(new RegExp(`Added as /${vault}/Reading/Friedrich Schiller`))).toBeVisible({ timeout: 60_000 });
    await search.fill("Friedrich Schiller");
    await search.press("Enter");
    await expect(dialog.getByText(`Already in /${vault}/Reading/Friedrich Schiller`), "not added twice").toBeVisible({ timeout: 30_000 });
    await page.keyboard.press("Escape");

    const article = `/${vault}/Reading/Friedrich Schiller.md`;
    await page.goto(`/notes/${encodePath(article)}`);
    await expect(page.getByText("CC BY-SA", { exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: /Open on Wikipedia/ })).toBeVisible();
    await expect(page.getByRole("button", { name: "Write", exact: true })).toBeDisabled();

    const { content, version } = await aliceApi.getNote(article);
    const write = await aliceApi.send("PUT", `/api/notes/${encodePath(article)}`, { data: { content: `${content}\nMine.\n`, version } });
    expect(write.ok(), "the article's text is Wikipedia's").toBe(false);

    await page.getByRole("button", { name: "Write about this" }).click();
    await expect
      .poll(async () => (await aliceApi.console(`backlinks "${article}"`)).text, { message: "a note beside it links to it", timeout: 15_000 })
      .toContain(`/${vault}/Reading/`);
  } finally {
    await reservePassword("alice");
    await aliceApi.json("POST", `/api/vaults/${encodeURIComponent(vault)}/delete`, { password: secrets().passwords.alice, confirm: vault });
  }
});
