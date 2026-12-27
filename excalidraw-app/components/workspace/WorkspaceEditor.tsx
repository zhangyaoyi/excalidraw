import { DEFAULT_CENTER_ALIGNMENT_DISTANCE } from "@excalidraw/common";
import {
  getNonDeletedElements,
  isInitializedImageElement,
  parseCenterAlignmentDistance,
} from "@excalidraw/element";
import { Excalidraw, MainMenu, serializeAsJSON } from "@excalidraw/excalidraw";
import { t } from "@excalidraw/excalidraw/i18n";
import {
  checkIcon,
  chevronLeftIcon,
  copyIcon,
  downloadIcon,
  LinkIcon,
  searchIcon,
  sidebarRightIcon,
  TrashIcon,
  warning,
} from "@excalidraw/excalidraw/components/icons";
import { cleanAppStateForExport } from "@excalidraw/excalidraw/appState";
import { useEffect, useMemo, useRef, useState } from "react";

import type { Theme } from "@excalidraw/element/types";
import type { ImportedDataState } from "@excalidraw/excalidraw/data/types";
import type { BinaryFileData } from "@excalidraw/excalidraw/types";

import { getPreferredLanguage } from "../../app-language/language-detector";
import { documentPath } from "../../data/workspace/client";
import {
  clearDraftIfUnchanged,
  draftPrefix,
} from "../../data/workspace/drafts";
import { WorkspaceSave } from "../../data/workspace/save";

import { WorkspaceActionsMenu } from "./WorkspaceControls";
import { WorkspaceBackupStatus } from "./WorkspaceBackupStatus";
import { WorkspaceIcon } from "./WorkspaceIcon";

import type {
  BackupStatus,
  WorkspaceClient,
} from "../../data/workspace/client";
import type { SaveStatus } from "../../data/workspace/save";

const TRANSIENT_STATUS_DELAY_MS = 2500;
const OBJECT_SNAP_STORAGE_KEY = "excalidraw-workspace-object-snap";
const CENTER_ALIGNMENT_DISTANCE_STORAGE_KEY =
  "excalidraw-workspace-center-alignment-distance";

const readStorage = (ownerWindow: Window, key: string): string | null => {
  try {
    return ownerWindow.localStorage.getItem(key);
  } catch {
    return null;
  }
};

const writeStorage = (ownerWindow: Window, key: string, value: string) => {
  try {
    ownerWindow.localStorage.setItem(key, value);
  } catch {
    // The setting still applies while this editor is open.
  }
};

