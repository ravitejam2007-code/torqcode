import { describe, expect, it } from 'vitest';
import { detectLanguageFromPath, getBaseName } from '../monacoSetup';

describe('monacoSetup language detection', () => {
  it('extracts filenames on Windows and POSIX paths', () => {
    expect(getBaseName('C:\\Users\\dev\\torqcode\\src\\App.tsx')).toBe('App.tsx');
    expect(getBaseName('/workspace/main.rs')).toBe('main.rs');
  });

  it('maps common source extensions to Monaco language IDs', () => {
    expect(detectLanguageFromPath('src/App.tsx')).toBe('typescript');
    expect(detectLanguageFromPath('src/index.js')).toBe('javascript');
    expect(detectLanguageFromPath('src-tauri/src/lib.rs')).toBe('rust');
    expect(detectLanguageFromPath('package.json')).toBe('json');
    expect(detectLanguageFromPath('README.md')).toBe('markdown');
    expect(detectLanguageFromPath('styles.css')).toBe('css');
    expect(detectLanguageFromPath('Dockerfile')).toBe('dockerfile');
  });

  it('falls back to plaintext for unknown or extensionless files', () => {
    expect(detectLanguageFromPath('.gitignore')).toBe('plaintext');
    expect(detectLanguageFromPath('README')).toBe('plaintext');
    expect(detectLanguageFromPath('notes.unknownext')).toBe('plaintext');
  });
});
