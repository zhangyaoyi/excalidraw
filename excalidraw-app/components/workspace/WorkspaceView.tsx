import { getNonDeletedElements } from "@excalidraw/element";
import { loadFromBlob, serializeAsJSON } from "@excalidraw/excalidraw";
import { t } from "@excalidraw/excalidraw/i18n";
import {
  chevronRight,
  CloseIcon,
  downloadIcon,
  file,
  gridIcon,
  LinkIcon,
  LoadIcon,
  MoonIcon,
  pencilIcon,
  PlusIcon,
  searchIcon,
  sidebarRightIcon,
  SunIcon,
  TrashIcon,
  warning,
} from "@excalidraw/excalidraw/components/icons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { Theme } from "@excalidraw/element/types";
import type { ImportedDataState } from "@excalidraw/excalidraw/data/types";

import {
  documentPath,
  documentsPath,
  folderPath,
  foldersPath,
  WorkspaceClient,
  WorkspaceRequestError,
  workspacePath,
  workspaceHash,
} from "../../data/workspace/client";
import {
  clearDraftIfUnchanged,
  draftPrefix,
  readDrafts,
} from "../../data/workspace/drafts";

import { downloadScene, WorkspaceEditor } from "./WorkspaceEditor";
import { WorkspaceBackupStatus } from "./WorkspaceBackupStatus";
import {
  formatDocCount,
  formatFolderCount,
  formatRelativeTime,
  formatWorkspaceCount,
  WorkspaceActionsMenu,
  WorkspaceDialog,
  WorkspaceToast,
  WorkspaceTrashDialog,
} from "./WorkspaceControls";
import { WorkspaceIcon } from "./WorkspaceIcon";
import { WorkspacePalette } from "./WorkspacePalette";
import {
  buildWorkspaceAccentMap,
  getWorkspaceAccent,
  getWorkspaceInitial,
  workspaceAccentStyle,
  WorkspaceDocThumbnail,
} from "./WorkspacePreview";
import {
  DEFAULT_WORKSPACE_STYLE,
  getWorkspaceStylePreset,
  resolveWorkspaceStyleId,
  WORKSPACE_STYLE_KEY,
  WorkspaceStyleSwitcher,
} from "./WorkspaceStyles";

import type { DialogRequest } from "./WorkspaceControls";
import type { WorkspaceStyleId } from "./WorkspaceStyles";

import type {
  BackupStatus,
  DocumentData,
  TrashEntry,
  Workspace,
  WorkspaceDocument,
  WorkspaceFolder,
} from "../../data/workspace/client";
import type { WorkspaceSave } from "../../data/workspace/save";

const THEME_STORAGE_KEY = "excalidraw-theme";
const VIEW_MODE_KEY = "excalidraw-workspace-view";
const SORT_MODE_KEY = "excalidraw-workspace-sort";
const COLLAPSED_SHELVES_KEY = "excalidraw-workspace-collapsed";
const SHELF_GRID_LIMIT = 5;
const SHELF_LIST_LIMIT = 8;

type ViewMode = "grid" | "list";
type SortMode = "updated" | "name" | "oldest";

const ListViewIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
    <line x1="8" y1="6" x2="21" y2="6" strokeLinecap="round" />
    <line x1="8" y1="12" x2="21" y2="12" strokeLinecap="round" />
    <line x1="8" y1="18" x2="21" y2="18" strokeLinecap="round" />
    <circle cx="4" cy="6" r="1" fill="currentColor" stroke="none" />
    <circle cx="4" cy="12" r="1" fill="currentColor" stroke="none" />
    <circle cx="4" cy="18" r="1" fill="currentColor" stroke="none" />
  </svg>
);

const ArrowRightIcon = () => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <line x1="5" y1="12" x2="19" y2="12" />
    <polyline points="13 6 19 12 13 18" />
  </svg>
);

function sortDocuments(
  items: WorkspaceDocument[],
  mode: SortMode,
): WorkspaceDocument[] {
  return [...items].sort((a, b) => {
    if (mode === "name") {
      return a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
    }
    if (mode === "oldest") {
      return a.updatedAt.localeCompare(b.updatedAt) || a.id.localeCompare(b.id);
    }
    return b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id);
  });
}

type Props = {
  ownerWindow: Window;
  hash: string;
  checked: boolean;
  health?: { storeId: string; authRequired: boolean };
  token: string;
  setToken: (token: string) => void;
  navigate: (hash: string) => Promise<void>;
  refresh: () => Promise<void>;
  guard: React.MutableRefObject<(() => Promise<boolean>) | null>;
};

type LoadedDocument = {
  path: string;
  loadId: number;
  name: string;
  revision: string;
  initialData: ImportedDataState;
  recoveredDraft?: { key: string; sequence: number };
};

