// SPDX-License-Identifier: AGPL-3.0-or-later
import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { closure, listing, stack, verify } from "./pyodide.mjs";

const pkg = (depends = []) => ({ file_name: "x.whl", sha256: "", depends });
const lock = {
  packages: {
    numpy: pkg(),
    pandas: pkg(["numpy", "python-dateutil", "pytz"]),
    "python-dateutil": pkg(["six"]),
    pytz: pkg(),
    six: pkg(),
    matplotlib: pkg(["contourpy", "cycler", "fonttools", "kiwisolver", "numpy", "packaging", "pillow", "pyparsing", "python-dateutil", "pytz"]),
    contourpy: pkg(["numpy"]),
    cycler: pkg(),
    fonttools: pkg(),
    kiwisolver: pkg(),
    packaging: pkg(),
    pillow: pkg(),
    pyparsing: pkg(),
    scipy: pkg(["numpy"]),
  },
};

describe("closure", () => {
  it("of numpy, pandas, matplotlib is the 13 packages", () => {
    expect(closure(lock, ["numpy", "pandas", "matplotlib"]).sort()).toEqual(
      "contourpy cycler fonttools kiwisolver matplotlib numpy packaging pandas pillow pyparsing python-dateutil pytz six".split(" "),
    );
  });

  it("finds a package by its lower-cased name", () => {
    expect(closure({ packages: { six: pkg() } }, ["Six"])).toEqual(["six"]);
  });

  it("fails on a package the lock lacks", () => {
    expect(() => closure(lock, ["nonesuch"])).toThrow("nonesuch");
  });
});

describe("verify", () => {
  const bytes = new TextEncoder().encode("wheel");
  const sha256 = createHash("sha256").update(bytes).digest("hex");

  it("accepts the right checksum", () => {
    expect(() => verify(bytes, sha256, "a.whl")).not.toThrow();
  });

  it("throws on a wrong checksum", () => {
    expect(() => verify(bytes, "0".repeat(64), "a.whl")).toThrow("checksum mismatch for a.whl");
  });
});

describe("listing", () => {
  const core = ["pyodide.mjs", "pyodide.asm.mjs", "pyodide.asm.wasm", "python_stdlib.zip", "pyodide-lock.json"];
  const source = mkdtempSync(join(tmpdir(), "pyodide-"));
  for (const name of core) writeFileSync(join(source, name), name);
  const sha = (text) => createHash("sha256").update(text).digest("hex");
  const wheels = (name) => ({
    packages: Object.fromEntries(
      Object.entries(lock.packages).map(([n, p]) => [n, { ...p, file_name: n === "six" ? name : `${n}-1.0-py3-none-any.whl`, sha256: "a".repeat(64) }]),
    ),
  });

  it("names every file with its SHA-256: the core files hashed, the wheels by the lock", () => {
    const listed = listing(source, wheels("six-1.0-py3-none-any.whl"), ["numpy", "pandas", "matplotlib"], []);
    expect(listed.slice(0, 5)).toEqual(core.map((name) => ({ name, sha256: sha(name) })));
    expect(listed).toHaveLength(18);
    expect(listed).toContainEqual({ name: "six-1.0-py3-none-any.whl", sha256: "a".repeat(64) });
  });

  it("marks the wheels only scipy brings as its own, loaded when a block imports it", () => {
    const listed = listing(source, wheels("six-1.0-py3-none-any.whl"), ["numpy", "pandas", "matplotlib"], ["scipy"]);
    expect(listed.filter((f) => f.package)).toEqual([{ name: "scipy-1.0-py3-none-any.whl", sha256: "a".repeat(64), package: "scipy" }]);
    expect(listed.find((f) => f.name === "numpy-1.0-py3-none-any.whl")).toEqual({ name: "numpy-1.0-py3-none-any.whl", sha256: "a".repeat(64) });
    expect(listed).toHaveLength(19);
  });

  it("refuses a wheel named as a path or a hidden file", () => {
    expect(() => listing(source, wheels("../six.whl"))).toThrow("unexpected file name");
    expect(() => listing(source, wheels(".six.whl"))).toThrow("unexpected file name");
  });
});

describe("stack", () => {
  it("names Python, Pyodide and the browser's packages with their versions from the lock", () => {
    const versioned = { info: { python: "3.14.2" }, packages: { numpy: { version: "2.4.6" }, pandas: { version: "3.0.2" }, matplotlib: { version: "3.10.8" } } };
    expect(stack(versioned, "314.0.8")).toEqual([
      ["Python", "3.14.2"],
      ["Pyodide", "314.0.8"],
      ["numpy", "2.4.6"],
      ["pandas", "3.0.2"],
      ["matplotlib", "3.10.8"],
    ]);
  });
});
