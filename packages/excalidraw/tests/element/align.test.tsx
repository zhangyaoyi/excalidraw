import { CODES, KEYS } from "@excalidraw/common";
import { CaptureUpdateAction } from "@excalidraw/history";

import {
  actionAlignVerticallyCentered,
  actionAlignHorizontallyCentered,
  actionGroup,
  actionAlignTop,
  actionAlignBottom,
  actionAlignCanvasCenters,
  actionAlignLeft,
} from "../../actions/index";
import { restoreAppState } from "../../data/restore";
import { defaultLang, setLanguage } from "../../i18n";
import { Excalidraw } from "../../index";

import { API } from "../helpers/api";
import { UI, Pointer, Keyboard } from "../helpers/ui";
import {
  act,
  fireEvent,
  unmountComponent,
  render,
  within,
} from "../test-utils";

const mouse = new Pointer("mouse");

const createAndSelectTwoRectangles = () => {
  UI.clickTool("rectangle");
  mouse.down();
  mouse.up(100, 100);

  UI.clickTool("rectangle");
  mouse.down(10, 10);
  mouse.up(100, 100);

  // Select the first element.
  // The second rectangle is already reselected because it was the last element created
  mouse.reset();
  Keyboard.withModifierKeys({ shift: true }, () => {
    mouse.moveTo(10, 0);
    mouse.click();
  });
};

const createAndSelectTwoRectanglesWithDifferentSizes = () => {
  UI.clickTool("rectangle");
  mouse.down();
  mouse.up(100, 100);

  UI.clickTool("rectangle");
  mouse.down(10, 10);
  mouse.up(110, 110);

  // Select the first element.
  // The second rectangle is already reselected because it was the last element created
  mouse.reset();
  Keyboard.withModifierKeys({ shift: true }, () => {
    mouse.moveTo(10, 0);
    mouse.click();
  });
};

