// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, test, type Locator, type Page, type Request } from "@playwright/test";
import { appPolicy, pythonWorkerPolicy } from "../../sw/policy.ts";

/** Python's first start, Pyodide and its packages, with time to spare on a slow runner. */
const LOADED = 60_000;

const fence = (code: string) => "```python\n" + code + "\n```\n";

/** Serves `/Work/<name>.md` with the python blocks `codes` (after `before`), and `files` beside it, and opens it. */
async function open(page: Page, codes: string[], before = "", files: Record<string, string> = {}) {
  const path = "/Work/probe.md";
  await page.request.post("/__notes", { data: { ...files, [path]: `# Probe\n\n${before}${codes.map(fence).join("\n")}` } });
  await page.goto(`/notes${path}`);
  await expect(block(page, 1).getByRole("button", { name: "Run" })).toBeVisible();
}

const block = (page: Page, n: number) => page.getByRole("region", { name: `Python block ${n}` });
const output = (b: Locator) => b.getByRole("group", { name: "Output of the block" });

/** Runs the block and waits for its end, as its live region says it: "Finished in 0.4 s", "Failed: KeyError". */
async function run(b: Locator): Promise<string> {
  await b.getByRole("button", { name: "Run" }).click();
  const status = b.getByRole("status");
  await expect(status).toHaveText(/^(Finished in|Failed)/, { timeout: LOADED });
  return (await status.textContent()) ?? "";
}

