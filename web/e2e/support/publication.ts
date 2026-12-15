// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Locator } from "@playwright/test";

/**
 * The publication bar's buttons, shown: a phone folds them behind "Link and actions" (#667), a wide window shows them.
 * Returns the bar.
 */
export async function withActions(bar: Locator): Promise<Locator> {
  const toggle = bar.getByRole("button", { name: "Link and actions" });
  if ((await toggle.isVisible()) && (await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
  return bar;
}
