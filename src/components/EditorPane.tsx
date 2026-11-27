import * as monaco from 'monaco-editor';
import { useEffect, useRef } from 'react';
import { configureMonacoEnvironment } from '../editor/monacoSetup';
import type {
  EditorGroupIndex,
  EditorRevealRequest,
  EditorTheme,
  OpenBuffer,
  WordWrapMode,
} from '../types/workspace';

interface EditorPaneProps {
  groupIndex: EditorGroupIndex;
  activeBuffer: OpenBuffer | null;
  theme: EditorTheme;
  fontSize: number;
  tabSize: number;
  wordWrap: WordWrapMode;
  revealRequest: EditorRevealRequest | null;
  findTriggerNonce: number;
  onFocusGroup: (group: EditorGroupIndex) => void;
  onChangeContent: (path: string, content: string) => void;
  onSaveActive: () => void;
  onOpenFolder: () => void;
  onReloadExternal: (path: string) => void;
  onDismissExternal: (path: string) => void;
}

export function EditorPane({
  groupIndex,
  activeBuffer,
  theme,
  fontSize,
  tabSize,
  wordWrap,
  revealRequest,
  findTriggerNonce,
  onFocusGroup,
  onChangeContent,
  onSaveActive,
  onOpenFolder,
  onReloadExternal,
  onDismissExternal,
}: EditorPaneProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const activePathRef = useRef<string | null>(activeBuffer?.path ?? null);
  const onChangeRef = useRef(onChangeContent);
  const onSaveRef = useRef(onSaveActive);
  const onFocusRef = useRef(onFocusGroup);
  const syncingModelRef = useRef(false);
  const lastRevealNonceRef = useRef(0);
  const lastFindNonceRef = useRef(0);

  activePathRef.current = activeBuffer?.path ?? null;
  onChangeRef.current = onChangeContent;
  onSaveRef.current = onSaveActive;
  onFocusRef.current = onFocusGroup;

  useEffect(() => {
    configureMonacoEnvironment();
    const element = containerRef.current;
    if (!element) {
      return;
    }

    const editor = monaco.editor.create(element, {
      value: '',
      language: 'plaintext',
      theme: theme === 'light' ? 'vs' : 'vs-dark',
      automaticLayout: true,
      minimap: { enabled: false },
      fontSize,
      tabSize,
      wordWrap,
      scrollBeyondLastLine: false,
    });

    const changeSubscription = editor.onDidChangeModelContent(() => {
      if (syncingModelRef.current) {
        return;
      }
      const path = activePathRef.current;
      if (!path) {
        return;
      }
      const model = editor.getModel();
      if (model) {
        onChangeRef.current(path, model.getValue());
      }
    });

    const focusSubscription = editor.onDidFocusEditorText(() => {
      onFocusRef.current(groupIndex);
    });

    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
      onFocusRef.current(groupIndex);
      onSaveRef.current();
    });

    editorRef.current = editor;

    return () => {
      changeSubscription.dispose();
      focusSubscription.dispose();
      editor.setModel(null);
      editor.dispose();
      editorRef.current = null;
    };
  }, [groupIndex]);

  useEffect(() => {
    monaco.editor.setTheme(theme === 'light' ? 'vs' : 'vs-dark');
    editorRef.current?.updateOptions({ fontSize, wordWrap });
    const model = editorRef.current?.getModel();
    model?.updateOptions({ tabSize });
  }, [theme, fontSize, tabSize, wordWrap]);

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) {
      return;
    }

    if (!activeBuffer) {
      editor.setModel(null);
      return;
    }

    const uri = monaco.Uri.file(activeBuffer.path);
    let model = monaco.editor.getModel(uri);
    if (!model) {
      model = monaco.editor.createModel(activeBuffer.content, activeBuffer.language, uri);
    } else {
      if (model.getLanguageId() !== activeBuffer.language) {
        monaco.editor.setModelLanguage(model, activeBuffer.language);
      }
      if (model.getValue() !== activeBuffer.content) {
        syncingModelRef.current = true;
        model.setValue(activeBuffer.content);
        syncingModelRef.current = false;
      }
    }

    model.updateOptions({ tabSize });
    if (editor.getModel() !== model) {
      editor.setModel(model);
    }
    editor.layout();
  }, [activeBuffer, tabSize]);

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor || !revealRequest || revealRequest.group !== groupIndex) {
      return;
    }
    if (revealRequest.nonce <= lastRevealNonceRef.current) {
      return;
    }
    if (activeBuffer?.path !== revealRequest.path) {
      return;
    }
    lastRevealNonceRef.current = revealRequest.nonce;
    editor.revealLineInCenter(revealRequest.line);
    editor.setPosition({
      lineNumber: revealRequest.line,
      column: Math.max(1, revealRequest.column),
    });
    editor.focus();
  }, [revealRequest, groupIndex, activeBuffer?.path]);

  useEffect(() => {
    if (findTriggerNonce === 0 || findTriggerNonce <= lastFindNonceRef.current || !activeBuffer) {
      return;
    }
    const editor = editorRef.current;
    if (!editor) {
      return;
    }
    lastFindNonceRef.current = findTriggerNonce;
    editor.focus();
    void editor.getAction('actions.find')?.run();
  }, [findTriggerNonce, activeBuffer]);

  const showBanner = Boolean(activeBuffer?.externallyModified || activeBuffer?.externallyDeleted);

  return (
    <div
      className="editor-pane"
      onMouseDown={() => onFocusGroup(groupIndex)}
    >
      {showBanner && activeBuffer && (
        <div className="external-banner" role="status">
          <span>
            {activeBuffer.externallyDeleted
              ? `"${activeBuffer.name}" was deleted on disk. Save (Ctrl+S) to recreate it or close this tab.`
              : `"${activeBuffer.name}" changed on disk while you have unsaved edits.`}
          </span>
          <div className="external-banner-actions">
            {activeBuffer.externallyModified && (
              <button
                type="button"
                className="btn-secondary btn-small"
                onClick={() => onReloadExternal(activeBuffer.path)}
              >
                Reload from Disk
              </button>
            )}
            <button
              type="button"
              className="btn-secondary btn-small"
              onClick={() => onDismissExternal(activeBuffer.path)}
            >
              Keep My Edits
            </button>
          </div>
        </div>
      )}

      <div
        ref={containerRef}
        className={`monaco-host${activeBuffer ? '' : ' hidden'}`}
        aria-label={`Code Editor Group ${groupIndex + 1}`}
      />

      {!activeBuffer && (
        <div className="editor-empty">
          <h2>Torqcode</h2>
          <p>
            {groupIndex === 0
              ? 'Open a project folder and choose a source file from the sidebar to edit.'
              : 'Select or open a file into this split group.'}
          </p>
          {groupIndex === 0 && (
            <button type="button" className="btn-primary" onClick={onOpenFolder}>
              Open Project Folder
            </button>
          )}
        </div>
      )}
    </div>
  );
}
