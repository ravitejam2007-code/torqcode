export const DEFAULT_EXCLUDE_GLOBS: readonly string[] = [
  '**/.git/**',
  '**/node_modules/**',
  '**/target/**',
  '**/.env*',
];

function globToRegex(glob: string): RegExp {
  const normalized = glob.replace(/\\/g, '/').trim();
  let regexStr = '^';
  let i = 0;
  while (i < normalized.length) {
    const ch = normalized[i]!;
    if (ch === '*') {
      if (normalized[i + 1] === '*') {
        if (normalized[i + 2] === '/') {
          regexStr += '(?:.*/)?';
          i += 3;
          continue;
        }
        regexStr += '.*';
        i += 2;
        continue;
      }
      regexStr += '[^/]*';
      i += 1;
      continue;
    }
    if (ch === '?') {
      regexStr += '[^/]';
      i += 1;
      continue;
    }
    regexStr += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    i += 1;
  }
  regexStr += '$';
  return new RegExp(regexStr, 'i');
}

export function isPathExcludedByGlobs(filePath: string, excludeGlobs: string[]): string | null {
  const normalizedPath = filePath.replace(/\\/g, '/');
  const baseName = normalizedPath.split('/').pop() ?? normalizedPath;

  for (const pattern of excludeGlobs) {
    const trimmed = pattern.trim();
    if (!trimmed) {
      continue;
    }
    try {
      const re = globToRegex(trimmed);
      if (re.test(normalizedPath) || re.test(baseName)) {
        return trimmed;
      }
    } catch {
      // Ignore malformed pattern defensively.
    }
  }
  return null;
}
