// SPDX-License-Identifier: AGPL-3.0-or-later
// The app's side of Jupyter interop (design §3, §4): reading the notebook and the figures, writing the note, the download.
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, call, HttpError } from "../api/client";
import { errorText } from "../api/error-text";
import { fetchFile, findFolder } from "../api/notes";
import { folderOf, inVault, titleOf, vaultOf } from "../api/paths";
import { i18n } from "../i18n/i18n";
import { useOpenNote } from "../shell/openInPane";
import { putFile } from "../upload/putFile";
import { NotebookError, noteToNotebook } from "./ipynb";
import { importNotebook } from "./openNotebook";

async function bytesAt(path: string): Promise<ArrayBuffer | null> {
  const { data, response } = await fetchFile(vaultOf(path), inVault(path), {}, "arrayBuffer", new AbortController().signal);
  return response.ok && data instanceof ArrayBuffer ? data : null;
}

/** Open as note: makes the note from the notebook at the path it is given, then opens it. */
export function useOpenNotebook() {
  const queryClient = useQueryClient();
  const openNote = useOpenNote();
  return useMutation({
    mutationFn: async (path: string) => {
      const bytes = await bytesAt(path);
      if (!bytes) throw new HttpError(404, i18n.t("attachments.couldntRead"));
      const vault = vaultOf(path);
      // Read afresh: a name taken since the tree was read would only come back as a 409.
      const tree = await queryClient.fetchQuery({ queryKey: ["tree", vault], queryFn: () => call(api.GET("/api/vaults/{vault}/tree", { params: { path: { vault } } })) });
      const taken = findFolder(tree.root, folderOf(path))?.notes.map((n) => n.name) ?? [];
      return importNotebook(path, new TextDecoder().decode(bytes), taken, {
        putFile,
        createNote: async (note, content) => (await call(api.PUT("/api/notes/{vault}/{path}", { params: { path: { vault, path: inVault(note) } }, body: { content } }))).path,
      });
    },
    onSuccess: (note) => openNote(note),
    onSettled: (_, __, path) => {
      void queryClient.invalidateQueries({ queryKey: ["tree", vaultOf(path)] });
      void queryClient.invalidateQueries({ queryKey: ["vaults"] });
      void queryClient.invalidateQueries({ queryKey: ["links"] });
    },
  });
}

/** What went wrong opening a notebook, in the interface's language. */
export const notebookErrorText = (err: unknown) => (err instanceof NotebookError ? i18n.t(`jupyter.${err.reason}`) : errorText(err));

/**
 * Export as .ipynb: the note's text as a notebook, its kept figures read from next to it, downloaded as
 * `<note>.ipynb`. Made in the page, from the text Read mode shows.
 */
export async function exportNotebook(path: string, text: string) {
  const folder = folderOf(path);
  const json = await noteToNotebook(text, async (name) => {
    const bytes = await bytesAt(`${folder}/${name}`);
    return bytes && new Uint8Array(bytes);
  });
  const url = URL.createObjectURL(new Blob([json], { type: "application/x-ipynb+json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `${titleOf(path)}.ipynb`;
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