describe("aligning", () => {
  beforeEach(async () => {
    unmountComponent();
    mouse.reset();

    await act(() => {
      return setLanguage(defaultLang);
    });
    await render(<Excalidraw handleKeyboardGlobally={true} />);
  });

  it("aligns two objects correctly to the top", () => {
    createAndSelectTwoRectangles();

    expect(API.getSelectedElements()[0].x).toEqual(0);
    expect(API.getSelectedElements()[1].x).toEqual(110);

    expect(API.getSelectedElements()[0].y).toEqual(0);
    expect(API.getSelectedElements()[1].y).toEqual(110);

    Keyboard.withModifierKeys({ ctrl: true, shift: true }, () => {
      Keyboard.keyPress(KEYS.ARROW_UP);
    });

    // Check if x position did not change
    expect(API.getSelectedElements()[0].x).toEqual(0);
    expect(API.getSelectedElements()[1].x).toEqual(110);

    expect(API.getSelectedElements()[0].y).toEqual(0);
    expect(API.getSelectedElements()[1].y).toEqual(0);
  });

  it("aligns two objects correctly to the bottom", () => {
    createAndSelectTwoRectangles();

    expect(API.getSelectedElements()[0].x).toEqual(0);
    expect(API.getSelectedElements()[1].x).toEqual(110);

    expect(API.getSelectedElements()[0].y).toEqual(0);
    expect(API.getSelectedElements()[1].y).toEqual(110);

    Keyboard.withModifierKeys({ ctrl: true, shift: true }, () => {
      Keyboard.keyPress(KEYS.ARROW_DOWN);
    });

    // Check if x position did not change
    expect(API.getSelectedElements()[0].x).toEqual(0);
    expect(API.getSelectedElements()[1].x).toEqual(110);

    expect(API.getSelectedElements()[0].y).toEqual(110);
    expect(API.getSelectedElements()[1].y).toEqual(110);
  });

  it("aligns two objects correctly to the left", () => {
    createAndSelectTwoRectangles();

    expect(API.getSelectedElements()[0].x).toEqual(0);
    expect(API.getSelectedElements()[1].x).toEqual(110);

    expect(API.getSelectedElements()[0].y).toEqual(0);
    expect(API.getSelectedElements()[1].y).toEqual(110);

    Keyboard.withModifierKeys({ ctrl: true, shift: true }, () => {
      Keyboard.keyPress(KEYS.ARROW_LEFT);
    });

    expect(API.getSelectedElements()[0].x).toEqual(0);
    expect(API.getSelectedElements()[1].x).toEqual(0);

    // Check if y position did not change
    expect(API.getSelectedElements()[0].y).toEqual(0);
    expect(API.getSelectedElements()[1].y).toEqual(110);
  });

  it("aligns two objects correctly to the right", () => {
    createAndSelectTwoRectangles();

    expect(API.getSelectedElements()[0].x).toEqual(0);
    expect(API.getSelectedElements()[1].x).toEqual(110);

    expect(API.getSelectedElements()[0].y).toEqual(0);
    expect(API.getSelectedElements()[1].y).toEqual(110);

    Keyboard.withModifierKeys({ ctrl: true, shift: true }, () => {
      Keyboard.keyPress(KEYS.ARROW_RIGHT);
    });

    expect(API.getSelectedElements()[0].x).toEqual(110);
    expect(API.getSelectedElements()[1].x).toEqual(110);

    // Check if y position did not change
    expect(API.getSelectedElements()[0].y).toEqual(0);
    expect(API.getSelectedElements()[1].y).toEqual(110);
  });

  it("centers two objects with different sizes correctly vertically", () => {
    createAndSelectTwoRectanglesWithDifferentSizes();

    expect(API.getSelectedElements()[0].x).toEqual(0);
    expect(API.getSelectedElements()[1].x).toEqual(110);

    expect(API.getSelectedElements()[0].y).toEqual(0);
    expect(API.getSelectedElements()[1].y).toEqual(110);

    API.executeAction(actionAlignVerticallyCentered);

    // Check if x position did not change
    expect(API.getSelectedElements()[0].x).toEqual(0);
    expect(API.getSelectedElements()[1].x).toEqual(110);

    expect(API.getSelectedElements()[0].y).toEqual(60);
    expect(API.getSelectedElements()[1].y).toEqual(55);
  });

  it("centers two objects with different sizes correctly horizontally", () => {
    createAndSelectTwoRectanglesWithDifferentSizes();

    expect(API.getSelectedElements()[0].x).toEqual(0);
    expect(API.getSelectedElements()[1].x).toEqual(110);

    expect(API.getSelectedElements()[0].y).toEqual(0);
    expect(API.getSelectedElements()[1].y).toEqual(110);

    API.executeAction(actionAlignHorizontallyCentered);

    expect(API.getSelectedElements()[0].x).toEqual(60);
    expect(API.getSelectedElements()[1].x).toEqual(55);

    // Check if y position did not change
    expect(API.getSelectedElements()[0].y).toEqual(0);
    expect(API.getSelectedElements()[1].y).toEqual(110);
  });

  const createAndSelectGroupAndRectangle = () => {
    UI.clickTool("rectangle");
    mouse.down();
    mouse.up(100, 100);

    UI.clickTool("rectangle");
    mouse.down(0, 0);
    mouse.up(100, 100);

    // Select the first element.
    // The second rectangle is already reselected because it was the last element created
    mouse.reset();
    Keyboard.withModifierKeys({ shift: true }, () => {
      mouse.moveTo(10, 0);
      mouse.click();
    });

    API.executeAction(actionGroup);

    mouse.reset();
    UI.clickTool("rectangle");
    mouse.down(200, 200);
    mouse.up(100, 100);

    // Add the created group to the current selection
    mouse.restorePosition(0, 0);
    Keyboard.withModifierKeys({ shift: true }, () => {
      mouse.moveTo(10, 0);
      mouse.click();
    });
  };

  it("aligns a group with another element correctly to the bottom", () => {
    createAndSelectGroupAndRectangle();

    expect(API.getSelectedElements()[0].y).toEqual(0);
    expect(API.getSelectedElements()[1].y).toEqual(100);
    expect(API.getSelectedElements()[2].y).toEqual(200);

    API.executeAction(actionAlignBottom);

    expect(API.getSelectedElements()[0].y).toEqual(100);
    expect(API.getSelectedElements()[1].y).toEqual(200);
    expect(API.getSelectedElements()[2].y).toEqual(200);
  });

  it("centers a group with another element correctly horizontally", () => {
    createAndSelectGroupAndRectangle();

    expect(API.getSelectedElements()[0].x).toEqual(0);
    expect(API.getSelectedElements()[1].x).toEqual(100);
    expect(API.getSelectedElements()[2].x).toEqual(200);

    API.executeAction(actionAlignHorizontallyCentered);

    expect(API.getSelectedElements()[0].x).toEqual(50);
    expect(API.getSelectedElements()[1].x).toEqual(150);
    expect(API.getSelectedElements()[2].x).toEqual(100);
  });

  const createAndSelectTwoGroups = () => {
    UI.clickTool("rectangle");
    mouse.down();
    mouse.up(100, 100);

    UI.clickTool("rectangle");
    mouse.down(0, 0);
    mouse.up(100, 100);

    // Select the first element.
    // The second rectangle is already selected because it was the last element created
    mouse.reset();
    Keyboard.withModifierKeys({ shift: true }, () => {
      mouse.moveTo(10, 0);
      mouse.click();
    });

    API.executeAction(actionGroup);

    mouse.reset();
    UI.clickTool("rectangle");
    mouse.down(200, 200);
    mouse.up(100, 100);

    UI.clickTool("rectangle");
    mouse.down();
    mouse.up(100, 100);

    mouse.restorePosition(210, 200);
    Keyboard.withModifierKeys({ shift: true }, () => {
      mouse.click();
    });

    API.executeAction(actionGroup);

    // Select the first group.
    // The second group is already selected because it was the last group created
    mouse.reset();
    Keyboard.withModifierKeys({ shift: true }, () => {
      mouse.moveTo(10, 0);
      mouse.click();
    });
  };

  it("aligns two groups correctly to the bottom", () => {
    createAndSelectTwoGroups();

    expect(API.getSelectedElements()[0].y).toEqual(0);
    expect(API.getSelectedElements()[1].y).toEqual(100);
    expect(API.getSelectedElements()[2].y).toEqual(200);
    expect(API.getSelectedElements()[3].y).toEqual(300);

    API.executeAction(actionAlignBottom);

    expect(API.getSelectedElements()[0].y).toEqual(200);
    expect(API.getSelectedElements()[1].y).toEqual(300);
    expect(API.getSelectedElements()[2].y).toEqual(200);
    expect(API.getSelectedElements()[3].y).toEqual(300);
  });

  it("centers two groups correctly horizontally", () => {
    createAndSelectTwoGroups();

    expect(API.getSelectedElements()[0].x).toEqual(0);
    expect(API.getSelectedElements()[1].x).toEqual(100);
    expect(API.getSelectedElements()[2].x).toEqual(200);
    expect(API.getSelectedElements()[3].x).toEqual(300);

    API.executeAction(actionAlignHorizontallyCentered);

    expect(API.getSelectedElements()[0].x).toEqual(100);
    expect(API.getSelectedElements()[1].x).toEqual(200);
    expect(API.getSelectedElements()[2].x).toEqual(100);
    expect(API.getSelectedElements()[3].x).toEqual(200);
  });

  const createAndSelectNestedGroupAndRectangle = () => {
    UI.clickTool("rectangle");
    mouse.down();
    mouse.up(100, 100);

    UI.clickTool("rectangle");
    mouse.down(0, 0);
    mouse.up(100, 100);

    // Select the first element.
    // The second rectangle is already reselected because it was the last element created
    mouse.reset();
    Keyboard.withModifierKeys({ shift: true }, () => {
      mouse.moveTo(10, 0);
      mouse.click();
    });

    // Create first group of rectangles
    API.executeAction(actionGroup);

    mouse.reset();
    UI.clickTool("rectangle");
    mouse.down(200, 200);
    mouse.up(100, 100);

    // Add group to current selection
    mouse.restorePosition(10, 0);
    Keyboard.withModifierKeys({ shift: true }, () => {
      mouse.click();
    });

    // Create the nested group
    API.executeAction(actionGroup);

    mouse.reset();
    UI.clickTool("rectangle");
    mouse.down(300, 300);
    mouse.up(100, 100);

    // Select the nested group, the rectangle is already selected
    mouse.reset();
    Keyboard.withModifierKeys({ shift: true }, () => {
      mouse.moveTo(10, 0);
      mouse.click();
    });
  };

  it("aligns nested group and other element correctly to the bottom", () => {
    createAndSelectNestedGroupAndRectangle();

    expect(API.getSelectedElements()[0].y).toEqual(0);
    expect(API.getSelectedElements()[1].y).toEqual(100);
    expect(API.getSelectedElements()[2].y).toEqual(200);
    expect(API.getSelectedElements()[3].y).toEqual(300);

    API.executeAction(actionAlignBottom);

    expect(API.getSelectedElements()[0].y).toEqual(100);
    expect(API.getSelectedElements()[1].y).toEqual(200);
    expect(API.getSelectedElements()[2].y).toEqual(300);
    expect(API.getSelectedElements()[3].y).toEqual(300);
  });

  it("centers nested group and other element correctly horizontally", () => {
    createAndSelectNestedGroupAndRectangle();

    expect(API.getSelectedElements()[0].x).toEqual(0);
    expect(API.getSelectedElements()[1].x).toEqual(100);
    expect(API.getSelectedElements()[2].x).toEqual(200);
    expect(API.getSelectedElements()[3].x).toEqual(300);

    API.executeAction(actionAlignHorizontallyCentered);

    expect(API.getSelectedElements()[0].x).toEqual(50);
    expect(API.getSelectedElements()[1].x).toEqual(150);
    expect(API.getSelectedElements()[2].x).toEqual(250);
    expect(API.getSelectedElements()[3].x).toEqual(150);
  });

  const createGroupAndSelectInEditGroupMode = () => {
    UI.clickTool("rectangle");
    mouse.down();
    mouse.up(100, 100);

    UI.clickTool("rectangle");
    mouse.down(0, 0);
    mouse.up(100, 100);

    // select the first element.
    // The second rectangle is already reselected because it was the last element created
    mouse.reset();
    Keyboard.withModifierKeys({ shift: true }, () => {
      mouse.moveTo(10, 0);
      mouse.click();
    });

    API.executeAction(actionGroup);
    mouse.reset();
    mouse.moveTo(10, 0);
    mouse.doubleClick();

    Keyboard.withModifierKeys({ shift: true }, () => {
      mouse.click();
      mouse.moveTo(100, 100);
      mouse.click();
    });
  };

  it("aligns elements within a group while in group edit mode correctly to the bottom", () => {
    createGroupAndSelectInEditGroupMode();

    expect(API.getSelectedElements()[0].y).toEqual(0);
    expect(API.getSelectedElements()[1].y).toEqual(100);

    API.executeAction(actionAlignBottom);

    expect(API.getSelectedElements()[0].y).toEqual(100);
    expect(API.getSelectedElements()[1].y).toEqual(100);
  });
  it("aligns elements within a group while in group edit mode correctly to the horizontal center", () => {
    createGroupAndSelectInEditGroupMode();

    expect(API.getSelectedElements()[0].x).toEqual(0);
    expect(API.getSelectedElements()[1].x).toEqual(100);

    API.executeAction(actionAlignHorizontallyCentered);

    expect(API.getSelectedElements()[0].x).toEqual(50);
    expect(API.getSelectedElements()[1].x).toEqual(50);
  });

  const createNestedGroupAndSelectInEditGroupMode = () => {
    UI.clickTool("rectangle");
    mouse.down();
    mouse.up(100, 100);

    UI.clickTool("rectangle");
    mouse.down(0, 0);
    mouse.up(100, 100);

    // Select the first element.
    // The second rectangle is already reselected because it was the last element created
    mouse.reset();
    Keyboard.withModifierKeys({ shift: true }, () => {
      mouse.moveTo(10, 0);
      mouse.click();
    });

    API.executeAction(actionGroup);

    mouse.reset();
    mouse.moveTo(200, 200);
    // create third element
    UI.clickTool("rectangle");
    mouse.down(0, 0);
    mouse.up(100, 100);

    // third element is already selected, select the initial group and group together
    mouse.reset();

    Keyboard.withModifierKeys({ shift: true }, () => {
      mouse.moveTo(10, 0);
      mouse.click();
    });

    API.executeAction(actionGroup);

    // double click to enter edit mode
    mouse.doubleClick();

    // select nested group and other element within the group
    Keyboard.withModifierKeys({ shift: true }, () => {
      mouse.moveTo(200, 200);
      mouse.click();
    });
  };

  it("aligns element and nested group while in group edit mode correctly to the bottom", () => {
    createNestedGroupAndSelectInEditGroupMode();

    expect(API.getSelectedElements()[0].y).toEqual(0);
    expect(API.getSelectedElements()[1].y).toEqual(100);
    expect(API.getSelectedElements()[2].y).toEqual(200);

    API.executeAction(actionAlignBottom);

    expect(API.getSelectedElements()[0].y).toEqual(100);
    expect(API.getSelectedElements()[1].y).toEqual(200);
    expect(API.getSelectedElements()[2].y).toEqual(200);
  });
  it("aligns elements and nested group within a group while in group edit mode correctly to the horizontal center", () => {
    createNestedGroupAndSelectInEditGroupMode();

    expect(API.getSelectedElements()[0].x).toEqual(0);
    expect(API.getSelectedElements()[1].x).toEqual(100);
    expect(API.getSelectedElements()[2].x).toEqual(200);

    API.executeAction(actionAlignHorizontallyCentered);

    expect(API.getSelectedElements()[0].x).toEqual(50);
    expect(API.getSelectedElements()[1].x).toEqual(150);
    expect(API.getSelectedElements()[2].x).toEqual(100);
  });

  const createAndSelectSingleGroup = () => {
    UI.clickTool("rectangle");
    mouse.down();
    mouse.up(100, 100);

    UI.clickTool("rectangle");
    mouse.down(0, 0);
    mouse.up(100, 100);

    // Select the first element.
    // The second rectangle is already reselected because it was the last element created
    mouse.reset();
    Keyboard.withModifierKeys({ shift: true }, () => {
      mouse.moveTo(10, 0);
      mouse.click();
    });

    API.executeAction(actionGroup);
  };

  it("aligns elements within a single-selected group correctly to the bottom", () => {
    createAndSelectSingleGroup();

    expect(API.getSelectedElements()[0].y).toEqual(0);
    expect(API.getSelectedElements()[1].y).toEqual(100);

    API.executeAction(actionAlignBottom);

    expect(API.getSelectedElements()[0].y).toEqual(100);
    expect(API.getSelectedElements()[1].y).toEqual(100);
  });
  it("aligns elements within a single-selected group correctly to the horizontal center", () => {
    createAndSelectSingleGroup();

    expect(API.getSelectedElements()[0].x).toEqual(0);
    expect(API.getSelectedElements()[1].x).toEqual(100);

    API.executeAction(actionAlignHorizontallyCentered);

    expect(API.getSelectedElements()[0].x).toEqual(50);
    expect(API.getSelectedElements()[1].x).toEqual(50);
  });

  const createAndSelectSingleGroupWithNestedGroup = () => {
    UI.clickTool("rectangle");
    mouse.down();
    mouse.up(100, 100);

    UI.clickTool("rectangle");
    mouse.down(0, 0);
    mouse.up(100, 100);

    // Select the first element.
    // The second rectangle is already reselected because it was the last element created
    mouse.reset();
    Keyboard.withModifierKeys({ shift: true }, () => {
      mouse.moveTo(10, 0);
      mouse.click();
    });

    API.executeAction(actionGroup);

    mouse.reset();
    UI.clickTool("rectangle");
    mouse.down(200, 200);
    mouse.up(100, 100);

    // Add group to current selection
    mouse.restorePosition(10, 0);
    Keyboard.withModifierKeys({ shift: true }, () => {
      mouse.click();
    });

    // Create the nested group
    API.executeAction(actionGroup);
  };
  it("aligns elements within a single-selected group containing a nested group correctly to the bottom", () => {
    createAndSelectSingleGroupWithNestedGroup();

    expect(API.getSelectedElements()[0].y).toEqual(0);
    expect(API.getSelectedElements()[1].y).toEqual(100);
    expect(API.getSelectedElements()[2].y).toEqual(200);

    API.executeAction(actionAlignBottom);

    expect(API.getSelectedElements()[0].y).toEqual(100);
    expect(API.getSelectedElements()[1].y).toEqual(200);
    expect(API.getSelectedElements()[2].y).toEqual(200);
  });
  it("aligns elements within a single-selected group containing a nested group correctly to the horizontal center", () => {
    createAndSelectSingleGroupWithNestedGroup();

    expect(API.getSelectedElements()[0].x).toEqual(0);
    expect(API.getSelectedElements()[1].x).toEqual(100);
    expect(API.getSelectedElements()[2].x).toEqual(200);

    API.executeAction(actionAlignHorizontallyCentered);

    expect(API.getSelectedElements()[0].x).toEqual(50);
    expect(API.getSelectedElements()[1].x).toEqual(150);
    expect(API.getSelectedElements()[2].x).toEqual(100);
  });

  const createAndSelectGroupWithBoundTextAndRectangle = () => {
    const groupId = "group-with-bound-text";

    // container is vertically/horizontally centered around its bound text
    const container = API.createElement({
      type: "rectangle",
      id: "container",
      x: 100,
      y: 100,
      width: 100,
      height: 100,
      groupIds: [groupId],
      boundElements: [{ type: "text", id: "bound-text" }],
    });

    const boundText = API.createElement({
      type: "text",
      id: "bound-text",
      x: 120,
      y: 140,
      width: 60,
      height: 20,
      containerId: container.id,
      groupIds: [groupId],
    });

    const groupedRectangle = API.createElement({
      type: "rectangle",
      id: "grouped-rectangle",
      x: 100,
      y: 200,
      width: 100,
      height: 100,
      groupIds: [groupId],
    });

    const standaloneRectangle = API.createElement({
      type: "rectangle",
      id: "standalone-rectangle",
      x: 0,
      y: 0,
      width: 100,
      height: 100,
    });

    API.setElements([
      container,
      boundText,
      groupedRectangle,
      standaloneRectangle,
    ]);

    API.setSelectedElements([container, groupedRectangle, standaloneRectangle]);

    return { container, boundText, groupedRectangle, standaloneRectangle };
  };

  it("keeps a bound text within its container when aligning a group to the top", () => {
    const { container, boundText, groupedRectangle, standaloneRectangle } =
      createAndSelectGroupWithBoundTextAndRectangle();

    API.executeAction(actionAlignTop);

    expect(API.getElement(standaloneRectangle).y).toEqual(0);
    expect(API.getElement(container).y).toEqual(0);
    expect(API.getElement(groupedRectangle).y).toEqual(100);

    expect(API.getElement(boundText).y).toEqual(40);
    expect(API.getElement(boundText).x).toEqual(120);
  });

  it("keeps a bound text within its container when aligning a group to the left", () => {
    const { container, boundText, groupedRectangle, standaloneRectangle } =
      createAndSelectGroupWithBoundTextAndRectangle();

    API.executeAction(actionAlignLeft);

    expect(API.getElement(standaloneRectangle).x).toEqual(0);
    expect(API.getElement(container).x).toEqual(0);
    expect(API.getElement(groupedRectangle).x).toEqual(0);

    expect(API.getElement(boundText).x).toEqual(20);
    expect(API.getElement(boundText).y).toEqual(140);
  });
});

