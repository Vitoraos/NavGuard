import { readFile } from "node:fs/promises";
import { parseInput } from "./index";
async function main() {
  const paths = process.argv.slice(2);
  if (paths.length !== 1) throw new Error("Expected one input file or - for stdin");
  const bytes: Buffer[] = [];
  if (paths[0] === "-") {
    for await (const chunk of process.stdin) bytes.push(chunk);
  } else bytes.push(await readFile(paths[0]));
  const result = parseInput(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(bytes)));
  process.stdout.write(JSON.stringify(result) + "\n");
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
