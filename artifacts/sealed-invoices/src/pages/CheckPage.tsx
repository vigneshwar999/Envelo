import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'wouter';
import { useQuery } from '@tanstack/react-query';
import { getPublicCheckPage } from '@workspace/api-client-react';
import { CircleCheck, CircleHelp, Eye, Loader2, OctagonAlert, TriangleAlert } from 'lucide-react';
import { CopyButton, FullAddress, Notice, VersionHistory, day, errorText } from '@/components/check/CheckPieces';
import { VaultBackground } from '@/components/vault/VaultBackground';
import { Input } from '@/components/ui/input';
import {
  checkAddress,
  judge,
  openCheckPage,
  parseCheckFragment,
  remember,
  type CheckWallet,
  type Verdict,
  type VerifiedVersion,
} from '@/lib/checkPage';
import { forgetPage, knownPages, rememberPage } from '@/lib/checkMemory';
import { useThemedScreen } from '@/lib/theme';
import { fieldClass, ghostButton, labelClass } from '@/lib/vaultStyles';
import { shortHash } from '@/lib/vaultFormat';

// What a payment page link opens: envelo.in/check/<id>#<key>.<fingerprint>.
// No account needed. The key stays in the address bar on purpose, so the page
// can be bookmarked; browsers never send that part to a server.

