// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQuery } from "@tanstack/react-query";
import { api, call } from "./client";

export const accessRequestsKey = ["admin", "access-requests"] as const;

/** The open access requests, for an admin: the drawer's count on Settings, the Admin tab's count and its list. */
export function useAccessRequests(enabled: boolean) {
  return useQuery({ queryKey: accessRequestsKey, queryFn: () => call(api.GET("/api/admin/access-requests")), enabled });
}