test("runs pandas and matplotlib", async ({ page }) => {
  await open(page, ['import pandas as pd; df = pd.DataFrame({"a":[1,2]}); df.plot(); df']);
  const b = block(page, 1);
  expect(await run(b)).toMatch(/^Finished in/);
  await expect(output(b).getByRole("table", { name: "Table 1 of the block, 2 rows" })).toBeVisible();
  await expect(output(b).getByRole("columnheader", { name: "a" })).toBeVisible();
  await expect(output(b).getByRole("figure")).toHaveCount(1);
  // A PNG the browser could decode, from a blob: URL (no HTML from Python), its text shown under it.
  const figure = output(b).getByRole("figure").locator("img");
  expect(await figure.getAttribute("src")).toMatch(/^blob:/);
  expect(await figure.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  await expect(output(b).getByRole("figure")).toHaveAccessibleName("Figure 1 of the block, without a title");
});

test.describe(() => {
  // Only to read the shown figure's bytes back from its blob: URL, which the app's connect-src doesn't allow.
  test.use({ bypassCSP: true });

  test("a figure is what the page drew: hidden bytes are gone, its text is cut and shown", async ({ page }) => {
    // A hostile block sends its own figure through the Worker's host module (a message it posted itself would lack the
    // run's id and be dropped): a real PNG with bytes after its end, and a long text.
    const smuggle = [
      "import io, js, matplotlib.pyplot as plt, _kumbu_host",
      "fig = plt.figure(); plt.plot([1, 2]); buffer = io.BytesIO(); fig.savefig(buffer, format='png'); plt.close('all')",
      "data = buffer.getvalue() + b'HIDDEN-AFTER-IEND' * 10",
      "png = js.Uint8Array.new(len(data)); png.assign(data)",
      "_kumbu_host.figure(png, 'Figure 9: ' + 'x' * 400)",
    ].join("\n");
    await open(page, [smuggle]);
    const b = block(page, 1);
    expect(await run(b)).toMatch(/^Finished in/);
    const figure = output(b).getByRole("figure");
    await expect(figure).toHaveCount(1);
    await expect(figure).toHaveAccessibleName(("Figure 9: " + "x".repeat(400)).slice(0, 300));
    await expect(figure.locator("figcaption")).toBeVisible();
    const bytes = await figure.locator("img").evaluate(async (img: HTMLImageElement) => Array.from(new Uint8Array(await (await fetch(img.src)).arrayBuffer())));
    // The PNG ends with its IEND chunk and its CRC; nothing of what was appended is left.
    expect(bytes.slice(-8)).toEqual([0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
    expect(String.fromCharCode(...bytes)).not.toContain("HIDDEN");
  });
});

test("reads a table through the bridge", async ({ page }) => {
  const table = "| city | sales |\n| --- | --- |\n| Basel | 3 |\n| Bern | 5 |\n^t\n\n";
  await open(page, ['import kumbu\ndf = await kumbu.table("^t")\nprint(df["sales"].sum())\ndf'], table);
  const b = block(page, 1);
  expect(await run(b)).toMatch(/^Finished in/);
  await expect(output(b).getByText("8", { exact: true })).toBeVisible();
  await expect(output(b).getByRole("table", { name: "Table 1 of the block, 2 rows" })).toBeVisible();
  await expect(output(b).getByRole("cell", { name: "Bern" })).toBeVisible();
});

test("no network from Python", async ({ page, context }) => {
  // The replaced fetch answers 404 without asking; the Worker's own fetch and XHR are refused by its policy.
  const network = [
    "import js",
    'for url in ["https://example.org", "/api/version"]:',
    "    print(url, (await js.fetch(url)).status)",
    "try:",
    '    await js.WorkerGlobalScope.prototype.fetch.call(js, "/api/version?from-python")',
    '    print("real fetch answered")',
    "except Exception:",
    '    print("real fetch refused")',
    "try:",
    "    x = js.XMLHttpRequest.new()",
    '    x.open("GET", "/api/version?from-python", False)',
    "    x.send()",
    '    print("XHR answered")',
    "except Exception:",
    '    print("XHR refused")',
  ].join("\n");
  await open(page, ['print("loaded")', network]);
  expect(await run(block(page, 1))).toMatch(/^Finished in/);

  // Python is loaded: from here on, every request of the page, its workers and the app shell's worker.
  const requests: Request[] = [];
  context.on("request", (r) => requests.push(r));
  const b = block(page, 2);
  expect(await run(b)).toMatch(/^Finished in/);
  await expect(output(b)).toHaveText(
    ["https://example.org 404", "/api/version 404", "real fetch refused", "XHR refused"].join("\n"),
    { useInnerText: true },
  );
  // Chromium lists the XHR the policy refused, with no answer; nothing else went out, and nothing reached the server.
  const out = requests.filter((r) => new URL(r.url()).hostname !== "localhost" || new URL(r.url()).pathname === "/api/version");
  const answered = await Promise.all(out.map(async (r) => ({ url: r.url(), refused: r.failure()?.errorText, status: (await r.response())?.status() })));
  expect(answered.filter((a) => a.refused !== "csp")).toEqual([]);
  const seen = (await (await page.request.get("/__seen")).json()) as string[];
  // The page's own question for the note's version (/api/version/Work/probe.md) is not Python's.
  expect(seen.filter((url) => url === "/api/version" || url.includes("from-python"))).toEqual([]);
});

test("no worker from Python", async ({ page, context }) => {
  const started: string[] = [];
  page.on("worker", (w) => started.push(new URL(w.url()).pathname));
  const requests: string[] = [];
  context.on("request", (r) => requests.push(new URL(r.url()).pathname));
  await open(page, ['import js\njs.Worker.new("/assets/index.js")']);
  const b = block(page, 1);
  expect(await run(b)).toMatch(/^Failed/);
  await expect(output(b)).toContainText("Error");
  expect(started).toEqual([expect.stringMatching(/^\/assets\/pythonWorker-[^/]+\.js$/)]);
  expect(requests).not.toContain("/assets/index.js");
});

// Ruling R7: the Worker is of the app's origin; its policy stops connections, not the origin's storage and channels.
// Audit 0.8.0 L8-07: the ways to connect are taken away too, so a weaker policy still leaves Python none.
test("none of the origin's storage, channels, workers or ways to connect from Python", async ({ page }) => {
  const globals = [
    "caches",
    "indexedDB",
    "BroadcastChannel",
    "SharedWorker",
    "Worker",
    "cookieStore",
    "XMLHttpRequest",
    "WebSocket",
    "WebSocketStream",
    "EventSource",
    "WebTransport",
    "importScripts",
    "Notification",
    "FontFace",
    ...["requestFileSystem", "requestFileSystemSync", "resolveLocalFileSystemURL", "resolveLocalFileSystemSyncURL"].flatMap((n) => [n, `webkit${n[0].toUpperCase()}${n.slice(1)}`]),
  ];
  const navigatorNames = ["locks", "storage", "serviceWorker", "storageBuckets"];
  const code = [
    "import js",
    `left = [n for n in ${JSON.stringify(globals)} if getattr(js, n, None) is not None]`,
    `left += ["navigator." + n for n in ${JSON.stringify(navigatorNames)} if getattr(js.navigator, n, None) is not None]`,
    // That the check sees what is there: the Worker's own postMessage and navigator.userAgent.
    'print("seen:", getattr(js, "postMessage", None) is not None and getattr(js.navigator, "userAgent", None) is not None)',
    'print("left:", left)',
  ].join("\n");
  await open(page, [code]);
  // On the page they are there (cookieStore, storageBuckets and the file systems where Chromium has them).
  expect(
    await page.evaluate(() => [
      ...["caches", "indexedDB", "BroadcastChannel", "SharedWorker", "Worker"].filter((n) => !(n in window)),
      ...(["locks", "storage", "serviceWorker"] as const).filter((n) => !navigator[n]),
    ]),
  ).toEqual([]);
  const b = block(page, 1);
  expect(await run(b)).toMatch(/^Finished in/);
  await expect(output(b)).toHaveText("seen: True\nleft: []", { useInnerText: true });
});

test("no CSP violation on the page", async ({ page, context }) => {
  await page.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { violations: string[] }).violations = seen;
    document.addEventListener("securitypolicyviolation", (e) => seen.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  const refused: string[] = [];
  // The Worker's own check at start that its policy refuses a connection (`fenced`) is the one refusal expected.
  const watch = (text: string) => /Content Security Policy|Refused to/i.test(text) && !text.includes("?fence") && refused.push(text);
  page.on("console", (m) => watch(m.text()));
  page.on("worker", (w) => w.on("console", (m) => watch(m.text())));
  // Every answer the Worker's script came in, from the server and from the app shell's worker.
  const workerPolicies: (string | null)[] = [];
  context.on("response", async (r) => {
    if (/\/assets\/pythonWorker-[^/]+\.js$/.test(new URL(r.url()).pathname)) workerPolicies.push(await r.headerValue("Content-Security-Policy"));
  });

  await open(page, ['import pandas as pd; df = pd.DataFrame({"a":[1,2]}); df.plot(); df']);
  const b = block(page, 1);
  expect(await run(b)).toMatch(/^Finished in/);
  await expect(output(b).getByRole("figure")).toHaveCount(1);

  expect(await page.evaluate(() => (window as unknown as { violations: string[] }).violations)).toEqual([]);
  expect(refused).toEqual([]);

  // The page keeps the app's policy; the Worker's script and Pyodide's files are served under the Python policy.
  expect((await page.request.get("/notes/Work/probe.md")).headers()["content-security-policy"]).toBe(appPolicy);
  const [worker] = page.workers().map((w) => new URL(w.url()).pathname);
  expect(worker).toMatch(/^\/assets\/pythonWorker-[^/]+\.js$/);
  expect((await page.request.get(worker)).headers()["content-security-policy"]).toBe(pythonWorkerPolicy);
  const pyodide = await page.evaluate(() => performance.getEntriesByType("resource").map((e) => new URL(e.name).pathname).find((p) => p.endsWith("/pyodide.mjs")));
  expect((await page.request.get(pyodide!)).headers()["content-security-policy"]).toBe(pythonWorkerPolicy);
  expect(workerPolicies.length).toBeGreaterThan(0);
  expect(new Set(workerPolicies)).toEqual(new Set([pythonWorkerPolicy]));
});

test("stop ends a loop", async ({ page }) => {
  await open(page, ["x = 41\nwhile True: pass", 'print("x" in globals())']);
  const loop = block(page, 1);
  await loop.getByRole("button", { name: "Run" }).click();
  await expect(loop.getByRole("status")).toHaveText("Running", { timeout: LOADED });
  await loop.getByRole("button", { name: "Stop" }).click();
  await expect(loop.getByRole("status")).toHaveText("Stopped", { timeout: 1_000 });
  await expect(loop.getByText("Python was stopped: variables are gone.")).toBeVisible({ timeout: 1_000 });
  await expect(loop.getByRole("button", { name: "Run" })).toBeVisible({ timeout: 1_000 });

  // The next run loads a new Python, without the loop's variable.
  const next = block(page, 2);
  await next.getByRole("button", { name: "Run" }).click();
  await expect(next.getByText("Loading Python (30 MB, once)…")).toBeVisible();
  await expect(next.getByRole("status")).toHaveText(/^Finished in/, { timeout: LOADED });
  await expect(output(next)).toHaveText("False", { useInnerText: true });
});

test("runs offline after one run", async ({ page, context }) => {
  await open(page, ['import pandas as pd\nprint(pd.DataFrame({"a": [1, 2]})["a"].sum())']);
  const b = block(page, 1);
  expect(await run(b)).toMatch(/^Finished in/);
  const version = await page.evaluate(() => performance.getEntriesByType("resource").map((e) => /\/assets\/pyodide-([^/]+)\//.exec(e.name)?.[1]).find(Boolean));
  expect(await page.evaluate(() => caches.keys())).toContain(`kumbu-pyodide-${version}`);

  // No network at all, the API's included: the app as it is stays (a reload would ask to sign in, as offline mode
  // opens only the notes kept on the device), its Python ended, and a new one loads from what the device kept.
  await context.setOffline(true);
  await b.getByRole("button", { name: "Restart" }).click();
  await expect(b.getByRole("button", { name: "Restart" })).toHaveCount(0);
  await b.getByRole("button", { name: "Run" }).click();
  await expect(b.getByText("Loading Python (30 MB, once)…")).toBeVisible();
  await expect(b.getByRole("status")).toHaveText(/^Finished in/, { timeout: LOADED });
  await expect(output(b)).toHaveText("3", { useInnerText: true });
  await context.setOffline(false);
});

test("kumbu.use loads a .py file of the vault as a module, which import finds; it replaces no other module", async ({ page }) => {
  const helpers = "import kumbu\n\ndef double(x):\n    return 2 * x\n\ndef where():\n    return kumbu.note_path\n\ndef fail():\n    return 1 / 0\n";
  await open(
    page,
    [
      'h = await kumbu.use("lib/helpers.py")\nimport helpers\nprint(h.double(21), helpers is h, h.where())',
      "helpers.fail()",
      'await kumbu.use("lib/json.py")',
    ],
    "",
    { "/Work/lib/helpers.py": helpers, "/Work/lib/json.py": "x = 1\n" },
  );
  const first = block(page, 1);
  expect(await run(first)).toMatch(/^Finished in/);
  await expect(output(first)).toHaveText("42 True /Work/probe.md", { useInnerText: true });
  // A failure inside the module shows its line, under the file's path.
  const second = block(page, 2);
  expect(await run(second)).toBe("Failed: ZeroDivisionError");
  await expect(output(second)).toContainText('File "<vault lib/helpers.py>", line 10, in fail');
  await expect(output(second)).toContainText("return 1 / 0");
  const third = block(page, 3);
  expect(await run(third)).toBe("Failed: ValueError");
  await expect(output(third)).toContainText("A module named json is already loaded");
});

test("scipy loads when a block imports it, not before; a vault module's import counts too", async ({ page, context }) => {
  const requests: string[] = [];
  context.on("request", (r) => requests.push(new URL(r.url()).pathname));
  await open(
    page,
    [
      'import numpy as np\nprint("numpy", np.arange(3).sum())',
      "from scipy.signal import find_peaks\nprint(find_peaks(np.array([0, 2, 0, 3, 0]))[0].tolist())",
      'p = await kumbu.use("lib/peaks.py")\nprint(p.count([0, 1, 0, 1, 0]))',
    ],
    "",
    { "/Work/lib/peaks.py": "from scipy.signal import find_peaks\nimport numpy as np\n\ndef count(xs):\n    return len(find_peaks(np.array(xs))[0])\n" },
  );
  const first = block(page, 1);
  expect(await run(first)).toMatch(/^Finished in/);
  expect(requests.filter((p) => /\/scipy-[^/]+\.whl$/.test(p))).toEqual([]);
  const second = block(page, 2);
  expect(await run(second)).toMatch(/^Finished in/);
  await expect(output(second)).toHaveText("[1, 3]", { useInnerText: true });
  expect(new Set(requests.filter((p) => /\/scipy-[^/]+\.whl$/.test(p))).size).toBe(1);
  // After a Restart the new Python loads scipy again, from the device's cache, for the module's import.
  await second.getByRole("button", { name: "Restart" }).click();
  const third = block(page, 3);
  expect(await run(third)).toMatch(/^Finished in/);
  await expect(output(third)).toHaveText("2", { useInnerText: true });
});

test("the variables panel lists the session's variables and a frame's first rows, and is gone with Restart", async ({ page }) => {
  await open(page, ['import pandas as pd\ndf = pd.DataFrame({"T_hot [°C]": [690.5, 691.0, 550.2]})\nn = 5\nlabel = "run 12"']);
  const b = block(page, 1);
  await page.getByRole("button", { name: "Variables" }).click();
  const panel = page.getByRole("region", { name: "Variables" });
  await expect(panel.getByText("Python hasn't started for this note. Run a block, and its variables show here.")).toBeVisible();
  expect(await run(b)).toMatch(/^Finished in/);
  const table = panel.getByRole("table", { name: "Variables of the note's Python" });
  await expect(table.getByRole("row")).toHaveText([/^Name/, /^dfDataFrame3 × 1/, /^label= 'run 12'str/, /^n= 5int/]);
  await panel.getByRole("button", { name: "df" }).click();
  await expect(panel.getByRole("table", { name: "First rows of df" }).getByRole("cell", { name: "550.2" })).toBeVisible();
  await b.getByRole("button", { name: "Restart" }).click();
  await expect(panel.getByText("Python hasn't started for this note. Run a block, and its variables show here.")).toBeVisible();
});

test("completion in Pyodide: a frame's columns, kumbu's signatures, scipy among the modules", async ({ page }) => {
  // The session's answer as the block editor asks for it (ADR 0109), asked here from a block for want of the editor.
  const ask = (before: string) => `print(kumbu._inspect("complete", json.dumps({"before": ${JSON.stringify(before)}})))`;
  await open(page, [["import json, pandas as pd", 'df = pd.DataFrame({"T_hot [°C]": [690.5], "T_cold [°C]": [20.1]})', ask('df["T_c'), ask("kumbu.tab"), ask("from sci")].join("\n")]);
  const b = block(page, 1);
  expect(await run(b)).toMatch(/^Finished in/);
  await expect(output(b)).toHaveText(
    [
      '[["T_cold [\\u00b0C]", "constant", "column"]]',
      '[["table", "function", "(ref=0, note=None)"], ["tables", "function", "(note=None)"]]',
      '[["scipy", "namespace", "module"]]',
    ].join("\n"),
    { useInnerText: true },
  );
});
