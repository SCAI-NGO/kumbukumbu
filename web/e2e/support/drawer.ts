// SPDX-License-Identifier: AGPL-3.0-or-later
// The phone's file tree drawer is an accordion (mobile sidebar accordion, PR 669): one section open at a time, Files
// whenever the drawer opens. What lies in a closed section is hidden, so a test opens the section first.
import type { Locator } from "@playwright/test";
import { expect } from "./test";

export type DrawerSection = "Calendar & tasks" | "Files" | "Me & settings";

/** Opens `section` of the drawer if it is closed; a closed header's name goes on with its counts. */
export async function openSection(drawer: Locator, section: DrawerSection) {
  const header = drawer.getByRole("button", { name: new RegExp(`^${section}\\b`) });
  if ((await header.getAttribute("aria-expanded")) !== "true") await header.click();
  await expect(header).toHaveAttribute("aria-expanded", "true");
}
