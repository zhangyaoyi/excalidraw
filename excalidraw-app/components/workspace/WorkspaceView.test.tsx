import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { vi } from "vitest";

import { WorkspaceView } from "./WorkspaceView";

const WS_LLM = "569eb601-2b46-4cab-b9d4-e9522982fce4";
const WS_DESIGN = "578d7a90-795b-431f-92b6-4252919c7cea";
const DOC_AGENT = "11111111-1111-4111-8111-111111111111";
const DOC_FLOW = "22222222-2222-4222-8222-222222222222";
const DOC_WIRE = "33333333-3333-4333-8333-333333333333";
const DOC_CREATED = "44444444-4444-4444-8444-444444444444";
const FOLDER_SPECS = "55555555-5555-4555-8555-555555555555";

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function setupMockWindow() {
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";

      if (url === "/api/backup") {
        return jsonResponse({
          enabled: false,
          state: "idle",
          lastPushAt: null,
          lastError: null,
        });
      }
      if (url === "/api/workspaces" && method === "GET") {
        return jsonResponse({
          workspaces: [
            {
              id: WS_LLM,
              name: "LLM",
              docCount: 1,
              createdAt: "2026-12-24T05:26:30.828Z",
              metaRevision: "rev-ws-1",
            },
            {
              id: WS_DESIGN,
              name: "Product Design",
              docCount: 2,
              createdAt: "2026-12-25T08:00:00.000Z",
              metaRevision: "rev-ws-2",
            },
          ],
        });
      }
      if (url === `/api/workspaces/${WS_LLM}/docs` && method === "GET") {
        return jsonResponse({
          docs: [
            {
              id: DOC_AGENT,
              name: "Agent Architecture",
              updatedAt: "2026-12-27T01:00:00.000Z",
              createdAt: "2026-12-24T06:00:00.000Z",
              folderId: null,
              metaRevision: "rev-doc-1",
            },
          ],
        });
      }
      if (url === `/api/workspaces/${WS_LLM}/docs` && method === "POST") {
        return jsonResponse(
          {
            doc: {
              id: DOC_CREATED,
              name: "Untitled",
              updatedAt: "2026-12-27T02:00:00.000Z",
              createdAt: "2026-12-27T02:00:00.000Z",
              folderId: null,
              metaRevision: "rev-doc-new",
            },
          },
          201,
        );
      }
      if (url === `/api/workspaces/${WS_DESIGN}/docs` && method === "GET") {
        return jsonResponse({
          docs: [
            {
              id: DOC_FLOW,
              name: "Onboarding Flow",
              updatedAt: "2026-12-27T01:30:00.000Z",
              createdAt: "2026-12-26T06:00:00.000Z",
              folderId: null,
              metaRevision: "rev-doc-2",
            },
            {
              id: DOC_WIRE,
              name: "Canvas Wireframe",
              updatedAt: "2026-12-26T12:00:00.000Z",
              createdAt: "2026-12-26T10:00:00.000Z",
              folderId: FOLDER_SPECS,
              metaRevision: "rev-doc-3",
            },
          ],
        });
      }
      if (url === `/api/workspaces/${WS_DESIGN}/folders` && method === "GET") {
        return jsonResponse({
          folders: [
            {
              id: FOLDER_SPECS,
              name: "Specs",
              parentId: null,
              createdAt: "2026-12-26T09:00:00.000Z",
              metaRevision: "rev-folder-1",
            },
          ],
        });
      }
      if (url.includes("/docs/")) {
        return jsonResponse({
          doc: {
            id: DOC_AGENT,
            name: "Agent Architecture",
            updatedAt: "2026-12-27T01:00:00.000Z",
            createdAt: "2026-12-24T06:00:00.000Z",
            folderId: null,
            metaRevision: "rev-doc-1",
          },
          revision: "scene-rev-1",
          scene: { type: "excalidraw", version: 2, elements: [], appState: {} },
        });
      }
      return jsonResponse({});
    },
  );

  const originalFetch = window.fetch;
  window.fetch = fetchMock as unknown as typeof window.fetch;
  return {
    fetchMock,
    restore: () => {
      window.fetch = originalFetch;
    },
  };
}

