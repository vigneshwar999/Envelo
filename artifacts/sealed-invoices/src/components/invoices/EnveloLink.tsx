import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'wouter';
import { format } from 'date-fns';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Link2, Loader2, LockKeyhole, RefreshCw } from 'lucide-react';
import {
  driveInvoiceAnchor,
  getGetInvoiceLinkQueryKey,
  useGetInvoiceLink,
  useReplaceInvoiceLink,
  useSetInvoiceLinkPin,
  useTurnOffInvoiceLink,
  type InvoiceLinkResult,
} from '@workspace/api-client-react';
import { CopyButton, Notice, errorText } from '@/components/check/CheckPieces';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Switch } from '@/components/ui/switch';
import { newLinkKeysForInvoice, readOwnerLinkKey } from '@/lib/crypto';
import { newPin, payLink, spacedPin } from '@/lib/invoiceLink';
import { ctaButton, fieldClass, ghostButton } from '@/lib/vaultStyles';

// The sender's side of Envelo Link: the PIN switch on New Invoice, the screen
// shown once the link exists, and the card on the invoice page.

/** Off by default. Turning it on makes a PIN; the arrow makes another one. */
export function PinRow({ pin, onChange, disabled }: { pin: string | null; onChange: (pin: string | null) => void; disabled?: boolean }) {
  return (
    <div className="vault-soft flex min-h-[44px] flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-xl px-3.5 py-2" data-testid="row-link-pin">
      <label htmlFor="link-pin" className="cursor-pointer text-sm font-medium">
        Add a PIN
        {pin === null && <span className="ml-2 text-xs font-normal text-[var(--v-muted)]">in case it&apos;s forwarded</span>}
      </label>
      <span className="ml-auto flex items-center gap-2 whitespace-nowrap">
        {pin !== null && (
          <>
            <span className="font-plexmono text-[15px] tracking-[0.1em]" data-testid="text-link-pin">{spacedPin(pin)}</span>
            <button
              type="button"
              onClick={() => onChange(newPin())}
              disabled={disabled}
              aria-label="Make a different PIN"
              className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--v-muted)] transition-colors hover:text-[var(--v-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              data-testid="button-link-pin-new"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
          </>
        )}
        <Switch
          id="link-pin"
          checked={pin !== null}
          onCheckedChange={(on) => onChange(on ? newPin() : null)}
          disabled={disabled}
          className="relative before:absolute before:-inset-3 before:content-[''] data-[state=unchecked]:!bg-[var(--v-line2)] data-[state=unchecked]:[&>span]:!bg-[var(--v-ink2)]"
          data-testid="switch-link-pin"
        />
      </span>
    </div>
  );
}

function PinToSend({ pin }: { pin: string }) {
  return (
    <div className="vault-soft mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-3 rounded-xl px-4 py-3" data-testid="row-pin-to-send">
      <div className="min-w-0">
        <p className="text-sm font-medium">
          PIN <span className="ml-2 font-plexmono tracking-[0.12em]">{spacedPin(pin)}</span>
        </p>
        <p className="mt-0.5 text-xs leading-relaxed text-[var(--v-muted)]">Send this in a different chat or call. It&apos;s only shown here.</p>
      </div>
      <CopyButton text={pin} label="Copy PIN" className={`${ghostButton} h-9 gap-2 text-xs`} testId="button-copy-pin" />
    </div>
  );
}

export interface ReadyLink {
  invoiceId: string;
  link: string;
  pin: string | null;
  clientName: string;
  anchored: boolean;
}

