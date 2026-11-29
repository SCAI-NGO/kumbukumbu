// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ReactNode } from "react";
import { useOffline } from "./mode";

/**
 * Offline, one calm sentence in the place of a page that needs a connection, reached by address or left open
 * (offline mode design §3a): "The console needs a connection. It's back when you are." The page stays mounted, only
 * hidden, so what it holds (a line typed, a form's answer that came as the connection went) is there again once back.
 */
export default function NeedsConnection({ sentence, children }: { sentence: string; children: ReactNode }) {
  const offline = useOffline();
  return (
    <>
      {offline && <p className="m-auto px-6 py-8 text-center text-sm text-muted">{sentence}</p>}
      <div hidden={offline} className="contents">
        {children}
      </div>
    </>
  );
}
