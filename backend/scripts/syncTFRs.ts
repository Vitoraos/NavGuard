import { main } from "../examples/adapters/syncTFRs";
export { applyBatch } from "../examples/adapters/syncTFRs";
if (require.main === module)
  main().catch((error) => {
    console.error("Sync failed", error);
    process.exitCode = 1;
  });
