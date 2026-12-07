/**
 * Night Vault page background: a soft glow on near-black (dark) or on
 * cream with a faint Royal Violet wash (light). Colours come from the
 * --v-* tokens in index.css, so it follows the theme on its own.
 */
export function VaultBackground() {
  return (
    <div
      className="fixed inset-0 z-[-1] pointer-events-none overflow-hidden bg-background"
      aria-hidden="true"
    >
      <div className="absolute inset-0 vault-glow" />
    </div>
  );
}
