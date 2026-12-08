import { ShieldCheck } from 'lucide-react';

/**
 * What Envelo will and will not ask a browser wallet for. Shown wherever a
 * wallet can open (linking a payout wallet, paying an invoice), so people can
 * spot a fake prompt: anything outside this list did not come from Envelo.
 */
export function WalletSafetyNote({ context }: { context: 'link' | 'pay' }) {
  return (
    <div
      className="vault-soft rounded-2xl p-4 text-xs leading-relaxed text-[var(--v-ink2)]"
      data-testid={`note-wallet-safety-${context}`}
    >
      <div className="mb-2 flex items-center gap-2 text-[13px] font-medium text-[var(--v-ok)]">
        <ShieldCheck className="h-4 w-4 shrink-0" />
        What Envelo asks your wallet for
      </div>
      <ul className="list-disc space-y-1 pl-5 marker:text-[var(--v-faint)]">
        {context === 'link' ? (
          <li>Only to share your address. Linking moves no money, and you can paste the address instead.</li>
        ) : (
          <li>
            To share your address, switch to Arc, and send this one payment to Envelo&apos;s registry
            contract. Check the amount in your wallet before approving.
          </li>
        )}
        <li>
          Never to sign a message, approve or permit tokens, or reveal your seed phrase. If a prompt
          asks for any of that, reject it: it is not from Envelo.
        </li>
        {context === 'link' && (
          <li>Tip: link a separate wallet just for receiving, not the wallet that holds your savings.</li>
        )}
      </ul>
    </div>
  );
}
