// SPDX-License-Identifier: AGPL-3.0-or-later
import { lazy, Suspense } from "react";
import { LoadBoundary } from "../components/AppError";
import { useDriveDialog } from "./files";

const DriveEditor = lazy(() => import("./DriveEditor"));
const DeleteDriveFile = lazy(() => import("./DeleteDriveFile"));
const KeptVersions = lazy(() => import("./KeptVersions"));
const DriveSettings = lazy(() => import("./DriveSettings"));

/** The dialog about a drive's file that something in the app asked for (`showDriveDialog`), over whatever is shown. */
export default function DriveDialogs() {
  const { open, opening, close } = useDriveDialog();
  if (!open) return null;
  return (
    <LoadBoundary fallback={null}>
      <Suspense>
        {open.kind === "edit" && <DriveEditor key={opening} path={open.path} draft={open.draft} onClose={close} />}
        {open.kind === "delete" && <DeleteDriveFile key={opening} path={open.path} onClose={close} />}
        {open.kind === "versions" && <KeptVersions path={open.path} vault={open.vault} onClose={close} />}
        {open.kind === "settings" && <DriveSettings vault={open.vault} onClose={close} />}
      </Suspense>
    </LoadBoundary>
  );
}
