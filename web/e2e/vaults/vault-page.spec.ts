// SPDX-License-Identifier: AGPL-3.0-or-later
// A vault's page in Settings › Vaults on a phone: nothing wider than the window, so the page can't be pushed sideways
// and cut off at its left edge (the tab row was one line of seven tabs, wider than a phone).
import { expect, test } from "../support/test";

for (const locale of ["en-GB", "de-AT"]) {
  test.describe(locale, () => {
    test.use({ locale });

    test(`vault page: the tabs wrap and the page fits the window (${locale}) @phone`, async ({ page }) => {
      await page.goto("/settings/vaults/Work/overview");
      const tabs = page.getByRole("tablist");
      await expect(tabs.getByRole("tab")).toHaveCount(7);
      const window = page.getByRole("dialog");
      const frame = (await window.boundingBox())!;
      for (const tab of await tabs.getByRole("tab").all()) {
        const box = (await tab.boundingBox())!;
        expect(box.x, `${await tab.textContent()} starts inside the window`).toBeGreaterThanOrEqual(frame.x);
        expect(box.x + box.width, `${await tab.textContent()} ends inside the window`).toBeLessThanOrEqual(frame.x + frame.width);
      }
      // The window's scrolling area has nothing to scroll sideways.
      const sideways = await page.getByRole("tabpanel").evaluate((panel) => {
        let el: Element | null = panel;
        while (el && getComputedStyle(el).overflowY !== "auto") el = el.parentElement;
        return el ? el.scrollWidth - el.clientWidth : -1;
      });
      expect(sideways).toBe(0);
    });
  });
}
