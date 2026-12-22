// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from "react-i18next";
import { Navigate, useLocation, useNavigate, useParams } from "react-router-dom";
import { useArchivedFiles } from "../api/archive";
import { findFolder, useMoved, useNote, useTree, useVaults } from "../api/notes";
import { fileKindOf, folderOf, noteUrl, titleOf, viewUrl, type LightboxState } from "../api/paths";
import { AuthScreen, primaryButtonClass } from "../components/form";
import { noteAt } from "../note/wikiLinks";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { settleStart } from "../shell/lastNote";

/**
 * The page of a note's link, `/n/:vaultId/<path inside the vault>`. The id is the same for everyone with access to the
 * vault, each of whom knows it by their own name; the link becomes the reader's own address (`/notes/…`, or `/view/…` for a
 * file), at the heading or block its fragment names; a note that has moved is followed (links across vaults design §4). Whatever fails, nothing says whether the vault or the note exists: the reader may not be allowed to know.
 */
export default function DeepLink() {
  const { t } = useTranslation();
  const { vaultId = "", "*": rest = "" } = useParams();
  const vaults = useVaults();
  const vault = vaults.data?.find((v) => v.id === vaultId);
  const tree = useTree(vault?.name ?? null);

  if (vaults.isPending || (vault && tree.isPending)) return <AuthScreen title={t("routes.deepLink.opening")} />;
  const path = vault && `/${vault.name}/${rest}`;
  // The tree leaves `_archive/` out, so an archived note is looked for as the archive sheet opens it, by reading it.
  if (path && rest.split("/")[0] === "_archive") return fileKindOf(path) === "note" ? <ArchivedNote path={path} /> : <ArchivedFile vault={vault.name} path={path} />;
  const folder = path && tree.data ? findFolder(tree.data.root, folderOf(path)) : undefined;
  if (!path) return <NotHere name={titleOf(`/${rest}`)} />;
  return folder?.notes.some((n) => n.path === path) ? <Opened path={path} /> : <Moved path={path} />;
}

/** The note or file, in the app. */
function Opened({ path }: { path: string }) {
  const { hash } = useLocation();
  return fileKindOf(path) === "note" ? <Navigate to={noteUrl(path)} state={noteAt(`[](<${hash}>)`)} replace /> : <Navigate to={viewUrl(path)} replace />;
}

/** Not at the address any more: where the server says it is now, if anywhere. */
function Moved({ path }: { path: string }) {
  const { t } = useTranslation();
  const moved = useMoved(path);
  if (moved.isPending) return <AuthScreen title={t("routes.deepLink.opening")} />;
  return moved.data?.path ? <Opened path={moved.data.path} /> : <NotHere name={titleOf(path)} />;
}

function ArchivedNote({ path }: { path: string }) {
  const { t } = useTranslation();
  const note = useNote(path);
  if (note.isPending) return <AuthScreen title={t("routes.deepLink.opening")} />;
  if (note.isError) return <Moved path={path} />;
  return <Opened path={path} />;
}

/** The archive sheet's list of the vault's archived files (`useArchivedFiles`), which holds attachments too. */
function ArchivedFile({ vault, path }: { vault: string; path: string }) {
  const { t } = useTranslation();
  const files = useArchivedFiles(`/${vault}/_archive`, true);
  if (files.isPending) return <AuthScreen title={t("routes.deepLink.opening")} />;
  if (!files.data?.includes(path)) return <Moved path={path} />;
  return <Navigate to={viewUrl(path)} state={{ paths: [path] } satisfies LightboxState} replace />;
}

function NotHere({ name }: { name: string }) {
  const { t } = useTranslation();
  const { setSearchQuery, setOverlay } = useEditor();
  const navigate = useNavigate();
  const userId = useSession((s) => s.user?.id ?? null);
  return (
    <AuthScreen title={t("routes.deepLink.notHere")} lead={t("routes.deepLink.notHereLead")}>
      <button
        type="button"
        className={primaryButtonClass}
        onClick={() => {
          setSearchQuery(name);
          setOverlay("search");
          // The search sheet lives in the shell: this page is outside it, so the shell is opened to show it.
          // The start is decided: the note kept from the last visit must not take the shell from the search.
          settleStart(userId);
          navigate("/", { replace: true });
        }}
      >
        {t("routes.deepLink.search")}
      </button>
    </AuthScreen>
  );
}
