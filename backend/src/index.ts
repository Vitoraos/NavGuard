import "dotenv/config";
import app from "./app";

const configuredPort = process.env.PORT ?? "4000";
if (!/^\d{1,5}$/.test(configuredPort)) throw new Error("Invalid PORT");
const port = Number(configuredPort);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("Invalid PORT");
// Local release-gate candidate only. Remote deployment is not authorized.
app.listen(port, "127.0.0.1", () => {
  console.log(`NavGuard service running on loopback port ${port}; legacy operational API disabled`);
});
