import React from "react";

import {
  BOUND_TEXT_PADDING,
  CODES,
  STICKY_NOTE_BODY_INSET_Y,
  STICKY_NOTE_MIN_SIZE,
  STICKY_NOTE_PADDING,
  TEXT_ALIGN,
  VERTICAL_ALIGN,
  getFontString,
} from "@excalidraw/common";
import {
  computeContainerDimensionForBoundText,
  getBoundTextMaxHeight,
  getBoundTextMaxWidth,
  measureText,
  redrawTextBoundingBox,
  updateStickyNoteLayout,
} from "@excalidraw/element";
import { pointFrom } from "@excalidraw/math";

import type { LocalPoint } from "@excalidraw/math";

import type {
  ExcalidrawElement,
  ExcalidrawStickyNoteElement,
  ExcalidrawTextContainer,
  ExcalidrawTextElement,
  ExcalidrawTextElementWithContainer,
} from "@excalidraw/element/types";

import {
  FIT_CONTAINER_MAX_WIDTH,
  actionFitContainerToText,
  getFitContainerPadding,
} from "../actions/actionBoundText";
import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { UI } from "./helpers/ui";
import {
  GlobalTestState,
  act,
  fireEvent,
  mockBoundingClientRect,
  queryByTestId,
  render,
  restoreOriginalGetBoundingClientRect,
  unmountComponent,
} from "./test-utils";

const { h } = window;

const getById = <T,>(id: string) =>
  h.elements.find((element) => element.id === id) as T;

const createContainerWithText = ({
  id = "container",
  type = "rectangle",
  x = 100,
  y = 100,
  width = 400,
  height = 250,
  angle = 0,
  locked = false,
  text = "Hello",
  fontSize = 20,
  textAlign = TEXT_ALIGN.CENTER,
  verticalAlign = VERTICAL_ALIGN.MIDDLE,
}: {
  id?: string;
  type?: "rectangle" | "diamond" | "ellipse";
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  angle?: number;
  locked?: boolean;
  text?: string;
  fontSize?: number;
  textAlign?: ExcalidrawTextElement["textAlign"];
  verticalAlign?: ExcalidrawTextElement["verticalAlign"];
}) => {
  const textId = `${id}-text`;
  const container = API.createElement({
    id,
    type,
    x,
    y,
    width,
    height,
    angle: angle as any,
    locked,
    boundElements: [{ id: textId, type: "text" }],
  });
  const textElement = API.createElement({
    id: textId,
    type: "text",
    x,
    y,
    text,
    fontSize,
    containerId: id,
    textAlign,
    verticalAlign,
  });
  return { container, textElement };
};

const setupPairs = (
  pairs: ReturnType<typeof createContainerWithText>[],
  extras: ExcalidrawElement[] = [],
) => {
  act(() => {
    API.setElements([
      ...extras,
      ...pairs.flatMap(({ container, textElement }) => [
        container,
        textElement,
      ]),
    ]);
    for (const { container, textElement } of pairs) {
      redrawTextBoundingBox(
        textElement,
        container,
        h.app.scene,
        h.app.renderEnvironment,
      );
    }
  });
};

const expectFittedDimensions = (
  id: string,
  type: "rectangle" | "diamond" | "ellipse",
) => {
  const updated = getById<ExcalidrawTextContainer>(id);
  const text = getById<ExcalidrawTextElement>(`${id}-text`);
  const metrics = measureText(
    text.originalText,
    getFontString(text),
    text.lineHeight,
    h.app.renderEnvironment,
  );
  const fitPadding = getFitContainerPadding(text.fontSize);
  const extraX = Math.max(0, fitPadding.x - BOUND_TEXT_PADDING);
  const extraY = Math.max(0, fitPadding.y - BOUND_TEXT_PADDING);
  expect(text.text).toBe(text.originalText);
  expect(updated.width).toBe(
    computeContainerDimensionForBoundText(metrics.width + extraX * 2, type),
  );
  expect(updated.height).toBe(
    computeContainerDimensionForBoundText(metrics.height + extraY * 2, type),
  );
  if (
    type === "rectangle" &&
    text.textAlign === TEXT_ALIGN.CENTER &&
    text.verticalAlign === VERTICAL_ALIGN.MIDDLE
  ) {
    expect(text.x - updated.x).toBeGreaterThanOrEqual(fitPadding.x);
    expect(
      updated.x + updated.width - (text.x + text.width),
    ).toBeGreaterThanOrEqual(fitPadding.x);
    expect(text.y - updated.y).toBeGreaterThanOrEqual(fitPadding.y);
    expect(
      updated.y + updated.height - (text.y + text.height),
    ).toBeGreaterThanOrEqual(fitPadding.y);
  }
  return { updated, text };
};

