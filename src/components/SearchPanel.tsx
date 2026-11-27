import { useEffect, useMemo, useRef, useState } from 'react';
import { searchInWorkspace } from '../services/desktopBridge';
import type { SearchMatch, SearchResult } from '../types/workspace';

interface SearchPanelProps {
  workspaceRoot: string | null;
  focusTriggerNonce: number;
  onOpenMatch: (filePath: string, line: number, column: number) => void;
}

export function SearchPanel({
  workspaceRoot,
  focusTriggerNonce,
  onOpenMatch,
}: SearchPanelProps) {
  const [query, setQuery] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [searching, setSearching] = useState(false);
  const [result, setResult] = useState<SearchResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (focusTriggerNonce > 0) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [focusTriggerNonce]);

  useEffect(() => {
    setResult(null);
    setError(null);
  }, [workspaceRoot]);

  const groupedMatches = useMemo(() => {
    if (!result) {
      return [];
    }
    const groups = new Map<string, { relativePath: string; items: SearchMatch[] }>();
    for (const match of result.matches) {
      const existing = groups.get(match.filePath);
      if (existing) {
        existing.items.push(match);
      } else {
        groups.set(match.filePath, { relativePath: match.relativePath, items: [match] });
      }
    }
    return Array.from(groups.entries());
  }, [result]);

  async function runSearch(event?: React.FormEvent) {
    event?.preventDefault();
    if (!workspaceRoot) {
      setError('Open a project folder first.');
      return;
    }
    const trimmed = query;
    if (!trimmed) {
      setResult(null);
      setError(null);
      return;
    }

    setSearching(true);
    setError(null);
    try {
      const next = await searchInWorkspace(trimmed, caseSensitive, 500);
      setResult(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSearching(false);
    }
  }

  return (
    <aside className="sidebar-content">
      <div className="sidebar-header">
        <span className="sidebar-title">SEARCH PROJECT</span>
      </div>

      <form className="search-form" onSubmit={(e) => void runSearch(e)}>
        <div className="search-input-row">
          <input
            ref={inputRef}
            type="text"
            className="text-input"
            placeholder={workspaceRoot ? 'Search text across files...' : 'Open a folder first'}
            disabled={!workspaceRoot}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button
            type="submit"
            className="btn-primary btn-small"
            disabled={!workspaceRoot || searching || !query}
          >
            {searching ? '...' : 'Find'}
          </button>
        </div>

        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={caseSensitive}
            onChange={(e) => setCaseSensitive(e.target.checked)}
          />
          <span>Case sensitive</span>
        </label>
      </form>

      {error && <div className="search-error">{error}</div>}

      {result && (
        <div className="search-summary">
          {result.totalMatches} match{result.totalMatches === 1 ? '' : 'es'} across{' '}
          {groupedMatches.length} file{groupedMatches.length === 1 ? '' : 's'} ({result.filesSearched}{' '}
          searched)
          {result.truncated ? ' — capped at 500' : ''}
        </div>
      )}

      <div className="tree-scroll">
        {groupedMatches.map(([filePath, group]) => (
          <div key={filePath} className="search-group">
            <div className="search-file-heading" title={filePath}>
              {group.relativePath} ({group.items.length})
            </div>
            {group.items.map((match) => (
              <button
                key={`${match.filePath}:${match.line}:${match.column}`}
                type="button"
                className="search-match-row"
                onClick={() => onOpenMatch(match.filePath, match.line, match.column)}
                title={`${match.relativePath}:${match.line}:${match.column}`}
              >
                <span className="search-line-num">
                  {match.line}:{match.column}
                </span>
                <span className="search-line-text">{match.lineText}</span>
              </button>
            ))}
          </div>
        ))}
      </div>
    </aside>
  );
}
