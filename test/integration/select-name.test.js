const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

describe("Selecting the image filename", () => {
  let dialog;

  beforeEach(async () => {
    window.attachToDOM(lumine.workspace.getElement());
    const { mainModule } = await lumine.packages.activatePackage("image-paste");
    dialog = mainModule.getSaveDialog();
    dialog.prepare({
      target: {
        type: "directory",
        basePath: __dirname,
      },
      pngBuffer: Buffer.from("image"),
      sourceName: "figure.draft.png",
    });
  });

  afterEach(async () => {
    await lumine.packages.deactivatePackage("image-paste");
  });

  async function pressF2() {
    const target = dialog.miniEditor.getElement();
    const event = new KeyboardEvent("keydown", { key: "F2", bubbles: true, cancelable: true });
    Object.defineProperty(event, "target", { value: target });
    Object.defineProperty(event, "path", { value: [target] });
    lumine.keymaps.handleKeyboardEvent(event);
    assert.equal(event.defaultPrevented, true);
    await flushMicrotasks(10);
    return dialog.miniEditor.getSelectedText();
  }

  it("opens on the base name and uses F2 to include or exclude the extension", async () => {
    assert.equal(dialog.miniEditor.getSelectedText(), "figure.draft");
    assert.equal(await pressF2(), "figure.draft.png");
    assert.equal(await pressF2(), "figure.draft");
    assert.equal(dialog.inputDialogHost.isVisible(), true);
  });

  it("uses the current path and preserves the directory prefix", async () => {
    const query = path.join("project.v1", "figures", "edited.jpg");
    await dialog.inputDialog.setQuery(query);
    assert.equal(await pressF2(), "edited.jpg");
    assert.equal(await pressF2(), "edited");
    assert.equal(dialog.inputDialog.getQuery(), query);
  });

  it("keeps the whole filename selected when there is no extension", async () => {
    await dialog.inputDialog.setQuery("project.v1/.image");
    assert.equal(await pressF2(), ".image");
    assert.equal(await pressF2(), ".image");
  });
});
