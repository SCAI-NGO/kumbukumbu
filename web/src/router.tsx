// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense, useEffect, useRef, type JSX, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, Outlet, useLocation, useMatches, useNavigate, useSearchParams, type RouteObject } from "react-router-dom";
import { api, call } from "./api/client";
import { useZonePreset } from "./calendar/preferences";
import { errorText } from "./api/error-text";
import { RouteError } from "./components/AppError";
import { AuthScreen, primaryButtonClass } from "./components/form";
import Opening from "./components/Opening";
import PasswordPrompt from "./components/PasswordPrompt";
import { followSession, useDiscreetMode, useLatestPathname } from "./discreet/hideAgain";
import { discreetUrl, NEUTRAL, showsDiscreet } from "./discreet/neutralWindow";
import { followVaults } from "./discreet/state";
import { useOfflineCopy } from "./offline/copy";
import { openCopy, useOfflineMode } from "./offline/mode";
import ForgotPassword from "./routes/ForgotPassword";
import { ExternalMoved, Moved, MovedTo, SecurityMoved, SettingsMoved } from "./routes/settings/redirects";
import SignIn from "./routes/SignIn";
import { useAccountSettings } from "./settings/sync";
import { useEditor } from "./state/editor";
import { useSession } from "./state/session";
import { useApplyUpdates } from "./update/apply";
import OfflineBar from "./offline/OfflineBar";
import UpdateBar from "./update/UpdateBar";
import RequiredSetup from "./twoFactor/RequiredSetup";
import { setWindowRoutes } from "./windows/store";
import WindowHost from "./windows/WindowHost";

/**
 * Sends to sign-in, with the way back, as soon as any request found the session gone; and reloads into a new
 * release, signed in or not.
 */
function Root() {
  const ended = useSession((s) => s.ended);
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  useApplyUpdates();

  useEffect(() => {
    if (!ended) return;
    useSession.setState({ ended: false });
    // Write mode ends with the session: the editor keeps its unsaved text as a draft, and the note opens again
    // after signing in (in Write mode, with the draft). Left on, Write mode would outlive the editor.
    useEditor.setState({ mode: "read", currentPath: null });
    // Never the way back into a discreet view: the session's end has forgotten which vaults are discreet already.
    const neutral = pathname === NEUTRAL || discreetUrl(pathname + search) || showsDiscreet();
    if (pathname !== "/signin") navigate(`/signin?next=${encodeURIComponent(neutral ? "/" : pathname + search)}`, { replace: true });
  }, [ended, pathname, search, navigate]);

  // The shell shows the update bar under its own top bar, under a window too; every other page has it above.
  const inShell = useMatches().some((m) => (m.handle as { shell?: boolean } | undefined)?.shell === true);
  return (
    <>
      {!inShell && <OfflineBar />}
      {!inShell && <UpdateBar />}
      <Outlet />
      <PasswordPrompt />
    </>
  );
}

