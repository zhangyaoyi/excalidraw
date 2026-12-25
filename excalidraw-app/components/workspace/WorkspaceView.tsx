import { getNonDeletedElements } from "@excalidraw/element";
import { loadFromBlob, serializeAsJSON } from "@excalidraw/excalidraw";
import { t } from "@excalidraw/excalidraw/i18n";
import {
  ArrowRightIcon,
  checkIcon,
  chevronRight,
  CloseIcon,
  downloadIcon,
  file,
  gridIcon,
  LibraryIcon,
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
import {
  formatDocCount,
  formatRelativeTime,
  WorkspaceActionsMenu,
  WorkspaceDialog,
  WorkspaceToast,
} from "./WorkspaceControls";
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
  isWorkspaceStyleId,
  WORKSPACE_STYLE_KEY,
  WorkspaceStyleSwitcher,
} from "./WorkspaceStyles";

import type { DialogRequest } from "./WorkspaceControls";
import type { WorkspaceStyleId } from "./WorkspaceStyles";

import type {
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

type ViewMode = "grid" | "list";
type SortMode = "updated" | "name" | "oldest";
type RecentEntry = WorkspaceDocument & { wsId: string; wsName: string };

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

const formatWorkspaceCount = (count: number) =>
  count === 1
    ? t("workspace.workspaceCountOne")
    : t("workspace.workspaceCount", { count });

const formatFolderCount = (count: number) =>
  count === 1
    ? t("workspace.folderCountOne")
    : t("workspace.folderCount", { count });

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
      return isWorkspaceStyleId(saved) ? saved : DEFAULT_WORKSPACE_STYLE;
    } catch {
      return DEFAULT_WORKSPACE_STYLE;
    }
  });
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
    // showToast uses only refs and state setters; keep callback stable across renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ownerWindow],
  );

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === THEME_STORAGE_KEY) {
        setThemeState(event.newValue === "dark" ? "dark" : "light");
      } else if (
        event.key === WORKSPACE_STYLE_KEY &&
        isWorkspaceStyleId(event.newValue)
      ) {
        setStylePresetState(event.newValue);
      }
    };
    ownerWindow.addEventListener("storage", onStorage);
    return () => ownerWindow.removeEventListener("storage", onStorage);
  }, [ownerWindow]);

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const dragDepth = useRef(0);
  const [recentDocs, setRecentDocs] = useState<RecentEntry[]>([]);
  const [headerTitleSlot, setHeaderTitleSlot] = useState<HTMLDivElement | null>(
    null,
  );
  const [headerStatusSlot, setHeaderStatusSlot] =
    useState<HTMLDivElement | null>(null);
  const [linkCopied, setLinkCopied] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<number | null>(null);
  const copyTimer = useRef<number | null>(null);

  const isMac = useMemo(
    () => /Mac|iPhone|iPad/.test(ownerWindow.navigator.platform ?? ""),
    [ownerWindow],
  );
  const shortcutLabel = isMac ? "⌘K" : "Ctrl K";

  const showToast = (message: string) => {
    setToast(message);
    if (toastTimer.current !== null) {
      ownerWindow.clearTimeout(toastTimer.current);
    }
    toastTimer.current = ownerWindow.setTimeout(() => {
      setToast(null);
      toastTimer.current = null;
    }, 2400);
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const mod = event.metaKey || event.ctrlKey;
      if (mod && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen((prev) => !prev);
      } else if (mod && event.key === "\\" && ws && doc) {
        event.preventDefault();
        setShowFiles((prev) => !prev);
      }
    };
    ownerWindow.addEventListener("keydown", onKeyDown, true);
    return () => ownerWindow.removeEventListener("keydown", onKeyDown, true);
  }, [doc, ownerWindow, ws]);

  useEffect(
    () => () => {
      if (toastTimer.current !== null) {
        ownerWindow.clearTimeout(toastTimer.current);
      }
      if (copyTimer.current !== null) {
        ownerWindow.clearTimeout(copyTimer.current);
      }
    },
    [ownerWindow],
  );

  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [documents, setDocuments] = useState<WorkspaceDocument[]>([]);
  const [folders, setFolders] = useState<WorkspaceFolder[]>([]);
  const [folderId, setFolderId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<DialogRequest>();
  const fileInput = useRef<HTMLInputElement>(null);
  const dialogResolver = useRef<DialogRequest["finish"] | null>(null);
  const [trash, setTrash] = useState<TrashEntry[] | null>(null);
  const [search, setSearch] = useState("");
  const [showFiles, setShowFiles] = useState(
    () => !ownerWindow.matchMedia("(max-width: 760px)").matches,
  );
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
        setDocuments(docs?.docs ?? []);
        setFolders(directories?.folders ?? []);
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

  // Load recent drawings across workspaces when viewing Home
  useEffect(() => {
    if (!client || ws || (health?.authRequired && !token)) {
      setRecentDocs([]);
      return;
    }
    if (workspaces.length === 0) {
      setRecentDocs([]);
      return;
    }
    const controller = new owner.AbortController();
    const subset = workspaces.slice(0, 8);
    void Promise.all(
      subset.map((space) =>
        client
          .request<{ docs: WorkspaceDocument[] }>(
            documentsPath(space.id),
            "GET",
            undefined,
            controller.signal,
          )
          .then((res) =>
            res.docs.map((item) => ({
              ...item,
              wsId: space.id,
              wsName: space.name,
            })),
          )
          .catch(() => [] as RecentEntry[]),
      ),
    ).then((lists) => {
      if (controller.signal.aborted) {
        return;
      }
      const merged = lists
        .flat()
        .sort(
          (a, b) =>
            b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id),
        )
        .slice(0, 8);
      setRecentDocs(merged);
    });
    return () => controller.abort();
  }, [
    client,
    health?.authRequired,
    owner.AbortController,
    token,
    workspaces,
    ws,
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
    setDocuments([]);
    setFolders([]);
    setFolderId(null);
    setDragActive(false);
    dragDepth.current = 0;
  }, [ws]);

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

  const create = async (name: string, scene?: unknown) => {
    if (!client || !ws) {
      return;
    }
    const { doc: created } = await client.request<{ doc: WorkspaceDocument }>(
      documentsPath(ws),
      "POST",
      { name, scene, folderId },
    );
    bumpLists();
    await navigate(workspaceHash(ws, created.id));
  };

  const importScene = async (fileName: string, scene: ImportedDataState) => {
    const name = await promptName(
      t("workspace.importScene"),
      fileName.replace(/\.[^.]+$/, ""),
    );
    if (name) {
      await run(() =>
        create(
          name,
          JSON.parse(
            serializeAsJSON(
              getNonDeletedElements(scene.elements ?? []),
              scene.appState ?? {},
              scene.files ?? {},
              "local",
            ),
          ),
        ),
      );
    }
  };

  const importFile = (imported: File) => {
    void loadFromBlob(imported, null, null)
      .then((scene) => importScene(imported.name, scene))
      .catch(showError);
  };

  const showTrash = async () => {
    if (!client) {
      return;
    }
    const { entries } = await client.request<{ entries: TrashEntry[] }>(
      ws ? `${workspacePath(ws)}/trash` : "/trash",
    );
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
  const visibleDocs = documents
    .filter((item) =>
      normalizedSearch
        ? item.name.toLocaleLowerCase().includes(normalizedSearch)
        : (item.folderId ?? null) === folderId,
    )
    .sort((a, b) => {
      if (sortMode === "name") {
        return a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
      }
      if (sortMode === "oldest") {
        return (
          a.updatedAt.localeCompare(b.updatedAt) || a.id.localeCompare(b.id)
        );
      }
      return b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id);
    });

  const openFolder = (id: string | null) => {
    setFolderId(id);
    setTrash(null);
    setSearch("");
  };
  const openDocument = async (id: string) => {
    if (!ws) {
      return;
    }
    await navigate(workspaceHash(ws, id));
    if (ownerWindow.matchMedia("(max-width: 760px)").matches) {
      setShowFiles(false);
    }
  };
  const newWorkspace = async () => {
    const name = await promptName(t("workspace.newWorkspace"));
    if (client && name) {
      await run(async () => {
        const created = await client.request<Workspace>("/workspaces", "POST", {
          name,
        });
        bumpLists();
        await navigate(workspaceHash(created.id));
      });
    }
  };
  const newDocument = async () => {
    const name = await promptName(t("workspace.newDocument"));
    if (name) {
      await run(() => create(name));
    }
  };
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
      { value: "", name: t("workspace.rootFolder") },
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
  const remove = async (item: Workspace | WorkspaceDocument) => {
    if (!client) {
      return;
    }
    if ("docCount" in item) {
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
      return;
    }
    if (!ws || (item.id === doc && (await guard.current?.()) === false)) {
      return;
    }
    await run(async () => {
      const target = documentPath(ws, item.id);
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
        if (item.id === doc) {
          guard.current = null;
          await navigate(workspaceHash(ws));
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
        bumpLists();
      });
    }
  };
  const copyLink = () => {
    const url = ownerWindow.location.href;
    const onSuccess = () => {
      setLinkCopied(true);
      showToast(t("workspace.linkCopied"));
      if (copyTimer.current !== null) {
        ownerWindow.clearTimeout(copyTimer.current);
      }
      copyTimer.current = ownerWindow.setTimeout(() => {
        setLinkCopied(false);
        copyTimer.current = null;
      }, 2000);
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

  const isEditing = !!(loaded && loaded.path === path && ws && doc && client);
  const currentFolderName = breadcrumbs.length
    ? breadcrumbs[breadcrumbs.length - 1].name
    : activeWorkspace?.name ?? t("workspace.documents");
  const totalDocs = workspaces.reduce((sum, item) => sum + item.docCount, 0);
  const accentMap = useMemo(
    () => buildWorkspaceAccentMap(workspaces),
    [workspaces],
  );
  const getAccent = (id: string) => accentMap.get(id) ?? getWorkspaceAccent(id);
  const activeAccent = ws ? getAccent(ws) : undefined;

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
        folders={folders}
        folderPathLabel={folderPathLabel}
        canManage={canManage}
        onOpenWorkspace={(id) => void navigate(workspaceHash(id))}
        onOpenDocument={(id) => void openDocument(id)}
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
        onImportScene={ws ? () => fileInput.current?.click() : undefined}
        onOpenTrash={() => void run(showTrash)}
      />
      <header className="workspace-toolbar">
        <div className="workspace-toolbar-left">
          {ws && doc && (
            <button
              className={`workspace-icon-button workspace-sidebar-toggle${
                showFiles ? " is-active" : ""
              }`}
              aria-label={t("workspace.documents")}
              title={`${t("workspace.documents")} (${
                isMac ? "⌘\\" : "Ctrl+\\"
              })`}
              aria-expanded={showFiles}
              onClick={() => setShowFiles(!showFiles)}
            >
              {sidebarRightIcon}
            </button>
          )}
          <button
            className="workspace-home-link"
            onClick={() => void navigate(workspaceHash())}
          >
            <span className="workspace-brand-mark" aria-hidden="true">
              {LibraryIcon}
            </span>
            <span className="workspace-home-link-label">
              {t("workspace.title")}
            </span>
          </button>
          {activeWorkspace && (
            <>
              <span className="workspace-crumb-sep" aria-hidden="true">
                {chevronRight}
              </span>
              {doc ? (
                <button
                  className="workspace-toolbar-crumb workspace-crumb-link"
                  title={activeWorkspace.name}
                  onClick={() => void navigate(workspaceHash(ws))}
                >
                  <span
                    className="workspace-crumb-dot"
                    style={{
                      background:
                        theme === "dark"
                          ? activeAccent?.colorDark
                          : activeAccent?.color,
                    }}
                    aria-hidden="true"
                  />
                  {activeWorkspace.name}
                </button>
              ) : (
                <span className="workspace-toolbar-crumb">
                  <span
                    className="workspace-crumb-dot"
                    style={{
                      background:
                        theme === "dark"
                          ? activeAccent?.colorDark
                          : activeAccent?.color,
                    }}
                    aria-hidden="true"
                  />
                  {activeWorkspace.name}
                </span>
              )}
            </>
          )}
          {doc && (
            <>
              <span className="workspace-crumb-sep" aria-hidden="true">
                {chevronRight}
              </span>
              <div
                className="workspace-header-title-slot"
                ref={setHeaderTitleSlot}
              />
            </>
          )}
        </div>
        <div className="workspace-toolbar-right">
          {doc && (
            <div
              className="workspace-header-status-slot"
              ref={setHeaderStatusSlot}
            />
          )}
          {health && (
            <button
              className="workspace-quick-trigger"
              aria-label={t("workspace.quickOpen")}
              title={`${t("workspace.quickOpen")} (${shortcutLabel})`}
              onClick={() => setPaletteOpen(true)}
            >
              {searchIcon}
              <kbd>{shortcutLabel}</kbd>
            </button>
          )}
          {doc && (
            <button
              className={`workspace-icon-button${
                linkCopied ? " is-copied" : ""
              }`}
              aria-label={t("workspace.copyLink")}
              title={
                linkCopied ? t("workspace.linkCopied") : t("workspace.copyLink")
              }
              onClick={copyLink}
            >
              {linkCopied ? checkIcon : LinkIcon}
            </button>
          )}
          {health?.authRequired && token && !unauthorized && (
            <button
              className="workspace-token-button"
              onClick={() => setUnauthorized(true)}
            >
              {t("workspace.changeToken")}
            </button>
          )}
          <WorkspaceStyleSwitcher
            styleId={stylePreset}
            theme={theme}
            onSelect={(next) => setStylePreset(next, true)}
          />
          <button
            className="workspace-icon-button"
            aria-label={
              theme === "dark" ? t("buttons.lightMode") : t("buttons.darkMode")
            }
            title={
              theme === "dark" ? t("buttons.lightMode") : t("buttons.darkMode")
            }
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
          >
            {theme === "dark" ? SunIcon : MoonIcon}
          </button>
        </div>
      </header>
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
        {ws && doc && showFiles && (
          <div
            className="workspace-drawer-backdrop"
            aria-hidden="true"
            onClick={() => setShowFiles(false)}
          />
        )}
        {ws && (showFiles || !doc) && (
          <aside
            className="workspace-files"
            aria-label={t("workspace.documents")}
          >
            <div className="workspace-sidebar-top">
              {canManage && (
                <div className="workspace-create">
                  <button
                    className="workspace-primary workspace-create-btn"
                    disabled={busy}
                    onClick={() => void newDocument()}
                  >
                    {PlusIcon}
                    <span>{t("workspace.newDocument")}</span>
                  </button>
                  <WorkspaceActionsMenu label={t("workspace.createActions")}>
                    <button disabled={busy} onClick={() => void newFolder()}>
                      <span
                        className="workspace-folder-icon"
                        aria-hidden="true"
                      />
                      <span>{t("workspace.newFolder")}</span>
                    </button>
                    <button
                      disabled={busy}
                      onClick={() => fileInput.current?.click()}
                    >
                      {LoadIcon}
                      <span>{t("workspace.importScene")}</span>
                    </button>
                  </WorkspaceActionsMenu>
                  <input
                    ref={fileInput}
                    hidden
                    type="file"
                    accept=".excalidraw,.json,.png,.svg"
                    onChange={(event) => {
                      const imported = event.target.files?.[0];
                      event.target.value = "";
                      if (imported) {
                        importFile(imported);
                      }
                    }}
                  />
                </div>
              )}
              {!trash && (
                <>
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
                  <nav
                    aria-label={t("workspace.rootFolder")}
                    className="workspace-folder-crumbs"
                  >
                    <button
                      className={breadcrumbs.length === 0 ? "is-current" : ""}
                      onClick={() => openFolder(null)}
                    >
                      {t("workspace.rootFolder")}
                    </button>
                    {breadcrumbs.map((folder, index) => (
                      <span key={folder.id}>
                        {chevronRight}
                        <button
                          className={
                            index === breadcrumbs.length - 1 ? "is-current" : ""
                          }
                          title={folder.name}
                          onClick={() => openFolder(folder.id)}
                        >
                          {folder.name}
                        </button>
                      </span>
                    ))}
                  </nav>
                </>
              )}
            </div>
            <div className="workspace-sidebar-scroll">
              {trash ? (
                <div className="workspace-trash-panel">
                  <div className="workspace-trash-heading">
                    <h2>{t("workspace.trash")}</h2>
                    <button
                      className="workspace-icon-button"
                      aria-label={t("buttons.close")}
                      onClick={() => setTrash(null)}
                    >
                      {CloseIcon}
                    </button>
                  </div>
                  {trash.length ? (
                    <ul>
                      {trash.map((entry) => (
                        <li key={entry.trashId}>
                          <div className="workspace-trash-entry-info">
                            <strong>{entry.name}</strong>
                            <small>
                              {t("workspace.expires", {
                                date: new Date(
                                  entry.expiresAt,
                                ).toLocaleDateString(),
                              })}
                            </small>
                          </div>
                          <button
                            className="workspace-btn-subtle"
                            disabled={busy || entry.expiresAt <= Date.now()}
                            onClick={() =>
                              void run(async () => {
                                await client?.request(
                                  `${workspacePath(ws)}/trash/${
                                    entry.trashId
                                  }/restore`,
                                  "POST",
                                  {},
                                );
                                await showTrash();
                                bumpLists();
                              })
                            }
                          >
                            {t("workspace.restore")}
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="workspace-list-empty">
                      {t("workspace.emptyTrash")}
                    </p>
                  )}
                </div>
              ) : (
                <>
                  {!normalizedSearch && children.length > 0 && (
                    <div className="workspace-sidebar-group">
                      <div className="workspace-sidebar-section-label">
                        <span>{t("workspace.folders")}</span>
                        <span className="workspace-count-pill">
                          {children.length}
                        </span>
                      </div>
                      <ul className="workspace-document-list">
                        {children.map((folder) => (
                          <li
                            className="workspace-document-row"
                            key={folder.id}
                          >
                            <button
                              className="workspace-document-link"
                              title={folder.name}
                              onClick={() => openFolder(folder.id)}
                            >
                              <span
                                className="workspace-folder-icon"
                                aria-hidden="true"
                              />
                              <span>{folder.name}</span>
                              <span className="workspace-row-chevron">
                                {chevronRight}
                              </span>
                            </button>
                            {canManage && (
                              <WorkspaceActionsMenu
                                label={t("workspace.itemActions", {
                                  name: folder.name,
                                })}
                              >
                                <button
                                  disabled={busy}
                                  onClick={() =>
                                    void rename(
                                      folder,
                                      folderPath(ws, folder.id),
                                    )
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
                        ))}
                      </ul>
                    </div>
                  )}
                  {visibleDocs.length > 0 && (
                    <div className="workspace-sidebar-group">
                      {!normalizedSearch && children.length > 0 && (
                        <div className="workspace-sidebar-section-label">
                          <span>{t("workspace.documents")}</span>
                          <span className="workspace-count-pill">
                            {visibleDocs.length}
                          </span>
                        </div>
                      )}
                      <ul className="workspace-document-list">
                        {visibleDocs.map((item) => (
                          <li
                            className="workspace-document-row"
                            key={item.id}
                            data-active={item.id === doc}
                          >
                            <button
                              className="workspace-document-link"
                              title={item.name}
                              aria-current={
                                item.id === doc ? "page" : undefined
                              }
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
                                  <small>
                                    {folderPathLabel(item.folderId)}
                                  </small>
                                )}
                              </span>
                            </button>
                            {canManage && (
                              <WorkspaceActionsMenu
                                label={t("workspace.itemActions", {
                                  name: item.name,
                                })}
                              >
                                <button
                                  disabled={busy}
                                  onClick={() =>
                                    void rename(item, documentPath(ws, item.id))
                                  }
                                >
                                  {pencilIcon}
                                  <span>{t("workspace.rename")}</span>
                                </button>
                                <button
                                  disabled={busy}
                                  onClick={() => void move(item, false)}
                                >
                                  <span
                                    className="workspace-folder-icon"
                                    aria-hidden="true"
                                  />
                                  <span>{t("workspace.move")}</span>
                                </button>
                                <button
                                  className="workspace-danger"
                                  disabled={busy}
                                  onClick={() => void remove(item)}
                                >
                                  {TrashIcon}
                                  <span>{t("workspace.moveToTrash")}</span>
                                </button>
                              </WorkspaceActionsMenu>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </>
              )}
              {!trash &&
                !visibleDocs.length &&
                (!children.length || normalizedSearch) && (
                  <p className="workspace-list-empty">
                    {t(
                      normalizedSearch
                        ? "workspace.noMatches"
                        : "workspace.emptyFolder",
                    )}
                  </p>
                )}
            </div>
            <footer className="workspace-sidebar-footer">
              {canManage && (
                <button
                  className={trash ? "is-active" : ""}
                  aria-pressed={!!trash}
                  disabled={busy}
                  onClick={() => (trash ? setTrash(null) : void run(showTrash))}
                >
                  {TrashIcon}
                  <span>{t("workspace.trash")}</span>
                </button>
              )}
            </footer>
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
              importFile(dropped);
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
              revision={loaded.revision}
              theme={theme}
              onThemeChange={setTheme}
              headerTitleSlot={headerTitleSlot}
              headerStatusSlot={headerStatusSlot}
              initialData={loaded.initialData}
              recoveredDraft={loaded.recoveredDraft}
              guard={guard}
              onReload={bumpLoad}
              onRename={
                canManage && activeDoc
                  ? () => void rename(activeDoc, documentPath(ws, activeDoc.id))
                  : undefined
              }
              onOpenFiles={() => setShowFiles(true)}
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
            <section className="workspace-home">
              <div className="workspace-home-hero">
                <div className="workspace-home-hero-text">
                  <h1>{t("workspace.title")}</h1>
                  <p>{t("workspace.homeDescription")}</p>
                  <div className="workspace-hero-stats">
                    <span className="workspace-stat-chip">
                      {formatWorkspaceCount(workspaces.length)}
                    </span>
                    <span className="workspace-stat-chip">
                      {formatDocCount(totalDocs)}
                    </span>
                  </div>
                </div>
                <div className="workspace-home-hero-actions">
                  {canManage && (
                    <button
                      className="workspace-primary workspace-hero-cta"
                      disabled={busy}
                      onClick={() => void newWorkspace()}
                    >
                      {PlusIcon}
                      <span>{t("workspace.newWorkspace")}</span>
                    </button>
                  )}
                </div>
              </div>

              {workspaces.length > 0 ? (
                <ul className="workspace-grid">
                  {workspaces.map((item) => (
                    <li
                      className="workspace-card"
                      key={item.id}
                      style={workspaceAccentStyle(getAccent(item.id), theme)}
                    >
                      <button
                        className="workspace-card-body"
                        onClick={() => void navigate(workspaceHash(item.id))}
                      >
                        <div
                          className="workspace-card-banner"
                          aria-hidden="true"
                        />
                        <div className="workspace-card-content">
                          <div className="workspace-card-top">
                            <span className="workspace-card-avatar">
                              {getWorkspaceInitial(item.name)}
                            </span>
                            <span
                              className="workspace-card-arrow"
                              aria-hidden="true"
                            >
                              {ArrowRightIcon}
                            </span>
                          </div>
                          <div className="workspace-card-info">
                            <strong>{item.name}</strong>
                            <small>{formatDocCount(item.docCount)}</small>
                          </div>
                        </div>
                      </button>
                      {canManage && (
                        <WorkspaceActionsMenu
                          className="workspace-card-menu"
                          label={t("workspace.itemActions", {
                            name: item.name,
                          })}
                        >
                          <button
                            disabled={busy}
                            onClick={() =>
                              void rename(item, workspacePath(item.id))
                            }
                          >
                            {pencilIcon}
                            <span>{t("workspace.rename")}</span>
                          </button>
                          <button
                            className="workspace-danger"
                            disabled={busy || item.docCount > 0}
                            onClick={() => void remove(item)}
                          >
                            {TrashIcon}
                            <span>{t("workspace.moveToTrash")}</span>
                          </button>
                        </WorkspaceActionsMenu>
                      )}
                    </li>
                  ))}
                  {canManage && (
                    <li className="workspace-card-ghost">
                      <button
                        disabled={busy}
                        onClick={() => void newWorkspace()}
                      >
                        <span
                          className="workspace-ghost-plus"
                          aria-hidden="true"
                        >
                          {PlusIcon}
                        </span>
                        <span>{t("workspace.newWorkspace")}</span>
                      </button>
                    </li>
                  )}
                </ul>
              ) : (
                <div className="workspace-home-empty">
                  <span className="workspace-empty-icon">{LibraryIcon}</span>
                  <p>{t("workspace.emptyHome")}</p>
                  {canManage && (
                    <button
                      className="workspace-primary"
                      disabled={busy}
                      onClick={() => void newWorkspace()}
                    >
                      {PlusIcon}
                      <span>{t("workspace.newWorkspace")}</span>
                    </button>
                  )}
                </div>
              )}

              {recentDocs.length > 0 && client && (
                <div className="workspace-recent-section">
                  <div className="workspace-section-header">
                    <h2>{t("workspace.recentDrawings")}</h2>
                    <span className="workspace-count-pill">
                      {recentDocs.length}
                    </span>
                  </div>
                  <ul className="workspace-doc-grid">
                    {recentDocs.map((item) => {
                      const itemAccent = getAccent(item.wsId);
                      return (
                        <li
                          className="workspace-doc-card"
                          key={`${item.wsId}:${item.id}`}
                          style={workspaceAccentStyle(itemAccent, theme)}
                        >
                          <button
                            className="workspace-doc-card-body"
                            onClick={() =>
                              void navigate(workspaceHash(item.wsId, item.id))
                            }
                          >
                            <div className="workspace-doc-preview">
                              <WorkspaceDocThumbnail
                                ownerWindow={ownerWindow}
                                client={client}
                                ws={item.wsId}
                                doc={item.id}
                                updatedAt={item.updatedAt}
                                theme={theme}
                              />
                            </div>
                            <div className="workspace-doc-card-footer">
                              <strong>{item.name}</strong>
                              <div className="workspace-doc-card-sub">
                                <span className="workspace-ws-badge">
                                  {item.wsName}
                                </span>
                                <small>
                                  {formatRelativeTime(item.updatedAt)}
                                </small>
                              </div>
                            </div>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              {canManage && (
                <div className="workspace-home-trash-section">
                  <button
                    className={`workspace-home-trash${
                      trash ? " is-active" : ""
                    }`}
                    aria-pressed={!!trash}
                    onClick={() =>
                      trash ? setTrash(null) : void run(showTrash)
                    }
                  >
                    {TrashIcon}
                    <span>{t("workspace.workspaceTrash")}</span>
                  </button>
                  {trash && (
                    <div className="workspace-trash-panel workspace-trash-card">
                      {trash.length ? (
                        <ul>
                          {trash.map((entry) => (
                            <li key={entry.trashId}>
                              <div className="workspace-trash-entry-info">
                                <strong>{entry.name}</strong>
                                <small>
                                  {t("workspace.expires", {
                                    date: new Date(
                                      entry.expiresAt,
                                    ).toLocaleDateString(),
                                  })}
                                </small>
                              </div>
                              <button
                                className="workspace-btn-subtle"
                                disabled={busy || entry.expiresAt <= Date.now()}
                                onClick={() =>
                                  void run(async () => {
                                    await client?.request(
                                      `/trash/${entry.trashId}/restore`,
                                      "POST",
                                      {},
                                    );
                                    await showTrash();
                                    bumpLists();
                                  })
                                }
                              >
                                {t("workspace.restore")}
                              </button>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="workspace-list-empty">
                          {t("workspace.emptyTrash")}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}
            </section>
          )}
          {ws && !doc && (
            <section className="workspace-overview">
              <div className="workspace-overview-hero">
                <div className="workspace-overview-hero-left">
                  <span className="workspace-overview-avatar">
                    {activeWorkspace
                      ? getWorkspaceInitial(activeWorkspace.name)
                      : "W"}
                  </span>
                  <div>
                    <h1>{currentFolderName}</h1>
                    <div className="workspace-hero-stats">
                      <span className="workspace-stat-chip">
                        {formatDocCount(
                          normalizedSearch
                            ? visibleDocs.length
                            : documents.length,
                        )}
                      </span>
                      {!normalizedSearch && children.length > 0 && (
                        <span className="workspace-stat-chip">
                          {formatFolderCount(children.length)}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
                {canManage && (
                  <div className="workspace-overview-actions">
                    <button
                      className="workspace-primary"
                      disabled={busy}
                      onClick={() => void newDocument()}
                    >
                      {PlusIcon}
                      <span>{t("workspace.newDocument")}</span>
                    </button>
                    <button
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
                      className="workspace-btn-subtle"
                      disabled={busy}
                      onClick={() => fileInput.current?.click()}
                    >
                      {LoadIcon}
                      <span>{t("workspace.importScene")}</span>
                    </button>
                  </div>
                )}
              </div>

              {!normalizedSearch && children.length > 0 && (
                <div className="workspace-overview-section">
                  <div className="workspace-section-header">
                    <h2>{t("workspace.folders")}</h2>
                    <span className="workspace-count-pill">
                      {children.length}
                    </span>
                  </div>
                  <ul className="workspace-folder-grid">
                    {children.map((folder) => {
                      const itemCount = countFolderItems(folder.id);
                      return (
                        <li className="workspace-folder-card" key={folder.id}>
                          <button
                            className="workspace-folder-card-body"
                            onClick={() => openFolder(folder.id)}
                          >
                            <span
                              className="workspace-folder-icon is-large"
                              aria-hidden="true"
                            />
                            <span className="workspace-folder-card-info">
                              <strong>{folder.name}</strong>
                              <small>{itemCount}</small>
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
                <div className="workspace-overview-section">
                  <div className="workspace-section-header is-toolbar">
                    <div className="workspace-section-title">
                      <h2>{t("workspace.documents")}</h2>
                      <span className="workspace-count-pill">
                        {visibleDocs.length}
                      </span>
                    </div>
                    <div className="workspace-view-controls">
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
                    </div>
                  </div>
                  {viewMode === "grid" ? (
                    <ul className="workspace-doc-grid">
                      {visibleDocs.map((item) => (
                        <li className="workspace-doc-card" key={item.id}>
                          <button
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
                            <div className="workspace-doc-card-footer">
                              <strong>{item.name}</strong>
                              <small>
                                {normalizedSearch && item.folderId
                                  ? `${folderPathLabel(item.folderId)} · `
                                  : ""}
                                {formatRelativeTime(item.updatedAt)}
                              </small>
                            </div>
                          </button>
                          {canManage && (
                            <WorkspaceActionsMenu
                              className="workspace-card-menu"
                              label={t("workspace.itemActions", {
                                name: item.name,
                              })}
                            >
                              <button
                                disabled={busy}
                                onClick={() =>
                                  void rename(item, documentPath(ws, item.id))
                                }
                              >
                                {pencilIcon}
                                <span>{t("workspace.rename")}</span>
                              </button>
                              <button
                                disabled={busy}
                                onClick={() => void move(item, false)}
                              >
                                <span
                                  className="workspace-folder-icon"
                                  aria-hidden="true"
                                />
                                <span>{t("workspace.move")}</span>
                              </button>
                              <button
                                className="workspace-danger"
                                disabled={busy}
                                onClick={() => void remove(item)}
                              >
                                {TrashIcon}
                                <span>{t("workspace.moveToTrash")}</span>
                              </button>
                            </WorkspaceActionsMenu>
                          )}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <ul className="workspace-doc-table">
                      {visibleDocs.map((item) => (
                        <li className="workspace-doc-table-row" key={item.id}>
                          <button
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
                              {normalizedSearch && item.folderId && (
                                <small>{folderPathLabel(item.folderId)}</small>
                              )}
                            </span>
                            <time className="workspace-doc-table-time">
                              {formatRelativeTime(item.updatedAt)}
                            </time>
                          </button>
                          {canManage && (
                            <WorkspaceActionsMenu
                              label={t("workspace.itemActions", {
                                name: item.name,
                              })}
                            >
                              <button
                                disabled={busy}
                                onClick={() =>
                                  void rename(item, documentPath(ws, item.id))
                                }
                              >
                                {pencilIcon}
                                <span>{t("workspace.rename")}</span>
                              </button>
                              <button
                                disabled={busy}
                                onClick={() => void move(item, false)}
                              >
                                <span
                                  className="workspace-folder-icon"
                                  aria-hidden="true"
                                />
                                <span>{t("workspace.move")}</span>
                              </button>
                              <button
                                className="workspace-danger"
                                disabled={busy}
                                onClick={() => void remove(item)}
                              >
                                {TrashIcon}
                                <span>{t("workspace.moveToTrash")}</span>
                              </button>
                            </WorkspaceActionsMenu>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ) : !children.length || normalizedSearch ? (
                <div className="workspace-home-empty">
                  <span className="workspace-empty-icon">{file}</span>
                  <h2>
                    {t(
                      normalizedSearch
                        ? "workspace.noMatches"
                        : "workspace.chooseDocument",
                    )}
                  </h2>
                  {!normalizedSearch && (
                    <p>{t("workspace.emptyWorkspaceHint")}</p>
                  )}
                  {canManage && !normalizedSearch && (
                    <div className="workspace-empty-actions">
                      <button
                        className="workspace-primary"
                        disabled={busy}
                        onClick={() => void newDocument()}
                      >
                        {PlusIcon}
                        <span>{t("workspace.newDocument")}</span>
                      </button>
                      <button
                        className="workspace-btn-subtle"
                        disabled={busy}
                        onClick={() => fileInput.current?.click()}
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
