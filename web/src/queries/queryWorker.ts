// SPDX-License-Identifier: AGPL-3.0-or-later
// The query Worker (ADR 0053): disposable, so Stop is terminate(); the files live in the page (runner.ts).
import { serveQueries, type Port } from "./worker";

serveQueries(self as unknown as Port);
