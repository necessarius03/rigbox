import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { GithubAccount } from '@rigbox/shared';
import { cleanError } from './InstallReview';

/** Rigbox's own GitHub sign-in, kept current as it changes in main. */
export function useGithub() {
  const [account, setAccount] = useState<GithubAccount | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void window.api.githubAccount().then(setAccount);
    return window.api.onGithubAccount(setAccount);
  }, []);
  const signIn = () => {
    setError(null);
    window.api
      .githubSignIn()
      .then(setAccount)
      .catch((e: Error) => setError(cleanError(e.message)));
  };
  const signOut = () => void window.api.githubSignOut().then(setAccount);
  const cancel = () => void window.api.githubCancel();
  return { account, error, signIn, signOut, cancel };
}

/** Signed out or signing in: what Rigbox asks for, the button, then the code to type on GitHub. */
export function GithubSignIn({ gh }: { gh: ReturnType<typeof useGithub> }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const a = gh.account;
  if (!a) return null;
  if (a.status === 'no_app') return <div className="note warn">{t('github.noApp')}</div>;
  if (a.status === 'signing_in' && a.userCode) {
    return (
      <div className="gh-code">
        <span className="meta">{t('github.typeCode')}</span>
        <div className="code-box mono" aria-live="polite">{a.userCode}</div>
        <div className="f-actions">
          <button
            type="button"
            className="strong"
            onClick={() => void navigator.clipboard.writeText(a.userCode!).then(() => setCopied(true))}
          >
            {copied ? t('github.copied') : t('github.copyCode')}
          </button>
          <button type="button" onClick={() => void window.api.openGithub('device')}>{t('github.openAgain')}</button>
          <button type="button" onClick={gh.cancel}>{t('install.cancel')}</button>
        </div>
        <span className="meta small">{t('github.waiting')}</span>
      </div>
    );
  }
  return (
    <div className="gh-signin">
      <span className="meta">{t('github.why')}</span>
      {(gh.error || a.error) && <div className="note warn">{t(`github.error.${a.error ?? ''}`, { defaultValue: gh.error ?? a.error ?? '' })}</div>}
      <div>
        <button type="button" className="btn small" onClick={gh.signIn}>{t('github.signIn')}</button>
      </div>
    </div>
  );
}
