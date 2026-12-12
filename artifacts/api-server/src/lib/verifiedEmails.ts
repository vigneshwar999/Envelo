import { clerkClient } from "@clerk/express";

/**
 * The email addresses Clerk has VERIFIED for this user, lowercased.
 *
 * users.email cannot be used for anything that grants access: the browser
 * sends it on sync. An invite is claimed by proving the invited address, so
 * this asks Clerk directly.
 */
export async function verifiedEmailsOf(userId: string): Promise<string[]> {
  const user = await clerkClient.users.getUser(userId);
  return user.emailAddresses
    .filter((address) => address.verification?.status === "verified")
    .map((address) => address.emailAddress.toLowerCase());
}
