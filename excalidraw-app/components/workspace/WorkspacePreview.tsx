import { getNonDeletedElements } from "@excalidraw/element";
import { exportScene } from "@excalidraw/excalidraw";
import { useEffect, useRef, useState } from "react";

import type { Theme } from "@excalidraw/element/types";

import { documentPath } from "../../data/workspace/client";

import type {
  DocumentData,
  WorkspaceClient,
  WorkspaceDocument,
} from "../../data/workspace/client";

export type WorkspaceAccent = {
  id: string;
  color: string;
  soft: string;
  colorDark: string;
  softDark: string;
  gradient: string;
  gradientDark: string;
};

const WORKSPACE_ACCENTS: WorkspaceAccent[] = [
  {
    id: "indigo",
    color: "#5b57d1",
    soft: "#eeedff",
    colorDark: "#a8a5ff",
    softDark: "rgba(168, 165, 255, 0.16)",
    gradient: "linear-gradient(135deg, #6965db 0%, #8f72e8 100%)",
    gradientDark: "linear-gradient(135deg, #6864d8 0%, #9b82f2 100%)",
  },
  {
    id: "teal",
    color: "#0f8a7e",
    soft: "#e4f7f4",
    colorDark: "#5bd4c7",
    softDark: "rgba(91, 212, 199, 0.16)",
    gradient: "linear-gradient(135deg, #109688 0%, #2ab5c4 100%)",
    gradientDark: "linear-gradient(135deg, #159c8e 0%, #44c4d2 100%)",
  },
  {
    id: "amber",
    color: "#c26d10",
    soft: "#fff2e0",
    colorDark: "#f7ba63",
    softDark: "rgba(247, 186, 99, 0.16)",
    gradient: "linear-gradient(135deg, #e07d16 0%, #f0aa35 100%)",
    gradientDark: "linear-gradient(135deg, #d88324 0%, #f7ba63 100%)",
  },
  {
    id: "rose",
    color: "#c93b67",
    soft: "#fdebf1",
    colorDark: "#ff95b4",
    softDark: "rgba(255, 149, 180, 0.16)",
    gradient: "linear-gradient(135deg, #d44270 0%, #ed7491 100%)",
    gradientDark: "linear-gradient(135deg, #c94670 0%, #ff95b4 100%)",
  },
  {
    id: "sky",
    color: "#1b74c7",
    soft: "#e7f3ff",
    colorDark: "#70b9ff",
    softDark: "rgba(112, 185, 255, 0.16)",
    gradient: "linear-gradient(135deg, #2180db 0%, #46a6f5 100%)",
    gradientDark: "linear-gradient(135deg, #257fd4 0%, #70b9ff 100%)",
  },
  {
    id: "emerald",
    color: "#1f8a52",
    soft: "#e6f7ee",
    colorDark: "#6ad89d",
    softDark: "rgba(106, 216, 157, 0.16)",
    gradient: "linear-gradient(135deg, #249b5c 0%, #49c282 100%)",
    gradientDark: "linear-gradient(135deg, #25965b 0%, #6ad89d 100%)",
  },
  {
    id: "violet",
    color: "#7c49c9",
    soft: "#f2ebff",
    colorDark: "#c5a0ff",
    softDark: "rgba(197, 160, 255, 0.16)",
    gradient: "linear-gradient(135deg, #8854d6 0%, #b373e8 100%)",
    gradientDark: "linear-gradient(135deg, #8352d1 0%, #c5a0ff 100%)",
  },
];

export function getWorkspaceAccent(seed: string): WorkspaceAccent {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return WORKSPACE_ACCENTS[hash % WORKSPACE_ACCENTS.length];
}

export function buildWorkspaceAccentMap(
  workspaces: { id: string }[],
): Map<string, WorkspaceAccent> {
  const map = new Map<string, WorkspaceAccent>();
  const used = new Set<string>();
  const ordered = [...workspaces].sort((a, b) => a.id.localeCompare(b.id));
  for (const space of ordered) {
    const preferred = getWorkspaceAccent(space.id);
    if (!used.has(preferred.id)) {
      used.add(preferred.id);
      map.set(space.id, preferred);
      continue;
    }
    const startIdx = WORKSPACE_ACCENTS.indexOf(preferred);
    let chosen = preferred;
    for (let step = 1; step < WORKSPACE_ACCENTS.length; step++) {
      const candidate =
        WORKSPACE_ACCENTS[(startIdx + step) % WORKSPACE_ACCENTS.length];
      if (!used.has(candidate.id)) {
        chosen = candidate;
        used.add(candidate.id);
        break;
      }
    }
    map.set(space.id, chosen);
  }
  return map;
}

export function workspaceAccentStyle(
  accent: WorkspaceAccent,
  theme: Theme,
): React.CSSProperties {
  return {
    "--ws-accent": theme === "dark" ? accent.colorDark : accent.color,
    "--ws-accent-soft": theme === "dark" ? accent.softDark : accent.soft,
    "--ws-accent-gradient":
      theme === "dark" ? accent.gradientDark : accent.gradient,
    "--ws-badge-fg": theme === "dark" ? accent.colorDark : accent.color,
    "--ws-badge-bg": theme === "dark" ? accent.softDark : accent.soft,
  } as React.CSSProperties;
}

export function getWorkspaceInitial(name: string) {
  const trimmed = name.trim();
  if (!trimmed) {
    return "W";
  }
  return Array.from(trimmed)[0].toLocaleUpperCase();
}

// Cache rendered SVG markup in memory keyed by store/ws/doc/updatedAt/theme
const previewCache = new Map<string, string>();
const MAX_CONCURRENT_PREVIEWS = 4;
let activePreviews = 0;
const previewQueue: (() => void)[] = [];

