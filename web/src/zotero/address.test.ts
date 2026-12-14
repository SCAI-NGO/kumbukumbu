// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { zoteroAddress } from "./address";

it.each([
  "https://www.zotero.org/anna/items/ABCD2345",
  "https://zotero.org/groups/12/items/ABCD2345",
  "zotero://select/library/items/ABCD2345",
  "zotero://select/groups/12/items/ABCD2345",
])("takes Zotero's own address %s", (address) => {
  expect(zoteroAddress(address)).toBe(address);
});

it.each([
  "https://evil.example/items/ABCD2345",
  "https://zotero.org.evil.example/x",
  "https://notzotero.org/x",
  "https://user@www.zotero.org/x",
  "https://www.zotero.org:8443/x",
  "http://www.zotero.org/x",
  "javascript:alert(1)",
  "zotero://select/library items",
  "zotero://open-pdf/library/items/ABCD2345",
  "",
  undefined,
  null,
  ["https://www.zotero.org/x"],
])("refuses %s", (address) => {
  expect(zoteroAddress(address)).toBeNull();
});
