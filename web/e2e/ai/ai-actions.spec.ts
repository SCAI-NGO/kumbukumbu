// SPDX-License-Identifier: AGPL-3.0-or-later
// AI actions (AI actions spec 2026-12-12, ADRs 0178 to 0182) on the suite's own model: the admin's endpoint
// http://fake-llm:11434 (e2e/stack/fake-llm.mjs), which answers with the note it was sent, each "teh" made "the".
//
// Promises in scope, and the test that covers each:
// - an admin's endpoint that serves everyone runs the actions, and the bee menu names its model → "ai #1"
// - the answer streams into a result view beside the note; nothing changes until it is accepted → "ai #1", "ai #2"
// - Accept (replace note) writes the answer as an ordinary edit, in the note's history → "ai #1"
// - Discard leaves the note as it was → "ai #2"
// - Translate's Accept makes a new note beside this one, the note itself unchanged → "ai #3"
// - with text selected in Edit mode only that is sent, and Accept replaces it alone, in the open editor → "ai #4"
// - a prompt others can change runs only once its whole text was accepted, and asks again when it changed → "ai #5"
// - an image opened from a note is described in the viewer, and Insert puts the text below the picture → "ai #6"
// - notes are made from a PDF on the server, looked at and then saved, nothing before → "ai #7"
// Left out: levels, pins and the Studio (Vitest, AiApi tests); real providers (by hand, with keys), and so being asked
// before one gets a first text (Vitest, AiApi tests; the admin's endpoint asks nothing); the phone (the result view's
// layout is the zen and note tests' concern).
import type { Page } from "@playwright/test";
import type { Api } from "../support/api";
import { encodePath } from "../support/api";
import { shareWithBob, unshare } from "../support/share";
import { expect, test } from "../support/test";

const model = "E2E model";

type Connection = { id: string; label: string };

/**
 * The suite's model as an endpoint connection serving everyone, made once per stack, and Alice's levels pinned to it:
 * Auto picks only the registry's scored models, and an endpoint's own models are reached by a pin.
 */
async function endpoint(api: Api) {
  const view = await api.json<{ connections: Connection[] }>("GET", "/api/admin/providers");
  let connection = view.connections.find((c) => c.label === model);
  await api.confirmPassword();
  if (!connection) connection = await api.json<Connection>("POST", "/api/admin/providers/connections", { type: "ollama", label: model, endpoint: "http://fake-llm:11434" });
  const changed = await api.send("PATCH", `/api/admin/providers/connections/${connection.id}`, { data: { rows: { llm: { serves: "all" } } } });
  expect(changed.ok(), "the endpoint serves everyone").toBe(true);
  const pin = { model: `ollama:${connection.id}/e2e-fake`, effort: null };
  await api.json("PUT", "/api/ai/settings", { pins: { quick: pin, balanced: pin, thorough: pin } });
}

const url = (path: string) => `/notes/${encodePath(path.replace(/^\//, ""))}`;

async function openNote(page: Page, path: string) {
  await page.goto(url(path));
  await expect(page.getByRole("button", { name: "Show this note in the file tree" })).toBeVisible();
}

/** The bee menu, opened; the action's item. */
async function action(page: Page, name: RegExp) {
  await page.getByRole("button", { name: "AI", exact: true }).click();
  const item = page.getByRole("menuitem", { name });
  await expect(item).toBeVisible();
  return item;
}

const text = "# Pump\n\nThis is teh pump's note.\n";

test.beforeEach(async ({ aliceApi }) => {
  await endpoint(aliceApi);
});

