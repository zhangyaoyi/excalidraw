import {
  checkIcon,
  CloseIcon,
  file,
  LoadIcon,
  MoonIcon,
  PlusIcon,
  searchIcon,
  SunIcon,
  TrashIcon,
} from "@excalidraw/excalidraw/components/icons";
import { t } from "@excalidraw/excalidraw/i18n";
import { useEffect, useMemo, useRef, useState } from "react";

import type { Theme } from "@excalidraw/element/types";

import { WorkspaceIcon } from "./WorkspaceIcon";
import {
  getWorkspaceAccent,
  getWorkspaceInitial,
  workspaceAccentStyle,
} from "./WorkspacePreview";
import { WORKSPACE_STYLES, WorkspaceStyleSwatches } from "./WorkspaceStyles";

import type { WorkspaceAccent } from "./WorkspacePreview";
import type { WorkspaceStyleId } from "./WorkspaceStyles";

import type {
  Workspace,
  WorkspaceDocument,
  WorkspaceFolder,
} from "../../data/workspace/client";

export type PaletteItem = {
  id: string;
  group: "documents" | "folders" | "workspaces" | "actions" | "styles";
  label: string;
  meta?: string;
  icon: React.ReactNode;
  accentColor?: string;
  onSelect: () => void;
};

type Props = {
  open: boolean;
  onClose: () => void;
  theme: Theme;
  onToggleTheme: () => void;
  stylePreset: WorkspaceStyleId;
  onSelectStyle: (style: WorkspaceStyleId) => void;
  workspaces: Workspace[];
  accentMap?: Map<string, WorkspaceAccent>;
  activeWs?: string;
  documents: WorkspaceDocument[];
  docsByWorkspace?: Record<string, WorkspaceDocument[]>;
  folders: WorkspaceFolder[];
  folderPathLabel: (folderId: string | null) => string;
  canManage: boolean;
  onOpenWorkspace: (wsId: string) => void;
  onOpenDocument: (docId: string) => void;
  onOpenWorkspaceDocument?: (wsId: string, docId: string) => void;
  onOpenFolder: (folderId: string | null) => void;
  onGoHome: () => void;
  onNewWorkspace: () => void;
  onNewDocument?: () => void;
  onNewFolder?: () => void;
  onImportScene?: () => void;
  onOpenTrash?: () => void;
};