export const WorkspaceView = ({
  ownerWindow,
  hash,
  checked,
  health,
  token,
  setToken,
  navigate,
  refresh,
  guard,
}: Props) => {
  const owner = ownerWindow as Window & typeof globalThis;
  const match = /^#ws=([\da-f-]{36})(?:,([\da-f-]{36}))?$/.exec(hash);
  const ws = match?.[1];
  const doc = match?.[2];
  const path = ws && doc ? documentPath(ws, doc) : undefined;
  const lastStoreId = useMemo(() => {
    try {
      return ownerWindow.localStorage.getItem("excalidraw-workspace-store");
    } catch {
      return null;
    }
  }, [ownerWindow]);
  const storeId = health?.storeId ?? lastStoreId;
  const client = useMemo(
    () =>
      storeId ? new WorkspaceClient(ownerWindow, storeId, token) : undefined,
    [ownerWindow, storeId, token],
  );
  const [backup, setBackup] = useState<{
    client: WorkspaceClient;
    status: BackupStatus;
  }>();
  useEffect(() => {
    if (!client) {
      return;
    }
    const controller = new owner.AbortController();
    const document = owner.document;
    let polling = false;
    const poll = async () => {
      if (document.visibilityState !== "visible" || polling) {
        return;
      }
      polling = true;
      try {
        const status = await client.backupStatus(controller.signal);
        if (!controller.signal.aborted) {
          setBackup({ client, status });
        }
      } catch {
        // Keep the last reported state while the server is unavailable.
      } finally {
        polling = false;
      }
    };
    const refreshStatus = () => void poll();
    refreshStatus();
    const timer = owner.setInterval(refreshStatus, 30_000);
    document.addEventListener("visibilitychange", refreshStatus);
    return () => {
      owner.clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshStatus);
      controller.abort();
    };
  }, [client, owner]);
  const backupStatus = backup?.client === client ? backup?.status : undefined;

  const [theme, setThemeState] = useState<Theme>(() => {
    try {
      return ownerWindow.localStorage.getItem(THEME_STORAGE_KEY) === "dark"
        ? "dark"
        : "light";
    } catch {
      return "light";
    }
  });
  const setTheme = useCallback(
    (next: Theme) => {
      setThemeState(next);
      try {
        ownerWindow.localStorage.setItem(THEME_STORAGE_KEY, next);
      } catch {
        // Ignore storage errors in restricted browsing modes.
      }
    },
    [ownerWindow],
  );

  const [viewMode, setViewModeState] = useState<ViewMode>(() => {
    try {
      return ownerWindow.localStorage.getItem(VIEW_MODE_KEY) === "list"
        ? "list"
        : "grid";
    } catch {
      return "grid";
    }
  });
  const setViewMode = (next: ViewMode) => {
    setViewModeState(next);
    try {
      ownerWindow.localStorage.setItem(VIEW_MODE_KEY, next);
    } catch {
      // Ignore storage errors.
    }
  };

  const [sortMode, setSortModeState] = useState<SortMode>(() => {
    try {
      const saved = ownerWindow.localStorage.getItem(SORT_MODE_KEY);
      return saved === "name" || saved === "oldest" ? saved : "updated";
    } catch {
      return "updated";
    }
  });
  const setSortMode = (next: SortMode) => {
    setSortModeState(next);
    try {
      ownerWindow.localStorage.setItem(SORT_MODE_KEY, next);
    } catch {
      // Ignore storage errors.
    }
  };

  const [stylePreset, setStylePresetState] = useState<WorkspaceStyleId>(() => {
    try {
      const saved = ownerWindow.localStorage.getItem(WORKSPACE_STYLE_KEY);
      return resolveWorkspaceStyleId(saved);
    } catch {
      return DEFAULT_WORKSPACE_STYLE;
    }
  });

  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<number | null>(null);
  const showToast = useCallback(
    (message: string) => {
      setToast(message);
      if (toastTimer.current !== null) {
        ownerWindow.clearTimeout(toastTimer.current);
      }
      toastTimer.current = ownerWindow.setTimeout(() => {
        setToast(null);
        toastTimer.current = null;
      }, 2400);
    },
    [ownerWindow],
  );

  const setStylePreset = useCallback(
    (next: WorkspaceStyleId, announce = false) => {
      setStylePresetState(next);
      try {
        ownerWindow.localStorage.setItem(WORKSPACE_STYLE_KEY, next);
      } catch {
        // Ignore storage errors.
      }
      if (announce) {
        const preset = getWorkspaceStylePreset(next);
        showToast(t("workspace.styleUpdated", { name: t(preset.labelKey) }));
      }
    },
    [ownerWindow, showToast],
  );

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === THEME_STORAGE_KEY) {
        setThemeState(event.newValue === "dark" ? "dark" : "light");
      } else if (event.key === WORKSPACE_STYLE_KEY && event.newValue) {
        setStylePresetState(resolveWorkspaceStyleId(event.newValue));
      }
    };
    ownerWindow.addEventListener("storage", onStorage);
    return () => ownerWindow.removeEventListener("storage", onStorage);
  }, [ownerWindow]);

  useEffect(
    () => () => {
      if (toastTimer.current !== null) {
        ownerWindow.clearTimeout(toastTimer.current);
      }
    },
    [ownerWindow],
  );

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [dropShelfId, setDropShelfId] = useState<string | null>(null);
  const dragDepth = useRef(0);
  const [docsByWorkspace, setDocsByWorkspace] = useState<
    Record<string, WorkspaceDocument[]>
  >({});
  const [loadedWsDocs, setLoadedWsDocs] = useState<Set<string>>(
    () => new Set(),
  );
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(
    () => new Set(),
  );
  const [collapsedShelves, setCollapsedShelves] = useState<Set<string>>(() => {
    try {
      const saved = ownerWindow.localStorage.getItem(COLLAPSED_SHELVES_KEY);
      if (!saved) {
        return new Set();
      }
      const parsed = JSON.parse(saved);
      return Array.isArray(parsed)
        ? new Set(parsed.filter((item) => typeof item === "string"))
        : new Set();
    } catch {
      return new Set();
    }
  });
  const toggleShelfCollapsed = useCallback(
    (id: string) => {
      setCollapsedShelves((prev) => {
        const next = new Set(prev);
        if (next.has(id)) {
          next.delete(id);
        } else {
          next.add(id);
        }
        try {
          ownerWindow.localStorage.setItem(
            COLLAPSED_SHELVES_KEY,
            JSON.stringify(Array.from(next)),
          );
        } catch {
          // Ignore storage errors.
        }
        return next;
      });
    },
    [ownerWindow],
  );

  const isMac = useMemo(
    () => /Mac|iPhone|iPad/.test(ownerWindow.navigator.platform ?? ""),
    [ownerWindow],
  );
  const shortcutLabel = isMac ? "⌘K" : "Ctrl K";
  const drawerShortcutLabel = isMac ? "⌘\\" : "Ctrl \\";

  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [documents, setDocuments] = useState<WorkspaceDocument[]>([]);
  const [folders, setFolders] = useState<WorkspaceFolder[]>([]);
  const [folderId, setFolderId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<DialogRequest>();
  const fileInput = useRef<HTMLInputElement>(null);
  const importTargetWs = useRef<string | undefined>(undefined);
  const dialogResolver = useRef<DialogRequest["finish"] | null>(null);
  const [trash, setTrash] = useState<TrashEntry[] | null>(null);
  const [trashScopeWs, setTrashScopeWs] = useState<string | undefined>(
    undefined,
  );
  const [search, setSearch] = useState("");
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [editorDrawerOpen, setEditorDrawerOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [unauthorized, setUnauthorized] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [version, reload] = useState(0);
  const [listVersion, refreshLists] = useState(0);
  const [loaded, setLoaded] = useState<LoadedDocument>();
  const [remote, setRemote] = useState<DocumentData>();
  const [drafts, setDrafts] = useState<Awaited<ReturnType<typeof readDrafts>>>(
    [],
  );
  const [loading, setLoading] = useState(false);
  const loadId = useRef(0);
  const showError = (reason: unknown) => {
    if (reason instanceof WorkspaceRequestError && reason.status === 401) {
      setUnauthorized(true);
    }
    setError(
      reason instanceof Error ? reason.message : t("workspace.unavailable"),
    );
  };

  const bumpLists = () => refreshLists((value) => value + 1);
  const bumpLoad = () => reload((value) => value + 1);

  useEffect(() => {
    setDocsByWorkspace({});
    setLoadedWsDocs(new Set());
  }, [storeId]);

  useEffect(() => {
    if (!client || (health?.authRequired && !token)) {
      return;
    }
    const controller = new owner.AbortController();
    async function update() {
      const [spaces, docs, directories] = await Promise.all([
        client!.request<{ workspaces: Workspace[] }>(
          "/workspaces",
          "GET",
          undefined,
          controller.signal,
        ),
        ws
          ? client!.request<{ docs: WorkspaceDocument[] }>(
              documentsPath(ws),
              "GET",
              undefined,
              controller.signal,
            )
          : null,
        ws
          ? client!.request<{ folders: WorkspaceFolder[] }>(
              foldersPath(ws),
              "GET",
              undefined,
              controller.signal,
            )
          : null,
      ]);
      if (!controller.signal.aborted) {
        setWorkspaces(spaces.workspaces);
        const wsDocs = docs?.docs ?? [];
        setDocuments(wsDocs);
        setFolders(directories?.folders ?? []);
        if (ws && docs) {
          const sorted = sortDocuments(wsDocs, "updated");
          setDocsByWorkspace((prev) => ({ ...prev, [ws]: sorted }));
          setLoadedWsDocs((prev) => {
            if (prev.has(ws)) {
              return prev;
            }
            const next = new Set(prev);
            next.add(ws);
            return next;
          });
        }
        setUnauthorized(false);
      }
    }
    update().catch((reason) => {
      if (!controller.signal.aborted) {
        showError(reason);
      }
    });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, health?.authRequired, listVersion, token, ws]);

  // Preload document lists across workspaces so All Workspaces shelves & Cmd+K search are instant
  useEffect(() => {
    if (!client || (health?.authRequired && !token)) {
      return;
    }
    if (doc && !paletteOpen) {
      return;
    }
    if (workspaces.length === 0) {
      setDocsByWorkspace({});
      setLoadedWsDocs(new Set());
      return;
    }
    const controller = new owner.AbortController();
    const subset = workspaces.slice(0, 24);
    void Promise.all(
      subset.map((space) =>
        client
          .request<{ docs: WorkspaceDocument[] }>(
            documentsPath(space.id),
            "GET",
            undefined,
            controller.signal,
          )
          .then((res) => ({
            wsId: space.id,
            ok: true,
            docs: sortDocuments(res.docs, "updated"),
          }))
          .catch(() => ({
            wsId: space.id,
            ok: false,
            docs: [] as WorkspaceDocument[],
          })),
      ),
    ).then((results) => {
      if (controller.signal.aborted) {
        return;
      }
      setDocsByWorkspace((prev) => {
        const next = { ...prev };
        for (const result of results) {
          if (result.ok) {
            next[result.wsId] = result.docs;
          }
        }
        return next;
      });
      setLoadedWsDocs((prev) => {
        const next = new Set(prev);
        for (const result of results) {
          if (result.ok) {
            next.add(result.wsId);
          }
        }
        return next;
      });
    });
    return () => controller.abort();
  }, [
    client,
    doc,
    health?.authRequired,
    listVersion,
    owner.AbortController,
    paletteOpen,
    token,
    workspaces,
  ]);

  useEffect(() => {
    if (!client || !path) {
      setLoaded(undefined);
      setDrafts([]);
      setRemote(undefined);
      return;
    }
    const controller = new owner.AbortController();
    setLoading(true);
    setLoaded(undefined);
    setDrafts([]);
    setRemote(undefined);
    setError("");
    const generation = ++loadId.current;
    const recoverable = readDrafts(path).catch(() => []);
    const prefix = draftPrefix(client.storeId, path);
    const latest =
      health?.authRequired && !token
        ? Promise.resolve(undefined)
        : client
            .request<DocumentData>(path, "GET", undefined, controller.signal)
            .catch((reason) => {
              if (!controller.signal.aborted) {
                showError(reason);
              }
              return undefined;
            });
    void Promise.all([recoverable, latest])
      .then(async ([local, data]) => {
        if (controller.signal.aborted) {
          return;
        }
        const pending = local.filter(
          (draft) =>
            !data ||
            !draft.key.startsWith(prefix) ||
            JSON.stringify(JSON.parse(draft.scene)) !==
              JSON.stringify(data.scene),
        );
        setDrafts(pending);
        setRemote(data);
        if (data) {
          setFolderId(data.doc.folderId);
        }
        if (data && !pending.length) {
          const initialData = await loadFromBlob(
            new owner.Blob([JSON.stringify(data.scene)]),
            null,
            null,
          );
          if (!controller.signal.aborted) {
            setLoaded({
              path,
              loadId: generation,
              initialData,
              name: data.doc.name,
              revision: data.revision,
            });
          }
        }
      })
      .catch((reason) => {
        if (!controller.signal.aborted) {
          showError(reason);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, health?.authRequired, path, token, version]);

  useEffect(() => {
    setSearch("");
    setTrash(null);
    setTrashScopeWs(undefined);
    setDocuments([]);
    setFolders([]);
    setFolderId(null);
    setCollapsedFolders(new Set());
    setDragActive(false);
    setDropShelfId(null);
    setMobileNavOpen(false);
    dragDepth.current = 0;
  }, [ws]);

  useEffect(() => {
    setEditorDrawerOpen(false);
    setMobileNavOpen(false);
  }, [doc]);

  useEffect(
    () => () => {
      dialogResolver.current?.(null);
      dialogResolver.current = null;
    },
    [],
  );

  const run = async (action: () => Promise<void>) => {
    if (busy) {
      return;
    }
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (reason) {
      showError(reason);
    } finally {
      setBusy(false);
    }
  };

  const ask = (request: Omit<DialogRequest, "finish">) =>
    new Promise<string | null>((resolve) => {
      dialogResolver.current?.(null);
      dialogResolver.current = resolve;
      setDialog({
        ...request,
        finish: (result) => {
          dialogResolver.current = null;
          setDialog(undefined);
          resolve(result);
        },
      });
    });
  const promptName = (title: string, initial = "") =>
    ask({ title, initial, confirmLabel: t("workspace.saveName") });
  const confirm = async (title: string, confirmLabel: string) =>
    (await ask({ title, confirmLabel, confirmOnly: true })) !== null;

  const createIn = async (
    targetWs: string,
    name: string,
    scene?: unknown,
    targetFolderId: string | null = targetWs === ws ? folderId : null,
  ) => {
    if (!client) {
      return;
    }
    const { doc: created } = await client.request<{ doc: WorkspaceDocument }>(
      documentsPath(targetWs),
      "POST",
      { name, scene, folderId: targetFolderId },
    );
    bumpLists();
    await navigate(workspaceHash(targetWs, created.id));
  };

  const create = async (name: string, scene?: unknown) => {
    if (!ws) {
      return;
    }
    await createIn(ws, name, scene, folderId);
  };

  const importScene = async (
    fileName: string,
    scene: ImportedDataState,
    targetWs = ws,
  ) => {
    if (!targetWs) {
      return;
    }
    const name = await promptName(
      t("workspace.importScene"),
      fileName.replace(/\.[^.]+$/, ""),
    );
    if (name) {
      await run(() =>
        createIn(
          targetWs,
          name,
          JSON.parse(
            serializeAsJSON(
              getNonDeletedElements(scene.elements ?? []),
              scene.appState ?? {},
              scene.files ?? {},
              "local",
            ),
          ),
          targetWs === ws ? folderId : null,
        ),
      );
    }
  };

  const importFile = (imported: File, targetWs = ws) => {
    if (!targetWs) {
      return;
    }
    void loadFromBlob(imported, null, null)
      .then((scene) => importScene(imported.name, scene, targetWs))
      .catch(showError);
  };

  const triggerFileImport = (targetWs = ws) => {
    if (!targetWs) {
      return;
    }
    importTargetWs.current = targetWs;
    fileInput.current?.click();
  };

  const showTrash = async (scopeWs = ws) => {
    if (!client) {
      return;
    }
    const { entries } = await client.request<{ entries: TrashEntry[] }>(
      scopeWs ? `${workspacePath(scopeWs)}/trash` : "/trash",
    );
    setTrashScopeWs(scopeWs);
    setTrash(entries);
  };

  const openRecovered = (draft: typeof drafts[number]) =>
    run(async () => {
      if (!path) {
        return;
      }
      const initialData = await loadFromBlob(
        new owner.Blob([draft.scene]),
        null,
        null,
      );
      setLoaded({
        path,
        loadId: ++loadId.current,
        initialData,
        name: remote?.doc.name ?? t("workspace.recovered"),
        revision: draft.baseRevision,
        recoveredDraft: { key: draft.key, sequence: draft.sequence },
      });
    });

  const activeWorkspace = workspaces.find((item) => item.id === ws);
  const activeDoc = documents.find((item) => item.id === doc);
  const canManage =
    !!health && (!health.authRequired || (!!token && !unauthorized));
  const docTitle = activeDoc?.name ?? loaded?.name ?? "";

  const folderById = useMemo(
    () => new Map(folders.map((folder) => [folder.id, folder])),
    [folders],
  );
  const ancestry = useCallback(
    (id: string | null) => {
      const parents: WorkspaceFolder[] = [];
      const visited = new Set<string>();
      while (id && !visited.has(id)) {
        visited.add(id);
        const folder = folderById.get(id);
        if (!folder) {
          break;
        }
        parents.unshift(folder);
        id = folder.parentId;
      }
      return parents;
    },
    [folderById],
  );
  const folderPathLabel = useCallback(
    (id: string | null) =>
      ancestry(id)
        .map((ancestor) => ancestor.name)
        .join(" / "),
    [ancestry],
  );

  const breadcrumbs = ancestry(folderId);
  const children = folders
    .filter((folder) => folder.parentId === folderId)
    .sort((a, b) => a.name.localeCompare(b.name));
  const normalizedSearch = search.trim().toLocaleLowerCase();
  const visibleDocs = sortDocuments(
    documents.filter((item) =>
      normalizedSearch
        ? item.name.toLocaleLowerCase().includes(normalizedSearch)
        : (item.folderId ?? null) === folderId,
    ),
    sortMode,
  );

  const openFolder = (id: string | null) => {
    setFolderId(id);
    setTrash(null);
    setSearch("");
    setMobileNavOpen(false);
  };
  const openDocument = async (id: string, targetWs = ws) => {
    if (!targetWs) {
      return;
    }
    setEditorDrawerOpen(false);
    setMobileNavOpen(false);
    await navigate(workspaceHash(targetWs, id));
  };
  const newWorkspace = async () => {
    const name = await promptName(t("workspace.newWorkspace"));
    if (client && name) {
      await run(async () => {
        const created = await client.request<Workspace>("/workspaces", "POST", {
          name,
        });
        bumpLists();
        setMobileNavOpen(false);
        await navigate(workspaceHash(created.id));
      });
    }
  };
  const newDocumentIn = async (
    targetWs = ws,
    targetFolderId: string | null = targetWs === ws ? folderId : null,
  ) => {
    if (!client || !targetWs || busy) {
      return;
    }
    await run(() =>
      createIn(targetWs, t("workspace.untitled"), undefined, targetFolderId),
    );
  };
  const newDocument = () => newDocumentIn(ws, folderId);
  const newDocumentRef = useRef(newDocument);
  newDocumentRef.current = newDocument;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const mod = event.metaKey || event.ctrlKey;
      if (mod && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen((prev) => !prev);
      } else if (mod && event.key === "\\" && ws && doc) {
        event.preventDefault();
        setEditorDrawerOpen((prev) => !prev);
      } else if (
        !mod &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === "n" &&
        ws &&
        !doc &&
        canManage &&
        !paletteOpen &&
        !dialog &&
        !trash
      ) {
        const target = event.target as HTMLElement | null;
        const tag = target?.tagName;
        if (
          tag === "INPUT" ||
          tag === "TEXTAREA" ||
          tag === "SELECT" ||
          target?.isContentEditable
        ) {
          return;
        }
        event.preventDefault();
        void newDocumentRef.current();
      }
    };
    ownerWindow.addEventListener("keydown", onKeyDown, true);
    return () => ownerWindow.removeEventListener("keydown", onKeyDown, true);
  }, [canManage, dialog, doc, ownerWindow, paletteOpen, trash, ws]);

  const newFolder = async () => {
    const name = await promptName(t("workspace.newFolder"));
    if (client && ws && name) {
      await run(async () => {
        const folder = await client.request<WorkspaceFolder>(
          foldersPath(ws),
          "POST",
          { name, parentId: folderId },
        );
        bumpLists();
        openFolder(folder.id);
      });
    }
  };
  const rename = async (
    item: { name: string; metaRevision: string },
    target: string,
  ) => {
    const name = await promptName(t("workspace.rename"), item.name);
    if (client && name && name !== item.name) {
      await run(async () => {
        try {
          await client.request(target, "PATCH", {
            name,
            metaRevision: item.metaRevision,
          });
        } catch (reason) {
          if (
            reason instanceof WorkspaceRequestError &&
            reason.code === "metadata-conflict"
          ) {
            bumpLists();
          }
          throw reason;
        }
        bumpLists();
        showToast(t("workspace.renamed", { name }));
      });
    }
  };
  const move = async (
    item: WorkspaceFolder | WorkspaceDocument,
    isFolder: boolean,
  ) => {
    if (!client || !ws) {
      return;
    }
    const currentFolder = "parentId" in item ? item.parentId : item.folderId;
    const choices = [
      { value: "", name: t("workspace.allDocuments") },
      ...folders
        .filter(
          (folder) =>
            !isFolder ||
            !ancestry(folder.id).some((ancestor) => ancestor.id === item.id),
        )
        .map((folder) => ({
          value: folder.id,
          name: folderPathLabel(folder.id),
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    ];
    const destination = await ask({
      title: t("workspace.move"),
      initial: currentFolder ?? "",
      choices,
    });
    if (
      destination !== null &&
      (destination || null) !== (currentFolder ?? null)
    ) {
      await run(async () => {
        await client.request(
          isFolder ? folderPath(ws, item.id) : documentPath(ws, item.id),
          "PATCH",
          {
            metaRevision: item.metaRevision,
            [isFolder ? "parentId" : "folderId"]: destination || null,
          },
        );
        bumpLists();
      });
    }
  };
  const removeWorkspace = async (item: Workspace) => {
    if (!client) {
      return;
    }
    if (
      await confirm(
        t("workspace.confirmTrash", { name: item.name }),
        t("workspace.moveToTrash"),
      )
    ) {
      await run(async () => {
        await client.request(workspacePath(item.id), "DELETE", {
          metaRevision: item.metaRevision,
        });
        bumpLists();
        if (item.id === ws) {
          await navigate(workspaceHash());
        }
      });
    }
  };
  const removeDocument = async (item: WorkspaceDocument, targetWs = ws) => {
    if (!client || !targetWs) {
      return;
    }
    if (
      targetWs === ws &&
      item.id === doc &&
      (await guard.current?.()) === false
    ) {
      return;
    }
    await run(async () => {
      const target = documentPath(targetWs, item.id);
      const current = await client.request<DocumentData>(target);
      if (
        await confirm(
          t("workspace.confirmTrash", { name: current.doc.name }),
          t("workspace.moveToTrash"),
        )
      ) {
        await client.request(target, "DELETE", {
          metaRevision: current.doc.metaRevision,
          baseRevision: current.revision,
        });
        bumpLists();
        if (targetWs === ws && item.id === doc) {
          guard.current = null;
          await navigate(workspaceHash(targetWs));
        }
      }
    });
  };
  const removeFolder = async (item: WorkspaceFolder) => {
    if (
      client &&
      ws &&
      (await confirm(
        t("workspace.confirmRemoveFolder", { name: item.name }),
        t("workspace.removeFolder"),
      ))
    ) {
      await run(async () => {
        await client.request(folderPath(ws, item.id), "DELETE", {
          metaRevision: item.metaRevision,
        });
        if (folderId === item.id) {
          setFolderId(item.parentId);
        }
        bumpLists();
      });
    }
  };
  const copyLink = () => {
    const url = ownerWindow.location.href;
    const onSuccess = () => {
      showToast(t("workspace.linkCopied"));
    };
    if (!ownerWindow.navigator.clipboard) {
      void ask({ title: t("workspace.copyLink"), initial: url });
      return;
    }
    void ownerWindow.navigator.clipboard
      .writeText(url)
      .then(onSuccess)
      .catch(() => {
        void ask({ title: t("workspace.copyLink"), initial: url });
      });
  };

  const isFolderEmpty = (id: string) =>
    !folders.some((item) => item.parentId === id) &&
    !documents.some((item) => item.folderId === id);

  const countFolderItems = (id: string) =>
    folders.filter((item) => item.parentId === id).length +
    documents.filter((item) => item.folderId === id).length;

  const toggleFolderCollapse = (id: string) => {
    setCollapsedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const renderFolderTree = (
    parentId: string | null,
    depth = 0,
  ): React.ReactNode => {
    const branch = folders
      .filter((folder) => (folder.parentId ?? null) === parentId)
      .sort((a, b) => a.name.localeCompare(b.name));
    if (!branch.length) {
      return null;
    }
    return branch.map((folder) => {
      const hasChildren = folders.some(
        (candidate) => candidate.parentId === folder.id,
      );
      const isCollapsed = collapsedFolders.has(folder.id);
      const isActive = folderId === folder.id;
      const itemCount = countFolderItems(folder.id);
      return (
        <li key={folder.id} className="workspace-tree-node">
          <div
            className="workspace-tree-row"
            data-active={isActive}
            style={{ "--tree-depth": depth } as React.CSSProperties}
          >
            {hasChildren ? (
              <button
                type="button"
                className={`workspace-tree-toggle${
                  isCollapsed ? "" : " is-open"
                }`}
                aria-label={t(
                  isCollapsed
                    ? "workspace.expandFolder"
                    : "workspace.collapseFolder",
                )}
                aria-expanded={!isCollapsed}
                onClick={() => toggleFolderCollapse(folder.id)}
              >
                {chevronRight}
              </button>
            ) : (
              <span className="workspace-tree-spacer" aria-hidden="true" />
            )}
            <button
              type="button"
              className="workspace-tree-link"
              title={folder.name}
              aria-current={isActive ? "page" : undefined}
              onClick={() => openFolder(folder.id)}
            >
              <span className="workspace-folder-icon" aria-hidden="true" />
              <span className="workspace-tree-label">{folder.name}</span>
              {itemCount > 0 && (
                <span className="workspace-tree-count workspace-tabular">
                  {itemCount}
                </span>
              )}
            </button>
            {canManage && ws && (
              <WorkspaceActionsMenu
                label={t("workspace.itemActions", { name: folder.name })}
              >
                <button
                  disabled={busy}
                  onClick={() => void rename(folder, folderPath(ws, folder.id))}
                >
                  {pencilIcon}
                  <span>{t("workspace.rename")}</span>
                </button>
                <button disabled={busy} onClick={() => void move(folder, true)}>
                  <span className="workspace-folder-icon" aria-hidden="true" />
                  <span>{t("workspace.move")}</span>
                </button>
                <button
                  className="workspace-danger"
                  disabled={busy || !isFolderEmpty(folder.id)}
                  onClick={() => void removeFolder(folder)}
                >
                  {TrashIcon}
                  <span>{t("workspace.removeFolder")}</span>
                </button>
              </WorkspaceActionsMenu>
            )}
          </div>
          {hasChildren && !isCollapsed && (
            <ul className="workspace-tree-children">
              {renderFolderTree(folder.id, depth + 1)}
            </ul>
          )}
        </li>
      );
    });
  };

  const isEditing = !!(loaded && loaded.path === path && ws && doc && client);
  const currentFolderName = breadcrumbs.length
    ? breadcrumbs[breadcrumbs.length - 1].name
    : activeWorkspace?.name ?? t("workspace.documents");
  const totalDocs = workspaces.reduce((sum, item) => sum + item.docCount, 0);
  const accentMap = useMemo(
    () => buildWorkspaceAccentMap(workspaces),
    [workspaces],
  );
  const getAccent = useCallback(
    (id: string) => accentMap.get(id) ?? getWorkspaceAccent(id),
    [accentMap],
  );
  const activeAccent = ws ? getAccent(ws) : undefined;

  const filteredShelves = useMemo(() => {
    return workspaces
      .map((space) => {
        const rawDocs = docsByWorkspace[space.id] ?? [];
        const orderedDocs = sortDocuments(rawDocs, sortMode);
        const spaceNameMatches = normalizedSearch
          ? space.name.toLocaleLowerCase().includes(normalizedSearch)
          : true;
        const matchingDocs = normalizedSearch
          ? orderedDocs.filter((item) =>
              item.name.toLocaleLowerCase().includes(normalizedSearch),
            )
          : orderedDocs;
        const visible = !normalizedSearch
          ? true
          : spaceNameMatches || matchingDocs.length > 0;
        const displayDocs =
          normalizedSearch && matchingDocs.length > 0
            ? matchingDocs
            : orderedDocs;
        const latestUpdatedAt = rawDocs.reduce<string | undefined>(
          (latest, item) =>
            !latest || Date.parse(item.updatedAt) > Date.parse(latest)
              ? item.updatedAt
              : latest,
          undefined,
        );
        return {
          space,
          visible,
          allDocs: displayDocs,
          latestUpdatedAt,
          isLoaded: loadedWsDocs.has(space.id),
        };
      })
      .filter((entry) => entry.visible);
  }, [docsByWorkspace, loadedWsDocs, normalizedSearch, sortMode, workspaces]);

  const showBrowserSidebar = !doc;
  const showEditorSidebar = !!(ws && doc && editorDrawerOpen);
  const trashWorkspaceName = trashScopeWs
    ? workspaces.find((item) => item.id === trashScopeWs)?.name
    : undefined;

  const renderDocActions = (
    item: WorkspaceDocument,
    targetWs: string,
    allowMove: boolean,
  ) => {
    if (!canManage) {
      return null;
    }
    return (
      <WorkspaceActionsMenu
        className="workspace-doc-inline-menu"
        label={t("workspace.itemActions", { name: item.name })}
      >
        <button
          disabled={busy}
          onClick={() => void rename(item, documentPath(targetWs, item.id))}
        >
          {pencilIcon}
          <span>{t("workspace.rename")}</span>
        </button>
        {allowMove && (
          <button disabled={busy} onClick={() => void move(item, false)}>
            <span className="workspace-folder-icon" aria-hidden="true" />
            <span>{t("workspace.move")}</span>
          </button>
        )}
        <button
          className="workspace-danger"
          disabled={busy}
          onClick={() => void removeDocument(item, targetWs)}
        >
          {TrashIcon}
          <span>{t("workspace.moveToTrash")}</span>
        </button>
      </WorkspaceActionsMenu>
    );
  };

  return (
    <div
      className="workspace-view"
      data-theme={theme}
      data-ws-style={stylePreset}
      style={
        activeAccent ? workspaceAccentStyle(activeAccent, theme) : undefined
      }
    >
      {dialog && <WorkspaceDialog request={dialog} />}
      {trash && (
        <WorkspaceTrashDialog
          title={
            trashScopeWs ? t("workspace.trash") : t("workspace.workspaceTrash")
          }
          scopeLabel={trashWorkspaceName}
          entries={trash}
          busy={busy}
          onClose={() => {
            setTrash(null);
            setTrashScopeWs(undefined);
          }}
          onRestore={(entry) =>
            void run(async () => {
              const target = trashScopeWs
                ? `${workspacePath(trashScopeWs)}/trash/${
                    entry.trashId
                  }/restore`
                : `/trash/${entry.trashId}/restore`;
              await client?.request(target, "POST", {});
              await showTrash(trashScopeWs);
              bumpLists();
            })
          }
        />
      )}
      {toast && <WorkspaceToast message={toast} />}
      <WorkspacePalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        theme={theme}
        onToggleTheme={() => setTheme(theme === "dark" ? "light" : "dark")}
        stylePreset={stylePreset}
        onSelectStyle={(next) => setStylePreset(next, true)}
        workspaces={workspaces}
        accentMap={accentMap}
        activeWs={ws}
        documents={documents}
        docsByWorkspace={docsByWorkspace}
        folders={folders}
        folderPathLabel={folderPathLabel}
        canManage={canManage}
        onOpenWorkspace={(id) => void navigate(workspaceHash(id))}
        onOpenDocument={(id) => void openDocument(id)}
        onOpenWorkspaceDocument={(targetWs, docId) =>
          void openDocument(docId, targetWs)
        }
        onOpenFolder={(id) => {
          openFolder(id);
          if (ws && doc) {
            void navigate(workspaceHash(ws));
          }
        }}
        onGoHome={() => void navigate(workspaceHash())}
        onNewWorkspace={() => void newWorkspace()}
        onNewDocument={ws ? () => void newDocument() : undefined}
        onNewFolder={ws ? () => void newFolder() : undefined}
        onImportScene={ws ? () => triggerFileImport(ws) : undefined}
        onOpenTrash={() => void run(() => showTrash(ws))}
      />
      {!checked && (
        <div className="workspace-loading-bar" role="status">
          <span className="workspace-spinner" aria-hidden="true" />
          <span>{t("workspace.loading")}</span>
        </div>
      )}
      {checked && !health && (
        <div role="status" className="workspace-notice">
          <span className="workspace-notice-text">
            {warning}
            <span>{t("workspace.unavailable")}</span>
          </span>
          <button
            className="workspace-btn-subtle"
            onClick={() =>
              void (async () => {
                if ((await guard.current?.()) !== false) {
                  await refresh();
                }
              })()
            }
          >
            {t("workspace.retry")}
          </button>
        </div>
      )}
      {health?.authRequired && (!token || unauthorized) && (
        <form
          className="workspace-notice workspace-auth-form"
          onSubmit={async (event) => {
            event.preventDefault();
            if ((await guard.current?.()) === false) {
              return;
            }
            setUnauthorized(false);
            setToken(password);
            setPassword("");
            setError("");
            bumpLists();
            bumpLoad();
          }}
        >
          <label>
            {t("workspace.accessToken")}
            <input
              type="password"
              required
              autoComplete="off"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </label>
          <button className="workspace-primary" type="submit">
            {t("workspace.connect")}
          </button>
        </form>
      )}
      {error && (
        <div className="workspace-notice is-error" role="alert">
          <span className="workspace-notice-text">
            {warning}
            <span>{error}</span>
          </span>
          <button
            className="workspace-btn-subtle"
            onClick={() => {
              setError("");
              bumpLists();
              if (!loaded) {
                bumpLoad();
              }
            }}
          >
            {t("workspace.retry")}
          </button>
        </div>
      )}
      <div className="workspace-body">
        {canManage && (
          <input
            ref={fileInput}
            hidden
            type="file"
            accept=".excalidraw,.json,.png,.svg"
            onChange={(event) => {
              const imported = event.target.files?.[0];
              const targetWs = importTargetWs.current ?? ws;
              importTargetWs.current = undefined;
              event.target.value = "";
              if (imported && targetWs) {
                importFile(imported, targetWs);
              }
            }}
          />
        )}

        {(showEditorSidebar || (showBrowserSidebar && mobileNavOpen)) && (
          <div
            className={`workspace-drawer-backdrop${
              showBrowserSidebar ? " is-mobile-only" : ""
            }`}
            aria-hidden="true"
            onClick={() => {
              setEditorDrawerOpen(false);
              setMobileNavOpen(false);
            }}
          />
        )}

        {(showBrowserSidebar || showEditorSidebar) && (
          <aside
            className={`workspace-sidebar${doc ? " is-drawer" : " is-rail"}${
              mobileNavOpen ? " is-mobile-open" : ""
            }`}
            aria-label={t("workspace.title")}
          >
            <div className="workspace-sidebar-header">
              <button
                type="button"
                className="workspace-brand-btn"
                onClick={() => {
                  setMobileNavOpen(false);
                  setEditorDrawerOpen(false);
                  void navigate(workspaceHash());
                }}
              >
                <span className="workspace-brand-mark" aria-hidden="true">
                  {WorkspaceIcon}
                </span>
                <span className="workspace-brand-title">
                  {t("workspace.title")}
                </span>
              </button>
              <button
                type="button"
                className={`workspace-icon-button workspace-sidebar-close${
                  doc ? "" : " is-mobile-only"
                }`}
                aria-label={t("buttons.close")}
                title={t("buttons.close")}
                onClick={() => {
                  setEditorDrawerOpen(false);
                  setMobileNavOpen(false);
                }}
              >
                {CloseIcon}
              </button>
            </div>

            {health && (
              <div className="workspace-sidebar-quick">
                <button
                  type="button"
                  className="workspace-quick-trigger"
                  onClick={() => setPaletteOpen(true)}
                >
                  {searchIcon}
                  <span>{t("workspace.quickOpen")}</span>
                  <kbd>{shortcutLabel}</kbd>
                </button>
              </div>
            )}

            <div className="workspace-sidebar-scroll">
              <div className="workspace-sidebar-section">
                <button
                  type="button"
                  className={`workspace-nav-item is-overview${
                    !ws && !doc ? " is-active" : ""
                  }`}
                  aria-current={!ws && !doc ? "page" : undefined}
                  onClick={() => {
                    setMobileNavOpen(false);
                    setEditorDrawerOpen(false);
                    void navigate(workspaceHash());
                  }}
                >
                  <span className="workspace-overview-icon" aria-hidden="true">
                    {gridIcon}
                  </span>
                  <span className="workspace-nav-label">
                    {t("workspace.allWorkspaces")}
                  </span>
                  <span className="workspace-nav-count workspace-tabular">
                    {totalDocs}
                  </span>
                </button>
              </div>

              <div className="workspace-sidebar-section">
                <div className="workspace-sidebar-heading">
                  <span className="workspace-sidebar-heading-label">
                    {t("workspace.title")}
                    {workspaces.length > 0 && (
                      <span className="workspace-heading-count workspace-tabular">
                        {workspaces.length}
                      </span>
                    )}
                  </span>
                  {canManage && (
                    <button
                      type="button"
                      className="workspace-icon-button is-xs"
                      aria-label={t("workspace.newWorkspace")}
                      title={t("workspace.newWorkspace")}
                      disabled={busy}
                      onClick={() => void newWorkspace()}
                    >
                      {PlusIcon}
                    </button>
                  )}
                </div>

                {workspaces.length > 0 ? (
                  <ul className="workspace-nav-list">
                    {workspaces.map((space) => {
                      const isCurrent = space.id === ws;
                      const accent = getAccent(space.id);
                      return (
                        <li
                          key={space.id}
                          className="workspace-nav-group"
                          data-active={isCurrent}
                          style={workspaceAccentStyle(accent, theme)}
                        >
                          <div
                            className="workspace-nav-row"
                            data-active={isCurrent}
                          >
                            <button
                              type="button"
                              className={`workspace-nav-item${
                                isCurrent ? " is-active" : ""
                              }`}
                              title={space.name}
                              aria-current={
                                isCurrent && !doc ? "page" : undefined
                              }
                              onClick={() => {
                                setMobileNavOpen(false);
                                setEditorDrawerOpen(false);
                                if (isCurrent && !doc && folderId !== null) {
                                  openFolder(null);
                                } else {
                                  void navigate(workspaceHash(space.id));
                                }
                              }}
                            >
                              <span
                                className="workspace-monogram"
                                aria-hidden="true"
                              >
                                {getWorkspaceInitial(space.name)}
                              </span>
                              <span className="workspace-nav-label">
                                {space.name}
                              </span>
                              <span className="workspace-nav-count workspace-tabular">
                                {space.docCount}
                              </span>
                            </button>
                            {canManage && (
                              <WorkspaceActionsMenu
                                className="workspace-nav-menu"
                                label={t("workspace.itemActions", {
                                  name: space.name,
                                })}
                              >
                                <button
                                  disabled={busy}
                                  onClick={() =>
                                    void newDocumentIn(space.id, null)
                                  }
                                >
                                  {PlusIcon}
                                  <span>{t("workspace.newDocument")}</span>
                                </button>
                                <button
                                  disabled={busy}
                                  onClick={() =>
                                    void triggerFileImport(space.id)
                                  }
                                >
                                  {LoadIcon}
                                  <span>{t("workspace.importScene")}</span>
                                </button>
                                <button
                                  disabled={busy}
                                  onClick={() =>
                                    void rename(space, workspacePath(space.id))
                                  }
                                >
                                  {pencilIcon}
                                  <span>{t("workspace.rename")}</span>
                                </button>
                                <div
                                  className="workspace-menu-divider"
                                  role="separator"
                                />
                                <button
                                  className="workspace-danger"
                                  disabled={busy || space.docCount > 0}
                                  onClick={() => void removeWorkspace(space)}
                                >
                                  {TrashIcon}
                                  <span>{t("workspace.moveToTrash")}</span>
                                </button>
                              </WorkspaceActionsMenu>
                            )}
                          </div>

                          {isCurrent &&
                            !doc &&
                            (folders.length > 0 || folderId !== null) && (
                              <ul className="workspace-inline-tree">
                                <li className="workspace-tree-node">
                                  <div
                                    className="workspace-tree-row"
                                    data-active={
                                      folderId === null && !normalizedSearch
                                    }
                                  >
                                    <span
                                      className="workspace-tree-spacer"
                                      aria-hidden="true"
                                    />
                                    <button
                                      type="button"
                                      className="workspace-tree-link"
                                      aria-current={
                                        folderId === null && !normalizedSearch
                                          ? "page"
                                          : undefined
                                      }
                                      onClick={() => openFolder(null)}
                                    >
                                      <span className="workspace-tree-label">
                                        {t("workspace.allDocuments")}
                                      </span>
                                      <span className="workspace-tree-count workspace-tabular">
                                        {documents.length}
                                      </span>
                                    </button>
                                  </div>
                                </li>
                                {renderFolderTree(null, 0)}
                              </ul>
                            )}
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  canManage && (
                    <button
                      type="button"
                      className="workspace-sidebar-empty-btn"
                      disabled={busy}
                      onClick={() => void newWorkspace()}
                    >
                      {PlusIcon}
                      <span>{t("workspace.newWorkspace")}</span>
                    </button>
                  )
                )}
              </div>

              {doc && ws && (
                <div className="workspace-sidebar-section workspace-drawer-files">
                  <div className="workspace-sidebar-heading">
                    <span className="workspace-sidebar-heading-label">
                      {activeWorkspace?.name ?? t("workspace.documents")}
                    </span>
                    {canManage && (
                      <div className="workspace-drawer-heading-actions">
                        <button
                          type="button"
                          className="workspace-icon-button is-xs"
                          aria-label={t("workspace.newFolder")}
                          title={t("workspace.newFolder")}
                          disabled={busy}
                          onClick={() => void newFolder()}
                        >
                          <span
                            className="workspace-folder-icon"
                            aria-hidden="true"
                          />
                        </button>
                        <button
                          type="button"
                          className="workspace-icon-button is-xs"
                          aria-label={t("workspace.newDocument")}
                          title={t("workspace.newDocument")}
                          disabled={busy}
                          onClick={() => void newDocument()}
                        >
                          {PlusIcon}
                        </button>
                      </div>
                    )}
                  </div>

                  <label className="workspace-search">
                    {searchIcon}
                    <input
                      type="search"
                      aria-label={t("workspace.search")}
                      placeholder={t("workspace.search")}
                      value={search}
                      onChange={(event) => setSearch(event.target.value)}
                    />
                    {search && (
                      <button
                        type="button"
                        className="workspace-search-clear"
                        aria-label={t("buttons.clear")}
                        title={t("buttons.clear")}
                        onClick={() => setSearch("")}
                      >
                        {CloseIcon}
                      </button>
                    )}
                  </label>

                  {(folders.length > 0 || breadcrumbs.length > 0) && (
                    <nav
                      aria-label={t("workspace.allDocuments")}
                      className="workspace-folder-crumbs"
                    >
                      <button
                        type="button"
                        className={breadcrumbs.length === 0 ? "is-current" : ""}
                        onClick={() => openFolder(null)}
                      >
                        {t("workspace.allDocuments")}
                      </button>
                      {breadcrumbs.map((folder, index) => (
                        <span key={folder.id}>
                          {chevronRight}
                          <button
                            type="button"
                            className={
                              index === breadcrumbs.length - 1
                                ? "is-current"
                                : ""
                            }
                            title={folder.name}
                            onClick={() => openFolder(folder.id)}
                          >
                            {folder.name}
                          </button>
                        </span>
                      ))}
                    </nav>
                  )}

                  {!normalizedSearch && children.length > 0 && (
                    <ul className="workspace-document-list">
                      {children.map((folder) => (
                        <li className="workspace-document-row" key={folder.id}>
                          <button
                            type="button"
                            className="workspace-document-link"
                            title={folder.name}
                            onClick={() => openFolder(folder.id)}
                          >
                            <span
                              className="workspace-folder-icon"
                              aria-hidden="true"
                            />
                            <span className="workspace-doc-name">
                              {folder.name}
                            </span>
                            <span className="workspace-row-chevron">
                              {chevronRight}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}

                  {visibleDocs.length > 0 ? (
                    <ul className="workspace-document-list">
                      {visibleDocs.map((item) => (
                        <li
                          className="workspace-document-row"
                          key={item.id}
                          data-active={item.id === doc}
                        >
                          <button
                            type="button"
                            className="workspace-document-link"
                            title={item.name}
                            aria-current={item.id === doc ? "page" : undefined}
                            onClick={() => void openDocument(item.id)}
                          >
                            <span
                              className="workspace-doc-icon"
                              aria-hidden="true"
                            >
                              {file}
                            </span>
                            <span className="workspace-doc-meta">
                              <span className="workspace-doc-name">
                                {item.name}
                              </span>
                              {normalizedSearch && item.folderId && (
                                <small>{folderPathLabel(item.folderId)}</small>
                              )}
                            </span>
                          </button>
                          {renderDocActions(item, ws, true)}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    !children.length && (
                      <p className="workspace-list-empty">
                        {t(
                          normalizedSearch
                            ? "workspace.noMatches"
                            : "workspace.emptyFolder",
                        )}
                      </p>
                    )
                  )}
                </div>
              )}
            </div>

            <div className="workspace-sidebar-footer">
              {backupStatus?.enabled && (
                <div className="workspace-sidebar-backup">
                  <WorkspaceBackupStatus status={backupStatus} />
                </div>
              )}
              <div className="workspace-sidebar-utilities">
                {canManage ? (
                  <button
                    type="button"
                    className="workspace-utility-btn"
                    disabled={busy}
                    onClick={() => void run(() => showTrash(ws))}
                  >
                    {TrashIcon}
                    <span>
                      {ws
                        ? t("workspace.trash")
                        : t("workspace.workspaceTrash")}
                    </span>
                  </button>
                ) : (
                  <span />
                )}
                <div className="workspace-utility-icons">
                  {health?.authRequired && token && !unauthorized && (
                    <button
                      type="button"
                      className="workspace-icon-button"
                      aria-label={t("workspace.changeToken")}
                      title={t("workspace.changeToken")}
                      onClick={() => setUnauthorized(true)}
                    >
                      {LinkIcon}
                    </button>
                  )}
                  <WorkspaceStyleSwitcher
                    styleId={stylePreset}
                    theme={theme}
                    onSelect={(next) => setStylePreset(next, true)}
                  />
                  <button
                    type="button"
                    className="workspace-icon-button"
                    aria-label={
                      theme === "dark"
                        ? t("buttons.lightMode")
                        : t("buttons.darkMode")
                    }
                    title={
                      theme === "dark"
                        ? t("buttons.lightMode")
                        : t("buttons.darkMode")
                    }
                    onClick={() =>
                      setTheme(theme === "dark" ? "light" : "dark")
                    }
                  >
                    {theme === "dark" ? SunIcon : MoonIcon}
                  </button>
                </div>
              </div>
            </div>
          </aside>
        )}

        <main
          className={`workspace-content${dragActive ? " is-drag-over" : ""}`}
          onDragEnter={(event) => {
            if (!ws || doc || !canManage) {
              return;
            }
            if (event.dataTransfer.types.includes("Files")) {
              event.preventDefault();
              dragDepth.current++;
              setDragActive(true);
            }
          }}
          onDragOver={(event) => {
            if (!ws || doc || !canManage) {
              return;
            }
            if (event.dataTransfer.types.includes("Files")) {
              event.preventDefault();
            }
          }}
          onDragLeave={() => {
            if (dragDepth.current > 0) {
              dragDepth.current--;
              if (dragDepth.current === 0) {
                setDragActive(false);
              }
            }
          }}
          onDrop={(event) => {
            dragDepth.current = 0;
            setDragActive(false);
            if (!ws || doc || !canManage) {
              return;
            }
            const dropped = event.dataTransfer.files?.[0];
            if (dropped) {
              event.preventDefault();
              importFile(dropped, ws);
            }
          }}
        >
          {dragActive && (
            <div className="workspace-drop-overlay" aria-live="polite">
              <div className="workspace-drop-box">
                {LoadIcon}
                <strong>{t("workspace.dropToImport")}</strong>
              </div>
            </div>
          )}

          {!doc && (
            <div className="workspace-mobile-bar">
              <button
                type="button"
                className="workspace-mobile-menu-btn"
                aria-label={t("workspace.toggleSidebar")}
                aria-expanded={mobileNavOpen}
                onClick={() => setMobileNavOpen(true)}
              >
                {sidebarRightIcon}
                <span>
                  {activeWorkspace?.name ?? t("workspace.allWorkspaces")}
                </span>
              </button>
              <div className="workspace-mobile-bar-actions">
                {health && (
                  <button
                    type="button"
                    className="workspace-icon-button"
                    aria-label={t("workspace.quickOpen")}
                    onClick={() => setPaletteOpen(true)}
                  >
                    {searchIcon}
                  </button>
                )}
                {canManage &&
                  (ws ? (
                    <button
                      type="button"
                      className="workspace-primary"
                      disabled={busy}
                      onClick={() => void newDocument()}
                    >
                      {PlusIcon}
                      <span>{t("workspace.newDocument")}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="workspace-primary"
                      disabled={busy}
                      onClick={() => void newWorkspace()}
                    >
                      {PlusIcon}
                      <span>{t("workspace.newWorkspace")}</span>
                    </button>
                  ))}
              </div>
            </div>
          )}

          {loading && (
            <div className="workspace-loading-panel" role="status">
              <span className="workspace-spinner" aria-hidden="true" />
              <span>{t("workspace.loading")}</span>
            </div>
          )}

          {drafts.length > 0 && !loaded && (
            <section className="workspace-recovery-panel">
              <div className="workspace-recovery-header">
                {warning}
                <h2>{t("workspace.recoverDrafts")}</h2>
              </div>
              <div className="workspace-recovery-list">
                {drafts.map((draft) => (
                  <div key={draft.key} className="workspace-recovery-item">
                    <time>{new Date(draft.updatedAt).toLocaleString()}</time>
                    <div className="workspace-actions">
                      {storeId &&
                      draft.key.startsWith(draftPrefix(storeId, path ?? "")) ? (
                        <button
                          className="workspace-primary"
                          disabled={busy}
                          onClick={() => checked && void openRecovered(draft)}
                        >
                          {t("workspace.restore")}
                        </button>
                      ) : (
                        canManage && (
                          <button
                            className="workspace-primary"
                            disabled={busy}
                            onClick={async () => {
                              const name = await promptName(
                                t("workspace.saveCopy"),
                                docTitle,
                              );
                              if (name) {
                                void run(() =>
                                  create(name, JSON.parse(draft.scene)),
                                );
                              }
                            }}
                          >
                            {t("workspace.saveCopy")}
                          </button>
                        )
                      )}
                      <button
                        className="workspace-btn-subtle"
                        onClick={() =>
                          downloadScene(
                            ownerWindow,
                            draft.scene,
                            docTitle || "draft",
                          )
                        }
                      >
                        {downloadIcon}
                        <span>{t("workspace.downloadDraft")}</span>
                      </button>
                      <button
                        className="workspace-btn-subtle workspace-danger"
                        disabled={busy}
                        onClick={() => {
                          if (
                            ownerWindow.confirm(t("workspace.discardDraft"))
                          ) {
                            void run(async () => {
                              await clearDraftIfUnchanged(
                                draft.key,
                                draft.sequence,
                              );
                              bumpLoad();
                            });
                          }
                        }}
                      >
                        {t("workspace.removeDraft")}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
              {remote && path && (
                <button
                  className="workspace-btn-subtle"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      const initialData = await loadFromBlob(
                        new owner.Blob([JSON.stringify(remote.scene)]),
                        null,
                        null,
                      );
                      setLoaded({
                        path,
                        loadId: ++loadId.current,
                        initialData,
                        name: remote.doc.name,
                        revision: remote.revision,
                      });
                    })
                  }
                >
                  {t("workspace.loadLatest")}
                </button>
              )}
            </section>
          )}

          {isEditing && (
            <WorkspaceEditor
              key={loaded.loadId}
              ownerWindow={ownerWindow}
              client={client}
              ws={ws}
              doc={doc}
              name={docTitle}
              workspaceName={activeWorkspace?.name}
              revision={loaded.revision}
              theme={theme}
              onThemeChange={setTheme}
              backupStatus={backupStatus}
              initialData={loaded.initialData}
              recoveredDraft={loaded.recoveredDraft}
              guard={guard}
              filesOpen={editorDrawerOpen}
              filesShortcut={drawerShortcutLabel}
              onToggleFiles={() => setEditorDrawerOpen((prev) => !prev)}
              onReload={bumpLoad}
              onRename={
                canManage && activeDoc
                  ? () => void rename(activeDoc, documentPath(ws, activeDoc.id))
                  : undefined
              }
              onOpenFiles={() => setEditorDrawerOpen(true)}
              onBackToWorkspace={() => void navigate(workspaceHash(ws))}
              onQuickOpen={() => setPaletteOpen(true)}
              onCopyLink={copyLink}
              onOpenTrash={
                canManage ? () => void run(() => showTrash(ws)) : undefined
              }
              onImport={importScene}
              onCopy={async (scene) => {
                const name = await promptName(
                  t("workspace.saveCopy"),
                  docTitle,
                );
                if (name) {
                  void run(() => create(name, JSON.parse(scene)));
                }
              }}
              onCheck={(save: WorkspaceSave) => {
                const generation = save.generation;
                if (save.dirty || !path) {
                  void save.save();
                  return;
                }
                void client
                  .request<DocumentData>(path)
                  .then((data) => {
                    if (
                      !save.dirty &&
                      save.isCurrent(generation) &&
                      data.revision !== save.revision
                    ) {
                      bumpLoad();
                    }
                  })
                  .catch(() => {});
              }}
            />
          )}

          {!ws && checked && (
            <section className="workspace-stage workspace-all-stage">
              <header className="workspace-stage-header">
                <div className="workspace-stage-heading">
                  <h1>{t("workspace.allWorkspaces")}</h1>
                  <div className="workspace-stage-meta">
                    <span>{formatWorkspaceCount(workspaces.length)}</span>
                    <span className="workspace-meta-dot" aria-hidden="true" />
                    <span>{formatDocCount(totalDocs)}</span>
                  </div>
                </div>
                <div className="workspace-stage-actions">
                  {canManage && (
                    <button
                      type="button"
                      className="workspace-primary workspace-desktop-cta"
                      disabled={busy}
                      onClick={() => void newWorkspace()}
                    >
                      {PlusIcon}
                      <span>{t("workspace.newWorkspace")}</span>
                    </button>
                  )}
                </div>
              </header>

              {workspaces.length > 0 && (
                <div className="workspace-toolbar-bar">
                  <label className="workspace-inline-search">
                    {searchIcon}
                    <input
                      type="search"
                      aria-label={t("workspace.filterAllPlaceholder")}
                      placeholder={t("workspace.filterAllPlaceholder")}
                      value={search}
                      onChange={(event) => setSearch(event.target.value)}
                    />
                    {search && (
                      <button
                        type="button"
                        className="workspace-search-clear"
                        aria-label={t("buttons.clear")}
                        title={t("buttons.clear")}
                        onClick={() => setSearch("")}
                      >
                        {CloseIcon}
                      </button>
                    )}
                  </label>
                  <div className="workspace-toolbar-controls">
                    {totalDocs > 1 && (
                      <select
                        className="workspace-sort-select"
                        aria-label={t("workspace.sortUpdated")}
                        value={sortMode}
                        onChange={(event) =>
                          setSortMode(event.target.value as SortMode)
                        }
                      >
                        <option value="updated">
                          {t("workspace.sortUpdated")}
                        </option>
                        <option value="name">{t("workspace.sortName")}</option>
                        <option value="oldest">
                          {t("workspace.sortOldest")}
                        </option>
                      </select>
                    )}
                    {totalDocs > 0 && (
                      <div className="workspace-view-toggle" role="group">
                        <button
                          type="button"
                          className={viewMode === "grid" ? "is-active" : ""}
                          aria-label={t("workspace.gridView")}
                          title={t("workspace.gridView")}
                          aria-pressed={viewMode === "grid"}
                          onClick={() => setViewMode("grid")}
                        >
                          {gridIcon}
                        </button>
                        <button
                          type="button"
                          className={viewMode === "list" ? "is-active" : ""}
                          aria-label={t("workspace.listView")}
                          title={t("workspace.listView")}
                          aria-pressed={viewMode === "list"}
                          onClick={() => setViewMode("list")}
                        >
                          <ListViewIcon />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {workspaces.length === 0 ? (
                <div className="workspace-empty-stage">
                  <div className="workspace-empty-emblem" aria-hidden="true">
                    {WorkspaceIcon}
                  </div>
                  <p>{t("workspace.emptyHome")}</p>
                  {canManage && (
                    <button
                      type="button"
                      className="workspace-primary"
                      disabled={busy}
                      onClick={() => void newWorkspace()}
                    >
                      {PlusIcon}
                      <span>{t("workspace.newWorkspace")}</span>
                    </button>
                  )}
                </div>
              ) : filteredShelves.length === 0 ? (
                <div className="workspace-empty-stage">
                  <p>{t("workspace.noWorkspaceMatches")}</p>
                  {search && (
                    <button
                      type="button"
                      className="workspace-btn-subtle"
                      onClick={() => setSearch("")}
                    >
                      {t("buttons.clear")}
                    </button>
                  )}
                </div>
              ) : (
                <div className={`workspace-shelves is-${viewMode}`}>
                  {filteredShelves.map(
                    ({ space, allDocs, latestUpdatedAt, isLoaded }) => {
                      const accent = getAccent(space.id);
                      const shelfLimit =
                        viewMode === "grid"
                          ? SHELF_GRID_LIMIT
                          : SHELF_LIST_LIMIT;
                      const previewDocs = normalizedSearch
                        ? allDocs
                        : allDocs.slice(0, shelfLimit);
                      const totalForSpace = Math.max(
                        space.docCount,
                        allDocs.length,
                      );
                      const hasMoreDocs =
                        !normalizedSearch && totalForSpace > previewDocs.length;
                      const isDropShelf = dropShelfId === space.id;
                      const isCollapsed =
                        !normalizedSearch && collapsedShelves.has(space.id);
                      const canToggleCollapse =
                        !normalizedSearch && (totalForSpace > 0 || isLoaded);

                      return (
                        <article
                          key={space.id}
                          className={`workspace-shelf${
                            isDropShelf ? " is-drop-target" : ""
                          }${isCollapsed ? " is-collapsed" : ""}`}
                          style={workspaceAccentStyle(accent, theme)}
                          onDragOver={(event) => {
                            if (
                              canManage &&
                              event.dataTransfer.types.includes("Files")
                            ) {
                              event.preventDefault();
                              if (dropShelfId !== space.id) {
                                setDropShelfId(space.id);
                              }
                            }
                          }}
                          onDragLeave={(event) => {
                            if (
                              !event.currentTarget.contains(
                                event.relatedTarget as Node | null,
                              )
                            ) {
                              setDropShelfId((prev) =>
                                prev === space.id ? null : prev,
                              );
                            }
                          }}
                          onDrop={(event) => {
                            setDropShelfId(null);
                            if (!canManage) {
                              return;
                            }
                            const dropped = event.dataTransfer.files?.[0];
                            if (dropped) {
                              event.preventDefault();
                              importFile(dropped, space.id);
                            }
                          }}
                        >
                          <div className="workspace-shelf-header">
                            <div className="workspace-shelf-lead">
                              <button
                                type="button"
                                className={`workspace-shelf-toggle${
                                  isCollapsed ? "" : " is-expanded"
                                }`}
                                aria-expanded={!isCollapsed}
                                aria-label={
                                  isCollapsed
                                    ? t("workspace.expandWorkspace")
                                    : t("workspace.collapseWorkspace")
                                }
                                title={
                                  isCollapsed
                                    ? t("workspace.expandWorkspace")
                                    : t("workspace.collapseWorkspace")
                                }
                                disabled={!canToggleCollapse}
                                onClick={() => toggleShelfCollapsed(space.id)}
                              >
                                {chevronRight}
                              </button>
                              <button
                                type="button"
                                className="workspace-shelf-title-btn"
                                onClick={() =>
                                  void navigate(workspaceHash(space.id))
                                }
                              >
                                <span
                                  className="workspace-monogram is-sm"
                                  aria-hidden="true"
                                >
                                  {getWorkspaceInitial(space.name)}
                                </span>
                                <h2>{space.name}</h2>
                              </button>
                              <span className="workspace-shelf-meta workspace-tabular">
                                {formatDocCount(space.docCount)}
                                {latestUpdatedAt
                                  ? ` · ${formatRelativeTime(latestUpdatedAt)}`
                                  : ""}
                              </span>
                            </div>

                            <div className="workspace-shelf-controls">
                              {viewMode === "grid" && hasMoreDocs && (
                                <button
                                  type="button"
                                  className="workspace-shelf-more-link"
                                  onClick={() =>
                                    void navigate(workspaceHash(space.id))
                                  }
                                >
                                  <span>
                                    {t("workspace.viewAllDocuments", {
                                      count: totalForSpace,
                                    })}
                                  </span>
                                  <ArrowRightIcon />
                                </button>
                              )}
                              {canManage && (
                                <button
                                  type="button"
                                  className="workspace-shelf-new"
                                  disabled={busy}
                                  onClick={() =>
                                    void newDocumentIn(space.id, null)
                                  }
                                >
                                  {PlusIcon}
                                  <span>{t("workspace.newDocument")}</span>
                                </button>
                              )}
                              <button
                                type="button"
                                className="workspace-icon-button is-xs workspace-shelf-open"
                                aria-label={t("workspace.openWorkspace")}
                                title={t("workspace.openWorkspace")}
                                onClick={() =>
                                  void navigate(workspaceHash(space.id))
                                }
                              >
                                <ArrowRightIcon />
                              </button>
                              {canManage && (
                                <WorkspaceActionsMenu
                                  className="workspace-shelf-menu"
                                  label={t("workspace.itemActions", {
                                    name: space.name,
                                  })}
                                >
                                  <button
                                    disabled={busy}
                                    onClick={() =>
                                      void triggerFileImport(space.id)
                                    }
                                  >
                                    {LoadIcon}
                                    <span>{t("workspace.importScene")}</span>
                                  </button>
                                  <button
                                    disabled={busy}
                                    onClick={() =>
                                      void rename(
                                        space,
                                        workspacePath(space.id),
                                      )
                                    }
                                  >
                                    {pencilIcon}
                                    <span>{t("workspace.rename")}</span>
                                  </button>
                                  <button
                                    disabled={busy}
                                    onClick={() =>
                                      void run(() => showTrash(space.id))
                                    }
                                  >
                                    {TrashIcon}
                                    <span>{t("workspace.trash")}</span>
                                  </button>
                                  <div
                                    className="workspace-menu-divider"
                                    role="separator"
                                  />
                                  <button
                                    className="workspace-danger"
                                    disabled={busy || space.docCount > 0}
                                    onClick={() => void removeWorkspace(space)}
                                  >
                                    {TrashIcon}
                                    <span>{t("workspace.moveToTrash")}</span>
                                  </button>
                                </WorkspaceActionsMenu>
                              )}
                            </div>
                          </div>

                          {!isCollapsed && (
                            <div className="workspace-shelf-body">
                              {!isLoaded && space.docCount > 0 ? (
                                viewMode === "grid" ? (
                                  <div
                                    className="workspace-doc-grid is-shelf-grid"
                                    aria-hidden="true"
                                  >
                                    {Array.from({
                                      length: Math.min(space.docCount, 4),
                                    }).map((_, idx) => (
                                      <div
                                        key={`${space.id}-sk-${idx}`}
                                        className="workspace-doc-skeleton"
                                      />
                                    ))}
                                  </div>
                                ) : (
                                  <div
                                    className="workspace-doc-skeleton-list"
                                    aria-hidden="true"
                                  >
                                    {Array.from({
                                      length: Math.min(space.docCount, 3),
                                    }).map((_, idx) => (
                                      <div
                                        key={`${space.id}-row-sk-${idx}`}
                                        className="workspace-doc-row-skeleton"
                                      />
                                    ))}
                                  </div>
                                )
                              ) : previewDocs.length > 0 ? (
                                viewMode === "grid" ? (
                                  <ul className="workspace-doc-grid is-shelf-grid">
                                    {previewDocs.map((item) => (
                                      <li
                                        className="workspace-doc-card"
                                        key={item.id}
                                      >
                                        <button
                                          type="button"
                                          className="workspace-doc-card-body"
                                          onClick={() =>
                                            void openDocument(item.id, space.id)
                                          }
                                        >
                                          <div className="workspace-doc-preview">
                                            {client ? (
                                              <WorkspaceDocThumbnail
                                                ownerWindow={ownerWindow}
                                                client={client}
                                                ws={space.id}
                                                doc={item.id}
                                                updatedAt={item.updatedAt}
                                                theme={theme}
                                              />
                                            ) : (
                                              <span
                                                className="workspace-doc-preview-icon"
                                                aria-hidden="true"
                                              >
                                                {file}
                                              </span>
                                            )}
                                          </div>
                                        </button>
                                        <div className="workspace-doc-card-meta-row">
                                          <button
                                            type="button"
                                            className="workspace-doc-card-text-btn"
                                            onClick={() =>
                                              void openDocument(
                                                item.id,
                                                space.id,
                                              )
                                            }
                                          >
                                            <strong>{item.name}</strong>
                                            <small className="workspace-tabular">
                                              {formatRelativeTime(
                                                item.updatedAt,
                                              )}
                                            </small>
                                          </button>
                                          {renderDocActions(
                                            item,
                                            space.id,
                                            false,
                                          )}
                                        </div>
                                      </li>
                                    ))}
                                  </ul>
                                ) : (
                                  <div className="workspace-doc-table-wrap is-shelf-list">
                                    <ul className="workspace-doc-table">
                                      {previewDocs.map((item) => (
                                        <li
                                          className="workspace-doc-table-row"
                                          key={item.id}
                                        >
                                          <button
                                            type="button"
                                            className="workspace-doc-table-link is-compact"
                                            onClick={() =>
                                              void openDocument(
                                                item.id,
                                                space.id,
                                              )
                                            }
                                          >
                                            <div className="workspace-doc-table-thumb">
                                              {client ? (
                                                <WorkspaceDocThumbnail
                                                  ownerWindow={ownerWindow}
                                                  client={client}
                                                  ws={space.id}
                                                  doc={item.id}
                                                  updatedAt={item.updatedAt}
                                                  theme={theme}
                                                  compact
                                                />
                                              ) : (
                                                file
                                              )}
                                            </div>
                                            <span className="workspace-doc-table-name">
                                              <strong>{item.name}</strong>
                                            </span>
                                            <time className="workspace-doc-table-time workspace-tabular">
                                              {formatRelativeTime(
                                                item.updatedAt,
                                              )}
                                            </time>
                                          </button>
                                          {renderDocActions(
                                            item,
                                            space.id,
                                            false,
                                          )}
                                        </li>
                                      ))}
                                    </ul>
                                    {hasMoreDocs && (
                                      <button
                                        type="button"
                                        className="workspace-shelf-view-all-row"
                                        onClick={() =>
                                          void navigate(workspaceHash(space.id))
                                        }
                                      >
                                        <span>
                                          {t("workspace.viewAllDocuments", {
                                            count: totalForSpace,
                                          })}
                                        </span>
                                        <ArrowRightIcon />
                                      </button>
                                    )}
                                  </div>
                                )
                              ) : (
                                <div className="workspace-shelf-empty">
                                  <span>
                                    {t("workspace.emptyWorkspaceShelf")}
                                  </span>
                                  {canManage && (
                                    <div className="workspace-shelf-empty-actions">
                                      <button
                                        type="button"
                                        className="workspace-shelf-new"
                                        disabled={busy}
                                        onClick={() =>
                                          void newDocumentIn(space.id, null)
                                        }
                                      >
                                        {PlusIcon}
                                        <span>
                                          {t("workspace.newDocument")}
                                        </span>
                                      </button>
                                      <button
                                        type="button"
                                        className="workspace-shelf-import-btn"
                                        disabled={busy}
                                        onClick={() =>
                                          void triggerFileImport(space.id)
                                        }
                                      >
                                        {LoadIcon}
                                        <span>
                                          {t("workspace.importScene")}
                                        </span>
                                      </button>
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          )}
                        </article>
                      );
                    },
                  )}
                </div>
              )}
            </section>
          )}

          {ws && !doc && (
            <section className="workspace-stage workspace-detail-stage">
              <header className="workspace-stage-header">
                <div className="workspace-stage-heading">
                  <nav
                    aria-label={t("workspace.title")}
                    className="workspace-breadcrumbs"
                  >
                    <button
                      type="button"
                      onClick={() => void navigate(workspaceHash())}
                    >
                      {t("workspace.allWorkspaces")}
                    </button>
                    <span>
                      {chevronRight}
                      {breadcrumbs.length > 0 ? (
                        <button type="button" onClick={() => openFolder(null)}>
                          {activeWorkspace?.name ?? t("workspace.documents")}
                        </button>
                      ) : (
                        <span className="is-current">
                          {activeWorkspace?.name ?? t("workspace.documents")}
                        </span>
                      )}
                    </span>
                    {breadcrumbs.map((folder, index) => (
                      <span key={folder.id}>
                        {chevronRight}
                        {index === breadcrumbs.length - 1 ? (
                          <span className="is-current">{folder.name}</span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => openFolder(folder.id)}
                          >
                            {folder.name}
                          </button>
                        )}
                      </span>
                    ))}
                  </nav>

                  <div className="workspace-detail-title-row">
                    {breadcrumbs.length === 0 && activeWorkspace ? (
                      <span
                        className="workspace-monogram is-lg"
                        aria-hidden="true"
                      >
                        {getWorkspaceInitial(activeWorkspace.name)}
                      </span>
                    ) : (
                      <span
                        className="workspace-title-folder-badge"
                        aria-hidden="true"
                      >
                        <span className="workspace-folder-icon" />
                      </span>
                    )}
                    <div className="workspace-detail-title-text">
                      <h1>{currentFolderName}</h1>
                      <div className="workspace-stage-meta">
                        <span>
                          {formatDocCount(
                            normalizedSearch
                              ? visibleDocs.length
                              : breadcrumbs.length > 0
                              ? visibleDocs.length
                              : documents.length,
                          )}
                        </span>
                        {!normalizedSearch && children.length > 0 && (
                          <>
                            <span
                              className="workspace-meta-dot"
                              aria-hidden="true"
                            />
                            <span>{formatFolderCount(children.length)}</span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="workspace-stage-actions">
                  {canManage && (
                    <>
                      <button
                        type="button"
                        className="workspace-btn-subtle"
                        disabled={busy}
                        onClick={() => void newFolder()}
                      >
                        <span
                          className="workspace-folder-icon"
                          aria-hidden="true"
                        />
                        <span>{t("workspace.newFolder")}</span>
                      </button>
                      <button
                        type="button"
                        className="workspace-btn-subtle"
                        disabled={busy}
                        onClick={() => triggerFileImport(ws)}
                      >
                        {LoadIcon}
                        <span>{t("workspace.importScene")}</span>
                      </button>
                      <button
                        type="button"
                        className="workspace-primary workspace-desktop-cta"
                        title={`${t("workspace.newDocument")} (N)`}
                        disabled={busy}
                        onClick={() => void newDocument()}
                      >
                        {PlusIcon}
                        <span>{t("workspace.newDocument")}</span>
                      </button>
                      {activeWorkspace && (
                        <WorkspaceActionsMenu
                          label={t("workspace.itemActions", {
                            name: activeWorkspace.name,
                          })}
                        >
                          <button
                            disabled={busy}
                            onClick={() =>
                              void rename(
                                activeWorkspace,
                                workspacePath(activeWorkspace.id),
                              )
                            }
                          >
                            {pencilIcon}
                            <span>{t("workspace.rename")}</span>
                          </button>
                          <button
                            disabled={busy}
                            onClick={() => void run(() => showTrash(ws))}
                          >
                            {TrashIcon}
                            <span>{t("workspace.trash")}</span>
                          </button>
                          <div
                            className="workspace-menu-divider"
                            role="separator"
                          />
                          <button
                            className="workspace-danger"
                            disabled={busy || activeWorkspace.docCount > 0}
                            onClick={() =>
                              void removeWorkspace(activeWorkspace)
                            }
                          >
                            {TrashIcon}
                            <span>{t("workspace.moveToTrash")}</span>
                          </button>
                        </WorkspaceActionsMenu>
                      )}
                    </>
                  )}
                </div>
              </header>

              {(documents.length > 0 || folders.length > 0 || search) && (
                <div className="workspace-toolbar-bar">
                  <label className="workspace-inline-search">
                    {searchIcon}
                    <input
                      type="search"
                      aria-label={t("workspace.search")}
                      placeholder={t("workspace.searchInWorkspace", {
                        name: activeWorkspace?.name ?? t("workspace.documents"),
                      })}
                      value={search}
                      onChange={(event) => setSearch(event.target.value)}
                    />
                    {search && (
                      <button
                        type="button"
                        className="workspace-search-clear"
                        aria-label={t("buttons.clear")}
                        title={t("buttons.clear")}
                        onClick={() => setSearch("")}
                      >
                        {CloseIcon}
                      </button>
                    )}
                  </label>

                  <div className="workspace-toolbar-controls">
                    {canManage && (
                      <span className="workspace-drop-hint">
                        {t("workspace.dropHint")}
                      </span>
                    )}
                    {visibleDocs.length > 1 && (
                      <select
                        className="workspace-sort-select"
                        aria-label={t("workspace.sortUpdated")}
                        value={sortMode}
                        onChange={(event) =>
                          setSortMode(event.target.value as SortMode)
                        }
                      >
                        <option value="updated">
                          {t("workspace.sortUpdated")}
                        </option>
                        <option value="name">{t("workspace.sortName")}</option>
                        <option value="oldest">
                          {t("workspace.sortOldest")}
                        </option>
                      </select>
                    )}
                    {visibleDocs.length > 0 && (
                      <div className="workspace-view-toggle" role="group">
                        <button
                          type="button"
                          className={viewMode === "grid" ? "is-active" : ""}
                          aria-label={t("workspace.gridView")}
                          title={t("workspace.gridView")}
                          aria-pressed={viewMode === "grid"}
                          onClick={() => setViewMode("grid")}
                        >
                          {gridIcon}
                        </button>
                        <button
                          type="button"
                          className={viewMode === "list" ? "is-active" : ""}
                          aria-label={t("workspace.listView")}
                          title={t("workspace.listView")}
                          aria-pressed={viewMode === "list"}
                          onClick={() => setViewMode("list")}
                        >
                          <ListViewIcon />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {!normalizedSearch && children.length > 0 && (
                <div className="workspace-folders-block">
                  <ul className="workspace-folder-grid">
                    {children.map((folder) => {
                      const itemCount = countFolderItems(folder.id);
                      return (
                        <li className="workspace-folder-card" key={folder.id}>
                          <button
                            type="button"
                            className="workspace-folder-card-body"
                            onClick={() => openFolder(folder.id)}
                          >
                            <span
                              className="workspace-folder-icon"
                              aria-hidden="true"
                            />
                            <span className="workspace-folder-card-info">
                              <strong>{folder.name}</strong>
                              <small className="workspace-tabular">
                                {itemCount}
                              </small>
                            </span>
                          </button>
                          {canManage && (
                            <WorkspaceActionsMenu
                              className="workspace-card-menu"
                              label={t("workspace.itemActions", {
                                name: folder.name,
                              })}
                            >
                              <button
                                disabled={busy}
                                onClick={() =>
                                  void rename(folder, folderPath(ws, folder.id))
                                }
                              >
                                {pencilIcon}
                                <span>{t("workspace.rename")}</span>
                              </button>
                              <button
                                disabled={busy}
                                onClick={() => void move(folder, true)}
                              >
                                <span
                                  className="workspace-folder-icon"
                                  aria-hidden="true"
                                />
                                <span>{t("workspace.move")}</span>
                              </button>
                              <button
                                className="workspace-danger"
                                disabled={busy || !isFolderEmpty(folder.id)}
                                onClick={() => void removeFolder(folder)}
                              >
                                {TrashIcon}
                                <span>{t("workspace.removeFolder")}</span>
                              </button>
                            </WorkspaceActionsMenu>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              {visibleDocs.length > 0 ? (
                viewMode === "grid" ? (
                  <ul className="workspace-doc-grid">
                    {visibleDocs.map((item) => (
                      <li className="workspace-doc-card" key={item.id}>
                        <button
                          type="button"
                          className="workspace-doc-card-body"
                          onClick={() => void openDocument(item.id)}
                        >
                          <div className="workspace-doc-preview">
                            {client ? (
                              <WorkspaceDocThumbnail
                                ownerWindow={ownerWindow}
                                client={client}
                                ws={ws}
                                doc={item.id}
                                updatedAt={item.updatedAt}
                                theme={theme}
                              />
                            ) : (
                              <span
                                className="workspace-doc-preview-icon"
                                aria-hidden="true"
                              >
                                {file}
                              </span>
                            )}
                          </div>
                        </button>
                        <div className="workspace-doc-card-meta-row">
                          <button
                            type="button"
                            className="workspace-doc-card-text-btn"
                            onClick={() => void openDocument(item.id)}
                          >
                            <strong>{item.name}</strong>
                            <small className="workspace-tabular">
                              {normalizedSearch && item.folderId
                                ? `${folderPathLabel(item.folderId)} · `
                                : ""}
                              {formatRelativeTime(item.updatedAt)}
                            </small>
                          </button>
                          {renderDocActions(item, ws, true)}
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="workspace-doc-table-wrap">
                    <div
                      className="workspace-doc-table-head"
                      aria-hidden="true"
                    >
                      <span />
                      <span>{t("workspace.nameColumn")}</span>
                      <span className="workspace-col-folder">
                        {t("workspace.folderColumn")}
                      </span>
                      <span className="workspace-col-time">
                        {t("workspace.updatedColumn")}
                      </span>
                      <span />
                    </div>
                    <ul className="workspace-doc-table">
                      {visibleDocs.map((item) => (
                        <li className="workspace-doc-table-row" key={item.id}>
                          <button
                            type="button"
                            className="workspace-doc-table-link"
                            onClick={() => void openDocument(item.id)}
                          >
                            <div className="workspace-doc-table-thumb">
                              {client ? (
                                <WorkspaceDocThumbnail
                                  ownerWindow={ownerWindow}
                                  client={client}
                                  ws={ws}
                                  doc={item.id}
                                  updatedAt={item.updatedAt}
                                  theme={theme}
                                  compact
                                />
                              ) : (
                                file
                              )}
                            </div>
                            <span className="workspace-doc-table-name">
                              <strong>{item.name}</strong>
                            </span>
                            <span className="workspace-doc-table-folder">
                              {item.folderId
                                ? folderPathLabel(item.folderId)
                                : ""}
                            </span>
                            <time className="workspace-doc-table-time workspace-tabular">
                              {formatRelativeTime(item.updatedAt)}
                            </time>
                          </button>
                          {renderDocActions(item, ws, true)}
                        </li>
                      ))}
                    </ul>
                  </div>
                )
              ) : !children.length || normalizedSearch ? (
                <div className="workspace-empty-stage">
                  <p>
                    {t(
                      normalizedSearch
                        ? "workspace.noMatches"
                        : "workspace.emptyWorkspaceHint",
                    )}
                  </p>
                  {canManage && !normalizedSearch && (
                    <div className="workspace-empty-actions">
                      <button
                        type="button"
                        className="workspace-primary"
                        disabled={busy}
                        onClick={() => void newDocument()}
                      >
                        {PlusIcon}
                        <span>{t("workspace.newDocument")}</span>
                      </button>
                      <button
                        type="button"
                        className="workspace-btn-subtle"
                        disabled={busy}
                        onClick={() => triggerFileImport(ws)}
                      >
                        {LoadIcon}
                        <span>{t("workspace.importScene")}</span>
                      </button>
                    </div>
                  )}
                </div>
              ) : null}
            </section>
          )}
        </main>
      </div>
    </div>
  );
};
