// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { api, call } from "./client";

const key = ["vault-icons"];
type View = { icons: Record<string, string> };

/** Forgets the icons, as the vaults the session lists changed: those answered are the listed vaults' ones. */
export function forgetVaultIcons(queryClient: QueryClient) {
  void queryClient.resetQueries({ queryKey: key });
}

/**
 * Her icon for each vault the session lists, by name (vault icons design §3): an emoji, hers alone. None while they are
 * read, offline or when the read fails: a vault without an icon shows its name alone.
 */
export function useVaultIcons(): Record<string, string> {
  const query = useQuery({ queryKey: key, queryFn: () => call(api.GET("/api/account/vault-icons")) as Promise<View>, retry: false });
  return query.data?.icons ?? {};
}

/** One vault's icon, or undefined. */
export const useVaultIcon = (vault: string | null | undefined): string | undefined => {
  const icons = useVaultIcons();
  return vault ? icons[vault] : undefined;
};

/** Sets or, with null, removes a vault's icon; shown at once, and as the server answers once it does. */
export function useSetVaultIcon() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ vault, icon }: { vault: string; icon: string | null }) =>
      call(api.PUT("/api/account/vault-icons/{vault}", { params: { path: { vault } }, body: { icon } })) as Promise<View>,
    onMutate: ({ vault, icon }) => {
      void queryClient.cancelQueries({ queryKey: key });
      queryClient.setQueryData<View>(key, (old) => {
        const icons = { ...old?.icons };
        if (icon === null) delete icons[vault];
        else icons[vault] = icon;
        return { icons };
      });
    },
    onSuccess: (view) => queryClient.setQueryData(key, view),
    onError: () => void queryClient.invalidateQueries({ queryKey: key }),
  });
}
