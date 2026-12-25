import {
  ExternalLinkIcon,
  warning,
} from "@excalidraw/excalidraw/components/icons";
import { t } from "@excalidraw/excalidraw/i18n";

import { formatRelativeTime } from "./WorkspaceControls";

import type { BackupStatus } from "../../data/workspace/client";

const GitBranchIcon = (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    <line x1="6" y1="3" x2="6" y2="15" />
    <circle cx="18" cy="6" r="3" />
    <circle cx="6" cy="18" r="3" />
    <path d="M18 9a9 9 0 0 1-9 9" />
  </svg>
);

export const WorkspaceBackupStatus = ({
  status,
  compact = false,
}: {
  status?: BackupStatus;
  compact?: boolean;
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

  const text = label();
  const title =
    status.state === "error" && status.lastError
      ? `${text}: ${status.lastError}`
      : status.lastPushAt
      ? `${t("workspace.backupOpenGitea")} · ${text} (${new Date(
          status.lastPushAt,
        ).toLocaleString()})`
      : status.webUrl
      ? `${t("workspace.backupOpenGitea")} · ${text}`
      : text;

  const content = (
    <span className="workspace-backup-state" role="status">
      {status.state === "error" ? warning : GitBranchIcon}
      <span className="workspace-backup-label">{text}</span>
    </span>
  );

  if (compact) {
    if (status.webUrl) {
      return (
        <a
          className="workspace-backup-status is-compact is-link"
          data-state={status.state}
          href={status.webUrl}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={t("workspace.backupOpenGitea")}
          title={title}
        >
          {content}
          <span className="workspace-backup-ext" aria-hidden="true">
            {ExternalLinkIcon}
          </span>
        </a>
      );
    }
    return (
      <span
        className="workspace-backup-status is-compact"
        data-state={status.state}
        title={title}
      >
        {content}
      </span>
    );
  }

  return (
    <span
      className="workspace-backup-status"
      data-state={status.state}
      title={title}
    >
      {content}
      {status.webUrl && (
        <a
          className="workspace-backup-link"
          href={status.webUrl}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={t("workspace.backupOpenGitea")}
          title={t("workspace.backupOpenGitea")}
        >
          <span className="workspace-backup-link-label">Gitea</span>
          <span aria-hidden="true">{ExternalLinkIcon}</span>
        </a>
      )}
    </span>
  );
};
