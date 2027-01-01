import { visit } from "jsonc-parser";

// Check decoded names before JSON.parse discards repeated keys.
export function parseFeed(text: string) {
  const stack: Set<string>[] = [];
  visit(
    text,
    {
      onObjectBegin() {
        stack.push(new Set());
      },
      onObjectProperty(key) {
        const keys = stack.at(-1);
        if (!keys || keys.has(key)) throw new Error("Duplicate or misplaced JSON key: " + key);
        keys.add(key);
      },
      onObjectEnd() {
        stack.pop();
      },
      onError() {
        throw new Error("Malformed feed JSON");
      },
    },
    { disallowComments: true },
  );
  return JSON.parse(text);
}
