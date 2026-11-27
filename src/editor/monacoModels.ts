import * as monaco from 'monaco-editor';

export function disposeUnusedMonacoModels(openPaths: string[]): void {
  const openUris = new Set(openPaths.map((p) => monaco.Uri.file(p).toString()));
  for (const model of monaco.editor.getModels()) {
    if (!openUris.has(model.uri.toString())) {
      model.dispose();
    }
  }
}