function schedulePreview<T>(task: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const run = () => {
      activePreviews++;
      task()
        .then(resolve, reject)
        .finally(() => {
          activePreviews--;
          const next = previewQueue.shift();
          if (next) {
            next();
          }
        });
    };
    if (activePreviews < MAX_CONCURRENT_PREVIEWS) {
      run();
    } else {
      previewQueue.push(run);
    }
  });
}

const EmptySketchGraphic = () => (
  <svg
    className="workspace-empty-sketch"
    viewBox="0 0 180 100"
    fill="none"
    aria-hidden="true"
  >
    <rect
      x="34"
      y="22"
      width="58"
      height="36"
      rx="8"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeDasharray="4 4"
    />
    <circle
      cx="126"
      cy="58"
      r="18"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeDasharray="4 4"
    />
    <path
      d="M92 40 C108 38, 112 40, 115 44"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
    />
    <path
      d="M52 72 Q68 62, 82 70 T102 68"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      opacity="0.7"
    />
  </svg>
);

type PreviewProps = {
  ownerWindow: Window;
  client: WorkspaceClient;
  ws: string;
  doc: string;
  updatedAt: string;
  theme: Theme;
  compact?: boolean;
};

export const WorkspaceDocThumbnail = ({
  ownerWindow,
  client,
  ws,
  doc,
  updatedAt,
  theme,
  compact = false,
}: PreviewProps) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const cacheKey = `${client.storeId}:${ws}:${doc}:${updatedAt}:${theme}`;
  const [visible, setVisible] = useState(false);
  const [state, setState] = useState<"loading" | "ready" | "empty" | "error">(
    () => {
      const cached = previewCache.get(cacheKey);
      if (cached === "EMPTY") {
        return "empty";
      }
      return cached ? "ready" : "loading";
    },
  );
  const [svgHtml, setSvgHtml] = useState<string | null>(() => {
    const cached = previewCache.get(cacheKey);
    return cached && cached !== "EMPTY" ? cached : null;
  });

  useEffect(() => {
    const node = containerRef.current;
    if (!node || visible) {
      return;
    }
    const owner = ownerWindow as Window & typeof globalThis;
    if (!owner.IntersectionObserver) {
      setVisible(true);
      return;
    }
    const observer = new owner.IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "120px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [ownerWindow, visible]);

  useEffect(() => {
    const cached = previewCache.get(cacheKey);
    if (cached === "EMPTY") {
      setSvgHtml(null);
      setState("empty");
      return;
    }
    if (cached) {
      setSvgHtml(cached);
      setState("ready");
      return;
    }
    if (!visible) {
      return;
    }
    let cancelled = false;
    const owner = ownerWindow as Window & typeof globalThis;
    const controller = new owner.AbortController();
    setState("loading");

    void schedulePreview(async () => {
      if (cancelled || controller.signal.aborted) {
        return;
      }
      const data = await client.request<DocumentData>(
        documentPath(ws, doc),
        "GET",
        undefined,
        controller.signal,
      );
      if (cancelled) {
        return;
      }
      const elements = getNonDeletedElements(data.scene?.elements ?? []);
      if (elements.length === 0) {
        previewCache.set(cacheKey, "EMPTY");
        setSvgHtml(null);
        setState("empty");
        return;
      }
      const svg = await exportScene({
        type: "svg",
        data: {
          elements,
          appState: data.scene?.appState ?? {},
          files: data.scene?.files ?? null,
        },
        config: {
          skipInliningFonts: true,
          theme,
          canvasBackgroundColor: false,
          padding: compact ? 12 : 24,
          environment: { document: ownerWindow.document },
        },
      });
      if (cancelled) {
        return;
      }
      svg.querySelector(".style-fonts")?.remove();
      svg.removeAttribute("width");
      svg.removeAttribute("height");
      svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
      svg.style.width = "100%";
      svg.style.height = "100%";
      const markup = svg.outerHTML;
      previewCache.set(cacheKey, markup);
      setSvgHtml(markup);
      setState("ready");
    }).catch(() => {
      if (!cancelled && !controller.signal.aborted) {
        setState("error");
      }
    });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [cacheKey, client, compact, doc, ownerWindow, theme, visible, ws]);

  return (
    <div
      ref={containerRef}
      className={`workspace-thumb${compact ? " is-compact" : ""}`}
      data-state={state}
    >
      {state === "ready" && svgHtml ? (
        <div
          className="workspace-thumb-svg"
          // SVG is produced locally by Excalidraw's own exportScene helper.
          dangerouslySetInnerHTML={{ __html: svgHtml }}
        />
      ) : state === "loading" ? (
        <div className="workspace-thumb-shimmer" aria-hidden="true" />
      ) : (
        <EmptySketchGraphic />
      )}
    </div>
  );
};

export const WorkspaceCardCollage = ({
  ownerWindow,
  client,
  ws,
  docs,
  theme,
}: {
  ownerWindow: Window;
  client: WorkspaceClient;
  ws: string;
  docs: WorkspaceDocument[];
  theme: Theme;
}) => {
  const sample = docs.slice(0, 3);
  if (sample.length === 0) {
    return (
      <div className="workspace-collage" data-count="0" aria-hidden="true">
        <EmptySketchGraphic />
      </div>
    );
  }
  return (
    <div
      className="workspace-collage"
      data-count={String(sample.length)}
      aria-hidden="true"
    >
      {sample.map((item) => (
        <div className="workspace-collage-cell" key={item.id}>
          <WorkspaceDocThumbnail
            ownerWindow={ownerWindow}
            client={client}
            ws={ws}
            doc={item.id}
            updatedAt={item.updatedAt}
            theme={theme}
            compact
          />
        </div>
      ))}
    </div>
  );
};
