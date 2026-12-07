// SPDX-License-Identifier: AGPL-3.0-or-later
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App, { queryClient } from "./App";
import "./index.css";
import { startLanguage } from "./i18n/i18n";
import { endPendingSignOut } from "./offline/unlock";
import { initScheme } from "./theme/apply";
import { initTextSize } from "./theme/textSize";
import { listenForInstall } from "./update/install";
import { registerShell } from "./update/serviceWorker";
import { runEngines } from "./offline/engines";
import { startHeartbeat } from "./offline/heartbeat";
import { runOfflineHost } from "./offline/host";
import { listenForPrint } from "./print/printing";
import { keepStrayDrops } from "./upload/strayDrops";

initScheme();
initTextSize();
listenForInstall();
keepStrayDrops();
void registerShell();
runEngines();
runOfflineHost(queryClient);
startHeartbeat();
listenForPrint();

// A sign-out made offline ends its session before anything else reaches the server (offline mode design §3a); the
// interface's language is loaded before its first word.
void Promise.all([endPendingSignOut(), startLanguage()]).then(() =>
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  ),
);
