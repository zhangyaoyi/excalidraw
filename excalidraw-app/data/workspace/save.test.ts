import { WorkspaceSave } from "./save";
import { writeDraft } from "./drafts";

import type { WorkspaceClient } from "./client";

vi.mock("./drafts", () => ({
  writeDraft: vi.fn(async () => {}),
  deleteDraft: vi.fn(async () => {}),
}));

describe("WorkspaceSave", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const original = JSON.stringify({ elements: [] });
  const first = JSON.stringify({ elements: [{ id: "first" }] });
  const second = JSON.stringify({ elements: [{ id: "second" }] });

  test("preserves edits made while a save is in flight", async () => {
    let acknowledge!: (result: { revision: string }) => void;
    const request = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            acknowledge = resolve;
          }),
      )
      .mockResolvedValueOnce({ revision: "revision-3" });
    const status = vi.fn();
    const save = new WorkspaceSave(
      window,
      { request } as unknown as WorkspaceClient,
      "/doc",
      "draft",
      "revision-1",
      status,
      vi.fn(),
    );

    save.observe(original);
    await vi.advanceTimersByTimeAsync(5000);
    expect(request).not.toHaveBeenCalled();
    save.observe(first);
    const inFlight = save.save();
    save.observe(second);
    acknowledge({ revision: "revision-2" });
    await inFlight;

    expect(save.dirty).toBe(true);
    expect(writeDraft).toHaveBeenLastCalledWith(
      "draft",
      expect.objectContaining({
        baseRevision: "revision-2",
        scene: second,
        sequence: 2,
      }),
    );
    expect(status).toHaveBeenLastCalledWith("pending");

    await save.save();
    expect(request).toHaveBeenLastCalledWith("/doc", "PUT", {
      baseRevision: "revision-2",
      scene: JSON.parse(second),
    });
    expect(save.dirty).toBe(false);
    expect(status).toHaveBeenLastCalledWith("saved");
    save.dispose();
  });

  test("verifies a lost response before sending newer edits", async () => {
    const request = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("Connection lost"))
      .mockResolvedValueOnce({
        revision: "revision-2",
        scene: JSON.parse(first),
      })
      .mockResolvedValueOnce({ revision: "revision-3" });
    const save = new WorkspaceSave(
      window,
      { request } as unknown as WorkspaceClient,
      "/doc",
      "draft",
      "revision-1",
      vi.fn(),
      vi.fn(),
    );
    save.observe(original);
    save.observe(first);
    await save.save();
    save.observe(second);
    await save.save(true);

    expect(request).toHaveBeenNthCalledWith(2, "/doc");
    expect(request).toHaveBeenNthCalledWith(3, "/doc", "PUT", {
      baseRevision: "revision-2",
      scene: JSON.parse(second),
    });
    expect(save.dirty).toBe(false);
    save.dispose();
  });
});
