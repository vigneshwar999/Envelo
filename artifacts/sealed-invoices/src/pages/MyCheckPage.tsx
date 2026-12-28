import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  addCheckVersion,
  createCheckPage,
  deleteCheckPage,
  getGetMyCheckPageQueryKey,
  setCheckPageKey,
  useGetMyCheckPage,
  type MyCheckPage as StoredPage,
  type MyCheckPageResult,
} from '@workspace/api-client-react';
import { ArrowLeft, Check, ExternalLink, Loader2, PenLine, Plus, TriangleAlert, Wallet, X } from 'lucide-react';
import { CopyButton, FullAddress, Notice, VersionHistory, errorText } from '@/components/check/CheckPieces';
import { VaultBackground } from '@/components/vault/VaultBackground';
import { VaultHeading } from '@/components/vault/VaultHeading';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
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
import { useMe } from '@/context/UserContext';
import {
  MAX_LABEL,
  MAX_NAME,
  MAX_WALLETS,
  checkLink,
  draftVersion,
  includesWallet,
  isSignedBy,
  labelProblem,
  nameProblem,
  newPageKey,
  openCheckPage,
  parseCheckLink,
  rootOf,
  sealVersion,
  type CheckDraft,
  type CheckSignature,
  type CheckWallet,
  type VerifiedVersion,
} from '@/lib/checkPage';
import { forgetOwnPageKey, readOwnPageKey, saveOwnPageKey } from '@/lib/checkMemory';
import { unwrapPageKey, wrapPageKey } from '@/lib/crypto';
import { WalletError, connectWallet, hasBrowserWallet, signTextWithOneOf } from '@/lib/wallet';
import { useThemedScreen } from '@/lib/theme';
import { ctaButton, fieldClass, ghostButton, labelClass } from '@/lib/vaultStyles';
import { shortHash } from '@/lib/vaultFormat';

// The owner's side of Envelo Check: make the page, change it, take it down.
// Everything is sealed and signed here in the browser. See lib/checkPage for
// the rules a visitor's browser checks.

const appBase = () => `${window.location.origin}${import.meta.env.BASE_URL.replace(/\/$/, '')}`;

export default function MyCheckPage() {
  const { me, isLoading } = useMe();
  const page = useGetMyCheckPage({ query: { queryKey: getGetMyCheckPageQueryKey(), retry: 1 } });
  useThemedScreen();

  return (
    <div className="relative z-10 mx-auto w-full max-w-[760px] space-y-6 pb-20 font-plex animate-in fade-in slide-in-from-bottom-4 duration-700">
      <VaultBackground />
      <VaultHeading
        as="h1"
        size="page"
        eyebrow="Envelo Check"
        title="One link for your wallets."
        accent="It warns people if they change."
        intro="Share it with anyone who pays you. They open it without an account and compare before they send."
        className="pb-2"
      />
      {isLoading || !me || page.isLoading ? (
        <Skeleton className="h-72 w-full rounded-3xl" />
      ) : page.isError || !page.data ? (
        <Card>
          <p className="text-sm text-destructive" data-testid="text-check-load-error">
            {errorText(page.error, "Your payment page couldn't be loaded. Reload to try again.")}
          </p>
        </Card>
      ) : page.data.page ? (
        <ExistingPage key={page.data.page.id} userId={me.id} publicKeyJwk={me.publicKeyJwk ?? null} page={page.data.page} />
      ) : (
        <NewPage userId={me.id} publicKeyJwk={me.publicKeyJwk ?? null} />
      )}
    </div>
  );
}

function Card({ children, testId }: { children: ReactNode; testId?: string }) {
  return (
    <section className="vault-card p-6 sm:p-8" data-testid={testId}>
      {children}
    </section>
  );
}

function CardTitle({ eyebrow, children }: { eyebrow: string; children: ReactNode }) {
  return (
    <>
      <p className="vault-eyebrow text-[10px]">{eyebrow}</p>
      <h2 className="mt-2.5 font-serif text-[24px] font-semibold leading-tight tracking-[-0.01em]">{children}</h2>
    </>
  );
}