describe("fitContainerToText", () => {
  beforeAll(() => {
    mockBoundingClientRect();
  });

  afterAll(() => {
    restoreOriginalGetBoundingClientRect();
  });

  beforeEach(async () => {
    unmountComponent();
    await render(<Excalidraw handleKeyboardGlobally={true} />);
  });

  it("renders next to the lock button, not in context menus, and fits selected containers on click", () => {
    const emptyRect = API.createElement({
      id: "empty",
      type: "rectangle",
      x: 0,
      y: 0,
      width: 120,
      height: 80,
    });
    const pair = createContainerWithText({
      id: "with-text",
      x: 200,
      y: 0,
      width: 240,
      height: 160,
      text: "Fit me",
    });
    setupPairs([pair], [emptyRect]);

    const lockButton = queryByTestId(
      GlobalTestState.renderResult.container,
      "toolbar-lock",
    );
    const fitButton = queryByTestId(
      GlobalTestState.renderResult.container,
      "toolbar-fit-container-to-text",
    ) as HTMLButtonElement | null;
    expect(lockButton).not.toBeNull();
    expect(fitButton).not.toBeNull();
    expect(lockButton!.nextElementSibling).toBe(fitButton);
    expect(fitButton!.disabled).toBe(true);

    API.setSelectedElements([emptyRect]);
    expect(fitButton!.disabled).toBe(true);
    fireEvent.contextMenu(GlobalTestState.interactiveCanvas, {
      button: 2,
      clientX: 40,
      clientY: 40,
    });
    expect(
      queryByTestId(UI.queryContextMenu()!, "fitContainerToText"),
    ).toBeNull();

    API.setSelectedElements([pair.container]);
    expect(fitButton!.disabled).toBe(false);
    fireEvent.contextMenu(GlobalTestState.interactiveCanvas, {
      button: 2,
      clientX: 250,
      clientY: 40,
    });
    expect(
      queryByTestId(UI.queryContextMenu()!, "fitContainerToText"),
    ).toBeNull();

    fireEvent.click(fitButton!);

    const { updated } = expectFittedDimensions("with-text", "rectangle");
    expect(updated.x + updated.width / 2).toBeCloseTo(200 + 240 / 2);
    expect(updated.y + updated.height / 2).toBeCloseTo(0 + 160 / 2);
  });

  it("triggers with C, unwraps auto-wrapped text, and preserves explicit line breaks", () => {
    const originalText = "Hello world from Excalidraw\nSecond line";
    const pair = createContainerWithText({
      id: "wrapped",
      width: 100,
      height: 220,
      text: originalText,
    });
    setupPairs([pair]);
    expect(getById<ExcalidrawTextElement>("wrapped-text").text).not.toBe(
      originalText,
    );

    API.setSelectedElements([pair.container]);
    fireEvent.keyDown(document, {
      code: CODES.C,
      key: "c",
    });

    const { updated } = expectFittedDimensions("wrapped", "rectangle");
    expect(updated.width).toBeGreaterThan(100);
    expect(updated.height).toBeLessThan(220);
  });

  it("fits diamond and ellipse containers", () => {
    const diamond = createContainerWithText({
      id: "diamond",
      type: "diamond",
      width: 500,
      height: 400,
      text: "Node",
    });
    const ellipse = createContainerWithText({
      id: "ellipse",
      type: "ellipse",
      x: 700,
      width: 500,
      height: 400,
      text: "Oval",
    });
    setupPairs([diamond, ellipse]);

    API.setSelectedElements([diamond.container, ellipse.container]);
    API.executeAction(actionFitContainerToText);

    expectFittedDimensions("diamond", "diamond");
    expectFittedDimensions("ellipse", "ellipse");
  });

  it.each(["rectangle", "diamond", "ellipse"] as const)(
    "wraps long text and fits the resulting lines inside a %s",
    (type) => {
      const originalText = `${"长文本".repeat(40)}\n\nSecond paragraph`;
      const pair = createContainerWithText({
        type,
        width: 1800,
        height: 100,
        text: originalText,
      });
      setupPairs([pair]);
      API.setSelectedElements([pair.container]);
      API.executeAction(actionFitContainerToText);

      const container = getById<ExcalidrawTextContainer>(pair.container.id);
      const label = getById<ExcalidrawTextElementWithContainer>(
        pair.textElement.id,
      );
      const fitPadding = getFitContainerPadding(label.fontSize);
      const extraX = Math.max(0, fitPadding.x - BOUND_TEXT_PADDING);
      const extraY = Math.max(0, fitPadding.y - BOUND_TEXT_PADDING);
      expect(container.width).toBe(FIT_CONTAINER_MAX_WIDTH);
      expect(label.originalText).toBe(originalText);
      expect(label.text.split("\n\n")[0].split("\n").length).toBeGreaterThan(1);
      expect(label.text.replace(/\s+/g, "")).toBe(
        originalText.replace(/\s+/g, ""),
      );
      expect(label.text).toMatch(/\n\nSecond\s+paragraph$/);
      expect(label.width).toBeLessThanOrEqual(
        getBoundTextMaxWidth(container, label) - extraX * 2,
      );
      expect(container.height).toBe(
        computeContainerDimensionForBoundText(label.height + extraY * 2, type),
      );
      expect(label.height).toBeLessThanOrEqual(
        getBoundTextMaxHeight(container, label) - extraY * 2,
      );
      if (type === "rectangle") {
        expect(label.x - container.x).toBeGreaterThanOrEqual(fitPadding.x);
        expect(
          container.x + container.width - (label.x + label.width),
        ).toBeGreaterThanOrEqual(fitPadding.x);
        expect(label.y - container.y).toBeGreaterThanOrEqual(fitPadding.y);
        expect(
          container.y + container.height - (label.y + label.height),
        ).toBeGreaterThanOrEqual(fitPadding.y);
      }
      expect(
        actionFitContainerToText.perform(
          h.app.scene.getElementsIncludingDeleted(),
          h.state,
          null,
          h.app,
        ),
      ).toBe(false);
    },
  );

  it.each([
    { length: "short", originalText: "Note", wraps: false },
    {
      length: "long",
      originalText: "A long sticky note. ".repeat(15).trim(),
      wraps: true,
    },
  ])(
    "fits $length sticky note text using its padding, footer inset, and baseFontSize",
    ({ originalText, wraps }) => {
      const note = API.createElement({
        id: "note",
        type: "stickynote",
        x: 100,
        y: 100,
        width: 320,
        height: 320,
        baseHeight: 320,
        boundElements: [{ id: "note-text", type: "text" }],
      });
      const label = {
        ...API.createElement({
          id: "note-text",
          type: "text",
          x: 116,
          y: 116,
          text: originalText,
          fontSize: 20,
          containerId: "note",
          textAlign: TEXT_ALIGN.CENTER,
          verticalAlign: VERTICAL_ALIGN.MIDDLE,
        }),
        baseFontSize: 20,
      };
      act(() => {
        API.setElements([note, label]);
        updateStickyNoteLayout(note, h.app.scene, {
          renderEnvironment: h.app.renderEnvironment,
        });
      });

      API.setSelectedElements([note]);
      API.executeAction(actionFitContainerToText);

      const updatedNote = getById<ExcalidrawStickyNoteElement>("note");
      const updatedLabel = getById<ExcalidrawTextElement>("note-text");
      const metrics = measureText(
        updatedLabel.text,
        getFontString({
          fontFamily: updatedLabel.fontFamily,
          fontSize: 20,
        }),
        updatedLabel.lineHeight,
        h.app.renderEnvironment,
      );
      expect(updatedNote.width).toBe(
        wraps
          ? FIT_CONTAINER_MAX_WIDTH
          : Math.max(
              Math.ceil(metrics.width) + STICKY_NOTE_PADDING * 2,
              STICKY_NOTE_MIN_SIZE,
            ),
      );
      expect(updatedNote.height).toBe(
        Math.max(
          Math.ceil(metrics.height) + STICKY_NOTE_BODY_INSET_Y,
          STICKY_NOTE_MIN_SIZE,
        ),
      );
      expect(updatedNote.baseHeight).toBe(updatedNote.height);
      expect(updatedLabel.fontSize).toBe(20);
      expect(updatedLabel.originalText).toBe(originalText);
      expect(updatedLabel.text.includes("\n")).toBe(wraps);
      expect(updatedLabel.text.replace(/\n/g, " ")).toBe(originalText);
      expect(updatedLabel.width).toBeLessThanOrEqual(
        getBoundTextMaxWidth(updatedNote, updatedLabel),
      );
      expect(
        actionFitContainerToText.perform(
          h.app.scene.getElementsIncludingDeleted(),
          h.state,
          null,
          h.app,
        ),
      ).toBe(false);
    },
  );

  it("keeps text anchor fixed for left/top aligned rectangles and center fixed when rotated", () => {
    const leftTop = createContainerWithText({
      id: "left-top",
      x: 50,
      y: 60,
      width: 300,
      height: 150,
      text: "Anchored",
      textAlign: TEXT_ALIGN.LEFT,
      verticalAlign: VERTICAL_ALIGN.TOP,
    });
    const rotated = createContainerWithText({
      id: "rotated",
      x: 400,
      y: 200,
      width: 300,
      height: 180,
      angle: Math.PI / 6,
      text: "Tilted",
    });
    setupPairs([leftTop, rotated]);

    API.setSelectedElements([leftTop.container, rotated.container]);
    API.executeAction(actionFitContainerToText);

    const updatedLeftTop = getById<ExcalidrawTextContainer>("left-top");
    expect(updatedLeftTop.x).toBeCloseTo(50);
    expect(updatedLeftTop.y).toBeCloseTo(60);

    const updatedRotated = getById<ExcalidrawTextContainer>("rotated");
    expect(updatedRotated.x + updatedRotated.width / 2).toBeCloseTo(
      400 + 300 / 2,
    );
    expect(updatedRotated.y + updatedRotated.height / 2).toBeCloseTo(
      200 + 180 / 2,
    );
  });

  it("ignores arrows and locked containers, and is a no-op when already fitted", () => {
    const locked = createContainerWithText({
      id: "locked",
      locked: true,
      text: "Locked",
    });
    const arrow = API.createElement({
      id: "arrow",
      type: "arrow",
      x: 0,
      y: 0,
      width: 200,
      height: 0,
      points: [pointFrom<LocalPoint>(0, 0), pointFrom<LocalPoint>(200, 0)],
      boundElements: [{ id: "arrow-text", type: "text" }],
    });
    const arrowText = API.createElement({
      id: "arrow-text",
      type: "text",
      x: 80,
      y: -10,
      text: "Edge",
      containerId: "arrow",
    });
    const normal = createContainerWithText({
      id: "normal",
      x: 500,
      y: 500,
      text: "Once",
    });
    setupPairs([locked, normal], [arrow, arrowText]);

    API.setSelectedElements([locked.container, arrow]);
    expect(
      actionFitContainerToText.predicate!(
        h.elements,
        h.state,
        h.app.props,
        h.app,
      ),
    ).toBe(false);

    API.setSelectedElements([normal.container]);
    const elements = h.app.scene.getElementsIncludingDeleted();
    expect(
      actionFitContainerToText.perform(elements, h.state, null, h.app),
    ).not.toBe(false);
    expect(
      actionFitContainerToText.perform(elements, h.state, null, h.app),
    ).toBe(false);
  });

  it("only fits selected containers and does nothing when nothing is selected", () => {
    const rect1 = createContainerWithText({
      id: "c1",
      width: 360,
      height: 200,
      text: "First",
    });
    const rect2 = createContainerWithText({
      id: "c2",
      y: 400,
      width: 380,
      height: 220,
      text: "Second",
    });
    setupPairs([rect1, rect2]);

    API.setSelectedElements([]);
    const fitButton = queryByTestId(
      GlobalTestState.renderResult.container,
      "toolbar-fit-container-to-text",
    ) as HTMLButtonElement | null;
    expect(fitButton).not.toBeNull();
    expect(fitButton!.disabled).toBe(true);
    expect(
      actionFitContainerToText.predicate!(
        h.elements,
        h.state,
        h.app.props,
        h.app,
      ),
    ).toBe(false);
    expect(
      actionFitContainerToText.perform(
        h.app.scene.getElementsIncludingDeleted(),
        h.state,
        null,
        h.app,
      ),
    ).toBe(false);
    fireEvent.contextMenu(GlobalTestState.interactiveCanvas, {
      button: 2,
      clientX: 10,
      clientY: 10,
    });
    expect(
      queryByTestId(UI.queryContextMenu()!, "fitContainerToText"),
    ).toBeNull();
    expect(getById<ExcalidrawTextContainer>("c1").width).toBe(360);
    expect(getById<ExcalidrawTextContainer>("c2").width).toBe(380);

    API.setSelectedElements([rect1.container]);
    expect(fitButton!.disabled).toBe(false);
    fireEvent.click(fitButton!);

    expectFittedDimensions("c1", "rectangle");
    expect(getById<ExcalidrawTextContainer>("c2").width).toBe(380);
    expect(getById<ExcalidrawTextContainer>("c2").height).toBe(220);

    const emptyRect = API.createElement({
      id: "empty-only",
      type: "rectangle",
      x: 600,
      y: 600,
      width: 120,
      height: 80,
    });
    act(() => {
      API.setElements([...h.elements, emptyRect]);
    });
    API.setSelectedElements([emptyRect]);
    expect(fitButton!.disabled).toBe(true);
    expect(
      actionFitContainerToText.predicate!(
        h.elements,
        h.state,
        h.app.props,
        h.app,
      ),
    ).toBe(false);
  });
});
