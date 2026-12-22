// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vitest";
import { visible } from "./visible";

it("names what can't be seen, and leaves what can alone", () => {
  expect(visible("# tidy\rimport os")).toBe("# tidy⟨U+000D⟩import os");
  expect(visible("\ufeffa\u202eb\u200bc\u2028d\u{e0041}")).toBe("⟨U+FEFF⟩a⟨U+202E⟩b⟨U+200B⟩c⟨U+2028⟩d⟨U+E0041⟩");
  expect(visible("\tGrüße, 日本語, 👩‍💻 نمی‌خواهم")).toBe("\tGrüße, 日本語, 👩‍💻 نمی‌خواهم");
  expect(visible("x \u200d= 1, pass\u200dword")).toBe("x ⟨U+200D⟩= 1, pass⟨U+200D⟩word");
  // A message for another reader, in what is drawn as one letter.
  expect(visible("a\ufe01\u{e0100}\u034f, ❤\ufe0f\ufe0f")).toBe("a⟨U+FE01⟩⟨U+E0100⟩⟨U+034F⟩, ❤\ufe0f⟨U+FE0F⟩");
  expect(visible("❤️ 1️⃣ 👍🏽 🏳️‍🌈 क्‍ष क्‍ \u06dd")).toBe("❤️ 1️⃣ 👍🏽 🏳️‍🌈 क्‍ष क्‍ \u06dd");
});
