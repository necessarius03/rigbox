import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ClaudeKeyState, StudioEngineState } from '@rigbox/shared';
import { cleanError } from './InstallReview';

/** The user's Claude API key as main reports it (set or not, last 4 characters), kept current. */
export function useClaudeKey() {
  const [key, setKey] = useState<ClaudeKeyState | null>(null);
  useEffect(() => {
    void window.api.claudeKey().then(setKey);
    return window.api.onClaudeKey(setKey);
  }, []);
  return { key, setKey };
}

/** How the Studio reaches Claude, kept current: the installed Claude Code or the API key. */
export function useStudioEngine() {
  const [engine, setEngine] = useState<StudioEngineState | null>(null);
  useEffect(() => {
    void window.api.studioEngine().then(setEngine);
    return window.api.onStudioEngine(setEngine);
  }, []);
  return engine;
}

/** A password field and Save; main checks the key with Anthropic before keeping it. */
export function ClaudeKeyForm({ onSaved }: { onSaved(k: ClaudeKeyState): void }) {
  const { t } = useTranslation();
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const k = await window.api.setClaudeKey(value);
      setValue('');
      onSaved(k);
    } catch (e) {
      const m = cleanError((e as Error).message);
      setError(t(`ai.error.${m}`, { defaultValue: m }));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="key-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (value.trim() && !busy) void save();
      }}
    >
      <div className="key-row">
        <input
          type="password"
          className="text-input mono"
          placeholder={t('ai.placeholder')}
          aria-label={t('settings.apiKey')}
          autoComplete="off"
          spellCheck={false}
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        <button type="submit" className="btn small" disabled={!value.trim() || busy}>
          {t('ai.save')}
        </button>
      </div>
      {busy && <span className="meta small">{t('ai.checking')}</span>}
      {error && <div className="note high">{error}</div>}
      <span className="meta small">{t('ai.where')}</span>
    </form>
  );
}
