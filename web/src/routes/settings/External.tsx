// SPDX-License-Identifier: AGPL-3.0-or-later
import { useByok } from "../../api/notes";
import { useCurlEnabled } from "../MayFetch";
import ByokSection from "./ByokSection";
import Fetching from "./Fetching";
import RouteTabs, { type RouteTab } from "./RouteTabs";

const semanticSearch: RouteTab = { id: "semantic-search", label: "Semantic search", panel: () => <ByokSection /> };
const webFetching: RouteTab = { id: "web-fetching", label: "Web fetching", panel: () => <Fetching /> };

/**
 * The services outside this server (UX package spec §11.8), a tab each where the server offers it: semantic search with
 * a TensorX key of one's own, and fetching from the web, the former Settings › Fetching.
 */
export default function External() {
  const byok = useByok();
  const fetching = useCurlEnabled();
  // Until the server says whether it offers a key of one's own, no tab is chosen for an address without one.
  if (byok.isPending) return <></>;
  const tabs = [...(byok.data?.offered ? [semanticSearch] : []), ...(fetching ? [webFetching] : [])];
  if (tabs.length === 0) return <p className="text-text-body">This server offers no external services.</p>;
  return <RouteTabs label="External" base="/settings/external" tabs={tabs} />;
}