function useStorePage() {
  const queryClient = useQueryClient();
  return (result: MyCheckPageResult) => queryClient.setQueryData(getGetMyCheckPageQueryKey(), result);
}

// ---------- first page ----------

function NewPage({ userId, publicKeyJwk }: { userId: string; publicKeyJwk: string | null }) {
  const { me } = useMe();
  const show = useStorePage();
  const [draft, setDraft] = useState<CheckDraft | null>(null);
  const [form, setForm] = useState<PageForm>({ name: me?.displayName.slice(0, MAX_NAME) ?? '', wallets: [{ address: '', label: '' }] });
  // Made once per draft, so publishing again after a failure reuses it.
  const pageKey = useRef(newPageKey());

  const next = async () => {
    setDraft(await draftVersion({ pageId: crypto.randomUUID(), previous: null, ...form }));
  };
  const publish = async (signatures: CheckSignature[]) => {
    if (!publicKeyJwk) throw new Error('Your account is still setting up its key. Wait a moment and try again.');
    const result = await createCheckPage({
      id: draft!.content.pageId,
      ownerWrappedKey: await wrapPageKey(pageKey.current, publicKeyJwk),
      ownerPublicKeyJwk: publicKeyJwk,
      hash: draft!.hash,
      sealed: await sealVersion(pageKey.current, draft!.content, signatures),
    });
    saveOwnPageKey(userId, draft!.content.pageId, pageKey.current);
    show(result);
  };

  return draft ? (
    <SignSteps draft={draft} onBack={() => setDraft(null)} onPublish={publish} />
  ) : (
    <Card testId="check-new">
      <CardTitle eyebrow="New page">Your name and wallets</CardTitle>
      <PageFormFields form={form} onChange={setForm} onSubmit={next} submitLabel="Continue to signing" />
      <Facts />
    </Card>
  );
}

function Facts() {
  return (
    <ul className="mt-7 list-disc space-y-1.5 border-t border-[var(--v-line)] pl-5 pt-5 text-[13px] leading-relaxed text-[var(--v-muted)] marker:text-[var(--v-faint)]">
      <li>Each wallet signs a free message to prove it&apos;s yours. Nothing is sent and nothing goes onchain.</li>
      <li>The page is sealed in this browser. Envelo can&apos;t read your name or wallets on it; people with the link can.</li>
      <li>Wallets like MetaMask and Rabby work. Safe, passkey wallets and exchange deposit addresses can&apos;t sign yet.</li>
    </ul>
  );
}

// ---------- name and wallets ----------

interface PageForm {
  name: string;
  wallets: CheckWallet[];
}

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