test("ai #1: Proofread runs on the admin's endpoint and Accept writes the answer", async ({ page, aliceApi, folder }) => {
  const path = `/Work/${folder}/Pump.md`;
  await aliceApi.putNote(path, text);
  await openNote(page, path);
  const proofread = await action(page, /^Proofread/);
  await expect(proofread, "the menu names the model that runs it").toContainText("e2e-fake");
  await proofread.click();
  await expect(page.getByText(/Done in .* via E2E model/)).toBeVisible();
  await expect(page.getByText("This is the pump's note.")).toBeVisible();
  expect((await aliceApi.getNote(path)).content, "nothing changes before Accept").toBe(text);
  await page.getByRole("button", { name: "Accept (replace note)" }).click();
  await expect.poll(async () => (await aliceApi.getNote(path)).content).toBe(text.replace("teh", "the"));
  expect((await aliceApi.history(path)).length, "an ordinary edit, in the history").toBeGreaterThanOrEqual(2);
});

test("ai #2: Discard leaves the note as it was", async ({ page, aliceApi, folder }) => {
  const path = `/Work/${folder}/Pump.md`;
  await aliceApi.putNote(path, text);
  await openNote(page, path);
  await (await action(page, /^Fair copy/)).click();
  await expect(page.getByText(/Done in/)).toBeVisible();
  await page.getByRole("button", { name: "Discard" }).click();
  await expect(page.getByRole("button", { name: "Accept (replace note)" })).toHaveCount(0);
  expect((await aliceApi.getNote(path)).content).toBe(text);
});

test("ai #3: Translate's Accept makes a new note beside this one", async ({ page, aliceApi, folder }) => {
  const path = `/Work/${folder}/Pump.md`;
  await aliceApi.putNote(path, text);
  await openNote(page, path);
  await (await action(page, /^Translate/)).click();
  const dialog = page.getByRole("dialog", { name: "Translate" });
  await dialog.getByRole("button", { name: "Deutsch" }).click();
  await dialog.getByRole("button", { name: "Translate", exact: true }).click();
  await expect(page.getByText(/Done in/)).toBeVisible();
  await expect(page.getByText("Accept creates “Pump (Deutsch)” beside this note.")).toBeVisible();
  await page.getByRole("button", { name: "Accept (new note)" }).click();
  await expect.poll(async () => (await aliceApi.send("GET", `/api/notes/${encodePath(`/Work/${folder}/Pump (Deutsch).md`)}`)).status()).toBe(200);
  expect((await aliceApi.getNote(path)).content, "the note itself unchanged").toBe(text);
});

test("ai #4: on a selection, the result replaces that text alone and the editor goes on from it", async ({ page, aliceApi, folder }) => {
  const path = `/Work/${folder}/Pump.md`;
  const two = "# Pump\n\nLeave teh first line.\n\nThis is teh pump's note.\n";
  await aliceApi.putNote(path, two);
  await openNote(page, path);
  await page.getByRole("button", { name: "Write", exact: true }).click();
  const editor = page.getByRole("textbox", { name: "Markdown source" });
  await editor.getByText("This is teh pump's note.").click();
  await page.keyboard.press("Home");
  await page.keyboard.press("Shift+End");
  const proofread = await action(page, /^Proofread/);
  await expect(page.getByText("On the selection")).toBeVisible();
  await proofread.click();
  await expect(page.getByText(/Done in .* on the selection/)).toBeVisible();
  await page.getByRole("button", { name: "Accept (replace selection)" }).click();
  const fixed = "# Pump\n\nLeave teh first line.\n\nThis is the pump's note.\n";
  await expect.poll(async () => (await aliceApi.getNote(path)).content).toBe(fixed);
  await editor.getByText("Leave teh first line.").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" Typed on.");
  await expect.poll(async () => (await aliceApi.getNote(path)).content, "no conflict with one's own result").toBe(fixed.replace("first line.", "first line. Typed on."));
});

