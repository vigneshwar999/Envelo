import { useState } from 'react';
import { useMe } from '@/context/UserContext';
import { Skeleton } from '@/components/ui/skeleton';
import { ctaButton, ghostButton } from '@/lib/vaultStyles';
import { BringKeyFromOldSite, shouldOfferKeyHandoff } from './BringKeyFromOldSite';
import { BackupKeyDialog } from './BackupKeyDialog';
import { RestoreKeyDialog } from './RestoreKeyDialog';
import { RotateKeyDialog } from './RotateKeyDialog';
import { AlertTriangle, KeyRound, ShieldCheck } from 'lucide-react';

/**
 * Dashboard card for the envelope key: shows whether THIS browser can open
 * envelopes sealed for the account, and offers backup / restore in plain
 * envelope language.
 */
export function EnvelopeKeyCard() {
  const { me, keyStatus } = useMe();
  const [backupOpen, setBackupOpen] = useState(false);
  const [restoreOpen, setRestoreOpen] = useState(false);
  const [rotateOpen, setRotateOpen] = useState(false);

  return (
    <section
      data-testid="card-envelope-key"
      className={`vault-card p-6 ${keyStatus === 'needs-restore' ? '!border-amber-500/40' : ''}`}
      aria-labelledby="envelope-key-heading"
    >
      <h2 id="envelope-key-heading" className="flex items-center gap-2 font-serif text-lg font-semibold">
        <KeyRound className="h-5 w-5 text-[var(--v-icon)]" /> Envelope key
      </h2>
      <p className="mt-1 text-xs text-[var(--v-muted)]">
        Controls access to invoices sealed for you.
      </p>

      <div className="mt-5">
        {keyStatus === 'checking' || !me ? (
          <Skeleton className="h-24 w-full" />
        ) : keyStatus === 'ready' ? (
          <div className="space-y-4">
            <div
              className="vault-soft flex items-start gap-2.5 rounded-xl p-3 text-xs text-[var(--v-ink2)]"
              data-testid="text-key-status"
            >
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[var(--v-ok)]" />
              <p className="leading-relaxed">
                Your envelope key is ready on this browser.
              </p>
            </div>
            <p className="text-xs leading-relaxed text-[var(--v-muted)]">
              Save a protected backup so you can restore access if you change
              devices or clear this browser.
            </p>
            <div className="space-y-3 pt-1">
              <button
                type="button"
                className={`${ctaButton} w-full`}
                onClick={() => setBackupOpen(true)}
                data-testid="button-backup-key"
              >
                Back up key
              </button>
              <div className="flex items-center justify-between border-t border-[var(--v-line)] px-1 pt-3">
                <button
                  type="button"
                  className="text-xs font-medium text-[var(--v-muted)] transition-colors hover:text-[var(--v-ink)]"
                  onClick={() => setRestoreOpen(true)}
                  data-testid="button-restore-key"
                >
                  Restore backup
                </button>
                <button
                  type="button"
                  className="text-xs font-medium text-[var(--v-muted)] transition-colors hover:text-[var(--v-ink)]"
                  onClick={() => setRotateOpen(true)}
                  data-testid="button-rotate-key"
                >
                  Use a new key
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div
              className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-[var(--v-warn)]"
              data-testid="text-key-status"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <p className="leading-relaxed">
                An envelope key is needed on this browser.
              </p>
            </div>
            <p className="text-xs leading-relaxed text-[var(--v-muted)]">
              Restore your key from a backup file to unlock your invoices on this device.
            </p>
            {shouldOfferKeyHandoff() && <BringKeyFromOldSite />}
            <div className="pt-1">
              <button
                type="button"
                className={`${shouldOfferKeyHandoff() ? ghostButton : ctaButton} w-full`}
                onClick={() => setRestoreOpen(true)}
                data-testid="button-restore-key"
              >
                Restore my key
              </button>
            </div>
          </div>
        )}
      </div>
      {me && (
        <>
          <BackupKeyDialog open={backupOpen} onOpenChange={setBackupOpen} userId={me.id} />
          <RestoreKeyDialog open={restoreOpen} onOpenChange={setRestoreOpen} />
          <RotateKeyDialog open={rotateOpen} onOpenChange={setRotateOpen} />
        </>
      )}
    </section>
  );
}
