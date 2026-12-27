import { checkIcon } from "@excalidraw/excalidraw/components/icons";
import { t } from "@excalidraw/excalidraw/i18n";
import { useEffect, useRef, useState } from "react";

import type { Theme } from "@excalidraw/element/types";
import type { CSSProperties } from "react";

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
    swatchesLight: ["#f2f5fc", "#e7edf9", "#354fbe"],
    swatchesDark: ["#101725", "#151f33", "#abc0ff"],
  },
  {
    id: "paper",
    labelKey: "workspace.stylePaper",
    descKey: "workspace.stylePaperDesc",
    swatchesLight: ["#faf6ed", "#f1ebe0", "#974423"],
    swatchesDark: ["#151412", "#1b1916", "#f5ad84"],
  },
  {
    id: "editorial",
    labelKey: "workspace.styleEditorial",
    descKey: "workspace.styleEditorialDesc",
    swatchesLight: ["#f9f9f6", "#edece7", "#323d83"],
    swatchesDark: ["#151514", "#1b1b19", "#c1c8ff"],
  },
  {
    id: "terminal",
    labelKey: "workspace.styleTerminal",
    descKey: "workspace.styleTerminalDesc",
    swatchesLight: ["#f2f4f0", "#e7ebe4", "#0a6e53"],
    swatchesDark: ["#080b0e", "#0d1217", "#22c55e"],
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

const WorkspaceStylePreview = ({
  preset,
  theme,
}: {
  preset: WorkspaceStylePreset;
  theme: Theme;
}) => {
  const [background, sidebar, accent] =
    theme === "dark" ? preset.swatchesDark : preset.swatchesLight;

  return (
    <span
      className="workspace-style-preview"
      data-style={preset.id}
      aria-hidden="true"
      style={
        {
          "--preview-background": background,
          "--preview-sidebar": sidebar,
          "--preview-accent": accent,
        } as CSSProperties
      }
    >
      <i className="workspace-style-preview-rail" />
      <span className="workspace-style-preview-stage">
        <i className="workspace-style-preview-title" />
        <i className="workspace-style-preview-tile" />
        <i className="workspace-style-preview-tile" />
      </span>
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
          <WorkspaceStylePreview preset={preset} theme={theme} />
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