test("ai #5: a prompt in a shared vault runs once its text is accepted, and a change asks again", async ({ page, aliceApi, bobApi, folder }) => {
  const path = `/Work/${folder}/Pump.md`;
  await aliceApi.putNote(path, text);
  // Two waits on the password ledger, to share the vault and to delete it.
  test.setTimeout(240_000);
  const share = await shareWithBob("Prompting", "write");
  try {
    const prompt = `/${share.vault}/Prompts/Tidy.md`;
    const note = (words: string) => `---\nkumbu-prompt: 1\nmode: replace\nlevel: quick\n---\n${words}\n`;
    await bobApi.putNote(prompt, note("Tidy this up."));
    await openNote(page, path);
    const run = async () => {
      await (await action(page, /^Custom prompt/)).click();
      await page.getByRole("dialog", { name: "Custom prompt" }).getByRole("button", { name: "Run Tidy" }).click();
    };
    await run();
    const dialog = page.getByRole("dialog", { name: "Accept this prompt?" });
    await expect(dialog.getByLabel("The prompt’s text")).toContainText("Tidy this up.");
    await dialog.getByRole("button", { name: "Accept", exact: true }).click();
    await expect(page.getByText(/Done in/)).toBeVisible();
    await page.getByRole("button", { name: "Discard" }).click();

    await bobApi.putNote(prompt, note("Tidy that up."));
    await run();
    await expect(dialog.locator("del")).toContainText("this");
    await expect(dialog.locator("ins")).toContainText("that");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByText(/Done in/)).toHaveCount(0);
  } finally {
    await unshare(share);
  }
});

test("ai #6: Describe image, from the viewer into the note below the picture", async ({ page, aliceApi, seedAs, folder }) => {
  const path = `/Work/${folder}/Pump.md`;
  await seedAs("tags/smoke/pixel.png", `/Work/${folder}/pump.png`);
  await aliceApi.putNote(path, "# Pump\n\n![[pump.png]]\n\nThe end.\n");
  await openNote(page, path);
  await page.locator("article").getByRole("link", { name: /pump\.png/ }).click();
  const viewer = page.getByRole("dialog", { name: "pump.png" });
  await viewer.getByRole("button", { name: "AI", exact: true }).click();
  await page.getByRole("menuitem", { name: /^Describe image/ }).click();
  await expect(viewer.getByText(/^A pump, drawn in 1 image\/(png|jpeg|webp)\.$/), "one picture reached the model, drawn by the server").toBeVisible();
  await expect(viewer.getByText(/Done in .* via E2E model/)).toBeVisible();
  await viewer.getByRole("button", { name: "Insert in note" }).click();
  await expect.poll(async () => (await aliceApi.getNote(path)).content).toMatch(/!\[\[pump\.png\]\]\n\n> \[!described\] Description\n> A pump, drawn in 1 image\/\w+\.\n\nThe end\.\n$/);
});

test("ai #7: Notes from a PDF, read on the server, saved once they were looked at", async ({ page, aliceApi, seedAs, folder }) => {
  const path = `/Work/${folder}/manual.pdf`;
  await seedAs("tags/recent/Pump/manual.pdf", path);
  await page.goto(`/view/${encodePath(path)}`);
  const viewer = page.getByRole("dialog", { name: "manual.pdf" });
  await viewer.getByRole("button", { name: "AI", exact: true }).click();
  await page.getByRole("menuitem", { name: /^Notes from this PDF…/ }).click();
  await page.getByRole("dialog", { name: "Notes from this PDF" }).getByRole("button", { name: "Start" }).click();
  const job = page.getByRole("dialog", { name: "Notes from a PDF" });
  await expect(job.getByRole("heading", { name: "Ready to review" })).toBeVisible({ timeout: 60_000 });
  await expect(job.getByText(/A pump, drawn in \d+ image/).first()).toBeVisible();
  const note = `/Work/${folder}/manual.md`;
  const status = async () => (await aliceApi.send("GET", `/api/notes/${encodePath(note)}`)).status();
  expect(await status(), "nothing is written before it is saved").toBe(404);
  await job.getByRole("button", { name: "Save notes" }).click();
  await job.getByRole("link", { name: "Open the notes" }).click();
  await expect(page.locator("article").getByText(/A pump, drawn in/).first()).toBeVisible();
  expect((await aliceApi.getNote(note)).content).toContain("Source: [manual.pdf]");
});
