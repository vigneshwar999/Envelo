import { TriangleAlert } from 'lucide-react';
import { format } from 'date-fns';
import type { PayeeHistory } from '@workspace/api-client-react';
import { Checkbox } from '@/components/ui/checkbox';

/**
 * This invoice pays another wallet than the last one this client paid to the
 * same person. People do move wallets, so it doesn't forbid the payment. It
 * asks for the one thing that stops a hijacked account: asking them.
 */
export function PayeeChangedNotice({
  payeeName,
  payeeAddress,
  history,
  checked,
  onCheckedChange,
  disabled,
}: {
  payeeName: string;
  payeeAddress: string | null;
  history: PayeeHistory;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <div
      className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 text-xs leading-relaxed text-amber-200"
      data-testid="notice-payee-changed"
    >
      <p className="flex items-start gap-2.5">
        <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
        <span>
          <span className="block text-[13px] font-semibold">A different wallet than last time</span>
          You paid {payeeName}
          {history.lastInvoiceNumber && ` for ${history.lastInvoiceNumber}`}
          {history.lastPaidAt && ` on ${format(new Date(history.lastPaidAt), 'd MMM yyyy')}`}. This invoice pays another
          wallet. Ask them about it in a chat or call you already use, not by replying to a message about this invoice.
          {/* In full: lookalike addresses share exactly the characters a shortened one shows. */}
          <span className="mt-2 block">Last time</span>
          <span className="block break-all font-mono text-[11px]">{history.lastAddress}</span>
          <span className="mt-1.5 block">Now</span>
          <span className="block break-all font-mono text-[11px]">{payeeAddress}</span>
        </span>
      </p>
      <label className="mt-3 flex cursor-pointer items-center gap-2.5 pl-[26px] text-[13px] font-medium">
        <Checkbox
          checked={checked}
          onCheckedChange={(value) => onCheckedChange(value === true)}
          disabled={disabled}
          className="border-current"
          data-testid="checkbox-payee-checked"
        />
        I checked with them. The new wallet is right.
      </label>
    </div>
  );
}
