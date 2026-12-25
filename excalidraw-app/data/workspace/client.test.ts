import { WorkspaceClient } from "./client";

const status = {
  enabled: true,
  state: "idle",
  lastPushAt: "2026-12-25T00:00:00.000Z",
  lastError: null,
};

describe("WorkspaceClient backup status", () => {
  test("uses the workspace authentication headers", async () => {
    const fetch = vi.fn(async () => Response.json(status));
    const client = new WorkspaceClient(
      { fetch } as unknown as Window,
      "store",
      "token",
    );

    await expect(client.backupStatus()).resolves.toEqual(status);
    expect(fetch).toHaveBeenCalledWith(
      "/api/backup",
      expect.objectContaining({
        headers: expect.objectContaining({
          "X-Workspace-Store": "store",
          Authorization: "Bearer token",
        }),
      }),
    );
  });

  test.each([
    [
      "https://git.example.test/workspace/excalidraw",
      "https://git.example.test/workspace/excalidraw",
    ],
    // eslint-disable-next-line no-script-url -- The URL must be rejected before rendering.
    ["javascript:alert(1)", undefined],
    ["//git.example.test/workspace/excalidraw", undefined],
    ["https://user:token@git.example.test/workspace/excalidraw", undefined],
  ])("validates the optional Gitea address %s", async (webUrl, expected) => {
    const fetch = vi.fn(async () => Response.json({ ...status, webUrl }));
    const client = new WorkspaceClient(
      { fetch, URL: window.URL } as unknown as Window,
      "store",
      "",
    );

    await expect(client.backupStatus()).resolves.toEqual(
      expected ? { ...status, webUrl: expected } : status,
    );
  });

  test.each([{ state: "done" }, { lastPushAt: "invalid" }, { lastError: 1 }])(
    "rejects an invalid status response %j",
    async (override) => {
      const fetch = vi.fn(async () =>
        Response.json({ ...status, ...override }),
      );
      const client = new WorkspaceClient(
        { fetch } as unknown as Window,
        "store",
        "",
      );
      await expect(client.backupStatus()).rejects.toThrow(
        "Workspace service unavailable.",
      );
    },
  );
});