/** The signed-in part of the app. */
function RequireSession({ children }: { children?: ReactNode }) {
  const { t } = useTranslation();
  const session = useQuery({ queryKey: ["session"], queryFn: () => call(api.GET("/api/session")) });
  const signedIn = useSession((s) => s.signedIn);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const pathname = useLatestPathname();
  const offline = useOfflineMode((s) => s.offline);
  const copyOpen = useOfflineCopy((s) => s.mirror !== null);
  useDiscreetMode();
  // Here, not in the shell: a deep link to the calendar presets the zone too, and has the account's settings.
  useZonePreset();
  useAccountSettings();

  useEffect(() => followVaults(queryClient), [queryClient]);

  // Back from offline: the session is read again, so one read that failed meanwhile (a network still coming up, in
  // Chris's hand test of 0.7.0, F-16) doesn't stay the last word.
  const wasOffline = useRef(offline);
  useEffect(() => {
    if (wasOffline.current && !offline) void queryClient.invalidateQueries({ queryKey: ["session"] });
    wasOffline.current = offline;
  }, [offline, queryClient]);

  useEffect(() => {
    if (!session.data) return;
    signedIn(session.data);
    useOfflineMode.getState().signedIn();
    // Signed in, the slot answers for the offline copy without asking (design §4.2); after the form, it opened already.
    // Not before a second factor the server requires is set up: it answers nothing else until then.
    if (!session.data.twoFactorSetupRequired) void openCopy(session.data.user.id);
  }, [session.data, signedIn]);

  // Each read: one answering as the last did is the same object, and may still need following (a hide unsent).
  useEffect(() => {
    if (session.data) followSession(queryClient, navigate, pathname(), session.data.discreet);
  }, [session.data, session.dataUpdatedAt, queryClient, navigate, pathname]);

  // Offline, the copy on this device stands in for the session: at once rather than after the session's retries, and
  // when the session read again fails while offline (a refetch keeps its old data, but reports the error); without
  // the copy unlocked, the sign-in form opens it (§3a).
  if (offline && copyOpen) return children ?? <Outlet />;
  if (session.isPending) return <Opening />;
  if (session.isError && !session.data && offline) return <Navigate to={`/signin?next=${encodeURIComponent(pathname())}`} replace />;
  // A 401 has already sent the app to sign-in. A read that failed after the session was in keeps the app: the session
  // it has still holds, and is read again (F-16). Without one, the failure is said, with a way to ask again.
  if (session.isError && !session.data) {
    return (
      <AuthScreen title={t("app.noAnswer")} lead={errorText(session.error)}>
        <button type="button" onClick={() => void session.refetch()} className={primaryButtonClass}>
          {t("common.tryAgain")}
        </button>
      </AuthScreen>
    );
  }
  if (session.data?.twoFactorSetupRequired) return <RequiredSetup />;
  return children ?? <Outlet />;
}

const Consent = lazy(() => import("./routes/Consent"));
const ConsentError = lazy(() => import("./routes/Consent").then((m) => ({ default: m.ConsentError })));

/** The app's consent page; an error it found before trusting the app needs no session, a request does. */
function ConsentRoute() {
  const [params] = useSearchParams();
  const error = params.get("error");
  return (
    <Suspense fallback={<Opening />}>
      {error !== null ? (
        <ConsentError code={error} reason={params.get("reason")} />
      ) : (
        <RequireSession>
          <Consent />
        </RequireSession>
      )}
    </Suspense>
  );
}

/** Pages loaded on first visit only, which keeps them out of the main bundle. */
const lazyPage = (load: () => Promise<{ default: () => JSX.Element }>) => async () => ({ Component: (await load()).default });