describe("WorkspaceView unified browser", () => {
  test("shows persistent workspace sidebar and direct document shelves on #ws without intermediate jump", async () => {
    const { restore } = setupMockWindow();
    const navigate = vi.fn(async () => {});
    const guard = { current: null };

    try {
      const { container } = render(
        <WorkspaceView
          ownerWindow={window}
          hash="#ws"
          checked={true}
          health={{ storeId: "store-1", authRequired: false }}
          token=""
          setToken={() => {}}
          navigate={navigate}
          refresh={async () => {}}
          guard={guard}
        />,
      );

      // Left sidebar lists both workspaces clearly
      const sidebar = container.querySelector("aside.workspace-sidebar");
      expect(sidebar).not.toBeNull();
      expect(
        await within(sidebar as HTMLElement).findByRole("button", {
          name: /LLM/,
        }),
      ).toBeInTheDocument();
      expect(
        within(sidebar as HTMLElement).getByRole("button", {
          name: /Product Design/,
        }),
      ).toBeInTheDocument();

      // Main stage renders structured workspace shelves with their documents directly inside
      expect(await screen.findByText("Agent Architecture")).toBeInTheDocument();
      expect(await screen.findByText("Onboarding Flow")).toBeInTheDocument();

      const shelves = container.querySelectorAll("article.workspace-shelf");
      expect(shelves).toHaveLength(2);

      // Clicking a document inside a workspace shelf opens the canvas directly in one click
      fireEvent.click(screen.getByText("Agent Architecture"));
      expect(navigate).toHaveBeenCalledWith(`#ws=${WS_LLM},${DOC_AGENT}`);

      // Clicking "+ New document" on a workspace shelf creates directly in that workspace
      const llmShelf = shelves[0] as HTMLElement;
      fireEvent.click(
        within(llmShelf).getByRole("button", { name: "New document" }),
      );
      await waitFor(() => {
        expect(navigate).toHaveBeenCalledWith(`#ws=${WS_LLM},${DOC_CREATED}`);
      });
    } finally {
      restore();
    }
  });

  test("filters workspaces and documents inline on #ws and keeps persistent sidebar on #ws=<id>", async () => {
    const { restore } = setupMockWindow();
    const navigate = vi.fn(async () => {});
    const guard = { current: null };

    try {
      const { container, rerender } = render(
        <WorkspaceView
          ownerWindow={window}
          hash="#ws"
          checked={true}
          health={{ storeId: "store-1", authRequired: false }}
          token=""
          setToken={() => {}}
          navigate={navigate}
          refresh={async () => {}}
          guard={guard}
        />,
      );

      expect(await screen.findByText("Onboarding Flow")).toBeInTheDocument();

      const filterInput = screen.getByPlaceholderText(
        "Filter workspaces or documents…",
      );
      fireEvent.change(filterInput, { target: { value: "Wireframe" } });

      expect(screen.getByText("Canvas Wireframe")).toBeInTheDocument();
      expect(screen.queryByText("Agent Architecture")).not.toBeInTheDocument();

      // Focusing a single workspace keeps the sidebar anchored and expands inline folder tree
      rerender(
        <WorkspaceView
          ownerWindow={window}
          hash={`#ws=${WS_DESIGN}`}
          checked={true}
          health={{ storeId: "store-1", authRequired: false }}
          token=""
          setToken={() => {}}
          navigate={navigate}
          refresh={async () => {}}
          guard={guard}
        />,
      );

      const sidebar = container.querySelector(
        "aside.workspace-sidebar",
      ) as HTMLElement;
      expect(sidebar).not.toBeNull();
      const activeWsBtn = await within(sidebar).findByRole("button", {
        name: /Product Design/,
      });
      expect(activeWsBtn).toHaveAttribute("aria-current", "page");

      // Nested folder tree appears right under the active workspace in the sidebar
      expect(
        await within(sidebar).findByRole("button", { name: /Specs/ }),
      ).toBeInTheDocument();

      // Focused stage shows explicit breadcrumb back to All workspaces + inline search
      const crumbs = container.querySelector(
        "nav.workspace-breadcrumbs",
      ) as HTMLElement;
      expect(
        within(crumbs).getByRole("button", { name: "All workspaces" }),
      ).toBeInTheDocument();
      expect(
        screen.getByPlaceholderText("Search in Product Design…"),
      ).toBeInTheDocument();
    } finally {
      restore();
    }
  });

  test("collapses and expands workspace shelves in list view and auto-expands matches when filtering", async () => {
    const { restore } = setupMockWindow();
    const navigate = vi.fn(async () => {});
    const guard = { current: null };

    try {
      window.localStorage.setItem("excalidraw-workspace-view", "list");
      window.localStorage.removeItem("excalidraw-workspace-collapsed");

      const { container } = render(
        <WorkspaceView
          ownerWindow={window}
          hash="#ws"
          checked={true}
          health={{ storeId: "store-1", authRequired: false }}
          token=""
          setToken={() => {}}
          navigate={navigate}
          refresh={async () => {}}
          guard={guard}
        />,
      );

      expect(await screen.findByText("Agent Architecture")).toBeInTheDocument();
      expect(
        container.querySelector(".workspace-shelves.is-list"),
      ).not.toBeNull();

      const shelves = container.querySelectorAll("article.workspace-shelf");
      const llmShelf = shelves[0] as HTMLElement;
      const collapseBtn = within(llmShelf).getByRole("button", {
        name: "Collapse workspace",
      });
      expect(collapseBtn).toHaveAttribute("aria-expanded", "true");

      fireEvent.click(collapseBtn);
      expect(
        within(llmShelf).queryByText("Agent Architecture"),
      ).not.toBeInTheDocument();
      expect(
        within(llmShelf).getByRole("button", { name: "Expand workspace" }),
      ).toHaveAttribute("aria-expanded", "false");

      // Filtering auto-expands collapsed shelves so matches are never hidden
      const filterInput = screen.getByPlaceholderText(
        "Filter workspaces or documents…",
      );
      fireEvent.change(filterInput, { target: { value: "Agent" } });
      expect(screen.getByText("Agent Architecture")).toBeInTheDocument();

      // Clearing filter restores the collapsed state
      fireEvent.change(filterInput, { target: { value: "" } });
      expect(screen.queryByText("Agent Architecture")).not.toBeInTheDocument();
    } finally {
      window.localStorage.removeItem("excalidraw-workspace-view");
      window.localStorage.removeItem("excalidraw-workspace-collapsed");
      restore();
    }
  });
});
