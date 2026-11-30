import { describe, expect, it } from 'vitest';
import { DEFAULT_EXCLUDE_GLOBS, isPathExcludedByGlobs } from '../contextExclusions';

describe('AI context exclusion rules', () => {
  it('matches sensitive and generated path patterns across Windows and POSIX paths', () => {
    const globs = [...DEFAULT_EXCLUDE_GLOBS];
    expect(isPathExcludedByGlobs('C:\\repo\\.env.local', globs)).toBe('**/.env*');
    expect(isPathExcludedByGlobs('/repo/node_modules/pkg/index.js', globs)).toBe(
      '**/node_modules/**',
    );
    expect(isPathExcludedByGlobs('C:\\repo\\.git\\config', globs)).toBe('**/.git/**');
    expect(isPathExcludedByGlobs('/repo/target/debug/torqcode.exe', globs)).toBe('**/target/**');
    expect(isPathExcludedByGlobs('C:\\repo\\src\\main.ts', globs)).toBeNull();
  });
});
