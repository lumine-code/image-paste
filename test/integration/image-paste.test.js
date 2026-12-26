const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { nativeImage } = require("electron");

describe("image-paste", () => {
  let directoryPath, originalSaveDialog, imagePaste, SaveDialog;

  beforeEach(async (t) => {
    const pack = await lumine.packages.activatePackage("image-paste");
    // Package activation can replace the module generation after a previous
    // spec unload. Reacquire the live exports instead of retaining a stale
    // top-level require from the discarded generation.
    imagePaste = pack.mainModule;
    SaveDialog = require("../../lib/save-dialog");
    directoryPath = fs.mkdtempSync(path.join(os.tmpdir(), "image-paste-"));
    originalSaveDialog = imagePaste.saveDialog;
    imagePaste.saveDialog = { prepare: t.mock.fn() };
    t.mock.method(imagePaste, "getSaveDialog", () => imagePaste.saveDialog);
  });

  afterEach(() => {
    imagePaste.saveDialog = originalSaveDialog;
    // Retries because Windows keeps a directory non-empty until the last handle on a child
    // closes, and `force` swallows only ENOENT.
    fs.rmSync(directoryPath, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  });

  it("claims image data and snapshots it before opening the save dialog", async (t) => {
    const pngBuffer = Buffer.from("png image data");
    t.mock.method(lumine.clipboard, "readImage", () =>
      Promise.resolve({
        isEmpty: () => false,
        toPNG: () => pngBuffer,
      }),
    );

    assert.equal(
      await imagePaste.handlePaste({ target: { type: "directory", path: directoryPath } }),
      true,
    );
    assert.ok(
      imagePaste.saveDialog.prepare.mock.calls.some((call) =>
        require("node:util").isDeepStrictEqual(call.arguments, [
          {
            target: { type: "directory", basePath: directoryPath },
            pngBuffer,
          },
        ]),
      ),
    );
  });

  it("falls through when the clipboard does not contain an image", (t) => {
    t.mock.method(lumine.clipboard, "readImage", () => ({ isEmpty: () => true }));

    assert.equal(
      imagePaste.handlePaste({ target: { type: "directory", path: directoryPath } }),
      false,
    );
    assert.equal(imagePaste.saveDialog.prepare.mock.callCount(), 0);
  });
  it("does not read the clipboard or save an image for a read-only target", (t) => {
    const editor = lumine.workspace.buildTextEditor();
    const read = t.mock.method(lumine.clipboard, "readImage", () => {});
    editor.setReadOnly(true);
    try {
      assert.equal(imagePaste.handlePaste({ target: { type: "text-editor", editor } }), false);
      assert.equal(read.mock.callCount(), 0);
      assert.equal(imagePaste.saveDialog.prepare.mock.callCount(), 0);
    } finally {
      editor.destroy();
    }
  });

  it("does not inspect the filesystem for an ordinary text paste into a directory", (t) => {
    t.mock.method(lumine.clipboard, "readImage", () => ({ isEmpty: () => true }));
    const stat = t.mock.method(fs, "statSync");
    assert.equal(
      imagePaste.handlePaste({ target: { type: "directory", path: directoryPath } }),
      false,
    );
    assert.equal(stat.mock.callCount(), 0);
  });

  it("explains why an image cannot be pasted into an untitled editor", (t) => {
    const pngBuffer = Buffer.from("png image data");
    t.mock.method(lumine.clipboard, "readImage", () => ({
      isEmpty: () => false,
      toPNG: () => pngBuffer,
    }));
    t.mock.method(lumine.notifications, "addWarning", () => {});
    lumine.project.setPaths([]);
    const editor = lumine.workspace.buildTextEditor();

    assert.equal(imagePaste.handlePaste({ target: { type: "text-editor", editor } }), true);
    assert.ok(
      lumine.notifications.addWarning.mock.calls.some((call) =>
        require("node:util").isDeepStrictEqual(call.arguments, [
          "Save the editor or open a project before pasting an image.",
        ]),
      ),
    );
    assert.equal(imagePaste.saveDialog.prepare.mock.callCount(), 0);
  });

  describe("the terminal target", () => {
    let model;

    beforeEach((t) => {
      model = { paste: t.mock.fn() };
    });

    it("saves relative to the directory the terminal was launched in", (t) => {
      const pngBuffer = Buffer.from("png image data");
      t.mock.method(lumine.clipboard, "readImage", () => ({
        isEmpty: () => false,
        toPNG: () => pngBuffer,
      }));

      assert.equal(
        imagePaste.handlePaste({ target: { type: "terminal", model, path: directoryPath } }),
        true,
      );
      assert.ok(
        imagePaste.saveDialog.prepare.mock.calls.some((call) =>
          require("node:util").isDeepStrictEqual(call.arguments, [
            {
              target: { type: "terminal", model, basePath: directoryPath },
              pngBuffer,
            },
          ]),
        ),
      );
    });

    it("writes an absolute path, because the shell may have cd'd away", () => {
      const filePath = path.join(directoryPath, "screenshot.png");

      SaveDialog.prototype.insertPath.call({ target: { type: "terminal", model } }, filePath);

      assert.ok(
        model.paste.mock.calls.some((call) =>
          require("node:util").isDeepStrictEqual(call.arguments, [filePath]),
        ),
      );
    });

    it("quotes a path a shell would otherwise split", () => {
      const filePath = path.join(directoryPath, "two words.png");

      SaveDialog.prototype.insertPath.call({ target: { type: "terminal", model } }, filePath);

      assert.ok(
        model.paste.mock.calls.some((call) =>
          require("node:util").isDeepStrictEqual(call.arguments, [`"${filePath}"`]),
        ),
      );
    });

    it("never submits the line it wrote", () => {
      const filePath = path.join(directoryPath, "screenshot.png");

      SaveDialog.prototype.insertPath.call({ target: { type: "terminal", model } }, filePath);

      assert.doesNotMatch(model.paste.mock.calls[0].arguments[0], /[\r\n]/);
    });
  });

  it("normalizes unsupported output extensions to PNG", () => {
    assert.equal(
      SaveDialog.prototype.normalizeImagePath("assets/example.gif"),
      "assets/example.png",
    );
    assert.equal(
      SaveDialog.prototype.normalizeImagePath("assets/example.jpg"),
      "assets/example.jpg",
    );
  });

  it("keeps the preview layout on the model inside its modal host", async () => {
    window.attachToDOM(lumine.workspace.getElement());
    const dialog = new SaveDialog({ nativeImage });

    try {
      const panelElement = dialog.inputDialogHost.getPanel().getElement();
      assert.equal(panelElement.matches("lumine-panel.modal.image-paste.save-dialog"), true);
      assert.equal(getComputedStyle(dialog.inputDialog.getElement()).display, "flex");
      assert.equal(getComputedStyle(dialog.previewElement).alignSelf, "center");
    } finally {
      await dialog.destroy();
    }
  });

  it("handles the normal editor paste command through the provider registry", async (t) => {
    const editorDirectory = path.join(directoryPath, "docs");
    fs.mkdirSync(editorDirectory);
    const editorPath = path.join(editorDirectory, "document.md");
    fs.writeFileSync(editorPath, "");
    lumine.project.setPaths([directoryPath]);
    const editor = await lumine.workspace.open(editorPath);
    const image = nativeImage.createFromDataURL(
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    );
    assert.equal(image.isEmpty(), false);
    // Spied rather than written for real: the round trip to the native
    // clipboard is core's to test, and a spec has no business clobbering the
    // clipboard of whoever is running it.
    t.mock.method(lumine.clipboard, "readImage", () => Promise.resolve(image));

    await lumine.views.getView(editor).pasteText();

    const { target, pngBuffer } = imagePaste.saveDialog.prepare.mock.calls.at(-1).arguments[0];
    assert.equal(target.type, "text-editor");
    assert.equal(target.editor, editor);
    assert.equal(target.basePath, editorDirectory);
    assert.equal(pngBuffer instanceof Buffer, true);
  });

  describe("pending image reads", () => {
    const pngData = () =>
      nativeImage
        .createFromDataURL(
          "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        )
        .toPNG();

    function deferred() {
      let resolve, reject;
      const promise = new Promise((done, rejectPromise) => {
        resolve = done;
        reject = rejectPromise;
      });
      return { promise, resolve, reject };
    }

    it("does not recreate a dialog after image decoding outlives deactivation", async () => {
      const read = deferred();
      const dialog = imagePaste.saveDialog;
      imagePaste.getSaveDialog.mock.mockImplementation(() => dialog);
      const pending = imagePaste.prepareImageFile(
        { name: "image.png", arrayBuffer: () => read.promise },
        { type: "directory", basePath: directoryPath },
      );
      await lumine.packages.deactivatePackage("image-paste");
      read.resolve(pngData());
      await pending;
      assert.equal(imagePaste.getSaveDialog.mock.callCount(), 0);
      assert.equal(dialog.prepare.mock.callCount(), 0);
    });

    it("does not prepare UI after a programmatic clipboard read outlives deactivation", async (t) => {
      const read = deferred();
      const dialog = imagePaste.saveDialog;
      t.mock.method(lumine.clipboard, "readImage", () => read.promise);
      imagePaste.getSaveDialog.mock.mockImplementation(() => dialog);
      const pending = imagePaste.handlePaste({
        target: { type: "directory", path: directoryPath },
      });
      await lumine.packages.deactivatePackage("image-paste");
      read.resolve({ isEmpty: () => false, toPNG: pngData });
      await pending;
      assert.equal(imagePaste.getSaveDialog.mock.callCount(), 0);
      assert.equal(dialog.prepare.mock.callCount(), 0);
    });

    it("keeps a newer image when file decodes finish in reverse order", async () => {
      const first = deferred(),
        second = deferred();
      const target = { type: "directory", basePath: directoryPath };
      const firstPaste = imagePaste.prepareImageFile(
        { name: "first.png", arrayBuffer: () => first.promise },
        target,
      );
      const secondPaste = imagePaste.prepareImageFile(
        { name: "second.png", arrayBuffer: () => second.promise },
        target,
      );
      second.resolve(pngData());
      await secondPaste;
      first.resolve(pngData());
      await firstPaste;
      assert.equal(imagePaste.saveDialog.prepare.mock.callCount(), 1);
      assert.equal(
        imagePaste.saveDialog.prepare.mock.calls.at(-1).arguments[0].sourceName,
        "second.png",
      );
    });

    it("does not offer an image to an editor destroyed during its read", async (t) => {
      const read = deferred();
      const editor = lumine.workspace.buildTextEditor();
      editor.getBuffer().setPath(path.join(directoryPath, "document.md"));
      t.mock.method(lumine.clipboard, "readImage", () => read.promise);
      const pending = imagePaste.handlePaste({ target: { type: "text-editor", editor } });
      editor.destroy();
      read.resolve({ isEmpty: () => false, toPNG: pngData });
      await pending;
      assert.equal(imagePaste.saveDialog.prepare.mock.callCount(), 0);
    });

    it("retires an image read when its target moves away and back", async (t) => {
      const read = deferred();
      const editor = lumine.workspace.buildTextEditor();
      const buffer = editor.getBuffer();
      const original = path.join(directoryPath, "original.md");
      try {
        buffer.setPath(original);
        t.mock.method(lumine.clipboard, "readImage", () => read.promise);
        const pending = imagePaste.handlePaste({ target: { type: "text-editor", editor } });
        buffer.setPath(path.join(directoryPath, "other.md"));
        buffer.setPath(original);
        read.resolve({ isEmpty: () => false, toPNG: pngData });
        assert.equal(await pending, true);
        assert.equal(imagePaste.saveDialog.prepare.mock.callCount(), 0);
      } finally {
        editor.destroy();
      }
    });

    it("does not report a rejected decode belonging to a retired activation", async (t) => {
      const read = deferred();
      const report = t.mock.method(lumine.notifications, "addError", () => {});
      const pending = imagePaste.prepareImageFile(
        { arrayBuffer: () => read.promise },
        { type: "directory", basePath: directoryPath },
      );
      await lumine.packages.deactivatePackage("image-paste");
      read.reject(new Error("Read failed"));
      await pending;
      assert.equal(report.mock.callCount(), 0);
    });

    it("passes an empty superseded clipboard read back to text paste", async (t) => {
      const read = deferred();
      const pngBuffer = pngData();
      const responses = [
        read.promise,
        {
          isEmpty: () => false,
          toPNG: () => pngBuffer,
        },
      ];
      t.mock.method(lumine.clipboard, "readImage", () => responses.shift());
      const context = { target: { type: "directory", path: directoryPath } };
      const firstPaste = imagePaste.handlePaste(context);
      assert.equal(imagePaste.handlePaste(context), true);
      read.resolve({ isEmpty: () => true });
      assert.equal(await firstPaste, false);
      assert.equal(imagePaste.saveDialog.prepare.mock.callCount(), 1);
    });

    it("ignores a rejected clipboard read from a retired provider", async (t) => {
      const read = deferred();
      t.mock.method(lumine.clipboard, "readImage", () => read.promise);
      const pending = imagePaste.handlePaste({
        target: { type: "directory", path: directoryPath },
      });
      await lumine.packages.deactivatePackage("image-paste");
      read.reject(new Error("Clipboard closed"));
      await assert.deepEqual(await pending, false);
    });

    it("passes both concurrent empty clipboard reads through to text paste", async (t) => {
      const read = deferred();
      const responses = [read.promise, { isEmpty: () => true }];
      t.mock.method(lumine.clipboard, "readImage", () => responses.shift());
      const context = { target: { type: "directory", path: directoryPath } };
      const first = imagePaste.handlePaste(context);
      assert.equal(imagePaste.handlePaste(context), false);
      read.resolve({ isEmpty: () => true });
      assert.equal(await first, false);
      assert.equal(imagePaste.saveDialog.prepare.mock.callCount(), 0);
    });
  });

  it("retains and restores the latest live tree-view service edge", (t) => {
    const original = imagePaste.treeView;
    const selected = { selectedPaths: () => [directoryPath] };
    const empty = { getSelectionSnapshot: () => ({ primary: null }) };
    const { constructor: ServiceHub } = lumine.packages.serviceHub;
    const hub = new ServiceHub();
    hub.consume(
      "tree-view.selection",
      "^1.0.0",
      imagePaste.consumeTreeViewSelection.bind(imagePaste),
    );
    const publish = (provider) => hub.provide("tree-view.selection", "1.0.0", provider);
    try {
      const firstEdge = publish(selected);
      const olderDuplicate = publish(empty);
      const newestEdge = publish(empty);
      const invalidate = t.mock.method(lumine.commands, "invalidateAvailability");
      assert.equal(imagePaste.treeView, empty);
      assert.equal(imagePaste.canPasteIntoTree(), false);

      olderDuplicate.dispose();
      assert.equal(invalidate.mock.callCount(), 0);
      assert.equal(imagePaste.treeView, empty);

      newestEdge.dispose();
      assert.equal(invalidate.mock.callCount(), 1);
      assert.equal(imagePaste.treeView, selected);
      assert.equal(imagePaste.canPasteIntoTree(), true);

      firstEdge.dispose();
      assert.equal(imagePaste.treeView, original);
    } finally {
      hub.clear();
    }
  });

  describe("pending image saves", () => {
    let dialog;

    beforeEach(() => {
      dialog = new SaveDialog({ nativeImage });
    });

    afterEach(() => dialog.destroy());
    it("does not write when its captured editor becomes read-only before confirmation", async (t) => {
      const editor = lumine.workspace.buildTextEditor();
      const write = t.mock.method(fs.promises, "writeFile", async () => {});
      const warning = t.mock.method(dialog, "warn", () => {});
      try {
        dialog.prepare({
          target: { type: "text-editor", editor, basePath: directoryPath },
          pngBuffer: Buffer.from("image"),
        });
        editor.setReadOnly(true);
        await dialog.confirm();
        assert.equal(write.mock.callCount(), 0);
        assert.ok(
          warning.mock.calls.some((call) =>
            require("node:util").isDeepStrictEqual(call.arguments, [
              "The target editor is closed or read-only.",
            ]),
          ),
        );
      } finally {
        editor.destroy();
      }
    });

    it("saves the confirmed bytes and inserts into the original target while a new image is prepared", async (t) => {
      let finishMkdir;
      const pendingResponse = new Promise((done) => {
        finishMkdir = done;
      });
      t.mock.method(fs.promises, "mkdir", () => pendingResponse);
      const write = t.mock.method(fs.promises, "writeFile", async () => {});
      const firstModel = { paste: t.mock.fn() };
      const secondModel = { paste: t.mock.fn() };
      const firstBytes = Buffer.from("first image");
      dialog.prepare({
        target: { type: "terminal", model: firstModel, basePath: directoryPath },
        pngBuffer: firstBytes,
        sourceName: "first.png",
      });
      const pending = dialog.confirm();
      dialog.prepare({
        target: { type: "terminal", model: secondModel, basePath: directoryPath },
        pngBuffer: Buffer.from("second image"),
        sourceName: "second.png",
      });
      const hide = t.mock.method(dialog, "hide", () => {});
      finishMkdir();
      await pending;
      const firstPath = path.join(directoryPath, "first.png");
      assert.deepEqual(
        write.mock.calls.map((call) => call.arguments),
        [[firstPath, firstBytes, { flag: "wx" }]],
      );
      assert.ok(
        firstModel.paste.mock.calls.some((call) =>
          require("node:util").isDeepStrictEqual(call.arguments, [firstPath]),
        ),
      );
      assert.equal(secondModel.paste.mock.callCount(), 0);
      assert.equal(hide.mock.callCount(), 0);
    });

    it("does not clear a newer save's in-flight state", async (t) => {
      let finishFirst, finishSecond;
      const first = new Promise((done) => {
        finishFirst = done;
      });
      const second = new Promise((done) => {
        finishSecond = done;
      });
      const responses = [first, second];
      const mkdir = t.mock.method(fs.promises, "mkdir", () => responses.shift());
      t.mock.method(fs.promises, "writeFile", async () => {});
      const target = { type: "directory", basePath: directoryPath };
      dialog.prepare({ target, pngBuffer: Buffer.from("first"), sourceName: "first.png" });
      const firstSave = dialog.confirm();
      dialog.prepare({ target, pngBuffer: Buffer.from("second"), sourceName: "second.png" });
      const secondSave = dialog.confirm();
      finishFirst();
      await firstSave;
      assert.equal(dialog.saving, true);
      await dialog.confirm();
      assert.equal(mkdir.mock.callCount(), 2);
      finishSecond();
      await secondSave;
      assert.equal(dialog.saving, false);
    });

    it("finishes the confirmed write without touching its closed frontend", async (t) => {
      let finishMkdir;
      const pendingResponse = new Promise((done) => {
        finishMkdir = done;
      });
      t.mock.method(fs.promises, "mkdir", () => pendingResponse);
      const write = t.mock.method(fs.promises, "writeFile", async () => {});
      const model = { paste: t.mock.fn() };
      dialog.prepare({
        target: { type: "terminal", model, basePath: directoryPath },
        pngBuffer: Buffer.from("image"),
        sourceName: "image.png",
      });
      const pending = dialog.confirm();
      await dialog.destroy();
      finishMkdir();
      await pending;
      assert.deepEqual(
        write.mock.calls.map((call) => call.arguments),
        [[path.join(directoryPath, "image.png"), Buffer.from("image"), { flag: "wx" }]],
      );
      assert.equal(model.paste.mock.callCount(), 0);
    });

    it("writes confirmed images at the same path in confirmation order", async (t) => {
      let finishFirstMkdir;
      const firstMkdir = new Promise((done) => {
        finishFirstMkdir = done;
      });
      const responses = [firstMkdir, Promise.resolve()];
      const mkdir = t.mock.method(fs.promises, "mkdir", () => responses.shift());
      const write = t.mock.method(fs.promises, "writeFile", async () => {});
      const target = { type: "directory", basePath: directoryPath };
      dialog.prepare({ target, pngBuffer: Buffer.from("first"), sourceName: "same.png" });
      const firstSave = dialog.confirm();
      dialog.prepare({ target, pngBuffer: Buffer.from("second"), sourceName: "same.png" });
      const secondSave = dialog.confirm();
      assert.equal(mkdir.mock.callCount(), 1);
      finishFirstMkdir();
      await Promise.all([firstSave, secondSave]);
      assert.deepEqual(
        write.mock.calls.map((call) => call.arguments).map((args) => args[1].toString()),
        ["first", "second"],
      );
    });
  });
});
