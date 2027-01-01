import { build } from "../core";
import { parseFeed } from "../validation/strictJson";
import type { AirInput, WeatherInput, AirOutput, WeatherOutput, Input, Output } from "../contracts";
export * from "../contracts";
export { readSnapshot } from "../core";
export { freshness } from "../validation/domain";
export function createSnapshot(input: AirInput): AirOutput;
export function createSnapshot(input: WeatherInput): WeatherOutput;
export function createSnapshot(input: Input): Output;
export function createSnapshot(input: unknown): Output {
  return build(input);
}
export function parseInput(text: string) {
  return build(parseFeed(text));
}
export {createEngine} from "../core/engine";
export * from "../contracts/analysis";
