// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useRef } from "react";
import { useRunner } from "../queries/fakeRunner";
import { sessionFor } from "./session";

/**
 * Holds the note's Python for as long as the note is open (preview spec §5.1): through Read and Write mode and a block
 * editor opening and closing, so the variables of one block's run are there for the next. Leaving the note ends it.
 * Holding starts nothing: the Worker comes with the first run.
 */
export function useNotePython(notePath: string) {
  const runner = useRunner();
  const runnerRef = useRef(runner);
  runnerRef.current = runner;
  useEffect(() => sessionFor(notePath, (request) => runnerRef.current!(request)).release, [notePath]);
}
