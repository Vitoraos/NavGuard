import { createHash } from 'node:crypto';
import { types } from 'node:util';

export const SCHEMA_VERSION = 'navguard.research.dataset.v1' as const;
export const MAX_RECORD_BYTES = 32_768;
export const MAX_ARTIFACT_BYTES = 4_194_304;
export const MAX_METADATA_ENTRIES = 32;

export type ObservationMode = 'synthetic' | 'historical';
export type Quality = 'unassessed' | 'incomplete' | 'conflicting' | 'unavailable';
export interface DatasetRecord {
  readonly schemaVersion: typeof SCHEMA_VERSION;
  readonly sourceId: string;
  readonly sourceVersion: string;
  readonly externalId: string;
  readonly mode: ObservationMode;
  readonly observedAt: string | null;
  readonly ingestedAt: string;
  readonly effectivePeriod: { readonly from: string; readonly to: string } | null;
  readonly quality: Quality;
  readonly provenance: {
    readonly acquisition: string;
    readonly rights: string | null;
    readonly artifact: { readonly sha256: string; readonly bytes: number } | null;
  };
  // Descriptive declarations only, never interpreted as domain facts or authority.
  readonly declarations: {
    readonly coverage: string | null;
    readonly referenceSystem: string | null;
    readonly units: string | null;
    readonly verticalReference: string | null;
    readonly uncertainty: string | null;
  };
  readonly metadata: Readonly<Record<string, string>>;
}
export type ErrorCode =
  'MALFORMED' | 'LIMIT_EXCEEDED' | 'UNSUPPORTED_VERSION' |
  'INVALID_FIELD' | 'NON_CANONICAL' | 'ARTIFACT_MISMATCH';
export class ContractError extends Error {
  constructor(readonly code: ErrorCode, readonly field: string) {
    super(`${code}: ${field}`);
    this.name = 'ContractError';
  }
}
const fail = (code: ErrorCode, field: string): never => {
  throw new ContractError(code, field);
};
const isObject = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v) &&
  Object.getPrototypeOf(v) === Object.prototype;

function exact(v: unknown, keys: readonly string[], field: string): Record<string, unknown> {
  if (!isObject(v)) return fail('INVALID_FIELD', field);
  const own = Object.keys(v);
  if (own.length !== keys.length || keys.some(k => !Object.hasOwn(v, k))) {
    return fail('INVALID_FIELD', field);
  }
  return v;
}
function validText(v: unknown, max: number, field: string): string {
  if (typeof v !== 'string' || v.length === 0 || Array.from(v).length > max ||
      v.trim() !== v || /[\u0000-\u001f\u007f-\u009f]/u.test(v) ||
      !v.isWellFormed()) return fail('INVALID_FIELD', field);
  return v;
}
function nullableText(v: unknown, field: string): string | null {
  return v === null ? null : validText(v, 1024, field);
}
function id(v: unknown, field: string): string {
  const s = validText(v, 128, field);
  if (!/^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,127}$/u.test(s)) {
    return fail('INVALID_FIELD', field);
  }
  return s;
}
function timestamp(v: unknown, field: string): string {
  if (typeof v !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(v)) {
    return fail('INVALID_FIELD', field);
  }
  const n = Date.parse(v);
  if (!Number.isFinite(n) || new Date(n).toISOString() !== v) {
    return fail('INVALID_FIELD', field);
  }
  return v;
}
function choose<T extends string>(v: unknown, allowed: readonly T[], field: string): T {
  if (typeof v !== 'string' || !allowed.includes(v as T)) return fail('INVALID_FIELD', field);
  return v as T;
}
function digest(v: unknown): string {
  if (typeof v !== 'string' || !/^[0-9a-f]{64}$/u.test(v)) {
    return fail('INVALID_FIELD', 'provenance.artifact.sha256');
  }
  return v;
}
// All values reaching canonicalize are newly constructed, validated JSON data.
// Sorted keys are fixed by the contract, not by provider input order.
function canonicalize(v: unknown): string {
  if (v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
    return JSON.stringify(v);
  }
  if (isObject(v)) {
    return '{' + Object.keys(v).sort().map(k =>
      JSON.stringify(k) + ':' + canonicalize(v[k])).join(',') + '}';
  }
  return fail('INVALID_FIELD', 'serialization');
}

