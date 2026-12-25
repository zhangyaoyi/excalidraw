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
