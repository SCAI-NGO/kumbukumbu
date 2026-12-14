// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQuery } from "@tanstack/react-query";
import { api, call, HttpError } from "./client";
import { errorText } from "./error-text";
import type { components } from "./schema";

/** A folder or file on a drive's server, as the picker lists it. */
export type DriveEntry = components["schemas"]["DriveEntryView"];
export type DriveCount = components["schemas"]["DriveCountView"];
/** A drive's settings as its owner sees them (WebDAV drives design §10). */
export type DriveView = components["schemas"]["DriveView"];
export type NextcloudPoll = components["schemas"]["NextcloudPollView"];

/** The server the picker browses: a connection just made, or her drive's, by its name. */
export type DriveTarget = { connection: string } | { vault: string };

/** A folder this big shows its size in the warning colour (§3.3). */
export const bigFolder = 20 * 1024 ** 3;
/** What the index of a drive file takes, about (the server's `DriveEstimate.BytesPerFile`, §4.4). */
export const bytesPerFile = 30_000;
/** How often the web app asks after a Nextcloud sign-in (§3.4). */
export const pollEvery = 2000;

/** Whether her admin allows her drives (§3.1); "Add a drive" is offered only then. */
export const useDrivesAllowed = () =>
  useQuery({ queryKey: ["drives-allowed"], queryFn: () => call(api.GET("/api/account/drives")), staleTime: 60_000, select: (d) => d.allowed });

export const driveQueryKey = (vault: string) => ["drive", vault];

/** How often a drive's settings are asked again while its index is being built, for the count in the tree (§5). */
export const indexingPollEvery = 5000;

export const useDriveSettings = (vault: string, enabled = true) =>
  useQuery({
    queryKey: driveQueryKey(vault),
    queryFn: () => call(api.GET("/api/drives/{vault}/settings", { params: { path: { vault } } })),
    enabled,
    // Not after a failed ask (the drive locked, the server gone): the next good answer or a new mount starts it again.
    refetchInterval: (query) => (query.state.status !== "error" && query.state.data?.indexing ? indexingPollEvery : false),
  });

export const browseDrive = (target: DriveTarget, folder: string) => call(api.GET("/api/drives/browse", { params: { query: { ...target, folder } } }));

/** A folder's walk on the server; `signal` gives it up, and the server stops walking. */
export const countDrive = (target: DriveTarget, folder: string, signal?: AbortSignal) =>
  call(api.GET("/api/drives/count", { params: { query: { ...target, folder } }, signal }));

/**
 * The sentence for a drive request that failed. A drive's server out of reach answers 502 with the server's own sentence
 * ("… didn't answer within 10 seconds"), which says more than "Kumbu² can't be reached" would.
 */
export function driveErrorText(err: unknown): string {
  if (err instanceof HttpError && err.status === 502 && err.message) return err.message;
  return errorText(err);
}
