const fs = require("fs");
const os = require("os");
const path = require("path");
const { nativeImage } = require("electron");

describe("Confirmed image saves", () => {
  let directory, dialog, saves, releaseMkdir;

  beforeEach(async () => {
    for (const method of ["openExternal", "openPath", "showItemInFolder", "openApplication"])
      spyOn(lumine.shell, method).and.resolveTo();
    spyOn(lumine.application, "openWindow").and.resolveTo();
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
    spyOn(fs.promises, "mkdir").and.callFake(async (...args) => {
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
    expect(fs.readdirSync(directory)).toEqual([]);
    expect(dialog.target).toBeNull();
    expect(dialog.pngBuffer).toBeNull();
  });

  it("keeps a file created while mkdir was pending until overwrite is explicitly confirmed", async () => {
    const bytes = imageBytes("accepted");
    const destination = path.join(directory, "race.png");
    const warn = spyOn(dialog, "warn").and.callThrough();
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
    expect(fs.readFileSync(destination, "utf8")).toBe("other writer");
    expect(warn).toHaveBeenCalledWith("The file already exists. Confirm again to overwrite it.");
    await dialog.confirm();
    expect(fs.readFileSync(destination)).toEqual(bytes);
  });

  it("keeps the accepted file but never replaces a selection made while writing", async () => {
    const editor = lumine.workspace.buildTextEditor();
    const bytes = imageBytes("saved");
    const destination = path.join(directory, "confirmed.png");
    const info = spyOn(lumine.notifications, "addInfo");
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
      expect(fs.readFileSync(destination)).toEqual(bytes);
      expect(editor.getSelectedText()).toBe("preserve this text");
      expect(info).toHaveBeenCalledWith("The image was saved, but its paste target changed.", {
        detail: destination,
      });
    } finally {
      editor.destroy();
    }
  });

  it("finishes the confirmed file after package deactivation closes its dialog", async () => {
    const bytes = imageBytes("first");
    dialog.prepare({
      target: { type: "directory", basePath: directory },
      pngBuffer: bytes,
      sourceName: "accepted.png",
    });
    const insert = spyOn(dialog, "insertPath").and.callThrough();
    pauseFirstMkdir();
    saves.push(dialog.confirm());
    await lumine.packages.deactivatePackage("image-paste");
    expect(dialog.destroyed).toBe(true);
    releaseMkdir();
    await Promise.all(saves);
    const destination = path.join(directory, "accepted.png");
    expect(fs.existsSync(destination)).toBe(true);
    if (fs.existsSync(destination)) expect(fs.readFileSync(destination)).toEqual(bytes);
    expect(insert).not.toHaveBeenCalled();
  });

  it("settles already confirmed saves in order after their dialog closes", async () => {
    const target = { type: "directory", basePath: directory };
    const first = imageBytes("first"),
      second = imageBytes("second");
    const write = spyOn(fs.promises, "writeFile").and.callThrough();
    pauseFirstMkdir();
    dialog.prepare({ target, pngBuffer: first, sourceName: "same.png" });
    saves.push(dialog.confirm());
    dialog.prepare({ target, pngBuffer: second, sourceName: "same.png" });
    saves.push(dialog.confirm());
    await lumine.packages.deactivatePackage("image-paste");
    releaseMkdir();
    await Promise.all(saves);
    expect(write.calls.allArgs().map((args) => args[1])).toEqual([first, second]);
    const destination = path.join(directory, "same.png");
    expect(fs.existsSync(destination)).toBe(true);
    if (fs.existsSync(destination)) expect(fs.readFileSync(destination)).toEqual(second);
  });
});
