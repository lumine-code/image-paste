const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { nativeImage } = require("electron");

describe("Confirmed image saves", () => {
  let mocks;
  let directory, dialog, saves, releaseMkdir;

  beforeEach(async (t) => {
    mocks = t.mock;
    for (const method of ["openExternal", "openPath", "showItemInFolder", "openApplication"])
      t.mock.method(lumine.shell, method, async () => {});
    t.mock.method(lumine.application, "openWindow", async () => {});
    const pack = await lumine.packages.activatePackage("image-paste");
    dialog = pack.mainModule.getSaveDialog();
    directory = fs.mkdtempSync(path.join(os.tmpdir(), "image-paste-confirmed-"));
    saves = [];
    releaseMkdir = null;
  });

  afterEach(async () => {
    releaseMkdir?.();
    await Promise.all(saves);
    if (lumine.packages.isPackageLoaded("image-paste")) {
      await lumine.packages.deactivatePackage("image-paste");
      await lumine.packages.unloadPackage("image-paste");
    }
    const root = fs.realpathSync(os.tmpdir());
    const target = fs.realpathSync(directory);
    if (!target.startsWith(root + path.sep)) throw new Error("Unsafe fixture cleanup path");
    fs.rmSync(target, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  });

  function imageBytes(colour) {
    const image = nativeImage.createFromDataURL(
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    );
    // Distinct valid byte payloads let a second confirmed PNG prove ordering.
    return Buffer.concat([image.toPNG(), Buffer.from(colour)]);
  }

  function pauseFirstMkdir() {
    const mkdir = fs.promises.mkdir.bind(fs.promises);
    const gate = new Promise((resolve) => {
      releaseMkdir = resolve;
    });
    let first = true;
    mocks.method(fs.promises, "mkdir", async (...args) => {
      if (first && args[0] === directory) {
        first = false;
        await gate;
      }
      return mkdir(...args);
    });
  }

  it("cannot confirm a cancelled image again through the retained dialog", async () => {
    dialog.prepare({
      target: { type: "directory", basePath: directory },
      pngBuffer: imageBytes("cancelled"),
      sourceName: "cancelled.png",
    });
    dialog.inputDialogHost.cancel();
    await dialog.confirm();
    assert.deepEqual(fs.readdirSync(directory), []);
    assert.equal(dialog.target, null);
    assert.equal(dialog.pngBuffer, null);
  });

  it("keeps a file created while mkdir was pending until overwrite is explicitly confirmed", async (t) => {
    const bytes = imageBytes("accepted");
    const destination = path.join(directory, "race.png");
    const warn = t.mock.method(dialog, "warn");
    dialog.prepare({
      target: { type: "directory", basePath: directory },
      pngBuffer: bytes,
      sourceName: "race.png",
    });
    pauseFirstMkdir();
    saves.push(dialog.confirm());
    fs.writeFileSync(destination, "other writer");
    releaseMkdir();
    await Promise.all(saves);
    assert.equal(fs.readFileSync(destination, "utf8"), "other writer");
    assert.ok(
      warn.mock.calls.some((call) =>
        require("node:util").isDeepStrictEqual(call.arguments, [
          "The file already exists. Confirm again to overwrite it.",
        ]),
      ),
    );
    await dialog.confirm();
    assert.deepEqual(fs.readFileSync(destination), bytes);
  });

  it("keeps the accepted file but never replaces a selection made while writing", async (t) => {
    const editor = lumine.workspace.buildTextEditor();
    const bytes = imageBytes("saved");
    const destination = path.join(directory, "confirmed.png");
    const info = t.mock.method(lumine.notifications, "addInfo", () => {});
    try {
      editor.setText("preserve this text");
      dialog.prepare({
        target: { type: "text-editor", editor, basePath: directory },
        pngBuffer: bytes,
      });
      dialog.miniEditor.setText(destination);
      pauseFirstMkdir();
      saves.push(dialog.confirm());
      editor.selectAll();
      releaseMkdir();
      await Promise.all(saves);
      assert.deepEqual(fs.readFileSync(destination), bytes);
      assert.equal(editor.getSelectedText(), "preserve this text");
      assert.ok(
        info.mock.calls.some((call) =>
          require("node:util").isDeepStrictEqual(call.arguments, [
            "The image was saved, but its paste target changed.",
            {
              detail: destination,
            },
          ]),
        ),
      );
    } finally {
      editor.destroy();
    }
  });

  it("finishes the confirmed file after package deactivation closes its dialog", async (t) => {
    const bytes = imageBytes("first");
    dialog.prepare({
      target: { type: "directory", basePath: directory },
      pngBuffer: bytes,
      sourceName: "accepted.png",
    });
    const insert = t.mock.method(dialog, "insertPath");
    pauseFirstMkdir();
    saves.push(dialog.confirm());
    await lumine.packages.deactivatePackage("image-paste");
    assert.equal(dialog.destroyed, true);
    releaseMkdir();
    await Promise.all(saves);
    const destination = path.join(directory, "accepted.png");
    assert.equal(fs.existsSync(destination), true);
    if (fs.existsSync(destination)) assert.deepEqual(fs.readFileSync(destination), bytes);
    assert.equal(insert.mock.callCount(), 0);
  });

  it("settles already confirmed saves in order after their dialog closes", async (t) => {
    const target = { type: "directory", basePath: directory };
    const first = imageBytes("first"),
      second = imageBytes("second");
    const write = t.mock.method(fs.promises, "writeFile");
    pauseFirstMkdir();
    dialog.prepare({ target, pngBuffer: first, sourceName: "same.png" });
    saves.push(dialog.confirm());
    dialog.prepare({ target, pngBuffer: second, sourceName: "same.png" });
    saves.push(dialog.confirm());
    await lumine.packages.deactivatePackage("image-paste");
    releaseMkdir();
    await Promise.all(saves);
    assert.deepEqual(
      write.mock.calls.map((call) => call.arguments).map((args) => args[1]),
      [first, second],
    );
    const destination = path.join(directory, "same.png");
    assert.equal(fs.existsSync(destination), true);
    if (fs.existsSync(destination)) assert.deepEqual(fs.readFileSync(destination), second);
  });
});
