import { useEffect, useRef, useState } from 'react';
import {
  canSubmitPrompt,
  parseMessageSegments,
  type AIChatStatus,
} from '../ai/chatState';
import type { AIChatMessage } from '../ai/types';

export interface AIChatPanelProps {
  isOpen: boolean;
  width: number;
  providerLabel: string;
  model: string;
  credentialConfigured: boolean;
  configErrors: string[];
  messages: AIChatMessage[];
  status: AIChatStatus;
  errorMessage: string | null;
  onSubmitPrompt: (prompt: string) => Promise<boolean> | boolean;
  onCancelRequest: () => void;
  onClearChat: () => void;
  onDismissError: () => void;
  onOpenSettings: () => void;
  onClosePanel: () => void;
}

export function AIChatPanel({
  isOpen,
  width,
  providerLabel,
  model,
  credentialConfigured,
  configErrors,
  messages,
  status,
  errorMessage,
  onSubmitPrompt,
  onCancelRequest,
  onClearChat,
  onDismissError,
  onOpenSettings,
  onClosePanel,
}: AIChatPanelProps) {
  const [draft, setDraft] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const submittingRef = useRef(false);

  const isLoading = status === 'loading';
  const canSubmit = canSubmitPrompt(status, draft);

  useEffect(() => {
    if (isOpen && messagesEndRef.current) {
      messagesEndRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [isOpen, messages.length, isLoading]);

  if (!isOpen) {
    return null;
  }

  async function submitCurrentDraft() {
    if (submittingRef.current || !canSubmitPrompt(status, draft)) {
      return;
    }
    const text = draft;
    submittingRef.current = true;
    try {
      const accepted = await onSubmitPrompt(text);
      if (accepted) {
        setDraft('');
      }
    } finally {
      submittingRef.current = false;
    }
  }

  function handleFormSubmit(event: React.FormEvent) {
    event.preventDefault();
    void submitCurrentDraft();
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submitCurrentDraft();
    }
  }

  function handleCopyCode(copyKey: string, codeText: string) {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(codeText).then(() => {
        setCopiedId(copyKey);
        window.setTimeout(() => {
          setCopiedId((prev) => (prev === copyKey ? null : prev));
        }, 1400);
      });
    }
  }

  return (
    <aside
      className="ai-chat-pane"
      style={{ width }}
      aria-label="AI Chat Assistant"
    >
      <div className="sidebar-header">
        <span className="sidebar-title">AI CHAT</span>
        <div className="sidebar-header-actions">
          <button
            type="button"
            className="btn-secondary btn-small"
            onClick={onOpenSettings}
            title="Configure AI Provider and API Key"
          >
            Configure
          </button>
          <button
            type="button"
            className="btn-secondary btn-small"
            disabled={messages.length === 0 && !errorMessage}
            onClick={onClearChat}
            title="Clear current conversation"
          >
            Clear
          </button>
          <button
            type="button"
            className="btn-secondary btn-small"
            onClick={onClosePanel}
            title="Hide AI Chat (Ctrl+Shift+A)"
          >
            Hide
          </button>
        </div>
      </div>

      <div className="ai-meta-strip">
        <span className="ai-meta-model" title={`${providerLabel}: ${model}`}>
          {providerLabel} · {model || 'Unset model'}
        </span>
        <span
          className={`ai-status-badge${credentialConfigured ? ' configured' : ' missing'}`}
        >
          {credentialConfigured ? 'Ready' : 'Key Missing'}
        </span>
      </div>

      {configErrors.length > 0 && (
        <div className="ai-config-banner" role="status">
          <span>{configErrors[0]}</span>
          <button
            type="button"
            className="btn-secondary btn-small"
            onClick={onOpenSettings}
          >
            Open Settings
          </button>
        </div>
      )}

      <div className="ai-chat-messages" role="log" aria-live="polite" aria-label="AI Conversation">
        {messages.length === 0 && !isLoading ? (
          <div className="ai-empty-state">
            <strong>Start a conversation</strong>
            <p>
              Ask coding questions, brainstorm solutions, or continue multi-turn follow-ups.
            </p>
            {!credentialConfigured && (
              <button
                type="button"
                className="btn-primary btn-small"
                onClick={onOpenSettings}
              >
                Configure AI Provider Key
              </button>
            )}
          </div>
        ) : (
          messages.map((msg) => {
            const segments = parseMessageSegments(msg.content);
            return (
              <article
                key={msg.id}
                className={`ai-message ai-message-${msg.role}`}
              >
                <header className="ai-message-header">
                  <span className="ai-message-role">
                    {msg.role === 'user' ? 'You' : 'AI'}
                  </span>
                  {msg.model && <span className="ai-message-meta">{msg.model}</span>}
                  {msg.usage?.totalTokens != null && (
                    <span className="ai-message-meta">
                      {msg.usage.totalTokens} tokens
                    </span>
                  )}
                </header>

                <div className="ai-message-body">
                  {segments.map((seg, idx) =>
                    seg.kind === 'code' ? (
                      <div key={`${msg.id}-code-${idx}`} className="ai-code-block">
                        <div className="ai-code-header">
                          <span>{seg.language ?? 'code'}</span>
                          <button
                            type="button"
                            className="btn-secondary btn-small"
                            onClick={() => handleCopyCode(`${msg.id}-${idx}`, seg.content)}
                          >
                            {copiedId === `${msg.id}-${idx}` ? 'Copied' : 'Copy'}
                          </button>
                        </div>
                        <pre className="ai-code-pre">
                          <code>{seg.content}</code>
                        </pre>
                      </div>
                    ) : (
                      <div key={`${msg.id}-text-${idx}`} className="ai-text-block">
                        {seg.content}
                      </div>
                    ),
                  )}
                </div>
              </article>
            );
          })
        )}

        {isLoading && (
          <div className="ai-loading-card" role="status">
            <div className="ai-loading-indicator">
              <span className="ai-spinner" aria-hidden="true" />
              <span>Generating response...</span>
            </div>
            <button
              type="button"
              className="btn-secondary btn-small"
              onClick={onCancelRequest}
            >
              Cancel
            </button>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {errorMessage && (
        <div className="ai-error-banner" role="alert">
          <span className="ai-error-text">{errorMessage}</span>
          <div className="ai-error-actions">
            {!credentialConfigured && (
              <button
                type="button"
                className="btn-secondary btn-small"
                onClick={onOpenSettings}
              >
                Settings
              </button>
            )}
            <button
              type="button"
              className="btn-secondary btn-small"
              onClick={onDismissError}
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      <form className="ai-chat-composer" onSubmit={handleFormSubmit}>
        <textarea
          className="text-input ai-composer-input"
          rows={3}
          placeholder="Ask AI... (Enter to send, Shift+Enter for newline)"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={handleKeyDown}
          aria-label="AI Prompt Input"
        />
        <div className="ai-composer-footer">
          <span className="ai-composer-hint">
            Session history active ({messages.length} msg{messages.length === 1 ? '' : 's'})
          </span>
          <div className="ai-composer-buttons">
            {isLoading ? (
              <button
                type="button"
                className="btn-secondary btn-small"
                onClick={onCancelRequest}
              >
                Cancel
              </button>
            ) : (
              <button
                type="submit"
                className="btn-primary btn-small"
                disabled={!canSubmit}
              >
                Send
              </button>
            )}
          </div>
        </div>
      </form>
    </aside>
  );
}