export const routes: RouteObject[] = [
  {
    element: <Root />,
    errorElement: <RouteError />,
    // The start screen while a lazy page loads on the first visit.
    HydrateFallback: Opening,
    children: [
      { path: "/join", lazy: lazyPage(() => import("./routes/Join")) },
      // Signed in or not: without a session it says what to do first, and keeps the link's secret through sign-in.
      { path: "/share", lazy: lazyPage(() => import("./routes/Share")) },
      // As /share: a shared skill's code waits through sign-in. Not a window: it is before the app (and outranks /skills/:tab).
      { path: "/skills/add", lazy: lazyPage(() => import("./skills/AddSkill")) },
      { path: "/signin", element: <SignIn /> },
      { path: "/forgot", element: <ForgotPassword /> },
      { path: "/request-access", lazy: lazyPage(() => import("./routes/RequestAccess")) },
      // Signed in or not (ADR 0092): the sign-in and join pages link here.
      { path: "/legal", lazy: lazyPage(() => import("./legal/LegalPage")) },
      { path: "/consent", element: <ConsentRoute /> },
      // A discreet view's address: one this tab no longer remembers (a reload, a hide) shows the vault list.
      { path: NEUTRAL, element: <Navigate to="/" replace /> },
      {
        element: <RequireSession />,
        // A page that fails takes only its own place; Root still sends a session that ended to sign-in.
        errorElement: <RouteError />,
        children: [
          {
            element: <WindowHost />,
            handle: { shell: true },
            children: [
              { path: "/", element: null },
              { path: "/notes/:vault/*", element: null },
              // A vault's views, in the editor area where a note would be (views in the editor area spec).
              { path: "/calendar/:vault", element: null },
              { path: "/board/:vault", element: null },
              // Across the vaults the session shows: no vault in the address, so none of a discreet one reaches it.
              { path: "/recent", handle: { window: true }, lazy: lazyPage(() => import("./recent/RecentPage")) },
              { path: "/console", handle: { window: true }, lazy: lazyPage(() => import("./console/ConsolePage")) },
              { path: "/shortcuts", handle: { window: true }, lazy: lazyPage(() => import("./shortcuts/ShortcutsPage")) },
              // What another app shared (the manifest's share target, ADR 0124), kept by the worker until signed in.
              { path: "/capture", handle: { window: true }, lazy: lazyPage(() => import("./capture/CapturePage")) },
              // A vault's route: a discreet note's address stays `/discreet` (neutralWindow.ts).
              { path: "/blame/:vault/*", handle: { window: true }, lazy: lazyPage(() => import("./blame/BlamePage")) },
              { path: "/manuscript/:vault/*", handle: { window: true }, lazy: lazyPage(() => import("./manuscript/ManuscriptPage")) },
              // The lightbox lies over the shell, as a window does: what it was opened from (a note, the graph) stays behind it.
              { path: "/view/:vault/*", handle: { window: true }, lazy: lazyPage(() => import("./attachments/Lightbox")) },
              // The job by its id alone: no vault in the address, so none of a discreet one reaches it.
              { path: "/documents/:id", handle: { window: true }, lazy: lazyPage(() => import("./ai/documents/DocumentPage")) },
              { path: "/fetches", handle: { window: true }, lazy: lazyPage(() => import("./fetches/FetchLogPage")) },
              { path: "/fetches/:vault", handle: { window: true }, lazy: async () => ({ Component: (await import("./history/HistoryWindow")).ToFetchLog }) },
              // A vault's History hub (UX package spec §4); its address names the vault, as the fetch log's did.
              { path: "/history/:vault", handle: { window: true }, lazy: async () => ({ Component: (await import("./history/HistoryWindow")).ToChanges }) },
              {
                lazy: lazyPage(() => import("./history/HistoryWindow")),
                handle: { window: true },
                children: [
                  { path: "/history/:vault/changes", lazy: lazyPage(() => import("./history/ChangesTab")) },
                  { path: "/history/:vault/activity", lazy: async () => ({ Component: (await import("./history/tabs")).ActivityTab }) },
                  { path: "/history/:vault/checkpoints", lazy: async () => ({ Component: (await import("./history/tabs")).CheckpointsTab }) },
                  { path: "/history/:vault/trash", lazy: lazyPage(() => import("./history/TrashTab")) },
                  { path: "/history/:vault/access", lazy: async () => ({ Component: (await import("./history/tabs")).AccessTab }) },
                  { path: "/history/:vault/fetch-log", lazy: async () => ({ Component: (await import("./history/tabs")).FetchLogTab }) },
                ],
              },
              // What is the person's own, across the vaults the session shows: no vault in the address, as Recent.
              {
                lazy: lazyPage(() => import("./me/MeWindow")),
                handle: { window: true },
                children: [
                  { path: "/me/whats-on", lazy: lazyPage(() => import("./calendar/WhatsOnPage")) },
                  { path: "/me/tasks", lazy: lazyPage(() => import("./tasks/TasksPage")) },
                  { path: "/me/published", lazy: lazyPage(() => import("./published/PublishedPage")) },
                  // The choice kept per device names types, never a vault.
                  { path: "/me/callouts", lazy: lazyPage(() => import("./callouts/CalloutsPage")) },
                  { path: "/me/access-history", lazy: lazyPage(() => import("./me/AccessHistory")) },
                  // The agent's answer links to one proposal: the review opens straight from it.
                  { path: "/me/proposals/:id?", lazy: lazyPage(() => import("./proposals/ProposalsPage")) },
                  { path: "/me/activity", lazy: lazyPage(() => import("./activity/ActivityPage")) },
                  { path: "/me/jobs", lazy: lazyPage(() => import("./jobs/JobsPage")) },
                ],
              },
              {
                lazy: lazyPage(() => import("./routes/settings/SettingsWindow")),
                handle: { window: true },
                children: [
                  { path: "/settings/general/:tab?", lazy: lazyPage(() => import("./routes/settings/General")) },
                  { path: "/settings/vaults", lazy: lazyPage(() => import("./routes/settings/Vaults")) },
                  { path: "/settings/vaults/:vault/:tab?", lazy: lazyPage(() => import("./vaults/VaultPage")) },
                  { path: "/settings/this-device/:tab?", lazy: lazyPage(() => import("./routes/settings/Offline")) },
                  { path: "/settings/access/:tab", lazy: lazyPage(() => import("./routes/Access")) },
                  { path: "/settings/access", element: <Navigate to="/settings/access/keys" replace /> },
                  { path: "/settings/skills/:tab", lazy: lazyPage(() => import("./routes/Skills")) },
                  { path: "/settings/skills", element: <Navigate to="/settings/skills/installed" replace /> },
                  { path: "/settings/services/:tab?", lazy: lazyPage(() => import("./routes/settings/Services")) },
                  { path: "/settings/data-sources/:tab?", lazy: lazyPage(() => import("./routes/settings/DataSources")) },
                  { path: "/settings/account/:tab", lazy: lazyPage(() => import("./routes/settings/Account")) },
                  { path: "/settings/account", element: <Navigate to="/settings/account/sign-in" replace /> },
                  { path: "/settings/admin/:tab", lazy: lazyPage(() => import("./routes/settings/Admin")) },
                  { path: "/settings/admin", element: <Navigate to="/settings/admin/users" replace /> },
                  { path: "/settings/about/:tab?", lazy: lazyPage(() => import("./routes/settings/AboutTabs")) },
                ],
              },
              // The addresses before the settings were a window, in bookmarks and older links: windows too, so that
              // the shell stays behind while they are replaced.
              { path: "/settings", handle: { window: true }, element: <SettingsMoved /> },
              // The pages before 0.9.0 grouped the settings anew (UX package spec §11.1). The server's own links still name
              // Fetching, with a query that goes along.
              { path: "/settings/offline", handle: { window: true }, element: <MovedTo to="/settings/this-device/overview" /> },
              { path: "/settings/security", handle: { window: true }, element: <SecurityMoved /> },
              { path: "/settings/data", handle: { window: true }, element: <MovedTo to="/settings/account/data" /> },
              { path: "/settings/fetching", handle: { window: true }, element: <MovedTo to="/settings/data-sources/web-fetching" /> },
              // The pages before 1.1.0 grouped them anew (settings window tidy-up spec §3): the server's and the agents'
              // older sentences, bookmarks and links name them.
              { path: "/settings/appearance", handle: { window: true }, element: <MovedTo to="/settings/general/appearance" /> },
              { path: "/settings/editor", handle: { window: true }, element: <MovedTo to="/settings/general/editor" /> },
              { path: "/settings/calendar", handle: { window: true }, element: <MovedTo to="/settings/general/calendar" /> },
              { path: "/settings/wikipedia", handle: { window: true }, element: <MovedTo to="/settings/data-sources/wikipedia" /> },
              { path: "/settings/legal", handle: { window: true }, element: <MovedTo to="/settings/about/legal" /> },
              { path: "/settings/external/:tab?", handle: { window: true }, element: <ExternalMoved /> },
              { path: "/access/:tab", handle: { window: true }, element: <Moved to="access" /> },
              { path: "/access", handle: { window: true }, element: <Navigate to="/settings/access/keys" replace /> },
              { path: "/keys", handle: { window: true }, element: <Navigate to="/settings/access/keys" replace /> },
              { path: "/skills/:tab", handle: { window: true }, element: <Moved to="skills" /> },
              { path: "/skills", handle: { window: true }, element: <Navigate to="/settings/skills/installed" replace /> },
              // The pages before the Me window, and Admin before it was in the settings.
              { path: "/me", handle: { window: true }, element: <Navigate to="/me/whats-on" replace /> },
              { path: "/whats-on", handle: { window: true }, element: <MovedTo to="/me/whats-on" /> },
              { path: "/published", handle: { window: true }, element: <MovedTo to="/me/published" /> },
              { path: "/callouts", handle: { window: true }, element: <MovedTo to="/me/callouts" /> },
              { path: "/admin/:tab", handle: { window: true }, element: <Moved to="admin" /> },
              { path: "/admin", handle: { window: true }, element: <Navigate to="/settings/admin/users" replace /> },
            ],
          },
          { path: "/n/:vaultId/*", lazy: lazyPage(() => import("./routes/DeepLink")) },
          { path: "/checkpoints/:vault/:name/*", lazy: lazyPage(() => import("./routes/Checkpoint")) },
          { path: "/gallery/:vault", lazy: lazyPage(() => import("./attachments/GalleryPage")) },
        ],
      },
    ],
  },
];
setWindowRoutes(routes);
