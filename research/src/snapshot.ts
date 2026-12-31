import { createHash } from 'node:crypto';
import {MAX_RECORD_BYTES,readRecordV2, type DatasetRecordV2, type ObservationMode} from './contract';

export const SNAPSHOT_VERSION = 'navguard.research.snapshot.v1' as const;
export const MAX_SNAPSHOT_RECORDS = 256;
export const MAX_SNAPSHOT_WIRE_BYTES = 2 * 1024 * 1024;
export type SnapshotErrorCode = 'EMPTY'|'LIMIT_EXCEEDED'|'INVALID_INPUT'|'MIXED_MODE'|'CONFLICT';
export class SnapshotError extends Error {
  constructor(readonly code: SnapshotErrorCode) {
    super(code);
    this.name='SnapshotError';
  }
}
export interface SnapshotEntry {
  readonly hash: string;
  readonly wire: string;
  readonly record: DatasetRecordV2;
}
export interface ResearchSnapshot {
  readonly schemaVersion: typeof SNAPSHOT_VERSION;
  readonly mode: ObservationMode;
  readonly hash: string;
  readonly entries: readonly SnapshotEntry[];
  readonly counts: {
    readonly records: number;
    readonly sourceObservedClaim: number;
    readonly providerAssigned: number;
    readonly unknownObservation: number;
    readonly byQuality: Readonly<Record<DatasetRecordV2['quality'],number>>;
  };
}
const compare = (a:string,b:string) => a < b ? -1 : a > b ? 1 : 0;
const hashText=(s:string)=>createHash('sha256').update(s,'utf8').digest('hex');

/**
 * Pure, non-operational archival inventory. Trusted local callers supply an
 * array of untrusted canonical record strings. No IO, clock, network or domain
 * calculation, and no merging of observations across sources.
 */
export function buildResearchSnapshot(mode: unknown, wires: unknown): ResearchSnapshot {
  if (mode!=='historical'&&mode!=='synthetic') throw new SnapshotError('INVALID_INPUT');
  if (!Array.isArray(wires)) throw new SnapshotError('INVALID_INPUT');
  if (wires.length===0) throw new SnapshotError('EMPTY');
  if (wires.length>MAX_SNAPSHOT_RECORDS) throw new SnapshotError('LIMIT_EXCEEDED');
  let bytes=0;
  const byExternalIdentity=new Map<string,SnapshotEntry>();
  for (const wire of wires as unknown[]) {
    if (typeof wire!=='string') throw new SnapshotError('INVALID_INPUT');
    if(wire.length>MAX_RECORD_BYTES)throw new SnapshotError('LIMIT_EXCEEDED');
    bytes+=Buffer.byteLength(wire,'utf8');
    if (bytes>MAX_SNAPSHOT_WIRE_BYTES) throw new SnapshotError('LIMIT_EXCEEDED');
    const record=readRecordV2(wire);
    if (record.mode!==mode) throw new SnapshotError('MIXED_MODE');
    const key=JSON.stringify([record.sourceId,record.sourceVersion,record.externalId]);
    const hash=hashText(wire);
    const old=byExternalIdentity.get(key);
    if (old) {
      if (old.wire!==wire) throw new SnapshotError('CONFLICT');
      continue; // Exact duplicate wire only; conflicting content is never overwritten.
    }
    byExternalIdentity.set(key,Object.freeze({hash,wire,record}));
  }
  const entries=Object.freeze([...byExternalIdentity.values()].sort((a,b)=>
    compare(a.hash,b.hash)||compare(a.wire,b.wire)));
  const byQuality={unassessed:0,incomplete:0,conflicting:0,unavailable:0};
  let sourceObservedClaim=0,providerAssigned=0,unknownObservation=0;
  for(const {record} of entries){
    byQuality[record.quality]++;
    if(record.timestampOrigin.kind==='source-observed')sourceObservedClaim++;
    else if(record.timestampOrigin.kind==='provider-assigned')providerAssigned++;
    else unknownObservation++;
  }
  const hash=hashText(JSON.stringify([SNAPSHOT_VERSION,mode,entries.map(e=>e.hash)]));
  return Object.freeze({schemaVersion:SNAPSHOT_VERSION,mode,hash,entries,
    counts:Object.freeze({records:entries.length,sourceObservedClaim,providerAssigned,unknownObservation,
      byQuality:Object.freeze(byQuality)})});
}
