// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { darkRamp, lightRamp, neutral } from "../graph/ramps";
import { discreet, schemes, type Tokens } from "./schemes";

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const textTokens = ["text", "textBody", "muted", "dim", "accentText", "warning"] as const satisfies readonly (keyof Tokens)[];
const grounds = ["bg", "surface", "surface2"] as const satisfies readonly (keyof Tokens)[];
// Highlighted code's colours (python blocks, the code editor): text, so 4.5:1 like every other.
const codeTokens = ["codeKeyword", "codeString", "codeNumber", "codeName"] as const satisfies readonly (keyof Tokens)[];
const flagTokens = ["flagRed", "flagGreen", "flagBlue", "flagPurple", "flagYellow"] as const satisfies readonly (keyof Tokens)[];
// A vault kind's colour (vault kinds design §5, a drive's in the WebDAV drives design §10): a mark, so 3:1, away from the
// accent, amber, yellow and red, and from each other.
const kindTokens = ["kindShared", "kindSource", "kindDrive"] as const satisfies readonly (keyof Tokens)[];

function hue(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}

const hueApart = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));

describe("colour schemes", () => {
  it("ships the schemes decided in MOBILE_EDITOR section 6, each once", () => {
    expect(schemes.map((s) => s.id).sort()).toEqual(
      [
        "kumbu", "catppuccin-mocha", "catppuccin-latte", "tokyo-night", "tokyo-night-day", "gruvbox-dark", "gruvbox-light",
        "nord", "dracula", "solarized-dark", "solarized-light", "everforest-dark", "everforest-light", "rose-pine",
        "rose-pine-dawn", "one-dark", "one-light",
      ].sort(),
    );
  });

  it("marks a scheme light exactly when its background is light", () => {
    for (const s of schemes) expect(s.light).toBe(luminance(s.tokens.bg) > 0.4);
  });

  it("writes every token as a six-digit lower-case hex colour", () => {
    for (const s of schemes) for (const v of Object.values(s.tokens)) expect(v).toMatch(/^#[0-9a-f]{6}$/);
  });

  describe.each(schemes)("$name", (scheme) => {
    it.each(textTokens.flatMap((t) => grounds.map((g) => [t, g] as const)))(
      "%s on %s is at least 4.5:1",
      (text, ground) => {
        expect(contrast(scheme.tokens[text], scheme.tokens[ground])).toBeGreaterThanOrEqual(4.5);
      },
    );

    it.each(codeTokens.flatMap((t) => grounds.map((g) => [t, g] as const)))("%s on %s is at least 4.5:1", (code, ground) => {
      expect(contrast(scheme.tokens[code], scheme.tokens[ground])).toBeGreaterThanOrEqual(4.5);
    });

    // A mark, not text: 3:1 (WCAG 1.4.11), as the green dot of a publication up to date.
    it.each(grounds)("success on %s is at least 3:1", (ground) => {
      expect(contrast(scheme.tokens.success, scheme.tokens[ground])).toBeGreaterThanOrEqual(3);
    });

    // A flag's icon, not text: 3:1 (WCAG 1.4.11) where it is drawn, the tree, the note's header and the menus.
    it.each(flagTokens.flatMap((t) => grounds.map((g) => [t, g] as const)))("%s on %s is at least 3:1", (flag, ground) => {
      expect(contrast(scheme.tokens[flag], scheme.tokens[ground])).toBeGreaterThanOrEqual(3);
    });

    // `==highlighted==` text in the note view.
    it("text on highlight is at least 4.5:1", () => {
      expect(contrast(scheme.tokens.text, scheme.tokens.highlight)).toBeGreaterThanOrEqual(4.5);
    });

    it("on-accent on accent is at least 4.5:1", () => {
      expect(contrast(scheme.tokens.onAccent, scheme.tokens.accent)).toBeGreaterThanOrEqual(4.5);
    });
  });

  /** `color` over `ground` at `alpha`, as the pill's tint lies over the drawer. */
  const over = (color: string, ground: string, alpha: number) =>
    "#" + [1, 3, 5].map((i) => Math.round(parseInt(color.slice(i, i + 2), 16) * alpha + parseInt(ground.slice(i, i + 2), 16) * (1 - alpha)).toString(16).padStart(2, "0")).join("");

  it.each(schemes)("the discreet amber reads at 4.5:1 on $name's grounds and on its tint", (scheme) => {
    const { text } = scheme.light ? discreet.light : discreet.dark;
    for (const ground of grounds) {
      expect(contrast(text, scheme.tokens[ground])).toBeGreaterThanOrEqual(4.5);
      expect(contrast(text, over(text, scheme.tokens[ground], 0.14))).toBeGreaterThanOrEqual(4.5);
    }
  });

  // The frame and the pill's border: a mark, not text, so 3:1 (WCAG 1.4.11), brighter than the text where it can be.
  it.each(schemes)("the discreet frame stands out at 3:1 on $name's grounds", (scheme) => {
    const { line } = scheme.light ? discreet.light : discreet.dark;
    for (const ground of grounds) expect(contrast(line, scheme.tokens[ground])).toBeGreaterThanOrEqual(3);
  });

  // The graph's star colours are marks, not text: 3:1 (WCAG 1.4.11) on every ground of the schemes they are drawn on.
  // The neutral colour (ghosts, attachments, notes without a time) is a mark too.
  it.each(schemes)("every stop of the star ramp and the neutral colour read at 3:1 on $name's grounds", (scheme) => {
    for (const stop of scheme.light ? [...lightRamp, neutral.light] : [...darkRamp, neutral.dark])
      for (const ground of grounds) expect(contrast(stop, scheme.tokens[ground])).toBeGreaterThanOrEqual(3);
  });

  describe.each(schemes)("the vault kinds' colours in $name", (scheme) => {
    const t = scheme.tokens;
    it.each(kindTokens.flatMap((k) => grounds.map((g) => [k, g] as const)))("%s on %s is at least 3:1", (kind, ground) => {
      expect(contrast(t[kind], t[ground])).toBeGreaterThanOrEqual(3);
    });

    it.each(kindTokens)("%s keeps 30° from the accent's hue, and off red, amber and yellow", (kind) => {
      expect(hueApart(hue(t[kind]), hue(t.accent))).toBeGreaterThanOrEqual(30);
      const h = hue(t[kind]);
      expect(h >= 15 && h <= 345).toBe(true);
      expect(h > 30 && h < 66).toBe(false);
    });

    it("tells the kinds apart by 30° of hue", () => {
      expect(hueApart(hue(t.kindShared), hue(t.kindSource))).toBeGreaterThanOrEqual(30);
      expect(hueApart(hue(t.kindDrive), hue(t.kindShared))).toBeGreaterThanOrEqual(30);
      expect(hueApart(hue(t.kindDrive), hue(t.kindSource))).toBeGreaterThanOrEqual(30);
    });

    // An article's title and the W are text at 14 px (external notes design §6): 4.5:1 where a light scheme draws them.
    it.runIf(scheme.light).each(grounds)("kindSource reads as text at 4.5:1 on %s", (ground) => {
      expect(contrast(t.kindSource, t[ground])).toBeGreaterThanOrEqual(4.5);
    });
  });

  it("draws the light frame brighter than the light text", () => {
    expect(luminance(discreet.light.line)).toBeGreaterThan(luminance(discreet.light.text));
  });

  it("has a checker that notices a failing pair", () => {
    expect(contrast("#777777", "#808080")).toBeLessThan(4.5);
  });
});
