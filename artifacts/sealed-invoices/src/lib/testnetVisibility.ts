import { useSyncExternalStore } from 'react';
import { useGetChainStatus } from '@workspace/api-client-react';

// Testnet (Arc Testnet, free test USDC) stays available for trying Envelo,
// but it is kept out of the everyday flow once mainnet is on: a client
// must never mistake a test invoice for a real one. Users opt in with the
// "Show testnet" switch in Wallet settings; the choice lives in this
// browser only. When mainnet is off, testnet is the only network, so it
// is always shown.

const KEY = 'envelo:show-testnet';
const listeners = new Set<() => void>();

function readPreference(): boolean {
  try {
    return window.localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

export function setShowTestnetPreference(on: boolean): void {
  try {
    if (on) window.localStorage.setItem(KEY, '1');
    else window.localStorage.removeItem(KEY);
  } catch {
    // Storage can be blocked; the switch then lasts for this page only.
  }
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY) listener();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

/**
 * Pure rule, kept apart for clarity. While the chain status is still loading
 * (`mainnetEnabled` undefined) testnet stays hidden unless the user opted
 * in, so mainnet users never see it flash in.
 */
export function decideShowTestnet(
  preference: boolean,
  mainnetEnabled: boolean | undefined,
): boolean {
  return preference || mainnetEnabled === false;
}

export function useTestnetVisibility() {
  const preference = useSyncExternalStore(subscribe, readPreference, () => false);
  const { data } = useGetChainStatus();
  const mainnetEnabled = data?.mainnetEnabled;
  return {
    /** Show testnet wallets, the network picker and test-USDC copy. */
    showTestnet: decideShowTestnet(preference, mainnetEnabled),
    /** The user's own switch, meaningful only while mainnet is on. */
    preference,
    mainnetEnabled: mainnetEnabled === true,
  };
}