/** Shown once, straight after sealing. */
export function LinkReady({ ready }: { ready: ReadyLink }) {
  const { invoiceId, link, pin, clientName } = ready;
  const [anchored, setAnchored] = useState(ready.anchored);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);

  // Recording normally finishes before this screen shows. If Arc was busy,
  // finish it from here: the client can't pay until it's done.
  useEffect(() => {
    if (anchored) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const drive = async () => {
      const done = await driveInvoiceAnchor(invoiceId).then((r) => r.anchored, () => false);
      if (stop) return;
      if (done) setAnchored(true);
      else timer = setTimeout(() => void drive(), 10_000);
    };
    void drive();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [invoiceId, anchored]);

  return (
    <section className="vault-card p-6 sm:p-9" data-testid="link-ready">
      <p className="vault-eyebrow flex items-center gap-2" role="status">
        {anchored ? <Link2 className="h-3.5 w-3.5" /> : <Loader2 className="h-3.5 w-3.5 animate-spin" />}
        {anchored ? 'Sealed and recorded on Arc' : 'Sealed. Recording on Arc'}
      </p>
      <h1
        ref={heading}
        tabIndex={-1}
        className="mt-3 font-serif text-[28px] font-semibold leading-[1.12] tracking-[-0.01em] outline-none [overflow-wrap:anywhere] sm:text-[30px]"
      >
        Your link is ready
        <span className="block vault-accent">for {clientName}.</span>
      </h1>
      <div className="mt-6 flex flex-col gap-2 sm:flex-row">
        <input
          readOnly
          value={link}
          onFocus={(e) => e.currentTarget.select()}
          aria-label="Your link"
          className={`${fieldClass} w-full min-w-0 shrink-0 border font-plexmono !text-base focus-visible:outline-none sm:!text-[13px] sm:w-auto sm:flex-1 sm:shrink`}
          data-testid="input-pay-link"
        />
        <CopyButton text={link} label="Copy link" className={`${ctaButton} h-11 shrink-0`} testId="button-copy-link" />
      </div>
      {pin !== null && <PinToSend pin={pin} />}
      {!anchored && (
        <p className="mt-4 text-[13px] leading-relaxed text-[var(--v-warn)]">
          You can send it now. {clientName} can read the invoice, and paying unlocks once Arc confirms the record.
        </p>
      )}
      <ul className="mt-6 space-y-2.5 border-t border-[var(--v-line)] pt-5 text-[13.5px] leading-relaxed text-[var(--v-muted)]">
        <li>Anyone with the link{pin !== null && ' and the PIN'} can read this invoice and pay it.</li>
        <li>You&apos;ll see when it&apos;s opened and when it&apos;s paid.</li>
        <li>You can copy the link again, or turn it off, from the invoice page.</li>
      </ul>
      <Link href={`/invoices/${invoiceId}`} className={`${ghostButton} mt-6 h-11 w-full`} data-testid="button-open-invoice">
        Open the invoice
      </Link>
    </section>
  );
}

const when = (iso: string) => format(new Date(iso), 'd MMM, HH:mm');

const Fact = ({ label, children, testId }: { label: string; children: ReactNode; testId: string }) => (
  <div className="flex justify-between gap-4 py-1.5 text-[var(--v-muted)]">
    <dt>{label}</dt>
    <dd className="text-right text-[var(--v-ink2)]" data-testid={testId}>{children}</dd>
  </div>
);

