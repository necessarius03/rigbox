import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { GithubAccount } from '@rigbox/shared';
import { CheckIcon } from './Icons';
import { cleanError } from './InstallReview';
import { Spinner } from './Loading';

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
    const code = a.userCode;
    const copy = () => void navigator.clipboard.writeText(code).then(() => setCopied(true));
    return (
      <div className="gh-code" aria-live="polite">
        <ol className="gh-steps">
          <li>{t('github.step1')}</li>
          <li>{t('github.step2')}</li>
        </ol>
        <div className="gh-code-row">
          {/* One tile per character, so it reads like the boxes on GitHub's page. */}
          <div className="code-tiles mono" aria-label={code} role="text">
            {code.split('').map((c, i) => (c === '-' ? <span key={i} className="sep" aria-hidden>–</span> : <span key={i} className="tile" aria-hidden>{c}</span>))}
          </div>
          <button type="button" className={copied ? 'btn small ok' : 'btn small primary'} onClick={copy}>
            {copied && <CheckIcon />}
            {copied ? t('github.copied') : t('github.copyCode')}
          </button>
        </div>
        <div className="gh-wait">
          <span className="gh-wait-status">
            <Spinner />
            <span>{t('github.waiting')}</span>
          </span>
          <span className="gh-wait-links">
            <button type="button" className="link plain" onClick={() => void window.api.openGithub('device')}>{t('github.openAgain')}</button>
            <button type="button" className="link plain muted" onClick={gh.cancel}>{t('install.cancel')}</button>
          </span>
        </div>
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
