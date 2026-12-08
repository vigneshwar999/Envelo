import { Link } from 'wouter';
import { ArrowLeft } from 'lucide-react';
import { VaultBackground } from '@/components/vault/VaultBackground';
import { useThemedScreen } from '@/lib/theme';
import { ctaButton } from '@/lib/vaultStyles';

export default function NotFound() {
  useThemedScreen();
  return (
    <div className="relative flex min-h-[80vh] w-full items-center justify-center px-4 font-plex">
      <VaultBackground />
      <div className="vault-card relative z-10 w-full max-w-md p-8 text-center">
        <p className="vault-eyebrow">Error 404</p>
        <h1 className="mt-4 font-serif text-[30px] font-semibold leading-[1.12]">
          Page not found.
          <span className="block vault-accent">Nothing sealed here.</span>
        </h1>
        <p className="mt-4 text-sm leading-relaxed text-[var(--v-muted)]">
          This address does not match any page on Envelo. Check the link, or head back home.
        </p>
        <Link href="/" className={`${ctaButton} mt-7`}>
          <ArrowLeft className="h-4 w-4" /> Back to Envelo
        </Link>
      </div>
    </div>
  );
}
