import express from "express";
import { requireApiKey } from "../middleware/auth";

const router = express.Router();

// Route names and auth denial responses are retained, but the unverified
// operational service must not execute. This is an explicit release boundary,
// not a flag a caller can set or an alternate operational implementation.
router.get("/health", (_req,res) => res.json({status:"ok",mode:"legacy-disabled"}));
const blocked: express.RequestHandler = (_req,res) => {
  res.status(503).json({error:"Legacy operational service unavailable",code:"LEGACY_UNVERIFIED"});
};
router.post("/scan",requireApiKey,blocked);
router.post("/zones",requireApiKey,blocked);
router.get("/zones/stream/:sessionId",requireApiKey,blocked);
router.post("/flight/start",requireApiKey,blocked);
router.post("/flight/:id/position",requireApiKey,blocked);
router.post("/flight/:id/contingency",requireApiKey,blocked);
router.delete("/flight/:id",requireApiKey,blocked);
export default router;
