import { useEffect, useState } from 'react';
import { KeyRound, ShieldCheck } from 'lucide-react';
import { readStoredKeyPair } from '@/lib/crypto';
import {
  MSG_KEY,
  MSG_NONE,
  MSG_READY,
  NEW_ORIGIN,
  parseRequestMessage,
} from '@/lib/keyHandoff';
import { ctaButton } from '@/lib/vaultStyles';
import { useThemedScreen } from '@/lib/theme';

type Phase = 'waiting' | 'no-opener' | 'confirm' | 'none' | 'sent';

/**
 * The old site's half of the domain-move key handoff (see lib/keyHandoff.ts).
 *
 * It runs on envelo.online in a popup that envelo.in opened. It needs no
 * sign-in (sign-in has moved to envelo.in): it answers only its own opener,
 * only when that opener is envelo.in, and only after the person clicks.
 * It renders outside Clerk and the app shell on purpose.
 */
export default function KeyHandoff() {
  useThemedScreen();
  const [phase, setPhase] = useState<Phase>('waiting');
  const [userId, setUserId] = useState<string | null>(null);

  useEffect(() => {
    const opener = window.opener as Window | null;
    if (!opener) {
      setPhase('no-opener');
      return;
    }
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== NEW_ORIGIN || event.source !== opener) return;
      const requested = parseRequestMessage(event.data);
      if (!requested) return;
      setUserId(requested);
      if (readStoredKeyPair(requested)) {
        setPhase('confirm');
      } else {
        opener.postMessage({ type: MSG_NONE }, NEW_ORIGIN);
        setPhase('none');
      }
    };
    window.addEventListener('message', onMessage);
    // Tell envelo.in we are ready. The target origin means only an envelo.in
    // page can ever receive this, even if something else opened the popup.
    opener.postMessage({ type: MSG_READY }, NEW_ORIGIN);
    // If nothing answers, the opener isn't envelo.in.
    const timer = window.setTimeout(() => {
      setPhase((p) => (p === 'waiting' ? 'no-opener' : p));
    }, 5000);
    return () => {
      window.removeEventListener('message', onMessage);
      window.clearTimeout(timer);
    };
  }, []);

  const send = () => {
    const opener = window.opener as Window | null;
    if (!opener || !userId) return;
    const pair = readStoredKeyPair(userId);
    if (!pair) return;
    opener.postMessage({ type: MSG_KEY, userId, ...pair }, NEW_ORIGIN);
    setPhase('sent');
  };

  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <section className="vault-card w-full max-w-md p-7" data-testid="key-handoff">
        <h1 className="flex items-center gap-2 font-serif text-xl font-semibold">
          <KeyRound className="h-5 w-5 text-[var(--v-icon)]" /> Move your envelope key
        </h1>

        {phase === 'waiting' && (
          <p className="mt-4 text-sm text-[var(--v-muted)]">Connecting to envelo.in…</p>
        )}

        {phase === 'no-opener' && (
          <p className="mt-4 text-sm leading-relaxed text-[var(--v-muted)]">
            Envelo now lives at envelo.in. Sign in there and press “Bring my key from
            envelo.online”. This page opens by itself and moves your key.
          </p>
        )}

        {phase === 'confirm' && (
          <div className="mt-4 space-y-4">
            <p className="text-sm leading-relaxed text-[var(--v-ink2)]">
              Envelo moved to <span className="font-medium text-[var(--v-ink)]">envelo.in</span>.
              Your envelope key is still saved here on the old address. Send it to envelo.in so
              your invoices open there.
            </p>
            <p className="text-xs leading-relaxed text-[var(--v-muted)]">
              It goes straight from this browser to envelo.in in this browser. It never touches
              our servers, and no other website can receive it.
            </p>
            <button type="button" className={`${ctaButton} w-full`} onClick={send} data-testid="button-send-key">
              Send my key to envelo.in
            </button>
          </div>
        )}

        {phase === 'none' && (
          <p className="mt-4 text-sm leading-relaxed text-[var(--v-muted)]">
            This browser has no Envelo key saved on the old address. If you made a backup file,
            restore it on envelo.in instead. You can close this window.
          </p>
        )}

        {phase === 'sent' && (
          <div className="vault-soft mt-4 flex items-start gap-2.5 rounded-xl p-3 text-sm text-[var(--v-ink2)]">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[var(--v-ok)]" />
            <p>Sent. Envelo on envelo.in is checking it now. This window will close.</p>
          </div>
        )}
      </section>
    </main>
  );
}
