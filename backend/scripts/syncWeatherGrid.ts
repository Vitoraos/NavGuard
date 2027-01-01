import { main } from "../examples/adapters/openMeteo";
if (require.main === module)
  main().catch((error) => {
    console.error("Weather sync failed", error);
    process.exit(1);
  });
