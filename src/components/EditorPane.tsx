import * as monaco from 'monaco-editor';
import { useEffect, useRef } from 'react';
import { configureMonacoEnvironment } from '../editor/monacoSetup';
import type { OpenBuffer } from '../types/workspace';

interface EditorPaneProps {
  activeBuffer: OpenBuffer | null;
  openPaths: string[];
  onChangeContent: (path: string, content: string) => void;
  onSaveActive: () => void;
  onOpenFolder: () => void;
}

export function EditorPane({
  activeBuffer,
  openPaths,
  onChangeContent,
  onSaveActive,
  onOpenFolder,
}: EditorPaneProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const activePathRef = useRef<string | null>(activeBuffer?.path ?? null);
  const onChangeRef = useRef(onChangeContent);
  const onSaveRef = useRef(onSaveActive);
  const syncingModelRef = useRef(false);

  activePathRef.current = activeBuffer?.path ?? null;
  onChangeRef.current = onChangeContent;
  onSaveRef.current = onSaveActive;

  useEffect(() => {
    configureMonacoEnvironment();
    const element = containerRef.current;
    if (!element) {
      return;
    }

    const editor = monaco.editor.create(element, {
      value: '',
      language: 'plaintext',
      theme: 'vs-dark',
      automaticLayout: true,
      minimap: { enabled: false },
      fontSize: 14,
      tabSize: 2,
      scrollBeyondLastLine: false,
      wordWrap: 'off',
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

    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
      onSaveRef.current();
    });

    editorRef.current = editor;

    return () => {
      changeSubscription.dispose();
      editor.dispose();
      editorRef.current = null;
      monaco.editor.getModels().forEach((model) => model.dispose());
    };
  }, []);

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

    if (editor.getModel() !== model) {
      editor.setModel(model);
    }
    editor.layout();
    editor.focus();
  }, [activeBuffer]);

  useEffect(() => {
    const openUris = new Set(openPaths.map((p) => monaco.Uri.file(p).toString()));
    for (const model of monaco.editor.getModels()) {
      if (!openUris.has(model.uri.toString())) {
        model.dispose();
      }
    }
  }, [openPaths]);

  return (
    <div className="editor-pane">
      <div
        ref={containerRef}
        className={`monaco-host${activeBuffer ? '' : ' hidden'}`}
        aria-label="Code Editor"
      />
      {!activeBuffer && (
        <div className="editor-empty">
          <h2>Torqcode v0.1</h2>
          <p>Open a project folder and choose a source file from the sidebar to start editing.</p>
          <button type="button" className="btn-primary" onClick={onOpenFolder}>
            Open Project Folder
          </button>
        </div>
      )}
    </div>
  );
}
