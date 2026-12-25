import { render, screen } from "@testing-library/react";

import { WorkspaceBackupStatus } from "./WorkspaceBackupStatus";

import type { BackupStatus } from "../../data/workspace/client";

const webUrl = "https://git.example.test/workspace/excalidraw";
const status: BackupStatus = {
  enabled: true,
  state: "idle",
  lastPushAt: null,
  lastError: null,
};

test("opens Gitea in a new tab alongside the backup status", () => {
  render(<WorkspaceBackupStatus status={{ ...status, webUrl }} />);

  expect(screen.getByRole("status")).toHaveTextContent("No backup yet");
  const link = screen.getByRole("link", { name: "Open Gitea" });
  expect(link).toHaveAttribute("href", webUrl);
  expect(link).toHaveAttribute("target", "_blank");
  expect(link).toHaveAttribute("rel", "noopener noreferrer");
});

test("only shows the Gitea link when backups are enabled and an address is configured", () => {
  const { rerender } = render(<WorkspaceBackupStatus status={status} />);
  expect(screen.queryByRole("link")).not.toBeInTheDocument();

  rerender(
    <WorkspaceBackupStatus status={{ ...status, enabled: false, webUrl }} />,
  );
  expect(screen.queryByRole("link")).not.toBeInTheDocument();
});

test("exposes error details in the tooltip and supports compact mode", () => {
  const { container } = render(
    <WorkspaceBackupStatus
      compact
      status={{
        ...status,
        state: "error",
        lastError: "push rejected",
        webUrl,
      }}
    />,
  );

  const root = container.querySelector(".workspace-backup-status");
  expect(root).toHaveClass("is-compact");
  expect(root).toHaveAttribute("data-state", "error");
  expect(root).toHaveAttribute("title", "Backup failed: push rejected");
  expect(screen.getByRole("link", { name: "Open Gitea" })).toHaveAttribute(
    "href",
    webUrl,
  );
});
