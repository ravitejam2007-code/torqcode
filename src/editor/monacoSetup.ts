import editorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker';
import cssWorker from 'monaco-editor/esm/vs/language/css/css.worker?worker';
import htmlWorker from 'monaco-editor/esm/vs/language/html/html.worker?worker';
import jsonWorker from 'monaco-editor/esm/vs/language/json/json.worker?worker';
import tsWorker from 'monaco-editor/esm/vs/language/typescript/ts.worker?worker';

const EXTENSION_LANGUAGE_MAP: Record<string, string> = {
  ts: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  tsx: 'typescript',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'javascript',
  json: 'json',
  jsonc: 'json',
  md: 'markdown',
  markdown: 'markdown',
  rs: 'rust',
  py: 'python',
  html: 'html',
  htm: 'html',
  css: 'css',
  scss: 'scss',
  less: 'less',
  yaml: 'yaml',
  yml: 'yaml',
  toml: 'ini',
  ini: 'ini',
  conf: 'ini',
  xml: 'xml',
  svg: 'xml',
  sh: 'shell',
  bash: 'shell',
  ps1: 'powershell',
  psm1: 'powershell',
  sql: 'sql',
  go: 'go',
  java: 'java',
  c: 'c',
  h: 'c',
  cpp: 'cpp',
  cc: 'cpp',
  cxx: 'cpp',
  hpp: 'cpp',
  cs: 'csharp',
  txt: 'plaintext',
  log: 'plaintext',
};

let monacoConfigured = false;

/**
 * Configure local Vite-bundled Monaco WebWorkers (no CDN dependency).
 */
export function configureMonacoEnvironment(): void {
  if (monacoConfigured || typeof self === 'undefined') {
    return;
  }

  (self as unknown as { MonacoEnvironment: { getWorker: (_: unknown, label: string) => Worker } }).MonacoEnvironment =
    {
      getWorker(_workerId: unknown, label: string): Worker {
        if (label === 'json') {
          return new jsonWorker();
        }
        if (label === 'css' || label === 'scss' || label === 'less') {
          return new cssWorker();
        }
        if (label === 'html' || label === 'handlebars' || label === 'razor') {
          return new htmlWorker();
        }
        if (label === 'typescript' || label === 'javascript') {
          return new tsWorker();
        }
        return new editorWorker();
      },
    };

  monacoConfigured = true;
}

export function getBaseName(filePath: string): string {
  const parts = filePath.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? filePath;
}

export function detectLanguageFromPath(filePath: string): string {
  const baseName = getBaseName(filePath).toLowerCase();
  if (baseName === 'dockerfile') {
    return 'dockerfile';
  }
  const dotIndex = baseName.lastIndexOf('.');
  if (dotIndex <= 0 || dotIndex === baseName.length - 1) {
    return 'plaintext';
  }
  const ext = baseName.slice(dotIndex + 1);
  return EXTENSION_LANGUAGE_MAP[ext] ?? 'plaintext';
}