/** On the sender's invoice page, for an invoice that was sent by link. */
export function EnveloLinkCard({
  invoiceId,
  userId,
  wrappedKey,
  keyReady,
}: {
  invoiceId: string;
  userId: string;
  /** The sender's own copy of the invoice key, once the page has it. */
  wrappedKey: string | undefined;
  /** Whether this browser holds the sender's envelope key. */
  keyReady: boolean;
}) {
  const queryClient = useQueryClient();
  const queryKey = getGetInvoiceLinkQueryKey(invoiceId);
  const query = useGetInvoiceLink(invoiceId, { query: { queryKey, refetchInterval: 15_000 } });
  const link = query.data?.link ?? null;
  const on = link !== null && link.turnedOffAt === null;

  // Only a browser that can open the invoice can rebuild its link.
  const canRead = keyReady && !!wrappedKey;
  const address = useQuery({
    queryKey: ['envelo-link-address', link?.id, link?.ownerLinkKey, userId],
    enabled: canRead && !!link?.ownerLinkKey,
    staleTime: Infinity,
    queryFn: async () => payLink(link!.id, await readOwnerLinkKey(link!.ownerLinkKey!, wrappedKey!, userId)),
  });

  const replace = useReplaceInvoiceLink();
  const turnOff = useTurnOffInvoiceLink();
  const savePin = useSetInvoiceLinkPin();
  const [problem, setProblem] = useState<string | null>(null);
  // A PIN being chosen, and the one just saved (shown until the page closes).
  const [draftPin, setDraftPin] = useState<string | null>(null);
  const [savedPin, setSavedPin] = useState<string | null>(null);
  const busy = replace.isPending || turnOff.isPending || savePin.isPending;

  const act = async (work: () => Promise<InvoiceLinkResult>, fallback: string): Promise<boolean> => {
    setProblem(null);
    try {
      queryClient.setQueryData(queryKey, await work());
      return true;
    } catch (err) {
      setProblem(errorText(err, fallback));
      void query.refetch();
      return false;
    }
  };
  const changePin = async (pin: string | null) => {
    if (await act(() => savePin.mutateAsync({ invoiceId, data: { pin } }), "The PIN couldn't be changed. Nothing was saved. Try again.")) {
      setDraftPin(null);
      setSavedPin(pin);
    }
  };
  const makeNew = () =>
    act(async () => {
      const keys = await newLinkKeysForInvoice(wrappedKey!, userId);
      return replace.mutateAsync({ invoiceId, data: { linkWrappedKey: keys.linkWrappedKey, ownerLinkKey: keys.ownerLinkKey } });
    }, "A new link couldn't be made. Try again.");
  const switchOff = async () => {
    if (await act(() => turnOff.mutateAsync({ invoiceId }), "The link couldn't be turned off, so it still works. Try again.")) {
      setDraftPin(null);
      setSavedPin(null);
    }
  };

  return (
    <section className="vault-card p-6" aria-labelledby="envelo-link-heading" data-testid="panel-envelo-link">
      <h2 id="envelo-link-heading" className="flex items-center gap-2 font-serif text-lg font-semibold">
        <Link2 className="h-5 w-5 text-[var(--v-icon)]" /> Envelo Link
      </h2>

      {query.isLoading ? (
        <Loader2 className="mx-auto my-8 h-5 w-5 animate-spin text-[var(--v-muted)]" aria-label="Loading the link" />
      ) : query.isError && !query.data ? (
        <div className="mt-3 text-sm leading-relaxed text-[var(--v-muted)]" role="alert">
          <p>The link&apos;s details couldn&apos;t be loaded. The link itself isn&apos;t affected.</p>
          <button type="button" onClick={() => void query.refetch()} className={`${ghostButton} mt-3 h-10`}>Try again</button>
        </div>
      ) : on ? (
        <>
          {link.pinLocked && (
            <div className="mt-4">
              <Notice tone="warn" icon={<LockKeyhole className="h-5 w-5" />} title="Locked after 5 wrong PINs" testId="notice-pin-locked">
                <p>Nobody can open it until you set a new PIN or remove it.</p>
              </Notice>
            </div>
          )}
          <dl className="mt-3 text-[13.5px]">
            <Fact label="Opened" testId="text-link-opened">{link.openedAt ? when(link.openedAt) : 'Not yet'}</Fact>
            <Fact label="PIN" testId="text-link-pin-state">{link.pinLocked ? 'Locked' : link.hasPin ? 'On' : 'Off'}</Fact>
          </dl>
          {savedPin !== null && <PinToSend pin={savedPin} />}

          {draftPin !== null ? (
            <div className="vault-soft mt-4 rounded-xl p-4" data-testid="panel-pin-draft">
              <div className="flex items-center justify-between gap-3">
                <p className="text-sm font-medium">
                  New PIN <span className="ml-2 font-plexmono tracking-[0.12em]" data-testid="text-pin-draft">{spacedPin(draftPin)}</span>
                </p>
                <button
                  type="button"
                  onClick={() => setDraftPin(newPin())}
                  disabled={busy}
                  aria-label="Make a different PIN"
                  className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--v-muted)] transition-colors hover:text-[var(--v-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <RefreshCw className="h-4 w-4" />
                </button>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-[var(--v-muted)]">
                {link.hasPin ? 'The old PIN stops working.' : 'People who already opened the link will need it too.'}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" onClick={() => void changePin(draftPin)} disabled={busy} className={`${ctaButton} h-10 flex-1 whitespace-nowrap`} data-testid="button-pin-save">
                  {savePin.isPending ? 'Saving…' : 'Use this PIN'}
                </button>
                <button type="button" onClick={() => setDraftPin(null)} disabled={busy} className={`${ghostButton} h-10`}>Cancel</button>
              </div>
              {link.hasPin && (
                <button
                  type="button"
                  onClick={() => void changePin(null)}
                  disabled={busy}
                  className="mt-2 min-h-[36px] w-full rounded-full text-center text-[13px] text-[var(--v-muted)] underline underline-offset-4 transition-colors hover:text-[var(--v-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  data-testid="button-pin-remove"
                >
                  Remove the PIN instead
                </button>
              )}
            </div>
          ) : (
            <>
              {address.data ? (
                <CopyButton text={address.data} label="Copy link" className={`${ctaButton} mt-4 h-11 w-full`} testId="button-copy-link" />
              ) : (
                <p className="vault-soft mt-4 rounded-xl px-4 py-3 text-[13px] leading-relaxed text-[var(--v-muted)]" role="status" data-testid="text-link-unreadable">
                  {address.isError || !keyReady
                    ? "This browser doesn't hold your envelope key, so it can't show the link. Restore your key to copy it."
                    : 'Getting your link…'}
                </p>
              )}
              <div className="mt-2.5 grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setSavedPin(null);
                    setDraftPin(newPin());
                  }}
                  disabled={busy}
                  className={`${ghostButton} h-10 !px-2`}
                  data-testid="button-pin-change"
                >
                  {link.hasPin ? 'Change PIN' : 'Add a PIN'}
                </button>
                <AlertDialog>
                  <AlertDialogTrigger asChild>
                    <button type="button" disabled={busy} className={`${ghostButton} h-10 !px-2`} data-testid="button-link-off">
                      {turnOff.isPending ? 'Turning off…' : 'Turn off link'}
                    </button>
                  </AlertDialogTrigger>
                  <AlertDialogContent className="font-plex max-w-[calc(100vw-2rem)] rounded-2xl sm:max-w-md">
                    <AlertDialogHeader>
                      <AlertDialogTitle>Turn this link off?</AlertDialogTitle>
                      <AlertDialogDescription className="leading-relaxed">
                        Nobody can open the invoice with it any more, and it never works again. You can make a new link for the
                        same invoice. Anyone who already saved the payment details could still pay you on Arc.
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>Keep it on</AlertDialogCancel>
                      <AlertDialogAction onClick={() => void switchOff()} data-testid="button-link-off-confirm">Turn it off</AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              </div>
            </>
          )}
          <p className="mt-4 text-xs leading-relaxed text-[var(--v-muted)]">
            {link.openedAt
              ? `Someone with the link${link.hasPin ? ' and PIN' : ''} opened it. Envelo doesn't know who.`
              : `Anyone with the link${link.hasPin ? ' and the PIN' : ''} can read this invoice and pay it.`}
          </p>
        </>
      ) : (
        <div data-testid="panel-link-off">
          <p className="mt-3 text-sm leading-relaxed text-[var(--v-ink2)]">
            {link?.turnedOffAt ? `You turned the link off on ${when(link.turnedOffAt)}. ` : 'This invoice has no link. '}
            <span className="text-[var(--v-muted)]">Nobody can open this invoice by link now.</span>
          </p>
          <button
            type="button"
            onClick={() => void makeNew()}
            disabled={busy || !canRead}
            className={`${ctaButton} mt-4 h-11 w-full disabled:cursor-not-allowed disabled:opacity-55`}
            data-testid="button-link-new"
          >
            {replace.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Link2 className="h-4 w-4" />} Make a new link
          </button>
          {!keyReady && (
            <p className="mt-3 flex items-start gap-2 text-xs leading-relaxed text-[var(--v-muted)]">
              <KeyRound className="mt-0.5 h-3.5 w-3.5 shrink-0" /> Restore your envelope key in this browser first.
            </p>
          )}
        </div>
      )}
      {problem && <p className="mt-3 text-[13px] leading-relaxed text-destructive" role="alert" data-testid="text-link-problem">{problem}</p>}
    </section>
  );
}
