// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyScheme, applyTheme, initScheme, storedTheme } from "./apply";
import { discreet, schemes } from "./schemes";

function mockSystem(dark: boolean) {
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: dark && q.includes("dark"), addEventListener() {} }));
}

describe("the theme", () => {
  afterEach(() => vi.restoreAllMocks());

  beforeEach(() => {
    localStorage.clear();
    delete document.documentElement.dataset.scheme;
  });

  it("follows the system with Kumbu at night and Catppuccin Latte by day until something is chosen", () => {
    expect(storedTheme()).toEqual({ mode: "system", night: "kumbu", day: "catppuccin-latte" });
    mockSystem(true);
    applyTheme(storedTheme());
    expect(document.documentElement.dataset.scheme).toBe("kumbu");
    mockSystem(false);
    applyTheme(storedTheme());
    expect(document.documentElement.dataset.scheme).toBe("catppuccin-latte");
  });

  it("switches between the night's and the day's theme with the system", () => {
    mockSystem(false);
    applyTheme({ mode: "system", night: "nord", day: "gruvbox-light" });
    expect(document.documentElement.dataset.scheme).toBe("gruvbox-light");
    mockSystem(true);
    applyTheme(storedTheme());
    expect(document.documentElement.dataset.scheme).toBe("nord");
    expect(JSON.parse(localStorage.getItem("kumbu.theme")!)).toEqual({ mode: "system", night: "nord", day: "gruvbox-light" });
  });

  it("keeps Dark and Light whatever the system prefers", () => {
    mockSystem(true);
    applyTheme({ mode: "light", night: "nord", day: "gruvbox-light" });
    expect(document.documentElement.dataset.scheme).toBe("gruvbox-light");
    mockSystem(false);
    applyTheme({ mode: "dark", night: "nord", day: "gruvbox-light" });
    expect(document.documentElement.dataset.scheme).toBe("nord");
  });

  it("fixes the mode to a scheme the palette chooses, keeping the other slot", () => {
    mockSystem(true);
    applyTheme({ mode: "system", night: "nord", day: "gruvbox-light" });
    applyScheme("catppuccin-latte");
    expect(storedTheme()).toEqual({ mode: "light", night: "nord", day: "catppuccin-latte" });
    expect(document.documentElement.dataset.scheme).toBe("catppuccin-latte");
  });

  it("takes over a scheme chosen before 0.9.0, so nobody's theme changes", () => {
    mockSystem(true);
    localStorage.setItem("kumbu.scheme", "catppuccin-latte");
    initScheme();
    expect(document.documentElement.dataset.scheme).toBe("catppuccin-latte");
    expect({ ...localStorage }).toEqual({ "kumbu.theme": JSON.stringify({ mode: "light", night: "kumbu", day: "catppuccin-latte" }) });

    localStorage.clear();
    mockSystem(false);
    localStorage.setItem("kumbu.scheme", "dracula");
    initScheme();
    expect(document.documentElement.dataset.scheme).toBe("dracula");
    expect(storedTheme()).toEqual({ mode: "dark", night: "dracula", day: "catppuccin-latte" });
  });

  it("keeps following the system for whoever never chose", () => {
    mockSystem(false);
    initScheme();
    expect(document.documentElement.dataset.scheme).toBe("catppuccin-latte");
    expect(storedTheme().mode).toBe("system");
  });

  it("ignores what it doesn't know: a scheme of the wrong kind, an unknown mode, broken JSON", () => {
    localStorage.setItem("kumbu.theme", JSON.stringify({ mode: "sepia", night: "catppuccin-latte", day: "nope" }));
    expect(storedTheme()).toEqual({ mode: "system", night: "kumbu", day: "catppuccin-latte" });
    localStorage.setItem("kumbu.theme", "{");
    expect(storedTheme()).toEqual({ mode: "system", night: "kumbu", day: "catppuccin-latte" });
    localStorage.clear();
    localStorage.setItem("kumbu.scheme", "nope");
    expect(storedTheme()).toEqual({ mode: "system", night: "kumbu", day: "catppuccin-latte" });
  });

  it("works without storage", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    mockSystem(false);
    expect(() => applyScheme("kumbu")).not.toThrow();
    expect(document.documentElement.dataset.scheme).toBe("kumbu");
  });
});

describe("index.css", () => {
  const css = readFileSync(resolve("src/index.css"), "utf8");
  const kebab = (s: string) => s.replace(/[A-Z0-9]/g, (c) => "-" + c.toLowerCase());

  it.each(schemes)("repeats the tokens of $name", (scheme) => {
    const block = css.match(new RegExp(`\\[data-scheme="${scheme.id}"\\]\\s*\\{([^}]*)\\}`))?.[1] ?? "";
    for (const [token, value] of Object.entries(scheme.tokens)) {
      expect(block).toContain(`--${kebab(token)}: ${value};`);
    }
  });

  it.each(schemes)("has the discreet amber of schemes.ts in $name", (scheme) => {
    const block = css.match(new RegExp(`\\[data-scheme="${scheme.id}"\\]\\s*\\{([^}]*)\\}`))?.[1] ?? "";
    const amber = scheme.light ? discreet.light : discreet.dark;
    expect(block).toContain(`--discreet: ${amber.text};`);
    expect(block).toContain(`--discreet-line: ${amber.line};`);
    expect(block).toContain(`--discreet-soft: color-mix(in srgb, ${amber.text} 14%, transparent);`);
  });

  it("gives the discreet tokens to Tailwind", () => {
    for (const token of ["discreet", "discreet-line", "discreet-soft"]) expect(css).toContain(`--color-${token}: var(--${token});`);
    expect(css).not.toContain("light-dark(");
  });
});