export default function CheckPage() {
  const { id = '' } = useParams<{ id: string }>();
  useThemedScreen();
  const pageId = id.toLowerCase();
  const [fragment, setFragment] = useState(window.location.hash);
  useEffect(() => {
    const read = () => setFragment(window.location.hash);
    read();
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, [pageId]);
  const link = useMemo(() => parseCheckFragment(fragment), [fragment]);
  const page = useQuery({
    queryKey: ['check-page', pageId, link?.key, link?.root],
    enabled: link !== null,
    queryFn: async () => {
      const stored = await getPublicCheckPage(pageId);
      return openCheckPage({ id: pageId, versions: stored.versions }, link!);
    },
  });
  const known = useMemo(() => knownPages().find((p) => p.pageId === pageId), [pageId]);
  const gone = (page.error as { status?: unknown } | null)?.status === 404;

  return (
    <div className="relative z-10 mx-auto w-full max-w-[640px] pb-20 pt-4 font-plex">
      <VaultBackground />
      <section className="vault-card p-6 sm:p-9" data-testid="check-page">
        {link === null ? (
          <Closed title="This link is cut off">
            The last part of it, after the #, is missing. Ask for the full link and open it exactly as it was sent.
          </Closed>
        ) : page.isLoading ? (
          <Loader2 className="mx-auto my-16 h-5 w-5 animate-spin text-[var(--v-muted)]" aria-label="Opening the page" />
        ) : page.isError ? (
          <Closed title={gone && known ? `${known.name} took this page down` : "This page isn't available"}>
            {gone && known ? (
              <>
                You last opened it on {day(known.lastSeen)}. If you get a new link, check it with them on a channel you already
                use before you pay.
              </>
            ) : gone ? (
              "The link may be incomplete, or its owner took it down."
            ) : (
              errorText(page.error, "Envelo couldn't be reached. Check your connection and reload.")
            )}
          </Closed>
        ) : !page.data?.ok ? (
          page.data?.reason === 'wrong_key' ? (
            <Closed title="This link doesn't open this page">
              A few characters may be missing or changed. Ask for the full link and open it exactly as it was sent.
            </Closed>
          ) : (
            <Closed title="Don't pay from this page">
              Something in it doesn&apos;t add up: {page.data?.reason === 'broken' ? page.data.detail : 'it could not be read'}. Its
              wallets are hidden. Talk to the person you want to pay on a channel you already use.
            </Closed>
          )
        ) : (
          <Opened versions={page.data.versions} key={page.data.current.hash} />
        )}
      </section>
    </div>
  );
}

function Closed({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <>
      <p className="vault-eyebrow">Envelo Check</p>
      <div className="mt-5">
        <Notice tone="stop" icon={<OctagonAlert className="h-5 w-5" />} title={title} testId="check-closed">
          <p>{children}</p>
        </Notice>
      </div>
    </>
  );
}

/** Safe to show and remember straight away, or does the visitor decide first? */
function isCalm(verdict: Verdict): boolean {
  if (verdict.kind === 'same') return true;
  return verdict.kind === 'first' && !verdict.clash && !verdict.unapproved;
}

function Opened({ versions }: { versions: VerifiedVersion[] }) {
  const current = versions.at(-1)!;
  const { name, wallets, pageId } = current.content;
  // Judged once, against what this browser knew before this visit.
  const [verdict] = useState<Verdict>(() => judge(versions, knownPages()));
  const [remembered, setRemembered] = useState<'yes' | 'no' | 'blocked'>('no');
  const [showWallets, setShowWallets] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const calm = isCalm(verdict);

  const keep = () => {
    const before = knownPages().find((p) => p.pageId === pageId);
    setRemembered(rememberPage(remember(current, before, new Date())) ? 'yes' : 'blocked');
  };
  useEffect(() => {
    // Anything worrying is only remembered when the visitor says so.
    if (calm) keep();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const accept = () => {
    keep();
    setAccepted(true);
  };
  const forget = () => {
    forgetPage(pageId);
    setRemembered('no');
  };

  const hidden = needsStop(verdict) && !showWallets;

  return (
    <>
      <p className="vault-eyebrow">Envelo Check</p>
      <h1 className="mt-3 font-serif text-[30px] font-semibold leading-[1.12] tracking-[-0.015em] sm:text-[38px]">
        <span className="break-words">{name}</span>
        <span className="block vault-accent">{needsStop(verdict) && !accepted ? 'Check before you pay.' : 'gets paid here.'}</span>
      </h1>
      <p className="mt-3 text-sm leading-relaxed text-[var(--v-muted)]">
        Whoever controls {wallets.length === 1 ? 'this wallet' : 'these wallets'} made this page and chose this name. Envelo
        hasn&apos;t checked who they are.
      </p>

      <div className="mt-6">
        {accepted ? (
          <Notice tone={remembered === 'blocked' ? 'warn' : 'ok'} icon={<CircleCheck className="h-5 w-5" />} title="Checked" testId="verdict-accepted">
            <p>
              {remembered === 'blocked'
                ? "This browser doesn't let Envelo remember pages, so it can't compare next time."
                : 'Next time, this browser compares the page with these wallets.'}
            </p>
          </Notice>
        ) : (
          <VerdictNotice verdict={verdict} remembered={remembered} />
        )}
      </div>

      {hidden ? (
        <button
          type="button"
          className={`${ghostButton} mt-4 h-11 w-full gap-2`}
          onClick={() => setShowWallets(true)}
          data-testid="button-show-wallets"
        >
          <Eye className="h-4 w-4" /> Show the {wallets.length === 1 ? 'wallet' : 'wallets'} anyway
        </button>
      ) : (
        <ul className="mt-4 space-y-3" data-testid="check-wallets">
          {wallets.map((w) => (
            <WalletRow key={w.address} wallet={w} />
          ))}
        </ul>
      )}

      {!calm && !hidden && !accepted && (
        <button
          type="button"
          className={`${ghostButton} mt-4 h-11 w-full`}
          onClick={accept}
          data-testid="button-accept-change"
        >
          I checked with them. Remember this page.
        </button>
      )}

      {!hidden && <PasteCheck wallets={wallets} />}

      <details className="group mt-7 border-t border-[var(--v-line)] pt-5">
        <summary className="cursor-pointer list-none text-sm font-medium text-[var(--v-ink)] [&::-webkit-details-marker]:hidden">
          History and how this works
          <span className="ml-1.5 inline-block text-[var(--v-muted)] transition-transform group-open:rotate-90">›</span>
        </summary>
        <div className="mt-4">
          <VersionHistory versions={versions} />
        </div>
        <ul className="mt-5 list-disc space-y-1.5 pl-5 text-[13px] leading-relaxed text-[var(--v-muted)] marker:text-[var(--v-faint)]">
          <li>Every wallet here signed the page, so whoever made it controls it.</li>
          <li>Changing the page takes a signature from a wallet that was already on it. Without one, you get a red warning.</li>
          <li>Your browser checks the signatures itself. Envelo&apos;s server only stores the sealed page and can&apos;t read it.</li>
          <li>A page can&apos;t tell you who someone is. The first time, confirm the link with them in person or on a call.</li>
        </ul>
        {remembered === 'yes' && (
          <button
            type="button"
            onClick={forget}
            className="mt-4 text-[13px] text-[var(--v-muted)] underline underline-offset-4 hover:text-[var(--v-ink)]"
            data-testid="button-forget-page"
          >
            Forget this page in this browser
          </button>
        )}
      </details>
    </>
  );
}

function needsStop(verdict: Verdict): boolean {
  if (verdict.kind === 'rewritten') return true;
  if (verdict.kind === 'changed') return !verdict.approved;
  return verdict.kind === 'first' && verdict.clash !== null;
}

function VerdictNotice({ verdict, remembered }: { verdict: Verdict; remembered: 'yes' | 'no' | 'blocked' }) {
  const ok = <CircleCheck className="h-5 w-5" />;
  const warn = <TriangleAlert className="h-5 w-5" />;
  const stop = <OctagonAlert className="h-5 w-5" />;

  if (verdict.kind === 'same') {
    return (
      <Notice tone="ok" icon={ok} title="Same as last time" testId="verdict-same">
        <p>
          You last opened this page on {day(verdict.lastSeen)}. The wallets haven&apos;t changed.
          {verdict.renamedFrom && ` The name was "${verdict.renamedFrom}" then.`}
        </p>
      </Notice>
    );
  }
  if (verdict.kind === 'rewritten') {
    return (
      <Notice tone="stop" icon={stop} title="This isn't the page you saw before" testId="verdict-rewritten">
        <p>
          On {day(verdict.lastSeen)} it listed {verdict.wallets.map(shortHash).join(', ')}, and that is no longer in its
          history. Don&apos;t pay until you&apos;ve talked to them on a channel you already use.
        </p>
      </Notice>
    );
  }
  if (verdict.kind === 'changed') {
    const what = (
      <p className="font-plexmono text-[12.5px] leading-relaxed">
        {verdict.removed.length > 0 && <span className="block">Gone: {verdict.removed.map(shortHash).join(', ')}</span>}
        {verdict.added.length > 0 && <span className="block">New: {verdict.added.map(shortHash).join(', ')}</span>}
      </p>
    );
    return verdict.approved ? (
      <Notice tone="warn" icon={warn} title={`The wallets changed on ${day(verdict.changedAt)}`} testId="verdict-changed">
        {what}
        <p>
          A wallet that was already on the page approved it. You last opened the page on {day(verdict.lastSeen)}. A quick
          message to them before you pay is still a good idea.
        </p>
      </Notice>
    ) : (
      <Notice
        tone="stop"
        icon={stop}
        title={`Changed on ${day(verdict.changedAt)} without the old wallet's approval`}
        testId="verdict-unapproved"
      >
        {what}
        <p>
          This is what it looks like when someone else gets into an account. Don&apos;t pay until you&apos;ve talked to them on a
          channel you already use.
        </p>
      </Notice>
    );
  }
  if (verdict.clash) {
    return (
      <Notice tone="stop" icon={stop} title="You know a different page like this" testId="verdict-clash">
        <p>
          {verdict.clash.why === 'name'
            ? `You opened another page named "${verdict.clash.page.name}" on ${day(verdict.clash.page.lastSeen)}, with other wallets.`
            : `A wallet here looks almost the same as one on "${verdict.clash.page.name}", which you opened on ${day(verdict.clash.page.lastSeen)}. It isn't the same wallet.`}{' '}
          Don&apos;t pay until you&apos;ve asked them which page is theirs.
        </p>
      </Notice>
    );
  }
  if (verdict.unapproved) {
    return (
      <Notice tone="warn" icon={warn} title="Check this one with them first" testId="verdict-first-unapproved">
        <p>
          It&apos;s your first time here. On {day(verdict.unapproved.createdAt)} this page was changed without approval from a
          wallet that was on it. That can mean a lost wallet, or someone else in their account.
        </p>
      </Notice>
    );
  }
  return (
    <Notice tone="plain" icon={<CircleHelp className="h-5 w-5" />} title="Your first time here" testId="verdict-first">
      <p>
        There&apos;s nothing to compare with yet, so confirm the link with them once.{' '}
        {remembered === 'blocked'
          ? "This browser doesn't let Envelo remember pages, so it can't tell you about changes."
          : 'This browser now remembers these wallets and will tell you if they change.'}
      </p>
    </Notice>
  );
}

function WalletRow({ wallet }: { wallet: CheckWallet }) {
  return (
    <li className="vault-soft rounded-2xl p-4 sm:p-5">
      <div className="flex items-center justify-between gap-3">
        <span className="min-w-0 truncate text-[13px] font-medium text-[var(--v-ink2)]">{wallet.label || 'Wallet'}</span>
        <CopyButton text={wallet.address} label="Copy" testId="button-copy-wallet" />
      </div>
      <div className="mt-3">
        <FullAddress address={wallet.address} testId="text-check-wallet" />
      </div>
    </li>
  );
}

function PasteCheck({ wallets }: { wallets: CheckWallet[] }) {
  const [text, setText] = useState('');
  const result = checkAddress(text, wallets);
  const named = (w: CheckWallet) => (w.label ? `"${w.label}"` : 'a wallet');
  return (
    <div className="mt-7 border-t border-[var(--v-line)] pt-6">
      <label htmlFor="paste-check" className={labelClass}>
        Got an address in a message?
      </label>
      <Input
        id="paste-check"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Paste it here to compare"
        autoComplete="off"
        spellCheck={false}
        className={`${fieldClass} mt-3 font-plexmono text-[13px]`}
        data-testid="input-paste-check"
      />
      <div className="mt-3" aria-live="polite">
        {result.kind === 'match' && (
          <Notice tone="ok" icon={<CircleCheck className="h-5 w-5" />} title="Match" testId="paste-match">
            <p>It&apos;s {named(result.wallet)} on this page, character for character.</p>
          </Notice>
        )}
        {result.kind === 'lookalike' && (
          <Notice
            tone="stop"
            icon={<OctagonAlert className="h-5 w-5" />}
            title="Looks similar, but it's a different wallet"
            testId="paste-lookalike"
          >
            <FullAddress address={result.address} unlike={result.wallet.address} />
            <p>The marked characters don&apos;t match {named(result.wallet)} on this page. Scammers make addresses like this on purpose.</p>
          </Notice>
        )}
        {result.kind === 'none' && (
          <Notice tone="stop" icon={<OctagonAlert className="h-5 w-5" />} title="Not on this page" testId="paste-none">
            <p>Don&apos;t send to it until they explain why it isn&apos;t listed here.</p>
          </Notice>
        )}
        {result.kind === 'not_an_address' && (
          <p className="text-sm text-[var(--v-muted)]" data-testid="paste-incomplete">
            That isn&apos;t a full wallet address. It starts with 0x and has 40 more letters and numbers.
          </p>
        )}
      </div>
    </div>
  );
}
