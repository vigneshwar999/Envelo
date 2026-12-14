import { expect, test } from "@playwright/test";
import {
  apiGetJson,
  mintSignInToken,
  requiredPersonaId,
  signIn,
} from "./helpers";

const TEST_USER_ID = requiredPersonaId("WALLET_MENU_TEST_USER_ID");

test("private usdc page renders correctly, shows real balance, and keeps controls disabled", async ({ page }) => {
  const token = await mintSignInToken(TEST_USER_ID);
  await signIn(page, token);
  await page.goto("/private-usdc");

  // Route protection
  await expect(page).toHaveURL(/\/private-usdc/);

  // Check copy exists
  await expect(page.getByText(/Arc confidential transfers are not available yet/i)).toBeVisible();

  // The public balance is the linked payout wallet on Arc Mainnet, read from
  // Arc's public RPC. Without a payout wallet the card asks you to link one.
  const me = await apiGetJson(page, "/api/users/me");
  expect(me.status).toBe(200);

  const balanceText = page.getByTestId("text-public-balance");
  await expect(balanceText).toBeVisible({ timeout: 20_000 });
  await expect(balanceText).not.toContainText("test USDC");
  if (me.body.payoutAddress) {
    await expect(balanceText).toHaveText(/(USDC|Unavailable right now)$/);
  } else {
    await expect(balanceText).toContainText("No wallet linked");
  }

  // Check disabled controls
  await expect(page.getByTestId("input-shield-amount")).toBeDisabled();
  await expect(page.getByTestId("button-shield-submit")).toBeDisabled();
  await expect(page.getByTestId("button-pay-private")).toBeDisabled();
  
  // Verify it contains "Soon"
  await expect(page.getByTestId("button-shield-submit")).toContainText(/Soon/i);
  await expect(page.getByTestId("button-pay-private")).toContainText(/Soon/i);
});
