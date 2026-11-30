import * as monaco from 'monaco-editor';
import { useEffect, useRef } from 'react';
import { configureMonacoEnvironment, detectLanguageFromPath } from '../editor/monacoSetup';
import type { EditorTheme, GitDiffPayload } from '../types/workspace';

export interface MonacoDiffHostProps {
  diff: GitDiffPayload;
  theme: EditorTheme;
  sideBySide: boolean;
}

export function MonacoDiffHost({ diff, theme, sideBySide }: MonacoDiffHostProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || diff.isBinary) {
      return;
    }

    configureMonacoEnvironment();
    const diffEditor = monaco.editor.createDiffEditor(container, {
      theme: theme === 'light' ? 'vs' : 'vs-dark',
      automaticLayout: true,
      readOnly: true,
      renderSideBySide: sideBySide,
      scrollBeyondLastLine: false,
      minimap: { enabled: false },
    });

    const lang = detectLanguageFromPath(diff.path);
    const originalModel = monaco.editor.createModel(diff.originalContent, lang);
    const modifiedModel = monaco.editor.createModel(diff.modifiedContent, lang);
    diffEditor.setModel({
      original: originalModel,
      modified: modifiedModel,
    });

    return () => {
      diffEditor.dispose();
      originalModel.dispose();
      modifiedModel.dispose();
    };
  }, [diff, theme, sideBySide]);

  return (
    <div
      ref={containerRef}
      className="diff-monaco-host"
      aria-label={`Monaco Diff Editor for ${diff.path}`}
    />
  );
}
