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
// Left out: levels, pins and the Studio (Vitest, AiApi tests); real providers (by hand, with keys); the phone (the
// result view's layout is the zen and note tests' concern).
import type { Page } from "@playwright/test";
import type { Api } from "../support/api";
import { encodePath } from "../support/api";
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
