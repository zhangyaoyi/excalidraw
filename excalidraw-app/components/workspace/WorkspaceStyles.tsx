import { checkIcon } from "@excalidraw/excalidraw/components/icons";
import { t } from "@excalidraw/excalidraw/i18n";
import { useEffect, useRef, useState } from "react";

import type { Theme } from "@excalidraw/element/types";

export type WorkspaceStyleId =
  | "sketch"
  | "editorial"
  | "studio"
  | "blueprint"
  | "glass"
  | "terminal"
  | "bento";

export const WORKSPACE_STYLE_KEY = "excalidraw-workspace-style";
export const DEFAULT_WORKSPACE_STYLE: WorkspaceStyleId = "sketch";

export type WorkspaceStylePreset = {
  id: WorkspaceStyleId;
  code: string;
  labelKey:
    | "workspace.styleSketch"
    | "workspace.styleEditorial"
    | "workspace.styleStudio"
    | "workspace.styleBlueprint"
    | "workspace.styleGlass"
    | "workspace.styleTerminal"
    | "workspace.styleBento";
  descKey:
    | "workspace.styleSketchDesc"
    | "workspace.styleEditorialDesc"
    | "workspace.styleStudioDesc"
    | "workspace.styleBlueprintDesc"
    | "workspace.styleGlassDesc"
    | "workspace.styleTerminalDesc"
    | "workspace.styleBentoDesc";
  swatchesLight: [string, string, string];
  swatchesDark: [string, string, string];
};

export const WORKSPACE_STYLES: WorkspaceStylePreset[] = [
  {
    id: "sketch",
    code: "A",
    labelKey: "workspace.styleSketch",
    descKey: "workspace.styleSketchDesc",
    swatchesLight: ["#faf8f3", "#6965db", "#fff3bf"],
    swatchesDark: ["#17171c", "#a8a5ff", "#f5c642"],
  },
  {
    id: "editorial",
    code: "C",
    labelKey: "workspace.styleEditorial",
    descKey: "workspace.styleEditorialDesc",
    swatchesLight: ["#fbfbfa", "#f4f2ed", "#2f2d2a"],
    swatchesDark: ["#191918", "#252422", "#e6e3dc"],
  },
  {
    id: "studio",
    code: "D",
    labelKey: "workspace.styleStudio",
    descKey: "workspace.styleStudioDesc",
    swatchesLight: ["#eceef2", "#ffffff", "#6965db"],
    swatchesDark: ["#18191d", "#24252c", "#7c78f2"],
  },
  {
    id: "blueprint",
    code: "F",
    labelKey: "workspace.styleBlueprint",
    descKey: "workspace.styleBlueprintDesc",
    swatchesLight: ["#f2f6fa", "#1d569e", "#d9381e"],
    swatchesDark: ["#0a1b30", "#5da9ff", "#ffb703"],
  },
  {
    id: "glass",
    code: "G",
    labelKey: "workspace.styleGlass",
    descKey: "workspace.styleGlassDesc",
    swatchesLight: ["#eef2f9", "#007aff", "#c49bff"],
    swatchesDark: ["#0f121b", "#0a84ff", "#8b5cf6"],
  },
  {
    id: "terminal",
    code: "H",
    labelKey: "workspace.styleTerminal",
    descKey: "workspace.styleTerminalDesc",
    swatchesLight: ["#f1f3ef", "#0b7a5c", "#20382b"],
    swatchesDark: ["#080b0e", "#22c55e", "#38bdf8"],
  },
  {
    id: "bento",
    code: "J",
    labelKey: "workspace.styleBento",
    descKey: "workspace.styleBentoDesc",
    swatchesLight: ["#ede9e1", "#ffffff", "#ea580c"],
    swatchesDark: ["#141416", "#232328", "#ff7324"],
  },
];

export const isWorkspaceStyleId = (
  value: string | null | undefined,
): value is WorkspaceStyleId =>
  WORKSPACE_STYLES.some((preset) => preset.id === value);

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
    theme === "dark" ? active.swatchesDark[1] : active.swatchesLight[1];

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
              onClick={() => {
                onSelect(preset.id);
                if (detailsRef.current) {
                  detailsRef.current.open = false;
                  detailsRef.current.querySelector("summary")?.focus();
                }
              }}
            >
              <WorkspaceStyleSwatches preset={preset} theme={theme} />
              <span className="workspace-style-option-text">
                <span className="workspace-style-option-name">
                  <span className="workspace-style-option-code">
                    {preset.code}
                  </span>
                  <span>{t(preset.labelKey)}</span>
                </span>
                <small>{t(preset.descKey)}</small>
              </span>
              {isSelected && (
                <span className="workspace-style-option-check">
                  {checkIcon}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </details>
  );
};
