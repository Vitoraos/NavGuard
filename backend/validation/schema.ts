import Ajv from "ajv";
import { airInput, weatherInput, airOutput, weatherOutput, Input, Output } from "../contracts";
const ajv = new Ajv({ ownProperties: true, strict: true, verbose: false });
const inputs = { airspace: ajv.compile(airInput), weather: ajv.compile(weatherInput) };
const outputs = { airspace: ajv.compile(airOutput), weather: ajv.compile(weatherOutput) };
function validate(validator: ReturnType<typeof ajv.compile>, value: unknown) {
  if (!validator(value)) {
    const e = validator.errors![0];
    throw new TypeError(
      "Invalid " + (e.instancePath || "/") + " " + e.message + " " + JSON.stringify(e.params),
    );
  }
}
export function assertInput(value: unknown): asserts value is Input {
  const layer = (value as any)?.layer;
  if (layer !== "weather" && layer !== "airspace") throw new TypeError("Invalid layer");
  validate(inputs[layer as keyof typeof inputs], value);
}
export function assertOutput(value: unknown): asserts value is Output {
  validate((value as any)?.navguard === "weather/v1" ? outputs.weather : outputs.airspace, value);
}
