import { useState } from 'react';
import { Check, Copy, Link2 } from 'lucide-react';
import { ctaButton } from '@/lib/vaultStyles';

/**
 * The private invite link, shown once after sealing (or after "New link").
 * Envelo can't show it again later: the key after # never reaches the server.
 */
export function InviteLinkCard({ link, email, fresh }: { link: string; email: string; fresh?: boolean }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };
  return (
    <section className="vault-card p-7 sm:p-9" data-testid="invite-link-card">
      <p className="vault-eyebrow flex items-center gap-2">
        <Link2 className="h-3.5 w-3.5" /> {fresh ? 'Invoice sealed' : 'New link'}
      </p>
      <h1 className="mt-3 font-serif text-[28px] font-semibold leading-[1.15] tracking-[-0.01em]">
        Send this link to
        <span className="block vault-accent break-all">{email}</span>
      </h1>
      <p className="mt-4 text-sm leading-relaxed text-[var(--v-muted)]">
        They sign up with that email address and open the invoice. It's then recorded on Arc and appears in both your lists. Send
        it yourself, by email or chat. Envelo doesn't send it and can't show it again, because the key at the end of the link
        never reaches Envelo.
      </p>
      <div className="mt-6 flex items-stretch gap-2">
        <input
          readOnly
          value={link}
          onFocus={(e) => e.currentTarget.select()}
          className="vault-soft min-w-0 flex-1 rounded-xl border border-[var(--v-line)] px-3.5 py-3 font-plexmono text-xs"
          data-testid="input-invite-link"
        />
        <button type="button" onClick={() => void copy()} className={`${ctaButton} h-auto px-4`} data-testid="button-invite-copy">
          {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <p className="mt-4 text-xs leading-relaxed text-[var(--v-muted)]">
        Works for 30 days and only for someone who proves they own {email}. You can withdraw it or make a new link from your
        dashboard.
      </p>
    </section>
  );
}
