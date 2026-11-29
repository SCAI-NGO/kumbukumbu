// SPDX-License-Identifier: AGPL-3.0-or-later
import type { MathfieldElement } from "mathlive";

let loading: Promise<typeof MathfieldElement> | null = null;

/**
 * MathLive, loaded when a formula editor first opens (block editors spec §5.1), as `math.ts` keeps KaTeX out of the
 * first load. It loads nothing from elsewhere: its fonts come from the folder the build emits under /assets, given as
 * an absolute URL (for a relative one MathLive fetches its own script to resolve it), it plays no sounds, and it
 * follows no link. All is set before the first field exists, which is when MathLive reads it. A failed load (offline before the app shell
 * kept the chunk) is tried again by the next editor.
 */
export function loadMathLive(): Promise<typeof MathfieldElement> {
  loading ??= import("mathlive").then(
    ({ MathfieldElement }) => {
      MathfieldElement.fontsDirectory = new URL(__MATHLIVE_FONTS__, window.location.origin).href;
      MathfieldElement.soundsDirectory = null;
      // A click on `\href` opens its URL in a new tab; here it is the LaTeX being written, never a way out (spec §6).
      MathfieldElement.openUrl = () => {};
      return MathfieldElement;
    },
    (e: unknown) => {
      loading = null;
      throw e;
    },
  );
  return loading;
}