function parseShape(v: unknown): DatasetRecord {
  if (!isObject(v)) return fail('INVALID_FIELD', 'record');
  if (v.schemaVersion !== SCHEMA_VERSION) {
    return fail('UNSUPPORTED_VERSION', 'schemaVersion');
  }
  const x = exact(v, ['schemaVersion','sourceId','sourceVersion','externalId','mode',
    'observedAt','ingestedAt','effectivePeriod','quality','provenance','declarations','metadata'], 'record');
  const mode = choose(x.mode, ['synthetic','historical'] as const, 'mode');
  const observedAt = x.observedAt === null ? null : timestamp(x.observedAt, 'observedAt');
  const ingestedAt = timestamp(x.ingestedAt, 'ingestedAt');
  if (observedAt !== null && observedAt > ingestedAt) return fail('INVALID_FIELD', 'observedAt');
  let effectivePeriod: DatasetRecord['effectivePeriod'] = null;
  if (x.effectivePeriod !== null) {
    const t = exact(x.effectivePeriod, ['from','to'], 'effectivePeriod');
    const from = timestamp(t.from, 'effectivePeriod.from');
    const to = timestamp(t.to, 'effectivePeriod.to');
    if (from >= to) return fail('INVALID_FIELD', 'effectivePeriod');
    effectivePeriod = Object.freeze({ from, to });
  }
  const p = exact(x.provenance, ['acquisition','rights','artifact'], 'provenance');
  let artifact: DatasetRecord['provenance']['artifact'] = null;
  if (p.artifact !== null) {
    const a = exact(p.artifact, ['sha256','bytes'], 'provenance.artifact');
    if (typeof a.bytes !== 'number' || !Number.isSafeInteger(a.bytes) ||
      a.bytes < 0 || a.bytes > MAX_ARTIFACT_BYTES) return fail('INVALID_FIELD', 'provenance.artifact.bytes');
    artifact = Object.freeze({ sha256: digest(a.sha256), bytes: a.bytes });
  }
  const d = exact(x.declarations, ['coverage','referenceSystem','units','verticalReference','uncertainty'], 'declarations');
  if (!isObject(x.metadata)) return fail('INVALID_FIELD', 'metadata');
  const entries = Object.entries(x.metadata);
  if (entries.length > MAX_METADATA_ENTRIES) return fail('LIMIT_EXCEEDED', 'metadata');
  const metadata: Record<string,string> = {};
  for (const [k,value] of entries) {
    if (!/^[A-Za-z][A-Za-z0-9_.-]{0,63}$/u.test(k) ||
        ['__proto__','constructor','prototype'].includes(k)) return fail('INVALID_FIELD','metadata.key');
    // define an own data property, never invoke an inherited setter.
    Object.defineProperty(metadata, k, {value: validText(value, 1024, 'metadata.value'),
      enumerable: true, writable: false, configurable: false});
  }
  const quality = choose(x.quality, ['unassessed','incomplete','conflicting','unavailable'] as const, 'quality');
  if (quality === 'unavailable' && artifact !== null) return fail('INVALID_FIELD', 'quality');
  return Object.freeze({
    schemaVersion: SCHEMA_VERSION, sourceId: id(x.sourceId,'sourceId'),
    sourceVersion: id(x.sourceVersion,'sourceVersion'), externalId: id(x.externalId,'externalId'),
    mode, observedAt, ingestedAt, effectivePeriod, quality,
    provenance: Object.freeze({
      acquisition: validText(p.acquisition, 1024, 'provenance.acquisition'),
      rights: nullableText(p.rights,'provenance.rights'), artifact
    }),
    declarations: Object.freeze({
      coverage: nullableText(d.coverage,'declarations.coverage'),
      referenceSystem: nullableText(d.referenceSystem,'declarations.referenceSystem'),
      units: nullableText(d.units,'declarations.units'),
      verticalReference: nullableText(d.verticalReference,'declarations.verticalReference'),
      uncertainty: nullableText(d.uncertainty,'declarations.uncertainty')
    }), metadata: Object.freeze(metadata)
  });
}

/**
 * Read an untrusted JSON string, validate and return immutable research metadata.
 * Canonical wire encoding is mandatory: no duplicate keys, ambiguous escaping,
 * alternative number encodings or trailing whitespace. No external side effects.
 */
function parseWire(input: unknown): { readonly raw: string; readonly value: unknown } {
  if (typeof input !== 'string') return fail('MALFORMED','record');
  if (input.length > MAX_RECORD_BYTES || Buffer.byteLength(input, 'utf8') > MAX_RECORD_BYTES) {
    return fail('LIMIT_EXCEEDED','record');
  }
  let value: unknown;
  try { value = JSON.parse(input) as unknown; } catch { return fail('MALFORMED','record'); }
  return { raw: input, value };
}
export function readRecord(input: unknown): DatasetRecord {
  const {raw, value} = parseWire(input);
  const result = parseShape(value);
  if (canonicalize(result) !== raw) return fail('NON_CANONICAL','record');
  return result;
}

/** v2 makes timestamp-origin claims explicit; v1 is still readable, not upgraded. */
export const SCHEMA_VERSION_V2 = 'navguard.research.dataset.v2' as const;
export type TimestampOrigin =
  | { readonly kind: 'source-observed'; readonly reportedAt: string }
  | { readonly kind: 'provider-assigned'; readonly reportedAt: string }
  | { readonly kind: 'unknown'; readonly reportedAt: null };
