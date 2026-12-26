const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
describe("clipboard image dialogs in editor windows", () => {
  beforeEach(async () => {
    window.attachToDOM(lumine.workspace.getElement());
    await lumine.packages.activatePackage("image-paste");
  });
  afterEach(async () => {
    await lumine.packages.deactivatePackage("image-paste");
    await lumine.workspace.discardEditorWindows();
  });
  it("shares write ordering while keeping pending images and their paths local", async () => {
    const workspace = lumine.workspace;
    const main = lumine.packages.getActivePackage("image-paste").mainModule;
    const first = await workspace.open();
    const extra = await workspace.openEditorWindow({ show: false });
    const second = workspace.buildTextEditor();
    extra.getEditorContainer().getActivePane().activateItem(second, { activatePane: true });
    const local = main.getSaveDialog(workspace.getMainWindow());
    const remote = main.getSaveDialog(extra);
    const target = (editor) => ({
      type: "text-editor",
      editor,
      basePath: __dirname,
    });
    local.prepare({ target: target(first), pngBuffer: Buffer.from("first") });
    remote.prepare({ target: target(second), pngBuffer: Buffer.from("second") });
    local.inputDialog.setQuery("first.png");
    remote.inputDialog.setQuery("second.png");
    assert.equal(local.inputDialogHost.isVisible(), true);
    assert.equal(remote.inputDialogHost.isVisible(), true);
    assert.equal(remote.inputDialog.getElement().ownerDocument, extra.getDocument());
    assert.equal(local.inputDialog.getQuery(), "first.png");
    assert.equal(remote.inputDialog.getQuery(), "second.png");
    assert.equal(local.pendingSaves, remote.pendingSaves);
    const localRequest = main.createPasteRequest({ editor: first });
    const remoteRequest = main.createPasteRequest({ editor: second });
    main.latestImageSequence.set(extra, remoteRequest.sequence);
    assert.equal(main.isCurrentPaste(localRequest), true);
    await workspace.attachWindow(extra);
    assert.equal(main.isCurrentPaste(remoteRequest), false);
    assert.equal(main.dialogs.has(extra), false);
  });
});
