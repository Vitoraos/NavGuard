import type { ObservationMode } from './contract';
import {buildResearchSnapshot,type ResearchSnapshot} from './snapshot';

export const PROVIDER_SCHEMA_VERSION='navguard.research.provider.v1' as const;
const MAX_PROVIDERS=32, MAX_MANIFEST_BYTES=4096;
export interface ProviderManifest {
  readonly schemaVersion:typeof PROVIDER_SCHEMA_VERSION;
  readonly sourceId:string;
  readonly sourceVersion:string;
  readonly capability:'archival-metadata';
  readonly modes:readonly ObservationMode[];
}
export interface ProviderHandle {
  /** Opaque object identity, only valid inside the registering registry. */
  readonly manifest:ProviderManifest;
}
export type ProviderErrorCode='BAD_MANIFEST'|'UNSUPPORTED'|'ALREADY_REGISTERED'|
  'LIMIT_EXCEEDED'|'NOT_REGISTERED'|'SOURCE_MISMATCH';
export class ProviderError extends Error{
  constructor(readonly code:ProviderErrorCode){super(code);this.name='ProviderError'}
}
function readManifest(raw:unknown):ProviderManifest{
  if(typeof raw!=='string'||raw.length>MAX_MANIFEST_BYTES||Buffer.byteLength(raw)>MAX_MANIFEST_BYTES)throw new ProviderError('BAD_MANIFEST');
  let value:unknown;
  try{value=JSON.parse(raw)}catch{throw new ProviderError('BAD_MANIFEST')}
  if(value===null||typeof value!=='object'||Array.isArray(value))throw new ProviderError('BAD_MANIFEST');
  const x=value as Record<string,unknown>;
  const keys=['capability','modes','schemaVersion','sourceId','sourceVersion'];
  if(Object.keys(x).length!==keys.length||keys.some(k=>!Object.hasOwn(x,k)))throw new ProviderError('BAD_MANIFEST');
  if(x.schemaVersion!==PROVIDER_SCHEMA_VERSION||x.capability!=='archival-metadata')throw new ProviderError('UNSUPPORTED');
  if(typeof x.sourceId!=='string'||typeof x.sourceVersion!=='string'||
     x.sourceId.trim()!==x.sourceId||x.sourceVersion.trim()!==x.sourceVersion||
     !/^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,127}$/.test(x.sourceId)||
     !/^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,127}$/.test(x.sourceVersion))throw new ProviderError('BAD_MANIFEST');
  if(!Array.isArray(x.modes)||x.modes.length<1||x.modes.length>2||
     x.modes.some(m=>m!=='historical'&&m!=='synthetic')||
     new Set(x.modes).size!==x.modes.length)throw new ProviderError('UNSUPPORTED');
  const modes=Object.freeze([...(x.modes as ObservationMode[])].sort());
  const canonical=JSON.stringify({capability:'archival-metadata',modes,schemaVersion:PROVIDER_SCHEMA_VERSION,
    sourceId:x.sourceId,sourceVersion:x.sourceVersion});
  if(canonical!==raw)throw new ProviderError('BAD_MANIFEST');
  return Object.freeze({schemaVersion:PROVIDER_SCHEMA_VERSION,capability:'archival-metadata',
    modes,sourceId:x.sourceId,sourceVersion:x.sourceVersion});
}

/**
 * Explicit trusted-local registry, no plugin loader, network, provider callback,
 * secrets or cross-process authentication. Untrusted external callers must not
 * receive the registry instance. A handle proves local registration only.
 */
export class ResearchProviderRegistry {
  readonly #entries=new Map<string,ProviderHandle>();
  register(manifestWire:unknown):ProviderHandle{
    const manifest=readManifest(manifestWire);
    if(this.#entries.has(manifest.sourceId))throw new ProviderError('ALREADY_REGISTERED');
    if(this.#entries.size>=MAX_PROVIDERS)throw new ProviderError('LIMIT_EXCEEDED');
    const handle=Object.freeze({manifest});
    this.#entries.set(manifest.sourceId,handle);
    return handle;
  }
  #require(handle:unknown):ProviderHandle{
    // Compare object identity without reading caller-supplied properties.
    for(const registered of this.#entries.values())if(registered===handle)return registered;
    throw new ProviderError('NOT_REGISTERED');
  }
  list():readonly ProviderManifest[]{
    return Object.freeze([...this.#entries.values()].map(h=>h.manifest)
      .sort((a,b)=>a.sourceId<b.sourceId?-1:a.sourceId>b.sourceId?1:0));
  }
  unregister(handle:unknown):void{
    const active=this.#require(handle);
    this.#entries.delete(active.manifest.sourceId);
  }
  submit(handle:unknown,mode:unknown,wires:unknown):ResearchSnapshot{
    const active=this.#require(handle);
    if(mode!=='historical'&&mode!=='synthetic')throw new ProviderError('UNSUPPORTED');
    if(!active.manifest.modes.includes(mode))throw new ProviderError('UNSUPPORTED');
    const snapshot=buildResearchSnapshot(mode,wires);
    if(snapshot.entries.some(e=>e.record.sourceId!==active.manifest.sourceId||
        e.record.sourceVersion!==active.manifest.sourceVersion))throw new ProviderError('SOURCE_MISMATCH');
    return snapshot;
  }
}
