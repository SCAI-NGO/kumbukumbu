// SPDX-License-Identifier: AGPL-3.0-or-later
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { closure, verify } from "./pyodide.mjs";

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
