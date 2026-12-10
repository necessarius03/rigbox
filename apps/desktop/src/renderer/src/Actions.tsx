import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { DESTRUCTIVE, type ActionRequest, type HistoryEntry } from '@rigbox/shared';
import { CheckIcon } from './Icons';
import { Spinner } from './Loading';
import { actionText } from './format';

export type RunAction = (req: ActionRequest, name: string) => void;

interface Confirm {
  req: ActionRequest;
  name: string;
  steps: string[] | null;
}

interface Toast {
  entry: HistoryEntry;
}

const needsConfirm = (req: ActionRequest) => req.kind === 'remove_broken_link' || DESTRUCTIVE.has(req.kind);

/**
 * One place that runs changes: removals are confirmed with the exact steps first, every result
 * shows a toast with Undo, and a failure opens the command output.
 */
export function useActionRunner(): { run: RunAction; busy: boolean; undo(id: string): void; ui: ReactElement } {
  const { t } = useTranslation();
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const [failed, setFailed] = useState<HistoryEntry | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const show = useCallback((entry: HistoryEntry) => {
    if (!entry.ok) {
      setFailed(entry);
      return;
    }
    setToast({ entry });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(null), 8000);
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);
  // Caption buttons take the overlay colour while a dialog is up.
  const dialogOpen = !!confirm || !!failed;
  useEffect(() => {
    if (!dialogOpen) return;
    void window.api.setModal(true);
    return () => void window.api.setModal(false);
  }, [dialogOpen]);

  const execute = useCallback(
    async (req: ActionRequest) => {
      setBusy(true);
      try {
        show((await window.api.runAction(req)).entry);
      } catch (e) {
        show(errorEntry(req.kind, (e as Error).message));
      } finally {
        setBusy(false);
        setConfirm(null);
      }
    },
    [show],
  );

  const run: RunAction = useCallback(
    (req, name) => {
      if (busy) return;
      if (!needsConfirm(req)) return void execute(req);
      setConfirm({ req, name, steps: null });
      window.api
        .previewAction(req)
        .then((steps) => setConfirm((c) => (c && c.req === req ? { ...c, steps } : c)))
        .catch((e: Error) => {
          setConfirm(null);
          show(errorEntry(req.kind, e.message, name));
        });
    },
    [busy, execute, show],
  );

  const undo = useCallback(
    async (id: string) => {
      setToast(null);
      setBusy(true);
      try {
        show((await window.api.undo(id)).entry);
      } catch (e) {
        show(errorEntry('undo', (e as Error).message));
      } finally {
        setBusy(false);
      }
    },
    [show],
  );

  const ui = (
    <>
      {confirm && (
        <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && !busy && setConfirm(null)}>
          <div className="dialog" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title">
            <h2 id="confirm-title">{t('action.confirmTitle', { action: actionText(t, confirm.req.kind), name: confirm.name })}</h2>
            <p>{t(`action.confirmBody.${confirm.req.kind}`, { name: confirm.name })}</p>
            <div>
              <div className="meta" style={{ marginBottom: 6 }}>{t('action.steps')}</div>
              <div className="cmd mono">{confirm.steps ? confirm.steps.join('\n') : '…'}</div>
            </div>
            <div className="actions">
              <button type="button" className="btn small" onClick={() => setConfirm(null)} disabled={busy}>{t('action.cancel')}</button>
              <button type="button" className="btn small danger" onClick={() => void execute(confirm.req)} disabled={busy || !confirm.steps} autoFocus>
                {busy ? t('action.running') : actionText(t, confirm.req.kind)}
              </button>
            </div>
          </div>
        </div>
      )}

      {failed && (
        <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && setFailed(null)}>
          <div className="dialog" role="alertdialog" aria-modal="true" aria-labelledby="failed-title">
            <h2 id="failed-title">{t('action.failed', { name: failed.name || actionText(t, failed.kind) })}</h2>
            {failed.command && <div className="cmd mono">{failed.command}</div>}
            {failed.output && <pre className="output mono">{failed.output}</pre>}
            <div className="actions">
              <button type="button" className="btn primary small" onClick={() => setFailed(null)} autoFocus>{t('action.close')}</button>
            </div>
          </div>
        </div>
      )}

      {(toast || busy) && !confirm && (
        // A card that slides in from the right; the bar along its foot runs down until it closes itself.
        <div className="toast" role="status" key={busy ? 'busy' : toast?.entry.id}>
          {busy ? (
            <>
              <span className="toast-ic busy"><Spinner /></span>
              <span className="toast-msg">{t('action.running')}</span>
            </>
          ) : (
            toast && (
              <>
                <span className="toast-ic ok"><CheckIcon /></span>
                <span className="toast-msg">{actionText(t, toast.entry.kind, toast.entry.name, true)}</span>
                {toast.entry.undoable && (
                  <button type="button" className="toast-btn" onClick={() => void undo(toast.entry.id)}>{t('action.undo')}</button>
                )}
                <button type="button" className="toast-x" aria-label={t('action.close')} onClick={() => setToast(null)}>×</button>
                <span className="toast-timer" aria-hidden />
              </>
            )
          )}
        </div>
      )}
    </>
  );

  return { run, busy, undo: (id) => void undo(id), ui };
}

function errorEntry(kind: HistoryEntry['kind'], message: string, name = ''): HistoryEntry {
  return {
    id: '',
    at: new Date().toISOString(),
    kind,
    name,
    ok: false,
    command: null,
    output: message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''),
    undoable: false,
  };
}
