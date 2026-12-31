import express, { ErrorRequestHandler } from "express";
import scanRoutes from "./routes/scanRoutes";

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "32kb", strict: true }));
app.use("/api", scanRoutes);
app.get("/health", (_req, res) => {
  res.json({status:"ok",mode:"legacy-disabled",
    message:"Service process is alive; operational API unavailable"});
});
const handleError: ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) return next(error);
  // No raw input, stack trace, provider secrets or driver error text to clients.
  if (error?.type === "entity.too.large") {
    res.status(413).json({error:"Request too large"});
  } else if (error?.type === "entity.parse.failed") {
    res.status(400).json({error:"Malformed JSON"});
  } else {
    res.status(500).json({error:"Request failed"});
  }
};
app.use(handleError);
export default app;
