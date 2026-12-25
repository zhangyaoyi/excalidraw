import { ExternalLinkIcon } from "@excalidraw/excalidraw/components/icons";
import { t } from "@excalidraw/excalidraw/i18n";

import { formatRelativeTime } from "./WorkspaceControls";

import type { BackupStatus } from "../../data/workspace/client";

export const WorkspaceBackupStatus = ({
  status,
}: {
  status?: BackupStatus;
}) => {
  if (!status?.enabled) {
    return null;
  }

  const label = () => {
    switch (status.state) {
      case "syncing":
        return t("workspace.backupSyncing");
      case "pending":
        return t("workspace.backupPending");
      case "error":
        return t("workspace.backupFailed");
      case "idle":
        return status.lastPushAt
          ? t("workspace.backupAgo", {
              time: formatRelativeTime(status.lastPushAt),
            })
          : t("workspace.backupNone");
    }
  };

  return (
    <span className="workspace-backup-status">
      <span role="status">{label()}</span>
      {status.webUrl && (
        <a
          className="workspace-backup-link"
          href={status.webUrl}
          target="_blank"
          rel="noopener noreferrer"
        >
          {t("workspace.backupOpenGitea")}
          <span aria-hidden="true">{ExternalLinkIcon}</span>
        </a>
      )}
    </span>
  );
};
