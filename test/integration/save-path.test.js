const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { nativeImage } = require("electron");

describe("image-paste save paths", () => {
  let temporaryRoot,
    scratch,
    projectPath,
    basePath,
    previousProjectPaths,
    dialog,
    pngBuffer,
    editor;

  function prepareDirectory(directory = basePath) {
    dialog.prepare({
      target: { type: "directory", basePath: directory },
      pngBuffer,
      sourceName: "image.png",
    });
  }

  async function openDocument() {
    const documentPath = path.join(basePath, "note.txt");
    fs.writeFileSync(documentPath, "");
    editor = await lumine.workspace.open(documentPath);
  }

  function displayPath(filePath) {
    return filePath.split(path.sep).join("/");
  }

  beforeEach(async (t) => {
    for (const method of ["openExternal", "openPath", "showItemInFolder", "openApplication"]) {
      t.mock.method(lumine.shell, method, async () => {});
    }
    t.mock.method(lumine.application, "openWindow", async () => {});
    t.mock.method(lumine.clipboard, "readImage", () => {
      throw new Error("Fixture must not read the native clipboard");
    });
    temporaryRoot = fs.realpathSync.native(os.tmpdir());
    scratch = fs.realpathSync.native(fs.mkdtempSync(path.join(temporaryRoot, "image-path-")));
    projectPath = path.join(scratch, "project");
    basePath = path.join(projectPath, "docs");
    fs.mkdirSync(basePath, { recursive: true });
    previousProjectPaths = lumine.project.getPaths();
    lumine.project.setPaths([]);
    const pack = await lumine.packages.activatePackage("image-paste");
    dialog = pack.mainModule.getSaveDialog();
    pngBuffer = nativeImage
      .createFromDataURL(
        "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      )
      .toPNG();
    assert.ok(pngBuffer.length > 0);
  });

  afterEach(async () => {
    editor?.destroy();
    editor = null;
    if (lumine.packages.isPackageLoaded("image-paste")) {
      await lumine.packages.deactivatePackage("image-paste");
      await lumine.packages.unloadPackage("image-paste");
    }
    lumine.project.setPaths(previousProjectPaths);
    const target = fs.realpathSync.native(scratch);
    const relative = path.relative(fs.realpathSync.native(temporaryRoot), target);
    if (
      !relative ||
      relative === ".." ||
      relative.startsWith(".." + path.sep) ||
      path.isAbsolute(relative)
    ) {
      throw new Error("Refusing cleanup outside the owned temporary child");
    }
    fs.rmSync(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 25 });
  });

  it("prefills a path relative to a sole project root and saves it at the source directory", async (t) => {
    lumine.project.setPaths([projectPath]);
    const hash = t.mock.method(crypto, "createHash");
    prepareDirectory();

    assert.equal(dialog.miniEditor.getText(), "docs/image.png");
    assert.equal(hash.mock.callCount(), 0);
    await dialog.confirm();
    assert.deepEqual(fs.readFileSync(path.join(basePath, "image.png")), pngBuffer);
  });

  it("decodes the complete PNG preview and releases its URL on replace, cancel and destroy", async (t) => {
    const { imageElement, inputDialogHost } = dialog;
    const { URL } = imageElement.ownerDocument.defaultView;
    const revoke = t.mock.method(URL, "revokeObjectURL");
    prepareDirectory();
    const first = imageElement.src;
    assert.match(first, /^blob:/);
    await imageElement.decode();
    assert.equal(imageElement.naturalWidth, 1);

    prepareDirectory();
    const second = imageElement.src;
    assert.notEqual(second, first);
    assert.deepEqual(
      revoke.mock.calls.map((call) => call.arguments),
      [[first]],
    );
    inputDialogHost.cancel();
    assert.equal(imageElement.hasAttribute("src"), false);
    assert.deepEqual(
      revoke.mock.calls.map((call) => call.arguments),
      [[first], [second]],
    );

    prepareDirectory();
    const third = imageElement.src;
    await dialog.destroy();
    assert.deepEqual(
      revoke.mock.calls.map((call) => call.arguments),
      [[first], [second], [third]],
    );
  });

  it("prefills the source root name and allows switching to another root by name", async (t) => {
    const otherProject = path.join(scratch, "other");
    fs.mkdirSync(otherProject);
    lumine.project.setPaths([projectPath, otherProject]);
    prepareDirectory();

    assert.equal(dialog.miniEditor.getText(), "project/docs/image.png");
    const warn = t.mock.method(dialog, "warn");
    dialog.miniEditor.setText("pictures/image.png");
    await dialog.confirm();
    assert.equal(warn.mock.callCount(), 1);
    assert.deepEqual(fs.readdirSync(projectPath), ["docs"]);

    dialog.miniEditor.setText("other/pictures/image.png");
    await dialog.confirm();
    assert.deepEqual(fs.readFileSync(path.join(otherProject, "pictures", "image.png")), pngBuffer);
    assert.deepEqual(fs.readdirSync(basePath), []);
  });

  it("prefills an absolute path outside the project and accepts a native absolute destination", async () => {
    lumine.project.setPaths([projectPath]);
    prepareDirectory(scratch);

    assert.equal(dialog.miniEditor.getText(), displayPath(path.join(scratch, "image.png")));
    const absolutePath = path.join(scratch, "elsewhere", "absolute.png");
    dialog.miniEditor.setText(absolutePath);
    await dialog.confirm();
    assert.deepEqual(fs.readFileSync(absolutePath), pngBuffer);
  });

  it("falls back to the sole project root for relative input from outside the project", async () => {
    lumine.project.setPaths([projectPath]);
    prepareDirectory(scratch);

    dialog.miniEditor.setText("pictures/image.png");
    await dialog.confirm();
    assert.deepEqual(fs.readFileSync(path.join(projectPath, "pictures", "image.png")), pngBuffer);
  });

  it("uses an absolute prefill when root names collide and rejects an ambiguous prefix", async (t) => {
    const firstRoot = path.join(scratch, "first", "shared");
    const secondRoot = path.join(scratch, "second", "shared");
    fs.mkdirSync(firstRoot, { recursive: true });
    fs.mkdirSync(secondRoot, { recursive: true });
    lumine.project.setPaths([firstRoot, secondRoot]);
    prepareDirectory(firstRoot);

    const absolutePrefill = displayPath(path.join(firstRoot, "image.png"));
    assert.equal(dialog.miniEditor.getText(), absolutePrefill);
    const warn = t.mock.method(dialog, "warn");
    dialog.miniEditor.setText("shared/image.png");
    await dialog.confirm();
    assert.equal(warn.mock.callCount(), 1);
    assert.deepEqual(fs.readdirSync(firstRoot), []);
    assert.deepEqual(fs.readdirSync(secondRoot), []);

    dialog.miniEditor.setText(absolutePrefill);
    await dialog.confirm();
    assert.deepEqual(fs.readFileSync(path.join(firstRoot, "image.png")), pngBuffer);
  });

  it("rejects a relative path when there is no project root", async (t) => {
    prepareDirectory();
    const warn = t.mock.method(dialog, "warn");
    dialog.miniEditor.setText("image.png");
    await dialog.confirm();
    assert.equal(warn.mock.callCount(), 1);
    assert.deepEqual(fs.readdirSync(basePath), []);
  });

  it("accepts a relative parent path like the Tree View move dialog", async () => {
    lumine.project.setPaths([projectPath]);
    prepareDirectory();

    dialog.miniEditor.setText("../image.png");
    await dialog.confirm();
    assert.deepEqual(fs.readFileSync(path.join(scratch, "image.png")), pngBuffer);
    assert.deepEqual(fs.readdirSync(basePath), []);
  });

  it("rejects blank and directory-only paths without creating files", async (t) => {
    lumine.project.setPaths([projectPath]);
    prepareDirectory();
    const warn = t.mock.method(dialog, "warn");

    for (const input of [" ", "docs/", ".", ".."]) {
      dialog.miniEditor.setText(input);
      await dialog.confirm();
    }

    assert.equal(warn.mock.callCount(), 4);
    assert.deepEqual(fs.readdirSync(scratch), ["project"]);
    assert.deepEqual(fs.readdirSync(projectPath), ["docs"]);
    assert.deepEqual(fs.readdirSync(basePath), []);
  });

  if (process.platform === "win32") {
    it("rejects drive-relative and drive-less Windows paths", async (t) => {
      lumine.project.setPaths([projectPath]);
      prepareDirectory();
      const warn = t.mock.method(dialog, "warn");
      const mkdir = t.mock.method(fs.promises, "mkdir", async () => {});
      const writeFile = t.mock.method(fs.promises, "writeFile", async () => {});

      for (const input of ["\\image.png", "C:image.png"]) {
        dialog.miniEditor.setText(input);
        await dialog.confirm();
      }

      assert.equal(warn.mock.callCount(), 2);
      assert.equal(mkdir.mock.callCount(), 0);
      assert.equal(writeFile.mock.callCount(), 0);
    });
  }

  it("suggests assets alongside a document and inserts the final document-relative path", async () => {
    lumine.project.setPaths([projectPath]);
    await openDocument();
    dialog.prepare({ target: { type: "text-editor", editor, basePath }, pngBuffer });

    assert.match(dialog.miniEditor.getText(), /^docs\/assets\/note-[a-f0-9]{8}\.png$/);
    dialog.miniEditor.setText("pictures/new.png");
    await dialog.confirm();
    assert.deepEqual(fs.readFileSync(path.join(projectPath, "pictures", "new.png")), pngBuffer);
    assert.equal(editor.getText(), "../pictures/new.png");
  });

  for (const selectionType of ["document-relative", "absolute"]) {
    it(`preserves a ${selectionType} editor selection when displaying a project-relative path`, async () => {
      lumine.project.setPaths([projectPath]);
      await openDocument();
      const selectedPath = path.join(projectPath, "pictures", "selected.png");
      const originalText = selectionType === "absolute" ? selectedPath : "../pictures/selected.png";
      editor.setText(originalText);
      editor.selectAll();
      dialog.prepare({ target: { type: "text-editor", editor, basePath }, pngBuffer });

      assert.equal(dialog.miniEditor.getText(), "pictures/selected.png");
      await dialog.confirm();
      assert.deepEqual(fs.readFileSync(selectedPath), pngBuffer);
      assert.equal(editor.getText(), "../pictures/selected.png");
    });
  }

  for (const text of ["first\nsecond", "x".repeat(5000)]) {
    it(`does not read a ${text.includes("\n") ? "multiline" : "long"} selection for path prefill`, async (t) => {
      editor = await lumine.workspace.open();
      editor.setText(text);
      editor.selectAll();
      const read = t.mock.method(editor.getBuffer(), "getTextInRange", () => {
        throw new Error("unbounded path prefill");
      });
      try {
        assert.doesNotThrow(() =>
          dialog.prepare({ target: { type: "text-editor", editor, basePath }, pngBuffer }),
        );
        assert.equal(read.mock.callCount(), 0);
        assert.match(dialog.miniEditor.getText(), /image-.*\.png$/);
      } finally {
        read.mock.restore();
      }
      assert.equal(editor.getText(), text);
    });
  }
});
