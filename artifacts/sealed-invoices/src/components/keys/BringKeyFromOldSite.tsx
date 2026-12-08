import { useEffect, useRef, useState } from 'react';
import { useMe } from '@/context/UserContext';
import { useToast } from '@/hooks/use-toast';
import { storeUserKeys } from '@/lib/crypto';
import {
  HANDOFF_PATH,
  MSG_REQUEST,
  NEW_ORIGIN,
  OLD_ORIGIN,
  checkHandoffKey,
  isNoneMessage,
  isReadyMessage,
} from '@/lib/keyHandoff';
import { ctaButton } from '@/lib/vaultStyles';

/** Shown only on the new address (and in local dev, to see the layout). */
export function shouldOfferKeyHandoff(): boolean {
  return window.location.origin === NEW_ORIGIN || import.meta.env.DEV;
}

/**
 * The new site's half of the domain-move key handoff (see lib/keyHandoff.ts).
 * Opens envelo.online/key-handoff in a popup, asks it for this account's key,
 * and saves the key only if it is the one this account's envelopes were
 * sealed for.
 */
export function BringKeyFromOldSite() {
  const { me, notifyKeysChanged } = useMe();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => () => cleanupRef.current?.(), []);

  const start = () => {
    if (!me) return;
    cleanupRef.current?.();
    setError(null);
    const popup = window.open(
      `${OLD_ORIGIN}${HANDOFF_PATH}`,
      'envelo-key-handoff',
      'width=480,height=600',
    );
    if (!popup) {
      setError('Your browser blocked the window. Allow pop-ups for envelo.in and try again.');
      return;
    }
    setBusy(true);

    const finish = (message: string | null) => {
      cleanupRef.current?.();
      setBusy(false);
      setError(message);
      try {
        popup.close();
      } catch {
        // Already closed.
      }
    };

    const onMessage = (event: MessageEvent) => {
      if (event.origin !== OLD_ORIGIN || event.source !== popup) return;
      if (isReadyMessage(event.data)) {
        popup.postMessage({ type: MSG_REQUEST, userId: me.id }, OLD_ORIGIN);
        return;
      }
      if (isNoneMessage(event.data)) {
        finish(
          'This browser has no key saved on envelo.online. If you made a backup file, use Restore my key.',
        );
        return;
      }
      const check = checkHandoffKey(event.data, {
        userId: me.id,
        registeredPublicKeyJwk: me.publicKeyJwk ?? null,
      });
      if (!check.ok) {
        finish(check.reason);
        return;
      }
      void (async () => {
        try {
          // Prove the private key really loads before replacing anything.
          await crypto.subtle.importKey(
            'jwk',
            JSON.parse(check.privateKeyJwk) as JsonWebKey,
            { name: 'RSA-OAEP', hash: 'SHA-256' },
            false,
            ['unwrapKey'],
          );
        } catch {
          finish('The key from the old site looks damaged. Nothing was saved.');
          return;
        }
        storeUserKeys(me.id, check.publicKeyJwk, check.privateKeyJwk);
        notifyKeysChanged();
        finish(null);
        toast({
          title: 'Key moved',
          description: 'Your invoices open on envelo.in now. A backup file is still a good idea.',
        });
      })();
    };

    // If the person closes the popup before finishing, stop waiting.
    const closedTimer = window.setInterval(() => {
      if (popup.closed) finish(null);
    }, 800);

    window.addEventListener('message', onMessage);
    cleanupRef.current = () => {
      window.removeEventListener('message', onMessage);
      window.clearInterval(closedTimer);
      cleanupRef.current = null;
    };
  };

  return (
    <div className="space-y-2" data-testid="key-handoff-offer">
      <p className="text-xs leading-relaxed text-[var(--v-muted)]">
        Used Envelo on envelo.online in this browser? Your key is still there. Bring it over in
        one click.
      </p>
      <button
        type="button"
        className={`${ctaButton} w-full`}
        onClick={start}
        disabled={busy || !me}
        data-testid="button-bring-key"
      >
        {busy ? 'Waiting for envelo.online…' : 'Bring my key from envelo.online'}
      </button>
      {error && (
        <p className="text-xs leading-relaxed text-[var(--v-warn)]" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
