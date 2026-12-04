// SPDX-License-Identifier: AGPL-3.0-or-later

/** A menu item's text without the shortcut it shows at its end for the eye (`aria-keyshortcuts` says it to the ear). */
export const menuText = (item: Element) => item.textContent!.replace(/(F2|Del)$/, "");
