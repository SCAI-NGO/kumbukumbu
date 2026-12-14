// SPDX-License-Identifier: AGPL-3.0-or-later
// Admin › External providers, a connection's dialog (PR #708): each capability's line reads in the order of its
// column headings, the capability's name first. Its cells are placed by row and column in the grid; one left to
// auto-placement once put the name in the last column, under "Own keys".
import { expect, test } from "@playwright/test";

test("a connection's capability line starts with the capability's name", async ({ page }) => {
  await page.goto("/settings/admin/providers");
  await page.getByRole("button", { name: "Anthropic", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Anthropic" });
  const line = dialog.getByRole("group", { name: "AI actions" });
  const name = await line.getByText("AI actions", { exact: true }).boundingBox();
  const own = await line.getByRole("checkbox", { name: /AI actions/ }).boundingBox();
  expect(name && own && name.x + name.width <= own.x, "the name stands left of the own keys' box").toBe(true);
  // With a sealing key, "Server key serves" stands between them (the suite's stack has none).
  const serves = line.getByRole("radiogroup");
  if (await serves.isVisible()) {
    const box = (await serves.boundingBox())!;
    expect(name!.x + name!.width <= box.x && box.x + box.width <= own!.x, "name, server key serves, own keys").toBe(true);
  }
});
