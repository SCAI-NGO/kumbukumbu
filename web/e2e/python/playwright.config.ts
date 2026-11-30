// SPDX-License-Identifier: AGPL-3.0-or-later
import { defineConfig, devices } from "@playwright/test";

const port = 5181;

/**
 * Python blocks in Chromium (`pnpm test:python`), after `pnpm build`: the built app with Pyodide behind a stand-in for
 * the server (serve.ts), with its policies, no stack needed. That Python runs, reads through the bridge and runs
 * offline, and that its Worker reaches no network, no worker and none of the origin's storage (Python preview design §7).
 */
export default defineConfig({
  testDir: ".",
  testMatch: /.*\.browser\.ts/,
  outputDir: ".results",
  // Loading Python takes 7 to 10 s here, more on a slow runner; two loads in one test.
  timeout: 120_000,
  expect: { timeout: 10_000 },
  workers: 1,
  forbidOnly: true,
  reporter: [["list"]],
  use: { ...devices["Desktop Chrome"], baseURL: `http://localhost:${port}`, serviceWorkers: "allow" },
  webServer: {
    command: `node e2e/python/serve.ts`,
    cwd: "../..",
    env: { PORT: String(port) },
    url: `http://localhost:${port}/`,
    reuseExistingServer: !process.env.CI,
  },
});
