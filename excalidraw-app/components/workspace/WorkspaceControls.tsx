import {
  CloseIcon,
  DotsHorizontalIcon,
  TrashIcon,
} from "@excalidraw/excalidraw/components/icons";
import { t } from "@excalidraw/excalidraw/i18n";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import type { TrashEntry } from "../../data/workspace/client";

export const WorkspaceActionsMenu = ({
  label,
  className = "",
  trigger,
  children,
}: {
  label: string;
  className?: string;
  trigger?: React.ReactNode;
  children: React.ReactNode;
}) => {
  const menu = useRef<HTMLDetailsElement>(null);
  const popover = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [openUp, setOpenUp] = useState(false);

  useEffect(() => {
    const element = menu.current;
    if (!open || !element) {
      return;
    }
    const ownerDocument = element.ownerDocument;
    const dismissOutside = (event: Event) => {
      if (!event.composedPath().includes(element)) {
        element.open = false;
      }
    };
    ownerDocument.addEventListener("pointerdown", dismissOutside, true);
    ownerDocument.addEventListener("focusin", dismissOutside);
    return () => {
      ownerDocument.removeEventListener("pointerdown", dismissOutside, true);
      ownerDocument.removeEventListener("focusin", dismissOutside);
    };
  }, [open]);

  useLayoutEffect(() => {
    const element = menu.current;
    const panel = popover.current;
    if (!open || !element || !panel) {
      setOpenUp(false);
      return;
    }
    const ownerWindow = element.ownerDocument.defaultView;
    if (!ownerWindow) {
      return;
    }
    const triggerRect = element.getBoundingClientRect();
    const panelHeight = panel.offsetHeight || 160;
    const spaceBelow = ownerWindow.innerHeight - triggerRect.bottom;
    const spaceAbove = triggerRect.top;
    setOpenUp(spaceBelow < panelHeight + 12 && spaceAbove > spaceBelow);
  }, [open]);

  return (
    <details
      ref={menu}
      className={`workspace-action-menu ${className}`.trim()}
      data-side={openUp ? "top" : "bottom"}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      onKeyDown={(event) => {
        if (event.key === "Escape" && event.currentTarget.open) {
          event.currentTarget.open = false;
          event.currentTarget.querySelector("summary")?.focus();
          event.stopPropagation();
        }
      }}
    >
      <summary aria-label={label} title={label}>
        {trigger ?? DotsHorizontalIcon}
      </summary>
      <div
        ref={popover}
        className="workspace-action-popover"
        onClick={(event) => {
          if ((event.target as HTMLElement).closest("button") && menu.current) {
            menu.current.open = false;
            menu.current.querySelector("summary")?.focus();
          }
        }}
      >
        {children}
      </div>
    </details>
  );
};

export type DialogRequest = {
  title: string;
  initial?: string;
  choices?: { value: string; name: string }[];
  confirmLabel?: string;
  confirmOnly?: boolean;
  finish: (value: string | null) => void;
};

