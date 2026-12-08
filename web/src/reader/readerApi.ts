// SPDX-License-Identifier: AGPL-3.0-or-later
// Plain fetch, not the app's client: nothing of the app comes with the reader page (isolation.test.ts).

export interface ReaderFile {
  index: number;
  mediaType: string;
}

/** A note of a bundle (Publish 2.0): `files[n]` is the copy's file its `f/n` shows; links to the others are `#kn-<id>`. */
export interface ReaderNote {
  id: number;
  title: string;
  markdown: string;
  depth: number;
  files: number[];
}

export interface ReaderCopy {
  title: string;
  markdown: string;
  snapshotAt: string;
  files: ReaderFile[];
  /** The copy's id, sent with each of its files: the one reader cookie may be another tab's copy's by then. */
  copy: string;
  /** A bundle's notes in walk order, the start (id 0) first; absent or null for a single note. */
  notes?: ReaderNote[] | null;
}

/** `password`: the link asks for its reader password (ADR 0128); `wrong` when the one given wasn't it. */
export type ReadResult =
  | { kind: "copy"; copy: ReaderCopy }
  | { kind: "none" }
  | { kind: "off" }
  | { kind: "busy" }
  | { kind: "password"; wrong: boolean };

async function answer(response: Response): Promise<ReadResult> {
  if (response.ok) return { kind: "copy", copy: (await response.json()) as ReaderCopy };
  if (response.status === 429) return { kind: "busy" };
  if (response.status === 403) {
    const body: unknown = await response.json().catch(() => null);
    const type = !!body && typeof body === "object" && "type" in body ? body.type : null;
    if (type === "reader-password-needed" || type === "reader-password-wrong") return { kind: "password", wrong: type === "reader-password-wrong" };
  }
  if (response.status === 404) {
    // The server's switch carries a type of its own; every other 404 (wrong, withdrawn, no cookie) is the same.
    const body: unknown = await response.json().catch(() => null);
    const off = !!body && typeof body === "object" && "type" in body && body.type === "publishing-off";
    return { kind: off ? "off" : "none" };
  }
  throw new Error(`The reader endpoint answered ${response.status}.`);
}

/** Opens the copy with the code, and the reader password where the link asks for one; the server answers with the
 * reader cookie, so a reload needs neither. */
export async function readWithCode(code: string, password?: string): Promise<ReadResult> {
  return answer(
    await fetch("/api/s", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(password === undefined ? { code } : { code, password }),
    }),
  );
}

/** Opens the copy with the reader cookie alone. */
export async function readAgain(): Promise<ReadResult> {
  return answer(await fetch("/api/s", { credentials: "same-origin" }));
}

/** File `index` of the copy `copy`; the server opens it only if the reader cookie is still that copy's. */
export async function readFile(copy: string, index: number): Promise<Blob> {
  const response = await fetch(`/api/s/files/${index}`, { credentials: "same-origin", headers: { "X-Kumbu-Copy": copy } });
  if (!response.ok) throw new Error(`The file answered ${response.status}.`);
  return response.blob();
}

export type AiLinkResult = { kind: "link"; link: string; expiresAt: string } | { kind: "none" } | { kind: "off" } | { kind: "busy" };

/** A new link for an AI's fetch tool to read the copy `copy` with, for an hour; made with the reader cookie, as a file is. */
export async function makeAiLink(copy: string): Promise<AiLinkResult> {
  const response = await fetch("/api/s/ai-links", { method: "POST", credentials: "same-origin", headers: { "X-Kumbu-Copy": copy } });
  if (response.ok) {
    const { link, expiresAt } = (await response.json()) as { link: string; expiresAt: string };
    return { kind: "link", link, expiresAt };
  }
  const result = await answer(response);
  if (result.kind === "copy") throw new Error(`The AI link answered ${response.status}.`);
  // A password changed since the copy opened: the link to read it with is gone.
  if (result.kind === "password") return { kind: "none" };
  return result;
}