export const WorkspacePalette = ({
  open,
  onClose,
  theme,
  onToggleTheme,
  stylePreset,
  onSelectStyle,
  workspaces,
  accentMap,
  activeWs,
  documents,
  docsByWorkspace,
  folders,
  folderPathLabel,
  canManage,
  onOpenWorkspace,
  onOpenDocument,
  onOpenWorkspaceDocument,
  onOpenFolder,
  onGoHome,
  onNewWorkspace,
  onNewDocument,
  onNewFolder,
  onImportScene,
  onOpenTrash,
}: Props) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }
    if (open) {
      setQuery("");
      setActiveIndex(0);
      if (!dialog.open) {
        dialog.showModal();
      }
      inputRef.current?.focus();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  const items = useMemo<PaletteItem[]>(() => {
    const list: PaletteItem[] = [];
    const workspaceNameById = new Map(
      workspaces.map((space) => [space.id, space.name]),
    );
    const seenDocs = new Set<string>();

    if (activeWs) {
      for (const doc of documents) {
        seenDocs.add(`${activeWs}:${doc.id}`);
        list.push({
          id: `doc:${activeWs}:${doc.id}`,
          group: "documents",
          label: doc.name,
          meta: doc.folderId
            ? folderPathLabel(doc.folderId)
            : workspaceNameById.get(activeWs),
          icon: file,
          onSelect: () => onOpenDocument(doc.id),
        });
      }
      for (const folder of folders) {
        list.push({
          id: `folder:${folder.id}`,
          group: "folders",
          label: folder.name,
          meta: folder.parentId ? folderPathLabel(folder.parentId) : undefined,
          icon: <span className="workspace-folder-icon" aria-hidden="true" />,
          onSelect: () => onOpenFolder(folder.id),
        });
      }
    }

    if (docsByWorkspace && onOpenWorkspaceDocument) {
      for (const space of workspaces) {
        if (space.id === activeWs && documents.length > 0) {
          continue;
        }
        const spaceDocs = docsByWorkspace[space.id] ?? [];
        for (const doc of spaceDocs) {
          const key = `${space.id}:${doc.id}`;
          if (seenDocs.has(key)) {
            continue;
          }
          seenDocs.add(key);
          list.push({
            id: `doc:${key}`,
            group: "documents",
            label: doc.name,
            meta: space.name,
            icon: file,
            onSelect: () => onOpenWorkspaceDocument(space.id, doc.id),
          });
        }
      }
    }

    for (const space of workspaces) {
      const accent = accentMap?.get(space.id) ?? getWorkspaceAccent(space.id);
      list.push({
        id: `ws:${space.id}`,
        group: "workspaces",
        label: space.name,
        meta:
          space.id === activeWs
            ? t("workspace.activeWorkspace")
            : space.docCount === 1
            ? t("workspace.documentCountOne")
            : t("workspace.documentCount", { count: space.docCount }),
        icon: (
          <span
            className="workspace-monogram is-sm"
            style={workspaceAccentStyle(accent, theme)}
            aria-hidden="true"
          >
            {getWorkspaceInitial(space.name)}
          </span>
        ),
        onSelect: () => onOpenWorkspace(space.id),
      });
    }
    if (canManage && activeWs && onNewDocument) {
      list.push({
        id: "act:new-doc",
        group: "actions",
        label: t("workspace.newDocument"),
        icon: PlusIcon,
        onSelect: onNewDocument,
      });
    }
    if (canManage && activeWs && onNewFolder) {
      list.push({
        id: "act:new-folder",
        group: "actions",
        label: t("workspace.newFolder"),
        icon: <span className="workspace-folder-icon" aria-hidden="true" />,
        onSelect: onNewFolder,
      });
    }
    if (canManage && activeWs && onImportScene) {
      list.push({
        id: "act:import",
        group: "actions",
        label: t("workspace.importScene"),
        icon: LoadIcon,
        onSelect: onImportScene,
      });
    }
    if (canManage) {
      list.push({
        id: "act:new-ws",
        group: "actions",
        label: t("workspace.newWorkspace"),
        icon: PlusIcon,
        onSelect: onNewWorkspace,
      });
    }
    if (activeWs) {
      list.push({
        id: "act:home",
        group: "actions",
        label: t("workspace.allWorkspaces"),
        icon: WorkspaceIcon,
        onSelect: onGoHome,
      });
    }
    if (canManage && onOpenTrash) {
      list.push({
        id: "act:trash",
        group: "actions",
        label: t("workspace.trash"),
        icon: TrashIcon,
        onSelect: onOpenTrash,
      });
    }
    list.push({
      id: "act:theme",
      group: "actions",
      label: theme === "dark" ? t("buttons.lightMode") : t("buttons.darkMode"),
      icon: theme === "dark" ? SunIcon : MoonIcon,
      onSelect: onToggleTheme,
    });
    for (const preset of WORKSPACE_STYLES) {
      const isSelected = preset.id === stylePreset;
      list.push({
        id: `style:${preset.id}`,
        group: "styles",
        label: t(preset.labelKey),
        meta: isSelected ? undefined : t(preset.descKey),
        icon: isSelected ? (
          checkIcon
        ) : (
          <WorkspaceStyleSwatches preset={preset} theme={theme} />
        ),
        onSelect: () => onSelectStyle(preset.id),
      });
    }
    return list;
  }, [
    accentMap,
    activeWs,
    canManage,
    docsByWorkspace,
    documents,
    folderPathLabel,
    folders,
    onGoHome,
    onImportScene,
    onNewDocument,
    onNewFolder,
    onNewWorkspace,
    onOpenDocument,
    onOpenFolder,
    onOpenTrash,
    onOpenWorkspace,
    onOpenWorkspaceDocument,
    onSelectStyle,
    onToggleTheme,
    stylePreset,
    theme,
    workspaces,
  ]);

  const normalized = query.trim().toLocaleLowerCase();
  const filtered = useMemo(() => {
    if (!normalized) {
      return items;
    }
    return items.filter(
      (item) =>
        item.label.toLocaleLowerCase().includes(normalized) ||
        item.meta?.toLocaleLowerCase().includes(normalized),
    );
  }, [items, normalized]);

  useEffect(() => {
    setActiveIndex(0);
  }, [normalized]);

  if (!open) {
    return null;
  }

  const groups: { key: PaletteItem["group"]; title: string }[] = [
    { key: "documents", title: t("workspace.documents") },
    { key: "folders", title: t("workspace.folders") },
    { key: "workspaces", title: t("workspace.title") },
    { key: "actions", title: t("workspace.quickActions") },
    { key: "styles", title: t("workspace.style") },
  ];

  const selectItem = (item: PaletteItem) => {
    onClose();
    item.onSelect();
  };

  let flatIndex = 0;

  return (
    <dialog
      ref={dialogRef}
      className="workspace-palette"
      aria-label={t("workspace.quickOpen")}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === dialogRef.current) {
          onClose();
        }
      }}
    >
      <div className="workspace-palette-inner">
        <div className="workspace-palette-search">
          {searchIcon}
          <input
            ref={inputRef}
            type="search"
            placeholder={t("workspace.searchPlaceholder")}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                setActiveIndex((prev) =>
                  filtered.length ? (prev + 1) % filtered.length : 0,
                );
              } else if (event.key === "ArrowUp") {
                event.preventDefault();
                setActiveIndex((prev) =>
                  filtered.length
                    ? (prev - 1 + filtered.length) % filtered.length
                    : 0,
                );
              } else if (event.key === "Enter" && filtered[activeIndex]) {
                event.preventDefault();
                selectItem(filtered[activeIndex]);
              }
            }}
          />
          <button
            type="button"
            className="workspace-icon-button"
            aria-label={t("buttons.close")}
            onClick={onClose}
          >
            {CloseIcon}
          </button>
        </div>

        <div className="workspace-palette-results" role="listbox">
          {filtered.length === 0 ? (
            <p className="workspace-palette-empty">
              {t("workspace.noResults")}
            </p>
          ) : (
            groups.map((group) => {
              const groupItems = filtered.filter(
                (item) => item.group === group.key,
              );
              if (!groupItems.length) {
                return null;
              }
              return (
                <div className="workspace-palette-group" key={group.key}>
                  <div className="workspace-palette-group-title">
                    {group.title}
                  </div>
                  {groupItems.map((item) => {
                    const currentIdx = flatIndex++;
                    const isActive = currentIdx === activeIndex;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        role="option"
                        aria-selected={isActive}
                        className={`workspace-palette-item${
                          isActive ? " is-selected" : ""
                        }`}
                        onMouseEnter={() => setActiveIndex(currentIdx)}
                        onClick={() => selectItem(item)}
                      >
                        <span
                          className="workspace-palette-item-icon"
                          style={
                            item.accentColor
                              ? { color: item.accentColor }
                              : undefined
                          }
                        >
                          {item.icon}
                        </span>
                        <span className="workspace-palette-item-label">
                          {item.label}
                        </span>
                        {item.meta && (
                          <span className="workspace-palette-item-meta">
                            {item.meta}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              );
            })
          )}
        </div>

        <footer className="workspace-palette-footer">
          <span>
            <kbd>↑↓</kbd> {t("workspace.navigateHint")}
          </span>
          <span>
            <kbd>↵</kbd> {t("workspace.openHint")}
          </span>
          <span>
            <kbd>Esc</kbd> {t("workspace.closeHint")}
          </span>
        </footer>
      </div>
    </dialog>
  );
};