export const WorkspaceDialog = ({ request }: { request: DialogRequest }) => {
  const element = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const select = useRef<HTMLSelectElement>(null);
  const [value, setValue] = useState(request.initial ?? "");
  useLayoutEffect(() => {
    const dialog = element.current;
    if (dialog && !dialog.open) {
      dialog.showModal();
      if (field.current) {
        field.current.focus();
        field.current.select();
      } else if (select.current) {
        select.current.focus();
      }
    }
  }, []);
  const finish = (result: string | null) => {
    element.current?.close();
    request.finish(result);
  };
  return (
    <dialog
      className="workspace-dialog"
      ref={element}
      aria-label={request.title}
      onCancel={(event) => {
        event.preventDefault();
        finish(null);
      }}
      onClick={(event) => {
        if (event.target === element.current) {
          finish(null);
        }
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (request.confirmOnly || request.choices || value.trim()) {
            finish(value.trim());
          }
        }}
      >
        <div className="workspace-dialog-header">
          <h2>{request.title}</h2>
          <button
            type="button"
            className="workspace-icon-button workspace-dialog-close"
            aria-label={t("buttons.close")}
            title={t("buttons.close")}
            onClick={() => finish(null)}
          >
            {CloseIcon}
          </button>
        </div>
        {!request.confirmOnly &&
          (request.choices ? (
            <label className="workspace-dialog-field">
              <span>{t("workspace.destination")}</span>
              <select
                ref={select}
                value={value}
                onChange={(event) => setValue(event.target.value)}
              >
                {request.choices.map((choice) => (
                  <option key={choice.value} value={choice.value}>
                    {choice.name}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <label className="workspace-dialog-field">
              <span>{t("workspace.namePrompt")}</span>
              <input
                ref={field}
                value={value}
                required
                onChange={(event) => setValue(event.target.value)}
              />
            </label>
          ))}
        <footer>
          <button type="button" onClick={() => finish(null)}>
            {t("buttons.cancel")}
          </button>
          <button
            className={
              request.confirmOnly ? "workspace-danger-btn" : "workspace-primary"
            }
            type="submit"
          >
            {request.confirmLabel ?? t("workspace.continue")}
          </button>
        </footer>
      </form>
    </dialog>
  );
};

export const WorkspaceTrashDialog = ({
  title,
  scopeLabel,
  entries,
  busy,
  onClose,
  onRestore,
}: {
  title: string;
  scopeLabel?: string;
  entries: TrashEntry[];
  busy: boolean;
  onClose: () => void;
  onRestore: (entry: TrashEntry) => void;
}) => {
  const element = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = element.current;
    if (dialog && !dialog.open) {
      dialog.showModal();
    }
  }, []);
  const close = () => {
    element.current?.close();
    onClose();
  };
  return (
    <dialog
      className="workspace-dialog workspace-trash-dialog"
      ref={element}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onClick={(event) => {
        if (event.target === element.current) {
          close();
        }
      }}
    >
      <div className="workspace-dialog-header">
        <div className="workspace-trash-dialog-title">
          <span className="workspace-trash-dialog-icon" aria-hidden="true">
            {TrashIcon}
          </span>
          <h2>{title}</h2>
          {scopeLabel && (
            <span className="workspace-ws-badge">{scopeLabel}</span>
          )}
        </div>
        <button
          type="button"
          className="workspace-icon-button workspace-dialog-close"
          aria-label={t("buttons.close")}
          title={t("buttons.close")}
          onClick={close}
        >
          {CloseIcon}
        </button>
      </div>
      <div className="workspace-trash-dialog-body">
        {entries.length ? (
          <ul className="workspace-trash-list">
            {entries.map((entry) => (
              <li key={entry.trashId}>
                <div className="workspace-trash-entry-info">
                  <strong>{entry.name}</strong>
                  <small>
                    {t("workspace.expires", {
                      date: new Date(entry.expiresAt).toLocaleDateString(),
                    })}
                  </small>
                </div>
                <button
                  type="button"
                  className="workspace-btn-subtle"
                  disabled={busy || entry.expiresAt <= Date.now()}
                  onClick={() => onRestore(entry)}
                >
                  {t("workspace.restore")}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <div className="workspace-trash-empty">
            <span className="workspace-trash-empty-icon" aria-hidden="true">
              {TrashIcon}
            </span>
            <p>{t("workspace.emptyTrash")}</p>
          </div>
        )}
      </div>
    </dialog>
  );
};

export const WorkspaceToast = ({ message }: { message: string }) => (
  <div className="workspace-toast" role="status" aria-live="polite">
    {message}
  </div>
);

export const formatDocCount = (count: number) =>
  count === 1
    ? t("workspace.documentCountOne")
    : t("workspace.documentCount", { count });

export const formatWorkspaceCount = (count: number) =>
  count === 1
    ? t("workspace.workspaceCountOne")
    : t("workspace.workspaceCount", { count });

export const formatFolderCount = (count: number) =>
  count === 1
    ? t("workspace.folderCountOne")
    : t("workspace.folderCount", { count });

export const formatRelativeTime = (isoDate: string) => {
  const timestamp = Date.parse(isoDate);
  if (Number.isNaN(timestamp)) {
    return "";
  }
  const diffSeconds = Math.floor((Date.now() - timestamp) / 1000);
  if (diffSeconds < 60) {
    return t("workspace.justNow");
  }
  const diffMinutes = Math.floor(diffSeconds / 60);
  if (diffMinutes < 60) {
    return t("workspace.minutesAgo", { count: diffMinutes });
  }
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) {
    return t("workspace.hoursAgo", { count: diffHours });
  }
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) {
    return t("workspace.daysAgo", { count: diffDays });
  }
  return new Date(timestamp).toLocaleDateString();
};
