import { ShieldCheck } from 'lucide-react';

/**
 * What Envelo will and will not ask a browser wallet for. Shown wherever a
 * wallet can open (linking a payout wallet, paying an invoice, bringing USDC
 * over from Base), so people can spot a fake prompt: anything outside this
 * list did not come from Envelo.
 */
export function WalletSafetyNote({ context }: { context: 'link' | 'pay' | 'bridge' }) {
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
        {context === 'link' && (
          <li>Only to share your address. Linking moves no money, and you can paste the address instead.</li>
        )}
        {context === 'pay' && (
          <li>
            To share your address, switch to Arc, and send this one payment to Envelo&apos;s registry
            contract. Check the amount in your wallet before approving.
          </li>
        )}
        {context === 'bridge' && (
          <>
            <li>
              On Base: one approval for exactly the amount shown, only to Circle&apos;s bridge contract
              (0x28b5…cf5d), then one transfer to your own wallet on Arc.
            </li>
            <li>On Arc: the same single payment to Envelo&apos;s registry contract as any other invoice.</li>
          </>
        )}
        <li>
          {context === 'bridge'
            ? 'Never an unlimited approval, an approval to any other contract, a message to sign, or your seed phrase. If a prompt asks for any of that, reject it: it is not from Envelo.'
            : context === 'pay'
              ? 'Never to sign a message, approve or permit tokens, or reveal your seed phrase while you pay. If a prompt asks for any of that, reject it: it is not from Envelo. (Paying from Base is the one exception: one exact-amount approval to Circle\u2019s bridge.)'
              : 'Never to approve or permit tokens, or reveal your seed phrase. If a prompt asks for that, reject it: it is not from Envelo.'}
        </li>
        {context === 'link' && (
          <li>
            A free message to sign, in two places only: when you replace a linked payout wallet, and
            when you publish an Envelo Check page. The message starts with &ldquo;Envelo&rdquo; and
            says exactly what it does.
          </li>
        )}
        {context === 'link' && (
          <li>Tip: link a separate wallet just for receiving, not the wallet that holds your savings.</li>
        )}
      </ul>
    </div>
  );
}
