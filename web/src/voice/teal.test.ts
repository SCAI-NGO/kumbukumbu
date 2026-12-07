// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { forSpeech, voicesTags } from "./teal";

describe("forSpeech", () => {
  it("reads an emoji as its tag with a v4 model", () => {
    expect(forSpeech("That was funny 😂 really.", "eleven_v4_turbo")).toBe("That was funny [laugh] really.");
    expect(forSpeech("Done 🥳", "eleven_v4")).toBe("Done [whoop]");
    expect(forSpeech("Phew 😮‍💨", "eleven_v4_turbo")).toBe("Phew [sigh]");
  });

  it("ignores skin tones and variation selectors", () => {
    expect(forSpeech("Peace 🕊️", "eleven_v4_turbo")).toBe("Peace [peaceful]");
  });

  it("drops an emoji without a row, and every emoji with another model", () => {
    expect(forSpeech("Ship it 🚀 now", "eleven_v4_turbo")).toBe("Ship it now");
    expect(forSpeech("Funny 😂", "eleven_flash_v2_5")).toBe("Funny");
  });

  it("never lets a note's own brackets become a tag", () => {
    expect(forSpeech("He said [laugh] twice", "eleven_v4_turbo")).toBe("He said (laugh) twice");
  });

  it("knows the v4 family", () => {
    expect([voicesTags("eleven_v4"), voicesTags("eleven_v4_turbo"), voicesTags("eleven_v3"), voicesTags("eleven_v40")]).toEqual([true, true, false, false]);
  });
});
