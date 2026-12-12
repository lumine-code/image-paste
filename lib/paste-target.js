// Clipboard reads and file writes can both yield to edits in another view.
// The path belongs at the selection that initiated the paste.
module.exports = function capturePasteTarget({ editor, model }) {
  if (!editor) return () => !model?.destroyed;
  const buffer = editor.getBuffer();
  const pathRevision = buffer.getPathRevision();
  const textRevision = buffer.getTextRevision();
  const selectionUnchanged = editor.captureSelectionState();
  const pane = lumine.workspace.paneForItem(editor);
  const container = pane?.getContainer();
  return () =>
    !editor.isDestroyed() &&
    !editor.isReadOnly() &&
    editor.getBuffer() === buffer &&
    buffer.getPathRevision() === pathRevision &&
    buffer.getTextRevision() === textRevision &&
    (!pane ||
      (lumine.workspace.paneForItem(editor) === pane && pane.getContainer() === container)) &&
    selectionUnchanged();
};
