// SPDX-License-Identifier: AGPL-3.0-or-later
// Notes from a PDF (understanding documents design §3): the job on the server, and the draft it leaves.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Client } from "openapi-fetch";
import { api, call, HttpError } from "../../api/client";
import { inVault, vaultOf } from "../../api/paths";
import { i18n } from "../../i18n/i18n";
import { readLines, type AiInfo, type AiLevel, type Answer, type Bodiless, type NoContent, type NoParameters, type Operation } from "../api";

/** The most pages the server reads in one job. */
export const maxPages = 300;
/** What a page takes, there and back, measured on a paper and a report: for the dialog's estimate, not a limit. */
export const tokensPerPage = 6000;
/** From this many pages on, a note per chapter is what is suggested. */
export const folderFrom = 30;

export type DocumentState = "waiting" | "running" | "paused" | "done" | "saved" | "failed";
export type DocumentForm = "note" | "folder";

export interface DraftNote {
  name: string;
  text: string;
}
export interface DocumentDraft {
  /** Null where it is too long for one note. */
  note: DraftNote | null;
  /** A note per chapter with an overview first; null without two chapters. */
  folder: DraftNote[] | null;
  /** The pages no model could read. */
  unread: number[];
  pictures: number;
  /** A saving that stopped halfway: it goes on in this form, in this folder. */
  begun: { form: DocumentForm; folder: string } | null;
  /** It is being saved right now. */
  saving: boolean;
}
export interface DocumentJob {
  id: string;
  state: DocumentState;
  /** Why it is paused or failed. */
  reason: string | null;
  /** For a spent budget, when there is a new one. */
  until: string | null;
  vault: string;
  path: string;
  first: number;
  last: number;
  read: number;
  level: AiLevel;
  at: string;
  expiresAt: string;
  draft: DocumentDraft | null;
  /** The note to open once it is saved. */
  result: string | null;
}

interface StartBody {
  vault: string;
  path: string;
  version: string;
  first: number;
  last: number;
  level: AiLevel;
}
type JobParameter = { query?: never; header?: never; path: { id: string }; cookie?: never };

interface DocumentPaths {
  "/api/ai/documents": { parameters: NoParameters; post: Operation<NoParameters, StartBody, Answer<{ id: string }>> };
  "/api/ai/documents/{id}": { parameters: JobParameter; get: Bodiless<JobParameter, Answer<DocumentJob>>; delete: Bodiless<JobParameter, NoContent> };
  "/api/ai/documents/{id}/resume": { parameters: JobParameter; post: Bodiless<JobParameter, NoContent> };
  "/api/ai/documents/{id}/accept": { parameters: JobParameter; post: Operation<JobParameter, { form: DocumentForm; folder: string }, Answer<unknown>> };
}
const documentsApi = api as unknown as Client<DocumentPaths>;

const at = (id: string) => ({ params: { path: { id } } });

/** The job's own page. */
export const documentUrl = (id: string) => `/documents/${encodeURIComponent(id)}`;

/** The level a PDF is read at: the one last used, else quick, as a hundred pages are a great many tokens. */
export const pdfLevelOf = (info: AiInfo): AiLevel => info.remembered["pdf-notes"] ?? "quick";

/** Starts reading `first` to `last` of the PDF at `path`, or answers the job that reads it already. */
export function useStartDocument(path: string, version: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: { first: number; last: number; level: AiLevel }) =>
      (await call(documentsApi.POST("/api/ai/documents", { body: { vault: vaultOf(path), path: inVault(path), version, ...body } }))).id,
    onSuccess: (_, { level }) => {
      queryClient.setQueryData<AiInfo | null>(["ai"], (info) => info && { ...info, remembered: { ...info.remembered, "pdf-notes": level } });
      void queryClient.invalidateQueries({ queryKey: ["jobs"] });
    },
  });
}

const goesOn = (job: DocumentJob | undefined) => job?.state === "waiting" || job?.state === "running" || !!job?.draft?.saving;
/** The job is no longer there, or no longer hers to see: what was shown of it isn't true any more. */
export const isGone = (e: unknown) => e instanceof HttpError && e.status === 404;

/** The job, asked for again while it goes on; less often while its draft is saved, as the answer holds all of it. */
export const useDocument = (id: string) =>
  useQuery({
    queryKey: ["document", id],
    queryFn: () => call(documentsApi.GET("/api/ai/documents/{id}", at(id))),
    refetchInterval: (query) => (goesOn(query.state.data) && !isGone(query.state.error) ? (query.state.data?.draft ? 10_000 : 2000) : false),
    retry: (failures, e) => !(e instanceof HttpError && e.status < 500) && failures < 3,
  });

export function useResumeDocument(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => call(documentsApi.POST("/api/ai/documents/{id}/resume", at(id))),
    // Also when refused: it isn't as it was shown.
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ["jobs"] });
      return queryClient.invalidateQueries({ queryKey: ["document", id] });
    },
  });
}

/** Ends the job and throws away what it has read. */
export function useDropDocument(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => call(documentsApi.DELETE("/api/ai/documents/{id}", at(id))),
    // It isn't as it was shown.
    onError: () => void queryClient.invalidateQueries({ queryKey: ["document", id] }),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ["jobs"] }),
  });
}

/**
 * Saves the draft, telling `onProgress` how far it is, and answers the note to open and how many of its pictures couldn't be
 * had. It throws the server's sentence where the saving stops; saving again goes on there.
 */
export async function saveDocument(id: string, form: DocumentForm, folder: string, onProgress: (done: number, total: number) => void): Promise<{ path: string; missing: number }> {
  const stream = await call(documentsApi.POST("/api/ai/documents/{id}/accept", { ...at(id), body: { form, folder }, parseAs: "stream" }));
  try {
    for await (const line of readLines(stream as ReadableStream<Uint8Array>)) {
      const frame = JSON.parse(line) as { t: string; done?: number; total?: number; path?: string; missing?: number; error?: string };
      if (frame.t === "progress") onProgress(frame.done!, frame.total!);
      else if (frame.t === "done") return { path: frame.path!, missing: frame.missing! };
      else if (frame.t === "error") throw new HttpError(0, frame.error!);
    }
  } catch (e) {
    // Any other is the connection's: a read that failed, or a line cut in half.
    if (e instanceof HttpError) throw e;
  }
  throw new HttpError(0, i18n.t("ai.documents.brokeOff"));
}
