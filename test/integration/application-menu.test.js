const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

describe("Image paste application menu", () => {
  let main, editor, background, button, tree, treeSelection;

  function attachTree() {
    tree = document.createElement("div");
    tree.classList.add("tree-view");
    lumine.workspace.getElement().appendChild(tree);
  }

  function provideTreeSelection(service) {
    treeSelection = main.consumeTreeViewSelection(service);
  }

  function expectTreePaste(directoryPath, dispatchElement = tree) {
    assert.equal(main.handlePaste.mock.callCount(), 1);
    const { target, event, explicit } = main.handlePaste.mock.calls.at(-1).arguments[0];
    assert.deepEqual(target, { type: "directory", path: directoryPath });
    assert.equal(event.target, dispatchElement);
    assert.equal(explicit, true);
  }

  beforeEach(async (t) => {
    window.attachToDOM(lumine.workspace.getElement());
    main = (await lumine.packages.activatePackage("image-paste")).mainModule;
    background = await lumine.workspace.open();
    editor = await lumine.workspace.open();
    button = document.createElement("button");
    lumine.workspace.getElement().appendChild(button);
    t.mock.method(main, "handlePaste", () => true);
  });
  afterEach(async () => {
    treeSelection?.dispose();
    treeSelection = null;
    button.remove();
    tree?.remove();
    tree = null;
    background.destroy();
    editor.destroy();
    await lumine.packages.deactivatePackage("image-paste");
  });
  it("disables pasting from surfaces that handle neither images nor files", async () => {
    button.focus();
    await lumine.commands.dispatch(button, "image-paste:paste");
    assert.equal(main.handlePaste.mock.callCount(), 0);
    assert.equal(lumine.commands.canDispatch(button, "image-paste:paste"), false);
  });
  it("retains the inactive editor that received the command", async () => {
    await lumine.commands.dispatch(background.getElement(), "image-paste:paste");
    assert.deepEqual(
      main.handlePaste.mock.calls.map((call) => call.arguments),
      [
        [
          {
            target: { type: "text-editor", editor: background },
            explicit: true,
          },
        ],
      ],
    );
  });
  it("pastes beside the primary tree selection when another entry comes first", async () => {
    attachTree();
    const selectedDirectory = path.join(__dirname, "selected");
    const selectedFile = path.join(selectedDirectory, "note.md");
    provideTreeSelection({
      getSelectionSnapshot: () => ({
        paths: [__dirname, selectedFile],
        primary: { path: selectedFile, kind: "file" },
      }),
      selectedPaths: () => [__dirname, selectedFile],
    });

    assert.equal(lumine.commands.canDispatch(tree, "image-paste:paste"), true);
    await lumine.commands.dispatch(tree, "image-paste:paste");
    expectTreePaste(selectedDirectory);
  });
  it("keeps legacy tree selection providers usable without reading them for availability", async (t) => {
    attachTree();
    const selectedPaths = t.mock.fn(() => [__dirname]);
    provideTreeSelection({ selectedPaths });

    assert.equal(lumine.commands.canDispatch(tree, "image-paste:paste"), true);
    assert.equal(selectedPaths.mock.callCount(), 0);
    await lumine.commands.dispatch(tree, "image-paste:paste");
    expectTreePaste(__dirname);
  });
  it("disables tree paste without a selection and keeps editor paste available", async () => {
    attachTree();
    provideTreeSelection({ getSelectionSnapshot: () => ({ primary: null }) });

    assert.equal(lumine.commands.canDispatch(tree, "image-paste:paste"), false);
    assert.equal(lumine.commands.canDispatch(editor.element, "image-paste:paste"), true);
    await lumine.commands.dispatch(tree, "image-paste:paste");
    assert.equal(main.handlePaste.mock.callCount(), 0);
  });
  it("handles an editor nested inside the tree only once through the tree owner", async () => {
    attachTree();
    tree.appendChild(editor.element);
    provideTreeSelection({
      getSelectionSnapshot: () => ({
        primary: { path: __dirname, kind: "directory" },
      }),
    });
    await lumine.commands.dispatch(editor.element, "image-paste:paste");
    expectTreePaste(__dirname, editor.element);
  });
  it("disables image insertion in read-only editors", () => {
    editor.setReadOnly(true);
    assert.equal(lumine.commands.canDispatch(editor.element, "image-paste:paste"), false);
    lumine.commands.dispatch(editor.element, "image-paste:paste");
    assert.equal(main.handlePaste.mock.callCount(), 0);
  });
});
