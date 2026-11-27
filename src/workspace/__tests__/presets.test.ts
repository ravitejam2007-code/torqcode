import { describe, expect, it } from 'vitest';
import {
  buildPresetExportBundle,
  createCustomPreset,
  deleteCustomPreset,
  duplicateWorkflowPreset,
  evaluatePresetCompatibility,
  isPathExcludedByGlobs,
  MAX_PRESET_JSON_BYTES,
  parseAndValidatePresetImport,
  parseSavedCustomPresets,
  renameCustomPreset,
  serializeCustomPresets,
  STARTER_PRESETS,
  updateCustomPreset,
  WORKFLOW_PRESET_FORMAT,
  WORKFLOW_PRESET_SCHEMA_VERSION,
} from '../presets';

describe('workflow presets and untrusted import/export validation', () => {
  it('provides four starter presets and enforces custom CRUD rules', () => {
    expect(STARTER_PRESETS.map((p) => p.id)).toEqual([
      'focused-coding',
      'code-review',
      'debugging',
      'learning',
    ]);

    expect(() => renameCustomPreset([...STARTER_PRESETS], 'focused-coding', 'Other')).toThrow();
    expect(() => deleteCustomPreset([...STARTER_PRESETS], 'debugging')).toThrow();
    expect(() =>
      updateCustomPreset([...STARTER_PRESETS], 'learning', STARTER_PRESETS[3]!),
    ).toThrow();

    const duped = duplicateWorkflowPreset([...STARTER_PRESETS], 'focused-coding', 'My Coding');
    expect(duped.created.builtIn).toBe(false);
    expect(duped.created.id).toBe('my-coding');

    const renamed = renameCustomPreset(duped.presets, 'my-coding', 'Deep Work');
    expect(renamed.find((p) => p.id === 'my-coding')?.name).toBe('Deep Work');

    const created = createCustomPreset(renamed, {
      name: 'Rust Backend',
      description: 'Custom Rust preset',
      layout: {
        ...STARTER_PRESETS[0]!.layout,
        bottomHeight: 280,
      },
      ai: STARTER_PRESETS[0]!.ai,
      contextDefaults: STARTER_PRESETS[0]!.contextDefaults,
      editorSettings: { tabSize: 4 },
    });
    const customRust = created.find((p) => p.id === 'rust-backend');
    expect(customRust?.builtIn).toBe(false);
    expect(customRust?.editorSettings.tabSize).toBe(4);

    const updated = updateCustomPreset(created, 'rust-backend', {
      ...customRust!,
      description: 'Updated description',
    });
    expect(updated.find((p) => p.id === 'rust-backend')?.description).toBe('Updated description');

    const deleted = deleteCustomPreset(updated, 'rust-backend');
    expect(deleted.find((p) => p.id === 'rust-backend')).toBeUndefined();
  });

  it('evaluates compatibility warnings for unavailable tools, missing providers, and non-auto fallback policies', () => {
    const codeReview = STARTER_PRESETS.find((p) => p.id === 'code-review')!;
    const debugging = STARTER_PRESETS.find((p) => p.id === 'debugging')!;

    const reviewReport = evaluatePresetCompatibility(codeReview, {
      availableProviderIds: ['openai-compatible'],
      activeProviderId: 'openai-compatible',
      credentialStatus: {
        providerId: 'openai-compatible',
        configured: true,
        maskedHint: '••••1234',
        backend: 'Windows Credential Manager',
      },
    });
    expect(reviewReport.missingTools).toEqual(['git', 'diff']);
    expect(reviewReport.warnings.some((w) => w.includes('git'))).toBe(true);
    expect(reviewReport.warnings.some((w) => w.includes('diff'))).toBe(true);
    expect(reviewReport.explicitFallbackNotice).toContain('never auto-routed');

    const debugReport = evaluatePresetCompatibility(debugging, {
      availableProviderIds: ['other-provider'],
      activeProviderId: 'openai-compatible',
      credentialStatus: null,
    });
    expect(debugReport.missingTools).toEqual(['debug']);
    expect(debugReport.providerAvailable).toBe(false);
    expect(debugReport.warnings.some((w) => w.includes('without automatic fallback'))).toBe(true);
  });

  it('matches context exclusion globs across Windows and POSIX file paths', () => {
    const globs = ['**/.env*', '**/node_modules/**', '**/target/**'];
    expect(isPathExcludedByGlobs('C:\\repo\\.env.local', globs)).toBe('**/.env*');
    expect(isPathExcludedByGlobs('/repo/node_modules/pkg/index.js', globs)).toBe(
      '**/node_modules/**',
    );
    expect(isPathExcludedByGlobs('C:\\repo\\src\\main.ts', globs)).toBeNull();
  });

  it('exports sanitized preset JSON and persists custom presets cleanly', () => {
    const preset = STARTER_PRESETS[1]!;
    const bundle = buildPresetExportBundle(preset);
    expect(bundle.format).toBe(WORKFLOW_PRESET_FORMAT);
    expect(bundle.schemaVersion).toBe(WORKFLOW_PRESET_SCHEMA_VERSION);
    expect(bundle.preset.builtIn).toBe(false);

    const raw = JSON.stringify(bundle);
    const imported = parseAndValidatePresetImport(raw, {
      availableProviderIds: ['openai-compatible'],
    });
    expect(imported.preset.name).toBe('Code Review');
    expect(imported.warnings.some((w) => w.includes('git'))).toBe(true);
    expect(imported.warnings.some((w) => w.includes('never auto-routed'))).toBe(true);

    const savedJson = serializeCustomPresets([
      ...STARTER_PRESETS,
      { ...imported.preset, id: 'custom-one', builtIn: false },
    ]);
    const loaded = parseSavedCustomPresets(savedJson);
    expect(loaded.some((p) => p.id === 'custom-one')).toBe(true);
    expect(loaded.filter((p) => p.builtIn)).toHaveLength(STARTER_PRESETS.length);

    // Corrupt custom store falls back to starter presets safely.
    expect(parseSavedCustomPresets('{not-json').length).toBe(STARTER_PRESETS.length);
  });

  it('rejects untrusted presets containing secrets, tokens, prototype keys, bad schemas, or unsafe shells', () => {
    const validEnvelope = buildPresetExportBundle(STARTER_PRESETS[0]!);

    // Bad format / schema
    expect(() =>
      parseAndValidatePresetImport(JSON.stringify({ ...validEnvelope, format: 'evil.v9' })),
    ).toThrow(/Unsupported preset format/);
    expect(() =>
      parseAndValidatePresetImport(JSON.stringify({ ...validEnvelope, schemaVersion: 99 })),
    ).toThrow(/Unsupported preset schemaVersion/);

    // Oversized JSON
    expect(() =>
      parseAndValidatePresetImport(' '.repeat(MAX_PRESET_JSON_BYTES + 1)),
    ).toThrow();

    // Forbidden secret keys
    expect(() =>
      parseAndValidatePresetImport(
        JSON.stringify({
          ...validEnvelope,
          preset: { ...validEnvelope.preset, apiKey: 'plain-text' },
        }),
      ),
    ).toThrow(/forbidden secret\/credential key/);

    // Bearer / prefixed secret tokens inside prompt fields
    expect(() =>
      parseAndValidatePresetImport(
        JSON.stringify({
          ...validEnvelope,
          preset: {
            ...validEnvelope.preset,
            ai: {
              ...validEnvelope.preset.ai,
              systemPrompt: 'Use Bearer super-secret-token-value-12345 always',
            },
          },
        }),
      ),
    ).toThrow(/potential API secret or bearer token/);

    expect(() =>
      parseAndValidatePresetImport(
        JSON.stringify({
          ...validEnvelope,
          preset: {
            ...validEnvelope.preset,
            description: 'Contains key sk-1234567890abcdefghijklmnop',
          },
        }),
      ),
    ).toThrow(/potential API secret or bearer token/);

    // Prototype pollution keys (must check raw JSON string because object literals treat __proto__ specially)
    const protoPayload = JSON.stringify(validEnvelope).replace(
      '"preset":{',
      '"preset":{"__proto__":{"polluted":true},',
    );
    expect(() => parseAndValidatePresetImport(protoPayload)).toThrow(/forbidden key '__proto__'/);

    // Unsafe terminalShell override
    expect(() =>
      parseAndValidatePresetImport(
        JSON.stringify({
          ...validEnvelope,
          preset: {
            ...validEnvelope.preset,
            editorSettings: { terminalShell: 'powershell.exe; calc.exe' },
          },
        }),
      ),
    ).toThrow(/unsafe "terminalShell"/);
  });
});
