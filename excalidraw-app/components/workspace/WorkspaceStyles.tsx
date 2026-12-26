import { checkIcon } from "@excalidraw/excalidraw/components/icons";
import { t } from "@excalidraw/excalidraw/i18n";
import { useEffect, useRef, useState } from "react";

import type { Theme } from "@excalidraw/element/types";

export type WorkspaceStyleId = "studio" | "paper" | "editorial" | "terminal";

export const WORKSPACE_STYLE_KEY = "excalidraw-workspace-style";
export const DEFAULT_WORKSPACE_STYLE: WorkspaceStyleId = "studio";

export type WorkspaceStylePreset = {
  id: WorkspaceStyleId;
  labelKey:
    | "workspace.styleStudio"
    | "workspace.stylePaper"
    | "workspace.styleEditorial"
    | "workspace.styleTerminal";
  descKey:
    | "workspace.styleStudioDesc"
    | "workspace.stylePaperDesc"
    | "workspace.styleEditorialDesc"
    | "workspace.styleTerminalDesc";
  swatchesLight: [string, string, string];
  swatchesDark: [string, string, string];
};

export const WORKSPACE_STYLES: WorkspaceStylePreset[] = [
  {
    id: "studio",
    labelKey: "workspace.styleStudio",
    descKey: "workspace.styleStudioDesc",
    swatchesLight: ["#f7f7f5", "#ffffff", "#141413"],
    swatchesDark: ["#0e0e0f", "#18181a", "#f2f2ef"],
  },
  {
    id: "paper",
    labelKey: "workspace.stylePaper",
    descKey: "workspace.stylePaperDesc",
    swatchesLight: ["#faf6ed", "#fffdf8", "#2a2722"],
    swatchesDark: ["#161513", "#211f1b", "#f0ece3"],
  },
  {
    id: "editorial",
    labelKey: "workspace.styleEditorial",
    descKey: "workspace.styleEditorialDesc",
    swatchesLight: ["#fbfbf9", "#f2f0eb", "#2b2926"],
    swatchesDark: ["#171716", "#22211f", "#e6e3dc"],
  },
  {
    id: "terminal",
    labelKey: "workspace.styleTerminal",
    descKey: "workspace.styleTerminalDesc",
    swatchesLight: ["#f1f3ef", "#0b7a5c", "#20382b"],
    swatchesDark: ["#080b0e", "#22c55e", "#38bdf8"],
  },
];

export const isWorkspaceStyleId = (
  value: string | null | undefined,
): value is WorkspaceStyleId =>
  WORKSPACE_STYLES.some((preset) => preset.id === value);

export const resolveWorkspaceStyleId = (
  value: string | null | undefined,
): WorkspaceStyleId => {
  if (isWorkspaceStyleId(value)) {
    return value;
  }
  if (value === "sketch") {
    return "paper";
  }
  return DEFAULT_WORKSPACE_STYLE;
};

export const getWorkspaceStylePreset = (
  id: WorkspaceStyleId,
): WorkspaceStylePreset =>
  WORKSPACE_STYLES.find((preset) => preset.id === id) ?? WORKSPACE_STYLES[0];

export const PaletteIcon = (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.9"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M12 21a9 9 0 1 1 9-9c0 2.5-2 4-4 4h-1.5a1.5 1.5 0 0 0-1.1 2.5c.3.3.6.7.6 1.1a1.4 1.4 0 0 1-1.4 1.4Z" />
    <circle cx="8" cy="11.5" r="1" fill="currentColor" stroke="none" />
    <circle cx="10.5" cy="7.5" r="1" fill="currentColor" stroke="none" />
    <circle cx="15.5" cy="8.5" r="1" fill="currentColor" stroke="none" />
  </svg>
);

export const WorkspaceStyleSwatches = ({
  preset,
  theme,
}: {
  preset: WorkspaceStylePreset;
  theme: Theme;
}) => {
  const colors = theme === "dark" ? preset.swatchesDark : preset.swatchesLight;
  return (
    <span className="workspace-style-swatches" aria-hidden="true">
      {colors.map((hex, index) => (
        <i key={`${preset.id}-${index}`} style={{ backgroundColor: hex }} />
      ))}
    </span>
  );
};

export const WorkspaceStyleOptions = ({
  styleId,
  theme,
  onSelect,
}: {
  styleId: WorkspaceStyleId;
  theme: Theme;
  onSelect: (next: WorkspaceStyleId) => void;
}) => (
  <>
    {WORKSPACE_STYLES.map((preset) => {
      const isSelected = preset.id === styleId;
      return (
        <button
          key={preset.id}
          type="button"
          role="menuitemradio"
          aria-checked={isSelected}
          className={`workspace-style-option${
            isSelected ? " is-selected" : ""
          }`}
          onClick={() => onSelect(preset.id)}
        >
          <WorkspaceStyleSwatches preset={preset} theme={theme} />
          <span className="workspace-style-option-text">
            <span className="workspace-style-option-name">
              {t(preset.labelKey)}
            </span>
            <small>{t(preset.descKey)}</small>
          </span>
          {isSelected && (
            <span className="workspace-style-option-check">{checkIcon}</span>
          )}
        </button>
      );
    })}
  </>
);

export const WorkspaceStyleSwitcher = ({
  styleId,
  theme,
  onSelect,
}: {
  styleId: WorkspaceStyleId;
  theme: Theme;
  onSelect: (next: WorkspaceStyleId) => void;
}) => {
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const element = detailsRef.current;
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

  const active = getWorkspaceStylePreset(styleId);
  const activeSwatch =
    theme === "dark" ? active.swatchesDark[2] : active.swatchesLight[2];

  return (
    <details
      ref={detailsRef}
      className="workspace-style-picker"
      onToggle={(event) => setOpen(event.currentTarget.open)}
      onKeyDown={(event) => {
        if (event.key === "Escape" && event.currentTarget.open) {
          event.currentTarget.open = false;
          event.currentTarget.querySelector("summary")?.focus();
          event.stopPropagation();
        }
      }}
    >
      <summary
        className="workspace-style-trigger"
        aria-label={t("workspace.style")}
        title={`${t("workspace.style")}: ${t(active.labelKey)}`}
      >
        {PaletteIcon}
        <span
          className="workspace-style-trigger-dot"
          style={{ backgroundColor: activeSwatch }}
          aria-hidden="true"
        />
      </summary>
      <div
        className="workspace-style-popover"
        role="menu"
        aria-label={t("workspace.style")}
      >
        <div className="workspace-style-popover-header">
          {t("workspace.style")}
        </div>
        <WorkspaceStyleOptions
          styleId={styleId}
          theme={theme}
          onSelect={(next) => {
            onSelect(next);
            if (detailsRef.current) {
              detailsRef.current.open = false;
              detailsRef.current.querySelector("summary")?.focus();
            }
          }}
        />
      </div>
    </details>
  );
};