function PageFormFields({
  form,
  onChange,
  onSubmit,
  submitLabel,
  unchanged,
}: {
  form: PageForm;
  onChange: (form: PageForm) => void;
  onSubmit: () => Promise<void>;
  submitLabel: string;
  unchanged?: boolean;
}) {
  const [tried, setTried] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const setWallet = (i: number, over: Partial<CheckWallet>) =>
    onChange({ ...form, wallets: form.wallets.map((w, j) => (j === i ? { ...w, ...over } : w)) });

  const walletProblem = (w: CheckWallet, i: number): string | null => {
    if (!ADDRESS.test(w.address)) return 'A wallet address starts with 0x and has 40 more letters and numbers.';
    if (form.wallets.slice(0, i).some((x) => x.address.toLowerCase() === w.address.toLowerCase())) {
      return 'This wallet is already in the list.';
    }
    return labelProblem(w.label);
  };
  const badName = nameProblem(form.name);
  const valid = !badName && form.wallets.every((w, i) => !walletProblem(w, i));

  const fill = async (i: number) => {
    setProblem(null);
    try {
      setWallet(i, { address: await connectWallet() });
    } catch (err) {
      setProblem(err instanceof WalletError ? err.message : 'The wallet did not answer. Paste the address instead.');
    }
  };
  const submit = async () => {
    setTried(true);
    setProblem(null);
    if (!valid) return;
    try {
      await onSubmit();
    } catch (err) {
      setProblem(err instanceof Error ? err.message : 'Something went wrong. Try again.');
    }
  };

  return (
    <form
      className="mt-6 space-y-6"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div>
        <label htmlFor="check-name" className={labelClass}>
          Name
        </label>
        <Input
          id="check-name"
          value={form.name}
          maxLength={MAX_NAME}
          onChange={(e) => onChange({ ...form, name: e.target.value })}
          placeholder="The name people know you by"
          className={`${fieldClass} mt-2.5`}
          data-testid="input-check-name"
        />
        {tried && badName && <FieldProblem>{badName}</FieldProblem>}
      </div>

      <div className="space-y-3">
        <p className={labelClass}>{form.wallets.length === 1 ? 'Wallet' : 'Wallets'}</p>
        {form.wallets.map((w, i) => (
          <div key={i} className="vault-soft space-y-2.5 rounded-2xl p-3.5 sm:p-4" data-testid="check-wallet-form">
            <div className="flex items-center gap-2">
              <Input
                value={w.address}
                onChange={(e) => setWallet(i, { address: e.target.value.trim() })}
                placeholder="0x…"
                aria-label={`Address of wallet ${i + 1}`}
                autoComplete="off"
                spellCheck={false}
                className={`${fieldClass} min-w-0 flex-1 font-plexmono !text-[13px]`}
                data-testid="input-check-address"
              />
              {form.wallets.length > 1 && (
                <button
                  type="button"
                  onClick={() => onChange({ ...form, wallets: form.wallets.filter((_, j) => j !== i) })}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--v-muted)] transition-colors hover:text-[var(--v-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  aria-label={`Remove wallet ${i + 1}`}
                  data-testid="button-remove-wallet"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                value={w.label}
                maxLength={MAX_LABEL}
                onChange={(e) => setWallet(i, { label: e.target.value })}
                placeholder="Note, like USDC on Arc (optional)"
                aria-label={`Note for wallet ${i + 1}`}
                className={`${fieldClass} min-w-[180px] flex-1 !text-[13px]`}
                data-testid="input-check-label"
              />
              {hasBrowserWallet() && !w.address && (
                <button
                  type="button"
                  className={`${ghostButton} h-11 gap-1.5`}
                  onClick={() => void fill(i)}
                  data-testid="button-fill-wallet"
                >
                  <Wallet className="h-4 w-4" /> Use my wallet
                </button>
              )}
            </div>
            {tried && walletProblem(w, i) && <FieldProblem>{walletProblem(w, i)}</FieldProblem>}
          </div>
        ))}
        {form.wallets.length < MAX_WALLETS && (
          <button
            type="button"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-[var(--v-ink2)] hover:text-[var(--v-ink)]"
            onClick={() => onChange({ ...form, wallets: [...form.wallets, { address: '', label: '' }] })}
            data-testid="button-add-wallet"
          >
            <Plus className="h-4 w-4" /> Add another wallet
          </button>
        )}
      </div>

      {problem && <FieldProblem>{problem}</FieldProblem>}
      <button type="submit" className={`${ctaButton} h-12 w-full text-[15px]`} disabled={unchanged} data-testid="button-check-continue">
        {submitLabel}
      </button>
    </form>
  );
}

function FieldProblem({ children }: { children: ReactNode }) {
  return (
    <p className="mt-2 text-sm text-destructive" role="alert" data-testid="text-check-problem">
      {children}
    </p>
  );
}

// ---------- signing ----------

interface SignStep {
  key: string;
  /** Any one of these may sign. */
  wallets: string[];
  title: string;
  detail: string;
}

function SignSteps({
  draft,
  onBack,
  onPublish,
}: {
  draft: CheckDraft;
  onBack: () => void;
  onPublish: (signatures: CheckSignature[]) => Promise<void>;
}) {
  const steps = useMemo<SignStep[]>(
    () => [
      ...(draft.canApprove.length > 0
        ? [
            {
              key: 'approve',
              wallets: draft.canApprove,
              title: 'Approve the change',
              detail: `With a wallet that's on the page now: ${draft.canApprove.map(shortHash).join(' or ')}`,
            },
          ]
        : []),
      ...draft.mustSign.map((address) => ({
        key: address,
        wallets: [address],
        title: `Sign with ${shortHash(address)}`,
        detail: draft.content.wallets.find((w) => w.address === address)?.label || "Proves it's yours",
      })),
    ],
    [draft],
  );
  const [signatures, setSignatures] = useState<CheckSignature[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [skipApproval, setSkipApproval] = useState(false);

  const isDone = (step: SignStep, have: CheckSignature[]) => have.some((s) => includesWallet(step.wallets, s.address));
  const needed = steps.filter((s) => !(skipApproval && s.key === 'approve'));
  const nextStep = needed.find((s) => !isDone(s, signatures));

  const publish = async (have: CheckSignature[]) => {
    setBusy('publish');
    setProblem(null);
    try {
      await onPublish(have);
    } catch (err) {
      setProblem(errorText(err, err instanceof Error ? err.message : "The page couldn't be published. Try again."));
      setBusy(null);
    }
  };

  const sign = async (step: SignStep) => {
    setBusy(step.key);
    setProblem(null);
    try {
      const signed = await signTextWithOneOf(step.wallets, draft.message);
      if (!(await isSignedBy(signed.address, draft.message, signed.signature))) {
        throw new WalletError(
          'failed',
          "That signature doesn't belong to this address. Smart wallets like Safe aren't supported here yet.",
        );
      }
      const have = [...signatures, signed];
      setSignatures(have);
      if (needed.every((s) => isDone(s, have))) {
        await publish(have);
        return;
      }
    } catch (err) {
      setProblem(err instanceof WalletError ? err.message : 'The wallet did not sign. Try again.');
    }
    setBusy(null);
  };

  return (
    <Card testId="check-sign">
      <button
        type="button"
        onClick={onBack}
        disabled={busy !== null}
        className="mb-5 inline-flex items-center gap-1.5 text-[13px] text-[var(--v-muted)] hover:text-[var(--v-ink)]"
        data-testid="button-check-back"
      >
        <ArrowLeft className="h-3.5 w-3.5" /> Back to the details
      </button>
      <CardTitle eyebrow={draft.content.number === 1 ? 'Sign' : `Sign version ${draft.content.number}`}>
        {needed.length === 1 ? 'One free signature' : `${needed.length} free signatures`}
      </CardTitle>
      <p className="mt-2 text-sm leading-relaxed text-[var(--v-muted)]">
        Your wallet shows this exact text. If it shows anything else, close it.
      </p>
      <pre
        className="vault-soft mt-5 max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-2xl p-4 font-plexmono text-[11.5px] leading-relaxed text-[var(--v-ink2)]"
        data-testid="text-check-message"
      >
        {draft.message}
      </pre>

      {!hasBrowserWallet() && (
        <div className="mt-5">
          <Notice tone="warn" icon={<TriangleAlert className="h-5 w-5" />} title="No wallet found in this browser">
            <p>Open this page in a browser with MetaMask, Rabby or another wallet extension, or inside your wallet app.</p>
          </Notice>
        </div>
      )}

      <ol className="mt-5 space-y-2.5" data-testid="check-steps">
        {steps.map((step) => {
          const done = isDone(step, signatures);
          const skipped = skipApproval && step.key === 'approve';
          const now = !done && !skipped && nextStep?.key === step.key;
          return (
            <li key={step.key} className="vault-soft flex items-center gap-3.5 rounded-2xl p-4" data-state={done ? 'done' : now ? 'now' : 'todo'}>
              <span
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border ${
                  done ? 'border-[var(--v-ok)] bg-[var(--v-ok)] text-white' : 'border-[var(--v-line2)] text-[var(--v-muted)]'
                }`}
              >
                {done ? <Check className="h-4 w-4" /> : skipped ? <X className="h-3.5 w-3.5" /> : <PenLine className="h-3.5 w-3.5" />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium text-[var(--v-ink)]">{step.title}</span>
                <span className="block text-[12.5px] leading-snug text-[var(--v-muted)]">
                  {skipped ? 'Skipped. Visitors will see a red warning.' : step.detail}
                </span>
              </span>
              {now && (
                <button
                  type="button"
                  className={`${ctaButton} !px-4 !py-2 text-[13px]`}
                  onClick={() => void sign(step)}
                  disabled={busy !== null || !hasBrowserWallet()}
                  data-testid="button-check-sign"
                >
                  {busy === step.key ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Sign'}
                </button>
              )}
            </li>
          );
        })}
      </ol>

      {problem && <FieldProblem>{problem}</FieldProblem>}

      {!nextStep && (
        <button
          type="button"
          className={`${ctaButton} mt-5 h-12 w-full text-[15px]`}
          onClick={() => void publish(signatures)}
          disabled={busy !== null}
          data-testid="button-check-publish"
        >
          {busy === 'publish' ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" /> Publishing…
            </>
          ) : skipApproval ? (
            'Publish without approval'
          ) : (
            'Publish'
          )}
        </button>
      )}

      {draft.canApprove.length > 0 && !signatures.some((s) => includesWallet(draft.canApprove, s.address)) && (
        <div className="mt-6 border-t border-[var(--v-line)] pt-5">
          {skipApproval ? (
            <Notice tone="warn" icon={<TriangleAlert className="h-5 w-5" />} title="This will look like a stolen account" testId="notice-skip-approval">
              <p>
                Everyone who opened your page before gets a red warning and is told not to pay until they&apos;ve talked to you.
                Tell them yourself first, on a channel they already use.
              </p>
              <button
                type="button"
                className="font-medium underline underline-offset-4"
                onClick={() => setSkipApproval(false)}
                disabled={busy !== null}
              >
                I can sign with the old wallet after all
              </button>
            </Notice>
          ) : (
            <button
              type="button"
              className="text-[13px] text-[var(--v-muted)] underline underline-offset-4 hover:text-[var(--v-ink)]"
              onClick={() => setSkipApproval(true)}
              disabled={busy !== null}
              data-testid="button-skip-approval"
            >
              I lost every wallet on the page
            </button>
          )}
        </div>
      )}
    </Card>
  );
}

// ---------- existing page ----------

function ExistingPage({ userId, publicKeyJwk, page }: { userId: string; publicKeyJwk: string | null; page: StoredPage }) {
  const root = rootOf(page.versions[0]?.hash ?? '');
  const newest = page.versions.at(-1)?.hash;
  const opened = useQuery({
    queryKey: ['my-check-page', userId, page.id, newest, page.ownerWrappedKey],
    // A page key never goes into anything that outlives this tab.
    gcTime: 0,
    queryFn: async () => {
      const viaEnvelope = await unwrapPageKey(page.ownerWrappedKey, userId);
      const key = viaEnvelope ?? readOwnPageKey(userId, page.id);
      if (!key) return null;
      const result = await openCheckPage(page, { key, root });
      if (!result.ok) return result.reason === 'wrong_key' && !viaEnvelope ? null : { key, result };
      saveOwnPageKey(userId, page.id, key);
      return { key, result, stale: viaEnvelope === null };
    },
  });

  // The envelope key was rotated or reset since: store the page key again,
  // wrapped for the key this account uses now. Best effort, once.
  const stale = opened.data && 'stale' in opened.data && opened.data.stale ? opened.data.key : null;
  useEffect(() => {
    if (stale && publicKeyJwk) void rewrap(page.id, stale, publicKeyJwk);
  }, [stale, publicKeyJwk, page.id]);

  if (opened.isLoading) return <Skeleton className="h-72 w-full rounded-3xl" />;
  if (!opened.data) return <LostKey userId={userId} publicKeyJwk={publicKeyJwk} page={page} />;
  if (!opened.data.result.ok) {
    return (
      <Card>
        <Notice tone="stop" icon={<TriangleAlert className="h-5 w-5" />} title="Your page doesn't open properly">
          <p>
            {opened.data.result.reason === 'broken' ? `Something doesn't add up: ${opened.data.result.detail}.` : 'Its key is wrong.'}{' '}
            Visitors see a warning instead of your wallets. If you didn&apos;t change it yourself, someone else may be in your
            account. Take the page down and tell the people you shared it with.
          </p>
        </Notice>
        <div className="mt-6">
          <TakeDown userId={userId} />
        </div>
      </Card>
    );
  }
  return (
    <LivePage userId={userId} page={page} pageKey={opened.data.key} root={root} versions={opened.data.result.versions} />
  );
}

async function rewrap(pageId: string, key: string, publicKeyJwk: string): Promise<void> {
  try {
    await setCheckPageKey({ pageId, ownerWrappedKey: await wrapPageKey(key, publicKeyJwk), ownerPublicKeyJwk: publicKeyJwk });
  } catch {
    // This browser still holds its own copy; the next visit tries again.
  }
}

function LivePage({
  userId,
  page,
  pageKey,
  root,
  versions,
}: {
  userId: string;
  page: StoredPage;
  pageKey: string;
  root: string;
  versions: VerifiedVersion[];
}) {
  const show = useStorePage();
  const current = versions.at(-1)!;
  const link = checkLink(appBase(), page.id, { key: pageKey, root });
  const [form, setForm] = useState<PageForm | null>(null);
  const [draft, setDraft] = useState<CheckDraft | null>(null);

  if (draft) {
    return (
      <SignSteps
        draft={draft}
        onBack={() => setDraft(null)}
        onPublish={async (signatures) => {
          const result = await addCheckVersion({
            pageId: page.id,
            number: draft.content.number,
            previousHash: current.hash,
            hash: draft.hash,
            sealed: await sealVersion(pageKey, draft.content, signatures),
          });
          setForm(null);
          setDraft(null);
          show(result);
        }}
      />
    );
  }
  if (form) {
    const unchanged = JSON.stringify(form) === JSON.stringify({ name: current.content.name, wallets: current.content.wallets });
    return (
      <Card testId="check-edit">
        <button
          type="button"
          onClick={() => setForm(null)}
          className="mb-5 inline-flex items-center gap-1.5 text-[13px] text-[var(--v-muted)] hover:text-[var(--v-ink)]"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Keep it as it is
        </button>
        <CardTitle eyebrow="Change the page">Your name and wallets</CardTitle>
        <PageFormFields
          form={form}
          onChange={setForm}
          unchanged={unchanged}
          submitLabel="Continue to signing"
          onSubmit={async () => setDraft(await draftVersion({ pageId: page.id, previous: current, ...form }))}
        />
      </Card>
    );
  }

  return (
    <>
      <Card testId="check-live">
        <CardTitle eyebrow="Your link">Send this to people who pay you</CardTitle>
        <div className="mt-5 flex flex-wrap items-center gap-2.5">
          <input
            readOnly
            value={link}
            onFocus={(e) => e.currentTarget.select()}
            aria-label="Your payment page link"
            className="vault-soft h-11 min-w-[200px] flex-1 rounded-xl px-3.5 font-plexmono text-xs text-[var(--v-ink2)]"
            data-testid="input-check-link"
          />
          <CopyButton text={link} label="Copy link" testId="button-copy-check-link" />
          <a href={link} target="_blank" rel="noopener noreferrer" className={`${ghostButton} gap-1.5 !px-3 !py-1.5`}>
            <ExternalLink className="h-3.5 w-3.5" /> Open
          </a>
        </div>
        <p className="mt-3.5 text-[13px] leading-relaxed text-[var(--v-muted)]">
          Anyone with this link can see your name and wallets. It stays the same when you change the page.
        </p>
      </Card>

      <Card testId="check-current">
        <CardTitle eyebrow="On the page now">{current.content.name}</CardTitle>
        <ul className="mt-5 space-y-3">
          {current.content.wallets.map((w) => (
            <li key={w.address} className="vault-soft rounded-2xl p-4">
              {w.label && <p className="mb-1.5 text-[13px] font-medium text-[var(--v-ink2)]">{w.label}</p>}
              <FullAddress address={w.address} />
            </li>
          ))}
        </ul>
        <button
          type="button"
          className={`${ghostButton} mt-5 h-11 gap-1.5`}
          onClick={() => setForm({ name: current.content.name, wallets: current.content.wallets.map((w) => ({ ...w })) })}
          data-testid="button-check-edit"
        >
          <PenLine className="h-4 w-4" /> Change the page
        </button>
        <div className="mt-7 border-t border-[var(--v-line)] pt-5">
          <p className={labelClass}>History</p>
          <div className="mt-3.5">
            <VersionHistory versions={versions} />
          </div>
        </div>
        <div className="mt-7 border-t border-[var(--v-line)] pt-5">
          <TakeDown userId={userId} />
        </div>
      </Card>
    </>
  );
}

function TakeDown({ userId }: { userId: string }) {
  const show = useStorePage();
  const [problem, setProblem] = useState<string | null>(null);
  const remove = async () => {
    setProblem(null);
    try {
      const result = await deleteCheckPage();
      forgetOwnPageKey(userId);
      show(result);
    } catch (err) {
      setProblem(errorText(err, "The page couldn't be taken down. Try again."));
    }
  };
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <button
          type="button"
          className="text-[13px] text-[var(--v-muted)] underline underline-offset-4 hover:text-[var(--v-ink)]"
          data-testid="button-check-takedown"
        >
          Take the page down
        </button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Take your payment page down?</AlertDialogTitle>
          <AlertDialogDescription>
            The link stops working and the page is deleted with its history. This can&apos;t be undone. A new page gets a new link,
            and people will have to check it with you again.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep it</AlertDialogCancel>
          <AlertDialogAction onClick={() => void remove()} data-testid="button-check-takedown-confirm">
            Take it down
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
      {problem && <FieldProblem>{problem}</FieldProblem>}
    </AlertDialog>
  );
}

/** Another device, or a reset envelope key: the owner's own link opens it. */
function LostKey({ userId, publicKeyJwk, page }: { userId: string; publicKeyJwk: string | null; page: StoredPage }) {
  const queryClient = useQueryClient();
  const [text, setText] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const open = async () => {
    setProblem(null);
    const link = parseCheckLink(text);
    if (!link || link.pageId !== page.id) {
      setProblem("That isn't the full link of your page. Copy it from a message where you shared it.");
      return;
    }
    setBusy(true);
    const result = await openCheckPage(page, link);
    if (result.ok) {
      saveOwnPageKey(userId, page.id, link.key);
      if (publicKeyJwk) await rewrap(page.id, link.key, publicKeyJwk);
      await queryClient.invalidateQueries({ queryKey: getGetMyCheckPageQueryKey() });
      await queryClient.invalidateQueries({ queryKey: ['my-check-page'] });
    } else {
      setProblem("That link doesn't open your page. Copy the full link again.");
    }
    setBusy(false);
  };
  return (
    <Card testId="check-lost-key">
      <CardTitle eyebrow="Your page">This browser can&apos;t open it yet</CardTitle>
      <p className="mt-2 text-sm leading-relaxed text-[var(--v-muted)]">
        Your page is live, but its key isn&apos;t in this browser. Paste the link you share with people, or restore your envelope
        key from the dashboard.
      </p>
      <form
        className="mt-5 flex flex-wrap gap-2.5"
        onSubmit={(e) => {
          e.preventDefault();
          void open();
        }}
      >
        <Input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="https://envelo.in/check/…"
          aria-label="Your payment page link"
          className={`${fieldClass} min-w-[200px] flex-1 font-plexmono !text-xs`}
          data-testid="input-own-link"
        />
        <button type="submit" className={`${ctaButton} h-11`} disabled={busy} data-testid="button-own-link">
          Open my page
        </button>
      </form>
      {problem && <FieldProblem>{problem}</FieldProblem>}
      <div className="mt-7 border-t border-[var(--v-line)] pt-5">
        <TakeDown userId={userId} />
      </div>
    </Card>
  );
}
