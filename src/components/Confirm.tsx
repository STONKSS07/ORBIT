/* eslint-disable react-refresh/only-export-components */
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import { Modal } from './Modal';
import { useLang } from '../lib/i18n';

export interface ConfirmOptions {
  title: string;
  body?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'default';
  /** User must type this exact text to enable the confirm button. */
  requireText?: string;
  /** Optional checkbox, its value is returned as `checked`. */
  checkbox?: string;
}

type Result = { ok: boolean; checked: boolean };
type ConfirmFn = (o: ConfirmOptions) => Promise<Result>;

const Ctx = createContext<ConfirmFn | null>(null);

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [opts, setOpts] = useState<ConfirmOptions | null>(null);
  const [typed, setTyped] = useState('');
  const [checked, setChecked] = useState(false);
  const resolver = useRef<((r: Result) => void) | null>(null);

  const confirm = useCallback<ConfirmFn>((o) => {
    setOpts(o);
    setTyped('');
    setChecked(false);
    return new Promise<Result>((resolve) => {
      resolver.current = resolve;
    });
  }, []);

  const close = (ok: boolean) => {
    resolver.current?.({ ok, checked });
    resolver.current = null;
    setOpts(null);
  };

  const blocked = !!opts?.requireText && typed !== opts.requireText;

  const { t } = useLang();

  return (
    <Ctx.Provider value={confirm}>
      {children}
      <Modal
        open={!!opts}
        onClose={() => close(false)}
        title={opts?.title ?? ''}
        eyebrow={t('components.confirm.eyebrow')}
        size="sm"
        initialFocus={opts?.requireText ? 'input[type=text]' : '[data-cancel]'}
        footer={
          <>
            <button className="btn btn--ghost" data-cancel onClick={() => close(false)}>
              {opts?.cancelLabel ?? t('components.confirm.cancel')}
            </button>
            <button
              className={`btn ${opts?.tone === 'danger' ? 'btn--danger' : 'btn--primary'}`}
              disabled={blocked}
              onClick={() => close(true)}
              data-confirm
            >
              {opts?.confirmLabel ?? t('components.confirm.confirm')}
            </button>
          </>
        }
      >
        {opts?.body && <div className="confirm__body">{opts.body}</div>}
        {opts?.checkbox && (
          <label className="check-row">
            <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
            <span>{opts.checkbox}</span>
          </label>
        )}
        {opts?.requireText && (
          <label className="field">
            <span className="field__label">
              {t('components.confirm.typeToConfirm', { requireText: opts.requireText })}
            </span>
            <input
              type="text"
              className="input"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && !blocked && close(true)}
              autoComplete="off"
              spellCheck={false}
            />
          </label>
        )}
      </Modal>
    </Ctx.Provider>
  );
}

export function useConfirm() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useConfirm must be used inside <ConfirmProvider>');
  return ctx;
}
