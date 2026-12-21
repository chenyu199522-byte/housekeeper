import { isPackedProfile, packProfile, profileKeys, unpackProfile, requirePlainProfile } from '../electron/profile-storage.mjs';

// Keep logical JSON at every service boundary. Older clients must fail closed
// on a split profile rather than treating a partial table as a valid user.
export const storageEnvelope = 'HK-profile/1:';
export const partPrefix = 'hk:profile-part:1:';
const fields = ['chronos_users','chronos_current_user'];
export const isProfileKey = (key:string) => fields.includes(key);
type Change = readonly [string, string | null];
type Commit = (changes:readonly Change[]) => Promise<void>;
type Parts = Map<string,string>;
const invalid = () => new Error('本地资料分块不完整，未写入任何更改。');
const profiles = (key:string, value:unknown) => {
  const values = key === fields[0] ? value : [value];
  if (!Array.isArray(values)) throw invalid();
  return values;
};

// A missing envelope is not proof that a value is ordinary JSON. Inspect
// suspicious legacy text without parsing every ordinary profile on startup.
const reserved = (raw:string) => /__hk(?:ImageIndex|ReceiptRows|PackedProfile)|\\u[0-9a-fA-F]{4}/.test(raw);
export function assertClassicProfile(key:string, raw:string) {
  if (raw.startsWith(storageEnvelope)) throw invalid();
  if (!reserved(raw)) return;
  try {
    for(const item of profiles(key,JSON.parse(raw))) requirePlainProfile(item);
  } catch { throw invalid(); }
}

export function createProfileStore() {
  const references = new Map<string,Set<string>>();
  const available = new Set<string>();
  // Called once on the freshly read IndexedDB map, before the cache is published.
  async function decode(loaded:Map<string,string>) {
    const parts:Parts=new Map();
    for (const [key, value] of loaded) {
      if (!key.startsWith(partPrefix)) continue;
      parts.set(key.slice(partPrefix.length),value);
    }
    // Do not publish a partially decoded map if another profile fails.
    const verified=new Map<string,Set<string>>();
    const original=new Map<string,string>();
    const memo=new Map<string,unknown>();
    for (const key of fields) {
      const raw=loaded.get(key);
      if (raw===undefined) continue;
      if (!raw.startsWith(storageEnvelope)) {
        assertClassicProfile(key,raw);
        continue;
      }
      const refs=new Set<string>();
      const restored=[];
      try {
        const list=profiles(key, JSON.parse(raw.slice(storageEnvelope.length)));
        for (const item of list) {
          if (!isPackedProfile(item)) { requirePlainProfile(item); restored.push(item); continue; }
          const encoded=JSON.stringify(item);
          for (const id of profileKeys(item)) {
            refs.add(id);
            if (!parts.has(id)) throw invalid();
          }
          if (!memo.has(encoded)) memo.set(encoded,await unpackProfile(item,async id=>parts.get(id)));
          restored.push(memo.get(encoded));
        }
      } catch { throw invalid(); }
      if (!refs.size) throw invalid();
      const value=JSON.stringify(key === fields[0] ? restored : restored[0]);
      original.set(key,value);
      verified.set(key,refs);
    }
    references.clear();
    available.clear();
    for(const [key,refs] of verified) {
      references.set(key,refs);
      for(const ref of refs) available.add(ref);
    }
    for(const id of parts.keys()) loaded.delete(partPrefix+id);
    for(const entry of original) loaded.set(...entry);
    return original;
  }

  // All writes, including part removals, belong to the original transaction.
  // No queued write can use a baseline whose commit was aborted.
  async function encode(entries:readonly Change[], commit:Commit) {
    const refs=new Map(references);
    const changes:Change[]=[];
    const parts:Parts=new Map();
    const memo=new Map<string,unknown>();
    for (const [key,raw] of entries) {
      if (key.startsWith(partPrefix)) throw invalid();
      if (!isProfileKey(key)) {changes.push([key,raw]);continue;}
      if (raw===null) {refs.delete(key);changes.push([key,null]);continue;}
      let value;
      try {value=JSON.parse(raw);} catch {
        // Never rewrite a damaged legacy source or collect its backing parts.
        if (refs.get(key)?.size || raw.startsWith(storageEnvelope) || reserved(raw)) throw invalid();
        changes.push([key,raw]);continue;
      }
      // Legacy WebViews may have no SHA-256. Keep their existing plain storage
      // format, but never downgrade or silently bypass a split profile.
      if (typeof globalThis.crypto?.subtle?.digest !== 'function') {
        if (available.size || parts.size) throw invalid();
        for(const item of profiles(key,value)) requirePlainProfile(item);
        changes.push([key,raw]);
        continue;
      }
      const keys=new Set<string>(),packed=[];
      for(const item of profiles(key,value)) {
        if (!item || typeof item !== 'object') {packed.push(item); continue;}
        if (Object.hasOwn(item,'__hkPackedProfile')) throw invalid();
        const identity=JSON.stringify(item);
        if (!memo.has(identity)) {
          const {profile,blobs}=await packProfile(item);
          if (blobs.size) {
            const restored=await unpackProfile(profile,async id=>blobs.get(id));
            if (JSON.stringify(restored)!==identity) throw invalid();
            for (const [id,content] of blobs) parts.set(id,content);
          }
          memo.set(identity,profile);
        }
        const row=memo.get(identity);
        if(isPackedProfile(row)) for(const id of profileKeys(row)) keys.add(id);
        packed.push(row);
      }
      refs.set(key,keys);
      changes.push([key,keys.size ? storageEnvelope + JSON.stringify(key === fields[0] ? packed : packed[0]) : raw]);
    }
    const live=new Set([...refs.values()].flatMap(keys=>[...keys]));
    for (const id of live) {
      if (available.has(id)) continue;
      const body=parts.get(id);
      if (body===undefined) throw invalid();
      changes.push([partPrefix+id,body]);
    }
    for (const id of available) if(!live.has(id)) changes.push([partPrefix+id,null]);
    await commit(changes);
    available.clear();
    for (const id of live) available.add(id);
    references.clear();
    for (const [key,set] of refs) references.set(key,set);
  }
  return { decode,encode,keys:()=>Array.from(available) };
}
