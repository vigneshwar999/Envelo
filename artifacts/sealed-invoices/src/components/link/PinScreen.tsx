import { useEffect, useRef, useState, type FormEvent } from 'react';
import { REGEXP_ONLY_DIGITS } from 'input-otp';
import { KeyRound, Loader2, LockKeyhole } from 'lucide-react';
import { openPublicLink, type PublicLink } from '@workspace/api-client-react';
import { errorText } from '@/components/check/CheckPieces';
import { InputOTP, InputOTPGroup, InputOTPSlot } from '@/components/ui/input-otp';
import { ctaButton, ghostButton, labelClass } from '@/lib/vaultStyles';
import { LinkMessage, OpenedNote, Tile } from './LinkPieces';

/** Asks for the PIN. Until it's right, the page knows only the sender's name. */
export function PinScreen({
  linkId,
  link,
  changed,
  onAnswer,
}: {
  linkId: string;
  link: PublicLink;
  /** The sender set a new PIN while this page was open. */
  changed: boolean;
  onAnswer: (answer: PublicLink) => void;
}) {
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const sender = link.senderName;
  useEffect(() => {
    if (link.wrongPin) input.current?.focus();
  }, [link]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (pin.length !== 6) {
      setProblem('Enter all 6 digits.');
      input.current?.focus();
      return;
    }
    setBusy(true);
    setProblem(null);
    try {
      const answer = await openPublicLink(linkId, { pin });
      setPin('');
      onAnswer(answer);
    } catch (err) {
      // The PIN wasn't judged, so it stays in the boxes.
      setProblem(errorText(err, "Envelo couldn't be reached. Check your connection and try again."));
    } finally {
      setBusy(false);
    }
  };

  const message = problem
    ? problem
    : link.wrongPin
      ? `That PIN wasn't right. ${link.triesLeft === 1 ? '1 try' : `${link.triesLeft} tries`} left.`
      : changed
        ? `${sender} changed the PIN. Ask them for the new one.`
        : null;

  return (
    <div className="mx-auto max-w-[460px]">
      <section className="vault-card p-7 sm:p-9" data-testid="link-pin">
        <Tile><KeyRound className="h-8 w-8" /></Tile>
        <h1 className="mt-5 text-center font-serif text-[28px] font-semibold leading-[1.15] [overflow-wrap:anywhere]">
          {sender}
          <span className="block vault-accent">sent you an invoice.</span>
        </h1>
        <p className="mt-3 text-center text-sm leading-relaxed text-[var(--v-muted)]">
          It needs a PIN. They should have sent it to you separately.
        </p>
        <form onSubmit={(e) => void submit(e)}>
          <label htmlFor="link-pin-input" className={`${labelClass} mt-7 block`}>6-digit PIN</label>
          <InputOTP
            ref={input}
            id="link-pin-input"
            maxLength={6}
            value={pin}
            onChange={(next) => {
              setPin(next);
              setProblem(null);
            }}
            pattern={REGEXP_ONLY_DIGITS}
            pasteTransformer={(text) => text.replace(/\D/g, '')}
            inputMode="numeric"
            autoComplete="off"
            autoFocus
            disabled={busy}
            aria-invalid={link.wrongPin || undefined}
            aria-describedby="link-pin-message"
            containerClassName="mt-2.5"
            data-testid="input-link-pin"
          >
            <InputOTPGroup className="grid w-full grid-cols-6 gap-2">
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <InputOTPSlot
                  key={i}
                  index={i}
                  className="h-14 w-full rounded-xl border border-[var(--v-line2)] bg-[var(--v-soft)] font-plexmono text-xl shadow-none first:rounded-l-xl last:rounded-r-xl"
                />
              ))}
            </InputOTPGroup>
          </InputOTP>
          <p id="link-pin-message" role="alert" className="mt-3 min-h-[20px] text-[13px] leading-relaxed text-[var(--v-warn)]" data-testid="text-pin-message">
            {message}
          </p>
          <button
            type="submit"
            disabled={busy}
            className={`${ctaButton} mt-3 h-12 w-full text-[15px] disabled:cursor-not-allowed disabled:opacity-55`}
            data-testid="button-link-open"
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            {busy ? 'Checking…' : 'Open the invoice'}
          </button>
        </form>
        <p className="mt-4 text-center text-xs leading-relaxed text-[var(--v-muted)] [overflow-wrap:anywhere]">
          No PIN? Only {sender} can give it to you.
        </p>
      </section>
      <div className="mt-5"><OpenedNote sender={sender} /></div>
    </div>
  );
}

/** Five wrong tries. Only the sender can open it again. */
export function LockedScreen({ sender, onRetry, retrying }: { sender: string; onRetry: () => void; retrying: boolean }) {
  return (
    <LinkMessage icon={<LockKeyhole className="h-8 w-8" />} title="This link is locked" testId="link-locked">
      <p role="alert">
        The wrong PIN was entered 5 times. Ask {sender} to set a new PIN, then come back to this link. Nothing was lost or paid.
      </p>
      <button type="button" onClick={onRetry} disabled={retrying} className={`${ghostButton} h-11 w-full`} data-testid="button-link-recheck">
        {retrying ? 'Checking…' : 'I have a new PIN'}
      </button>
    </LinkMessage>
  );
}