export function downloadScene(
  ownerWindow: Window,
  scene: string,
  name: string,
) {
  const document = ownerWindow.document;
  const owner = ownerWindow as Window & typeof globalThis;
  const url = owner.URL.createObjectURL(
    new owner.Blob([scene], { type: "application/vnd.excalidraw+json" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = `${name}.excalidraw`;
  link.click();
  ownerWindow.setTimeout(() => owner.URL.revokeObjectURL(url), 1000);
}

type Props = {
  ownerWindow: Window;
  client: WorkspaceClient;
  ws: string;
  doc: string;
  name: string;
  workspaceName?: string;
  revision: string;
  theme: Theme;
  onThemeChange: (theme: Theme) => void;
  backupStatus?: BackupStatus;
  initialData: ImportedDataState;
  recoveredDraft?: { key: string; sequence: number };
  guard: React.MutableRefObject<(() => Promise<boolean>) | null>;
  filesOpen?: boolean;
  filesShortcut?: string;
  onToggleFiles?: () => void;
  onCheck: (save: WorkspaceSave) => void;
  onReload: () => void;
  onRename?: () => void;
  onCopy: (scene: string) => void;
  onCopyLink: () => void;
  onImport: (name: string, scene: ImportedDataState) => Promise<void>;
  onOpenFiles: () => void;
  onBackToWorkspace: () => void;
  onQuickOpen: () => void;
  onOpenTrash?: () => void;
};

export const WorkspaceEditor = ({
  ownerWindow,
  client,
  ws,
  doc,
  name,
  workspaceName,
  revision,
  theme,
  onThemeChange,
  backupStatus,
  initialData,
  recoveredDraft,
  guard,
  filesOpen = false,
  filesShortcut,
  onToggleFiles,
  onCheck,
  onReload,
  onRename,
  onCopy,
  onCopyLink,
  onImport,
  onOpenFiles,
  onBackToWorkspace,
  onQuickOpen,
  onOpenTrash,
}: Props) => {
  const [editorInitialData] = useState(() => {
    const objectsSnapModeEnabled =
      readStorage(ownerWindow, OBJECT_SNAP_STORAGE_KEY) === "true";
    const centerAlignmentDistance =
      parseCenterAlignmentDistance(
        readStorage(ownerWindow, CENTER_ALIGNMENT_DISTANCE_STORAGE_KEY) ?? "",
      ) ?? DEFAULT_CENTER_ALIGNMENT_DISTANCE;
    return {
      ...initialData,
      appState: {
        ...initialData.appState,
        objectsSnapModeEnabled:
          !initialData.appState?.gridModeEnabled && objectsSnapModeEnabled,
        centerAlignmentDistance,
      },
    };
  });
  const lastObjectsSnapMode = useRef(
    editorInitialData.appState.objectsSnapModeEnabled,
  );
  const lastCenterAlignmentDistance = useRef(
    editorInitialData.appState.centerAlignmentDistance,
  );
  const [status, setStatus] = useState<SaveStatus>("saved");
  const [displayStatus, setDisplayStatus] = useState<SaveStatus>("saved");
  const statusRef = useRef<SaveStatus>("saved");
  statusRef.current = status;
  const displayTimerRef = useRef<number | null>(null);
  const [message, setMessage] = useState<string>();
  const [draftFailed, setDraftFailed] = useState(false);
  const onCheckRef = useRef(onCheck);
  onCheckRef.current = onCheck;
  const onUnloadText = useRef(t("workspace.leaveDraft"));
  onUnloadText.current = t("workspace.leaveDraft");
  const path = documentPath(ws, doc);
  const channelRef = useRef<BroadcastChannel | null>(null);
  const save = useMemo(() => {
    const sessionId = Array.from(
      ownerWindow.crypto.getRandomValues(new Uint32Array(4)),
    ).join("-");
    return new WorkspaceSave(
      ownerWindow,
      client,
      path,
      draftPrefix(client.storeId, path) + sessionId,
      revision,
      (next, reason) => {
        if (reason === "draft") {
          setDraftFailed(true);
          return;
        }
        if (next === "saved") {
          setDraftFailed(false);
        }
        setStatus(next);
        setMessage(reason);
      },
      () => {
        channelRef.current?.postMessage({ storeId: client.storeId, path });
        if (recoveredDraft) {
          void clearDraftIfUnchanged(
            recoveredDraft.key,
            recoveredDraft.sequence,
          ).catch(() => {});
        }
      },
    );
  }, [client, ownerWindow, path, recoveredDraft, revision]);

  useEffect(() => {
    if (status === "saved" || status === "conflict" || status === "failed") {
      if (displayTimerRef.current !== null) {
        ownerWindow.clearTimeout(displayTimerRef.current);
        displayTimerRef.current = null;
      }
      setDisplayStatus(status);
      return;
    }
    if (displayStatus !== "saved") {
      setDisplayStatus(status);
      return;
    }
    if (displayTimerRef.current === null) {
      displayTimerRef.current = ownerWindow.setTimeout(() => {
        displayTimerRef.current = null;
        setDisplayStatus(statusRef.current);
      }, TRANSIENT_STATUS_DELAY_MS);
    }
  }, [displayStatus, ownerWindow, status]);

  useEffect(() => {
    return () => {
      if (displayTimerRef.current !== null) {
        ownerWindow.clearTimeout(displayTimerRef.current);
        displayTimerRef.current = null;
      }
    };
  }, [ownerWindow]);

  useEffect(() => {
    const ownerDocument = ownerWindow.document;
    const owner = ownerWindow as Window & typeof globalThis;
    const channel = owner.BroadcastChannel
      ? new owner.BroadcastChannel("excalidraw-workspace")
      : null;
    channelRef.current = channel;
    save.mount();
    const persist = () => {
      if (ownerDocument.hidden && save.dirty) {
        void save.persist();
        void save.save();
      }
    };
    const unload = (event: BeforeUnloadEvent) => {
      if (save.dirty) {
        void save.persist();
        if (!save.protected) {
          event.preventDefault();
          event.returnValue = "";
        }
      }
    };
    const keydown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        event.stopPropagation();
        void save.persist();
        void save.save();
      }
    };
    const checkRemote = () => onCheckRef.current(save);
    const receive = (event: MessageEvent) => {
      if (event.data?.storeId === client.storeId && event.data?.path === path) {
        checkRemote();
      }
    };
    guard.current = async () => {
      if (!save.dirty) {
        return true;
      }
      void save.save();
      await save.persist();
      return (
        !save.dirty ||
        (save.protected && ownerWindow.confirm(onUnloadText.current))
      );
    };
    ownerDocument.addEventListener("visibilitychange", persist);
    ownerWindow.addEventListener("beforeunload", unload);
    ownerWindow.addEventListener("keydown", keydown, true);
    ownerWindow.addEventListener("focus", checkRemote);
    channel?.addEventListener("message", receive);
    ownerWindow.addEventListener("online", checkRemote);
    return () => {
      guard.current = null;
      save.dispose();
      channelRef.current = null;
      channel?.close();
      ownerDocument.removeEventListener("visibilitychange", persist);
      ownerWindow.removeEventListener("beforeunload", unload);
      ownerWindow.removeEventListener("keydown", keydown, true);
      ownerWindow.removeEventListener("focus", checkRemote);
      ownerWindow.removeEventListener("online", checkRemote);
    };
  }, [client.storeId, guard, ownerWindow, path, save]);

  const restored = useRef(false);
  const observed = useRef<{
    signature: string;
    files: BinaryFileData[];
  } | null>(null);

  const handleLoadLatest = () => {
    if (ownerWindow.confirm(t("workspace.discardDraft"))) {
      void save
        .discard()
        .then(async () => {
          if (recoveredDraft) {
            await clearDraftIfUnchanged(
              recoveredDraft.key,
              recoveredDraft.sequence,
            );
          }
          onReload();
        })
        .catch(() => setDraftFailed(true));
    }
  };

  const hasError =
    status === "conflict" ||
    status === "failed" ||
    backupStatus?.state === "error";
  const indicatorState =
    displayStatus === "conflict" ||
    displayStatus === "failed" ||
    backupStatus?.state === "error"
      ? "error"
      : displayStatus === "pending"
      ? "pending"
      : displayStatus === "saving" || backupStatus?.state === "syncing"
      ? "saving"
      : "saved";
  const indicatorLabel =
    message ||
    (backupStatus?.state === "error"
      ? t("workspace.backupFailed")
      : backupStatus?.state === "syncing"
      ? t("workspace.backupSyncing")
      : t(`workspace.${status}`));

  const needsBanner =
    status === "conflict" || status === "failed" || draftFailed || !!message;

  const renderTopLeft = () => (
    <div className="workspace-canvas-chip">
      <button
        type="button"
        className={`workspace-canvas-files-btn${filesOpen ? " is-active" : ""}`}
        aria-label={t("workspace.toggleSidebar")}
        aria-expanded={filesOpen}
        title={
          filesShortcut
            ? `${t("workspace.toggleSidebar")} (${filesShortcut})`
            : t("workspace.toggleSidebar")
        }
        onClick={onToggleFiles ?? onOpenFiles}
      >
        {sidebarRightIcon}
      </button>
      <span className="workspace-canvas-divider" aria-hidden="true" />
      <button
        type="button"
        className="workspace-canvas-back"
        aria-label={workspaceName || t("workspace.backToWorkspace")}
        title={
          workspaceName
            ? `${t("workspace.backToWorkspace")}: ${workspaceName}`
            : t("workspace.backToWorkspace")
        }
        onClick={onBackToWorkspace}
      >
        {chevronLeftIcon}
        {workspaceName && (
          <>
            <span className="workspace-canvas-ws-dot" aria-hidden="true" />
            <span className="workspace-canvas-ws-name">{workspaceName}</span>
          </>
        )}
      </button>
      <span className="workspace-canvas-sep" aria-hidden="true">
        /
      </span>
      {onRename ? (
        <button
          type="button"
          className="workspace-canvas-title"
          title={t("workspace.rename")}
          onClick={onRename}
        >
          <span>{name}</span>
        </button>
      ) : (
        <span className="workspace-canvas-title is-static">{name}</span>
      )}
    </div>
  );

  const renderTopRight = () => {
    const icon =
      indicatorState === "saved" ? (
        checkIcon
      ) : indicatorState === "error" ? (
        warning
      ) : (
        <span className="workspace-status-dot" aria-hidden="true" />
      );

    return (
      <div
        className={`workspace-canvas-status-icon${hasError ? " is-error" : ""}`}
        data-state={indicatorState}
      >
        <WorkspaceActionsMenu label={indicatorLabel} trigger={icon}>
          <div className="workspace-status-popover-summary" role="status">
            <span className="workspace-save-state" data-status={status}>
              {status === "saved" ? (
                checkIcon
              ) : status === "conflict" || status === "failed" ? (
                warning
              ) : (
                <span className="workspace-status-dot" aria-hidden="true" />
              )}
              <span>{t(`workspace.${status}`)}</span>
            </span>
            {backupStatus?.enabled && (
              <div className="workspace-status-popover-backup">
                <WorkspaceBackupStatus status={backupStatus} />
              </div>
            )}
          </div>
          <div className="workspace-menu-divider" role="separator" />
          {(status === "pending" || status === "failed") && (
            <button onClick={() => void save.save(true)}>
              {checkIcon}
              <span>{t("workspace.saveNow")}</span>
            </button>
          )}
          {status === "conflict" && (
            <button onClick={handleLoadLatest}>
              {warning}
              <span>{t("workspace.loadLatest")}</span>
            </button>
          )}
          <button onClick={() => onCopy(save.scene)}>
            {copyIcon}
            <span>{t("workspace.saveCopy")}</span>
          </button>
          <button onClick={() => downloadScene(ownerWindow, save.scene, name)}>
            {downloadIcon}
            <span>{t("workspace.downloadDraft")}</span>
          </button>
        </WorkspaceActionsMenu>
      </div>
    );
  };

  return (
    <>
      {needsBanner && (
        <div
          className="workspace-alert-bar"
          role="alert"
          data-status={
            status === "conflict" || status === "failed" ? status : "warning"
          }
        >
          <div className="workspace-alert-text">
            {warning}
            <span>
              {draftFailed
                ? t("workspace.draftFailed")
                : message || t(`workspace.${status}`)}
            </span>
          </div>
          <div className="workspace-alert-actions">
            {status === "failed" && (
              <button
                className="workspace-btn-subtle"
                onClick={() => void save.save(true)}
              >
                {t("workspace.saveNow")}
              </button>
            )}
            {status === "conflict" && (
              <button
                className="workspace-btn-subtle"
                onClick={handleLoadLatest}
              >
                {t("workspace.loadLatest")}
              </button>
            )}
            <button
              className="workspace-btn-subtle"
              onClick={() => onCopy(save.scene)}
            >
              {copyIcon}
              {t("workspace.saveCopy")}
            </button>
            <button
              className="workspace-btn-subtle"
              onClick={() => downloadScene(ownerWindow, save.scene, name)}
            >
              {downloadIcon}
              {t("workspace.downloadDraft")}
            </button>
          </div>
        </div>
      )}
      <div className="workspace-canvas">
        <Excalidraw
          langCode={getPreferredLanguage()}
          theme={theme}
          onThemeChange={(next) =>
            onThemeChange(next === "dark" ? "dark" : "light")
          }
          initialData={editorInitialData}
          UIOptions={{
            canvasActions: { loadScene: false, saveToActiveFile: false },
          }}
          renderTopLeftUI={renderTopLeft}
          renderTopRightUI={renderTopRight}
          onSceneFileDrop={(file, scene) => onImport(file.name, scene)}
          onChange={(elements, appState, files) => {
            if (!appState.isLoading) {
              if (
                appState.objectsSnapModeEnabled !== lastObjectsSnapMode.current
              ) {
                lastObjectsSnapMode.current = appState.objectsSnapModeEnabled;
                if (!appState.gridModeEnabled) {
                  writeStorage(
                    ownerWindow,
                    OBJECT_SNAP_STORAGE_KEY,
                    String(appState.objectsSnapModeEnabled),
                  );
                }
              }
              if (
                appState.centerAlignmentDistance !==
                lastCenterAlignmentDistance.current
              ) {
                lastCenterAlignmentDistance.current =
                  appState.centerAlignmentDistance;
                writeStorage(
                  ownerWindow,
                  CENTER_ALIGNMENT_DISTANCE_STORAGE_KEY,
                  String(appState.centerAlignmentDistance),
                );
              }
            }
            const scene = getNonDeletedElements(elements);
            const imageFiles = scene
              .filter(isInitializedImageElement)
              .map((element) => files[element.fileId]);
            if (imageFiles.some((file) => !file)) {
              return;
            }
            // Avoid repeatedly serializing embedded image data on viewport updates.
            const signature = JSON.stringify([
              scene,
              cleanAppStateForExport(appState),
            ]);
            if (
              observed.current?.signature === signature &&
              imageFiles.every(
                (file, index) => observed.current?.files[index] === file,
              )
            ) {
              return;
            }
            observed.current = { signature, files: imageFiles };
            const snapshot = serializeAsJSON(scene, appState, files, "local");
            save.observe(snapshot);
            if (recoveredDraft && !restored.current) {
              restored.current = true;
              save.restore(snapshot);
            }
          }}
        >
          <MainMenu>
            <MainMenu.Item icon={WorkspaceIcon} onSelect={onBackToWorkspace}>
              {workspaceName || t("workspace.allWorkspaces")}
            </MainMenu.Item>
            <MainMenu.Item icon={sidebarRightIcon} onSelect={onOpenFiles}>
              {t("workspace.documents")}
            </MainMenu.Item>
            <MainMenu.Item icon={searchIcon} onSelect={onQuickOpen}>
              {t("workspace.quickOpen")}
            </MainMenu.Item>
            <MainMenu.Item icon={LinkIcon} onSelect={onCopyLink}>
              {t("workspace.copyLink")}
            </MainMenu.Item>
            {onOpenTrash && (
              <MainMenu.Item icon={TrashIcon} onSelect={onOpenTrash}>
                {t("workspace.trash")}
              </MainMenu.Item>
            )}
            <MainMenu.Separator />
            <MainMenu.DefaultItems.Export />
            <MainMenu.DefaultItems.SaveAsImage />
            <MainMenu.DefaultItems.Preferences.ToggleSnapMode />
            <MainMenu.DefaultItems.ToggleTheme allowSystemTheme={false} />
            <MainMenu.DefaultItems.Help />
          </MainMenu>
        </Excalidraw>
      </div>
    </>
  );
};