export interface DatasetRecordV2 extends Omit<DatasetRecord,'schemaVersion'> {
  readonly schemaVersion: typeof SCHEMA_VERSION_V2;
  readonly timestampOrigin: TimestampOrigin;
}
export function readRecordV2(input: unknown): DatasetRecordV2 {
  const {raw, value} = parseWire(input);
  if (!isObject(value)) return fail('INVALID_FIELD','record');
  if (value.schemaVersion !== SCHEMA_VERSION_V2) return fail('UNSUPPORTED_VERSION','schemaVersion');
  const fields = exact(value, ['schemaVersion','sourceId','sourceVersion','externalId','mode',
    'observedAt','ingestedAt','effectivePeriod','quality','provenance','declarations','metadata',
    'timestampOrigin'], 'record');
  const origin = exact(fields.timestampOrigin,['kind','reportedAt'],'timestampOrigin');
  const kind = choose(origin.kind,['source-observed','provider-assigned','unknown'] as const,'timestampOrigin.kind');
  const {timestampOrigin: _origin, ...common} = fields;
  const base = parseShape({...common, schemaVersion: SCHEMA_VERSION});
  let timestampOrigin: TimestampOrigin;
  if (kind === 'unknown') {
    if (origin.reportedAt !== null || base.observedAt !== null) return fail('INVALID_FIELD','timestampOrigin');
    timestampOrigin = Object.freeze({kind, reportedAt: null});
  } else {
    const reportedAt = timestamp(origin.reportedAt,'timestampOrigin.reportedAt');
    if (reportedAt > base.ingestedAt) return fail('INVALID_FIELD','timestampOrigin.reportedAt');
    if ((kind === 'source-observed' && base.observedAt !== reportedAt) ||
        (kind === 'provider-assigned' && base.observedAt !== null)) return fail('INVALID_FIELD','observedAt');
    timestampOrigin = Object.freeze({kind, reportedAt});
  }
  const result: DatasetRecordV2 = Object.freeze({...base,schemaVersion:SCHEMA_VERSION_V2,timestampOrigin});
  if (canonicalize(result) !== raw) return fail('NON_CANONICAL','record');
  return result;
}
export function recordIdentityV2(input: unknown): string {
  return createHash('sha256').update(canonicalize(readRecordV2(input)),'utf8').digest('hex');
}

/** Network-free identity of canonical JSON input after full validation.
 * Input must have been read safely as JSON text. This function accepts JSON text
 * rather than arbitrary JS objects to avoid getters and proxies at the boundary.
 * The canonical version still has to pass readRecord; noncanonical inputs are
 * NOT accepted or silently repaired by the untrusted-record reader.
 */
export function recordIdentity(input: unknown): string {
  const verified = readRecord(input);
  return createHash('sha256').update(canonicalize(verified), 'utf8').digest('hex');
}

export interface ArtifactReceipt {
  readonly recordHash: string;
  readonly artifactHash: string;
  readonly status: 'byte-match-only';
}
function verifyBytes(ref: DatasetRecord['provenance']['artifact'], recordHash: string, bytes: unknown): ArtifactReceipt {
  if (ref === null || types.isProxy(bytes) || !types.isUint8Array(bytes) || !Buffer.isBuffer(bytes)) {
    return fail('ARTIFACT_MISMATCH','artifact');
  }
  // Read internal typed-array slots rather than provider-controlled properties.
  // Buffer inputs must be genuine local buffers, not shared mutable memory.
  const typedArrayPrototype=Object.getPrototypeOf(Uint8Array.prototype) as object;
  const getSlot=(name:string):unknown=>{
    const getter=Object.getOwnPropertyDescriptor(typedArrayPrototype,name)?.get;
    if (!getter) return fail('INVALID_FIELD','artifact');
    return getter.call(bytes) as unknown;
  };
  const length=getSlot('byteLength'), offset=getSlot('byteOffset'), backing=getSlot('buffer');
  if (typeof length!=='number'||typeof offset!=='number'||!(backing instanceof ArrayBuffer)) {
    return fail('INVALID_FIELD','artifact');
  }
  if (length>MAX_ARTIFACT_BYTES) return fail('LIMIT_EXCEEDED','artifact');
  let snapshot: Buffer;
  try { snapshot=Buffer.from(new Uint8Array(backing,offset,length)); }
  catch { return fail('INVALID_FIELD','artifact'); }
  const hash=createHash('sha256').update(snapshot).digest('hex');
  if(snapshot.byteLength!==ref.bytes||hash!==ref.sha256)return fail('ARTIFACT_MISMATCH','artifact');
  return Object.freeze({recordHash,artifactHash:hash,status:'byte-match-only'});
}
export function verifyArtifact(input: unknown, bytes: unknown): ArtifactReceipt {
  const record=readRecord(input);
  return verifyBytes(record.provenance.artifact,recordIdentity(input),bytes);
}
export function verifyArtifactV2(input: unknown, bytes: unknown): ArtifactReceipt {
  const record=readRecordV2(input);
  return verifyBytes(record.provenance.artifact,recordIdentityV2(input),bytes);
}