describe("aligning the canvas by centers", () => {
  beforeEach(async () => {
    await render(<Excalidraw handleKeyboardGlobally={true} />);
  });

  it("aligns nearby centers on each axis from the canvas menu, and supports undo and the shortcut", () => {
    const first = API.createElement({
      type: "rectangle",
      x: 100,
      y: 100,
      width: 40,
      height: 40,
    });
    const right = API.createElement({
      type: "diamond",
      x: 230,
      y: 124,
      width: 40,
      height: 40,
    });
    const below = API.createElement({
      type: "ellipse",
      x: 120,
      y: 260,
      width: 40,
      height: 40,
    });
    const far = API.createElement({
      type: "rectangle",
      x: 125,
      y: 365,
      width: 40,
      height: 40,
    });
    API.updateScene({
      elements: [first, right, below, far],
      captureUpdate: CaptureUpdateAction.NEVER,
    });

    mouse.rightClickAt(700, 500);
    const item = within(UI.queryContextMenu()!).getByTestId(
      "alignCanvasCenters",
    );
    expect(item).toHaveTextContent("Ctrl+Shift+A");
    fireEvent.click(item);
    expect(API.getElement(right)).toMatchObject({ x: 230, y: 100 });
    expect(API.getElement(below)).toMatchObject({ x: 100, y: 260 });
    expect(API.getElement(far)).toMatchObject({ x: 125, y: 365 });

    Keyboard.undo();
    expect(API.getElement(right).y).toBe(124);
    expect(API.getElement(below).x).toBe(120);

    Keyboard.withModifierKeys({ ctrl: true, shift: true }, () =>
      Keyboard.codePress(CODES.A),
    );
    expect(API.getElement(right).y).toBe(100);
    expect(API.getElement(below).x).toBe(100);
  });

  it("moves groups and frames as units and preserves locked elements", () => {
    const anchor = API.createElement({
      type: "rectangle",
      x: 40,
      y: 20,
      width: 120,
      height: 80,
    });
    const frame = API.createElement({
      type: "frame",
      x: 48,
      y: 180,
      width: 120,
      height: 100,
    });
    const child = API.createElement({
      type: "rectangle",
      x: 60,
      y: 197,
      width: 30,
      height: 20,
      frameId: frame.id,
    });
    const groupLeft = API.createElement({
      type: "rectangle",
      x: 46,
      y: 300,
      width: 40,
      height: 60,
      groupIds: ["group"],
    });
    const groupRight = API.createElement({
      type: "rectangle",
      x: 126,
      y: 310,
      width: 40,
      height: 40,
      groupIds: ["group"],
    });
    const locked = API.createElement({
      type: "rectangle",
      x: 50,
      y: 450,
      width: 120,
      height: 80,
      locked: true,
    });
    API.setElements([anchor, child, frame, groupLeft, groupRight, locked]);

    API.executeAction(actionAlignCanvasCenters);
    expect(API.getElement(frame)).toMatchObject({ x: 40, y: 180 });
    expect(API.getElement(child)).toMatchObject({
      x: 52,
      y: 197,
      frameId: frame.id,
    });
    expect(API.getElement(groupLeft)).toMatchObject({ x: 40, y: 300 });
    expect(API.getElement(groupRight)).toMatchObject({ x: 120, y: 310 });
    expect(API.getElement(locked)).toMatchObject({ x: 50, y: 450 });
  });

  it("changes the canvas center alignment range from the context menu submenu and custom dialog", async () => {
    const first = API.createElement({
      type: "rectangle",
      x: 100,
      y: 100,
      width: 40,
      height: 40,
    });
    const second = API.createElement({
      type: "rectangle",
      x: 240,
      y: 120,
      width: 40,
      height: 40,
    });
    API.updateScene({
      elements: [first, second],
      captureUpdate: CaptureUpdateAction.NEVER,
    });

    const openRangeSubmenu = () => {
      mouse.rightClickAt(700, 500);
      const trigger = within(UI.queryContextMenu()!).getByTestId(
        "alignCanvasCentersRange",
      );
      fireEvent.pointerMove(trigger);
      fireEvent.keyDown(trigger, { key: "ArrowRight" });
      return trigger;
    };

    const { h } = window;
    expect(h.state.centerAlignmentDistance).toBe(24);
    const initialTrigger = openRangeSubmenu();
    expect(initialTrigger).toHaveTextContent("Auto-align range (24)");

    // Select preset 12: gap of 20 should no longer align
    fireEvent.click(
      document.querySelector(
        '[data-testid="alignCanvasCentersRange-12"]',
      ) as HTMLElement,
    );
    expect(h.state.centerAlignmentDistance).toBe(12);
    API.executeAction(actionAlignCanvasCenters);
    expect(API.getElement(second).y).toBe(120);

    // Select preset 48: gap of 20 should align
    const updatedTrigger = openRangeSubmenu();
    expect(updatedTrigger).toHaveTextContent("Auto-align range (12)");
    expect(
      document.querySelector(
        '[data-testid="alignCanvasCentersRange-12"] .dropdown-menu-item__badge svg',
      ),
    ).not.toBeNull();
    fireEvent.click(
      document.querySelector(
        '[data-testid="alignCanvasCentersRange-48"]',
      ) as HTMLElement,
    );
    expect(h.state.centerAlignmentDistance).toBe(48);
    API.executeAction(actionAlignCanvasCenters);
    expect(API.getElement(second).y).toBe(100);

    // Custom dialog: cancel keeps value
    openRangeSubmenu();
    fireEvent.click(
      document.querySelector(
        '[data-testid="alignCanvasCentersRange-custom"]',
      ) as HTMLElement,
    );
    const cancelDialog = document.querySelector(
      '[data-testid="center-alignment-range-dialog"]',
    ) as HTMLElement;
    expect(cancelDialog).not.toBeNull();
    fireEvent.click(
      within(cancelDialog).getByTestId("center-alignment-range-cancel"),
    );
    expect(
      document.querySelector('[data-testid="center-alignment-range-dialog"]'),
    ).toBeNull();
    expect(h.state.centerAlignmentDistance).toBe(48);

    // Custom dialog: invalid value shows inline error and keeps value
    openRangeSubmenu();
    fireEvent.click(
      document.querySelector(
        '[data-testid="alignCanvasCentersRange-custom"]',
      ) as HTMLElement,
    );
    const errorDialog = document.querySelector(
      '[data-testid="center-alignment-range-dialog"]',
    ) as HTMLElement;
    const errorInput = within(errorDialog).getByTestId(
      "center-alignment-range-input",
    );
    fireEvent.change(errorInput, { target: { value: "0" } });
    fireEvent.click(
      within(errorDialog).getByTestId("center-alignment-range-save"),
    );
    expect(
      within(errorDialog).getByTestId("center-alignment-range-error"),
    ).toHaveTextContent("Enter a number greater than 0.");
    expect(h.state.centerAlignmentDistance).toBe(48);

    // Custom dialog: valid value updates distance and submenu label
    fireEvent.change(errorInput, { target: { value: "30" } });
    fireEvent.click(
      within(errorDialog).getByTestId("center-alignment-range-save"),
    );
    expect(
      document.querySelector('[data-testid="center-alignment-range-dialog"]'),
    ).toBeNull();
    expect(h.state.centerAlignmentDistance).toBe(30);
    const customTrigger = openRangeSubmenu();
    expect(customTrigger).toHaveTextContent("Auto-align range (30)");
    expect(
      document.querySelector('[data-testid="alignCanvasCentersRange-custom"]'),
    ).toHaveTextContent("Custom (30)…");
    expect(
      document.querySelector(
        '[data-testid="alignCanvasCentersRange-custom"] .dropdown-menu-item__badge svg',
      ),
    ).not.toBeNull();

    // Restore falls back to default on invalid persisted values
    expect(
      restoreAppState({ centerAlignmentDistance: -5 }, null)
        .centerAlignmentDistance,
    ).toBe(24);
    expect(
      restoreAppState({ centerAlignmentDistance: Number.NaN }, null)
        .centerAlignmentDistance,
    ).toBe(24);
    expect(
      restoreAppState({ centerAlignmentDistance: 36 }, null)
        .centerAlignmentDistance,
    ).toBe(36);
  });
});
