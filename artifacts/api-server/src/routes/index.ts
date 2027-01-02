import { Router, type IRouter } from "express";
import healthRouter from "./health";
import usersRouter from "./users";
import payoutChangeRouter from "./payoutChange";
import invoicesRouter from "./invoices";
import grantsRouter from "./grants";
import chainRouter from "./chain";
import dashboardRouter from "./dashboard";
import demoBootstrapRouter from "./demoBootstrap";
import ghostCleanupRouter from "./ghostCleanup";
import anchorRecoveryRouter from "./anchorRecovery";
import dbKeepAliveRouter from "./dbKeepAlive";
import publicMetricsRouter from "./publicMetrics";
import publicInvitesRouter from "./publicInvites";
import publicCheckRouter from "./publicCheck";
import publicLinksRouter from "./publicLinks";
import checkRouter from "./check";
import linksRouter from "./links";
import invitesRouter from "./invites";
import { requireAuth } from "../middlewares/requireAuth";

const router: IRouter = Router();

// Health stays public (used by the platform); everything else needs a session.
router.use(healthRouter);
// Demo bootstrap authenticates itself with a server-secret-derived token and
// must run before requireAuth (it provisions the demo accounts).
router.use(demoBootstrapRouter);
// Ghost cleanup uses the same self-authenticating token pattern and must run
// before requireAuth (the accounts it removes can never hold a session).
router.use(ghostCleanupRouter);
// Vercel Cron authenticates with its own secret, before user-session middleware.
router.use(anchorRecoveryRouter);
router.use(dbKeepAliveRouter);
// Signed-out Explore page numbers: aggregate, public data only.
router.use(publicMetricsRouter);
// Signed-out invite preview: sender name and a masked email only.
router.use(publicInvitesRouter);
// Payment pages, opened by link without an account: ciphertext only.
router.use(publicCheckRouter);
// Invoices opened and paid by link, without an account.
router.use(publicLinksRouter);
router.use(requireAuth);
router.use(usersRouter);
router.use(payoutChangeRouter);
router.use(linksRouter);
router.use(invoicesRouter);
router.use(grantsRouter);
router.use(invitesRouter);
router.use(checkRouter);
router.use(chainRouter);
router.use(dashboardRouter);

export default router;
