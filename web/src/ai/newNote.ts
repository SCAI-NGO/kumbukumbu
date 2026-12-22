// SPDX-License-Identifier: AGPL-3.0-or-later
import type { QueryClient } from "@tanstack/react-query";
import { api, call, HttpError } from "../api/client";
import { inVault, vaultOf } from "../api/paths";

/** Writes a result as a note of its own at the first of `nameOf`'s tries that is free, up to 99, and answers its path. */
export async function writeNew(queryClient: QueryClient, nameOf: (n: number) => string, content: string): Promise<string> {
  for (let n = 1; ; n++) {
    const path = nameOf(n);
    try {
      // Without a version the write only creates: a 409 is a note of that name.
      await call(api.PUT("/api/notes/{vault}/{path}", { params: { path: { vault: vaultOf(path), path: inVault(path) } }, body: { content } }));
    } catch (e) {
      if (e instanceof HttpError && e.status === 409 && n < 99) continue;
      throw e;
    }
    void queryClient.invalidateQueries({ queryKey: ["tree", vaultOf(path)] });
    void queryClient.invalidateQueries({ queryKey: ["vaults"] });
    // Links to it that were "not found" lead somewhere now.
    void queryClient.invalidateQueries({ queryKey: ["links"] });
    return path;
  }
}
