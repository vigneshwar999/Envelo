import { Router, type IRouter } from "express";
import { eq } from "drizzle-orm";
import { db, invitesTable, usersTable } from "@workspace/db";
import { GetInvitePreviewResponse } from "@workspace/api-zod";
import { emailHint, inviteStatus } from "../lib/invites";

// What someone sees when they open an invite link before signing in: who
// sent it and a masked email, nothing else. The invoice number and amount
// are known to the server but deliberately not shown, so a forwarded link
// reveals as little as possible. Missing, expired, revoked and claimed all
// give the same 404, so the link cannot be used to learn an invite's state.

const router: IRouter = Router();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOT_AVAILABLE =
  "This invite isn't available. It may have expired, been withdrawn by the sender, or already been opened.";

router.get("/public/invites/:inviteId", async (req, res) => {
  const { inviteId } = req.params;
  if (!UUID.test(inviteId)) {
    res.status(404).json({ error: NOT_AVAILABLE });
    return;
  }
  const [row] = await db
    .select({ invite: invitesTable, senderName: usersTable.displayName })
    .from(invitesTable)
    .innerJoin(usersTable, eq(usersTable.id, invitesTable.senderId))
    .where(eq(invitesTable.id, inviteId));
  if (!row || inviteStatus(row.invite, new Date()) !== "open") {
    res.status(404).json({ error: NOT_AVAILABLE });
    return;
  }
  res.set("Cache-Control", "no-store");
  res.json(
    GetInvitePreviewResponse.parse({
      senderName: row.senderName,
      emailHint: emailHint(row.invite.email),
    }),
  );
});

export default router;
