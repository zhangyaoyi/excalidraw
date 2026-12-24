import { useEffect, useRef, useState } from "react";

import { LocalData } from "../../data/LocalData";
import {
  workspaceHealth,
  workspaceHash,
  isWorkspaceHash,
  normalizeWorkspaceHash,
} from "../../data/workspace/client";

import { WorkspaceView } from "./WorkspaceView";

import "./workspace.scss";

type Health = Awaited<ReturnType<typeof workspaceHealth>>;

export const WorkspaceShell = ({
  renderExternalEditor,
}: {
  renderExternalEditor: (openWorkspace?: () => void) => React.ReactNode;
}) => {
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  const ownerWindow = node?.ownerDocument.defaultView;
  const [hash, setHash] = useState<string>();
  const [health, setHealth] = useState<Health>();
  const [token, setToken] = useState("");
  const [checked, setChecked] = useState(false);
  const guard = useRef<(() => Promise<boolean>) | null>(null);
  const current = useRef("");
  const navigating = useRef(false);

  const refresh = async (signal?: AbortSignal) => {
    if (!ownerWindow) {
      return;
    }
    try {
      const data = await workspaceHealth(ownerWindow, signal);
      setHealth(data);
      try {
        ownerWindow.localStorage.setItem(
          "excalidraw-workspace-store",
          data.storeId,
        );
      } catch {
        // The service remains available even when browser storage is disabled.
      }
    } catch {
      if (!signal?.aborted) {
        setHealth(undefined);
      }
    } finally {
      if (!signal?.aborted) {
        setChecked(true);
      }
    }
  };

  useEffect(() => {
    if (!ownerWindow) {
      return;
    }
    const controller = new AbortController();
    current.current = normalizeWorkspaceHash(ownerWindow.location.hash);
    if (ownerWindow.location.hash !== current.current) {
      ownerWindow.history.replaceState(null, "", current.current);
    }
    setHash(current.current);
    void refresh(controller.signal);
    return () => controller.abort();
    // Only probe on mount. The Retry button can explicitly refresh readiness.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ownerWindow]);

  useEffect(() => {
    if (!ownerWindow) {
      return;
    }
    const onHash = async () => {
      const rawHash = ownerWindow.location.hash;
      const target = normalizeWorkspaceHash(rawHash);
      if (navigating.current) {
        ownerWindow.history.replaceState(null, "", current.current || "#");
        return;
      }
      if (target === current.current) {
        if (rawHash !== target) {
          ownerWindow.history.replaceState(null, "", target);
        }
        return;
      }
      if (isWorkspaceHash(current.current)) {
        navigating.current = true;
        const leave = await guard.current?.();
        navigating.current = false;
        if (leave === false) {
          ownerWindow.history.replaceState(null, "", current.current);
          return;
        }
      }
      if (!isWorkspaceHash(current.current) && isWorkspaceHash(target)) {
        LocalData.flushSave();
      }
      if (rawHash !== target) {
        ownerWindow.history.replaceState(null, "", target);
      }
      current.current = target;
      setHash(target);
    };
    ownerWindow.addEventListener("hashchange", onHash);
    return () => ownerWindow.removeEventListener("hashchange", onHash);
  }, [ownerWindow]);

  const navigate = async (target: string) => {
    if (!ownerWindow || navigating.current || target === current.current) {
      return;
    }
    navigating.current = true;
    try {
      if ((await guard.current?.()) === false) {
        return;
      }
      if (!isWorkspaceHash(current.current)) {
        LocalData.flushSave();
      }
      ownerWindow.history.pushState(null, "", target || "#");
      current.current = target;
      setHash(target);
    } finally {
      navigating.current = false;
    }
  };

  return (
    <div className="workspace-shell" ref={setNode}>
      {hash !== undefined && isWorkspaceHash(hash) && ownerWindow ? (
        <WorkspaceView
          ownerWindow={ownerWindow}
          hash={hash}
          health={health}
          checked={checked}
          token={token}
          setToken={setToken}
          navigate={navigate}
          refresh={refresh}
          guard={guard}
        />
      ) : hash !== undefined ? (
        renderExternalEditor(
          health ? () => void navigate(workspaceHash()) : undefined,
        )
      ) : null}
    </div>
  );
};
