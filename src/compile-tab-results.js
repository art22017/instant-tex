// IDs stay in the app session. Only exact source and attachment snapshots can
// point at native PDF bytes; a different tab or later edit is never substituted.
export function copyCompileSnapshot(source){
  const assets=Object.fromEntries(Object.entries(source.assets).map(([name,item])=>[name,{mime:item?.mime,data:item?.data}]));
  return {...source,assets};
}
export function sameCompileSnapshot(a,b){
  if(!a||!b||a.id!==b.id||!(a.doc===b.doc||a.doc?.eq?.(b.doc)))return false;
  const names=Object.keys(a.assets);
  return names.length===Object.keys(b.assets).length&&names.every(name=>Object.hasOwn(b.assets,name)&&
    a.assets[name]?.mime===b.assets[name]?.mime&&a.assets[name]?.data===b.assets[name]?.data);
}
export class CompileTabResults {
  #records=new Map();
  constructor(limit=8){this.limit=limit;}
  get(tab){return this.#records.get(tab)||null;}
  ready(source){const result=this.get(source?.id)?.result;return result&&sameCompileSnapshot(source,result.snapshot)?result:null;}
  #track(tab){
    const record=this.get(tab)||{pending:null,result:null,message:'',log:'',expanded:false,needsPackages:false,outputReason:null,outcomeSnapshot:null};
    this.#records.delete(tab);this.#records.set(tab,record);
    while(this.#records.size>this.limit){
      const pool=[...this.#records].filter(([id,r])=>id!==tab&&!r.pending);
      const victim=pool.find(([,r])=>!r.result)||pool[0];if(!victim)break;
      this.#records.delete(victim[0]);
    }
    return record;
  }
  visit(source){
    const record=this.get(source.id);if(!record)return false;
    const outdated=key=>record[key]&&!sameCompileSnapshot(record[key].snapshot,source);
    const resultChanged=outdated('result'),pendingChanged=outdated('pending');
    if(resultChanged)record.result=null;
    if(pendingChanged)record.pending=null;
    if(resultChanged||pendingChanged){
      record.outputReason='changed';record.outcomeSnapshot=null;
      this.note(source.id,'The document or its attachments changed. Rebuild to update the PDF.');return true;}
    if(record.outcomeSnapshot&&!sameCompileSnapshot(record.outcomeSnapshot,source)){
      record.outputReason=null;record.outcomeSnapshot=null;this.note(source.id,'');return true;
    }
    return false;
  }
  // A PDF built for the same source with a different engine is not current.
  // Leave saved files alone; a late result cannot revive its old pending id.
  compilerChanged(){
    for(const [tab,record] of this.#records){
      record.pending=null;record.result=null;record.outcomeSnapshot=null;record.outputReason='compiler-changed';
      this.note(tab,'The selected compiler changed. Recompile to update the PDF.');
    }
  }
  note(tab,message,log='',expanded=false,needsPackages=false){
    const record=this.get(tab);if(!record)return;
    Object.assign(record,{message,log,expanded,needsPackages});
  }
  start(id,snapshot,message){
    const record=this.#track(snapshot.id);record.pending={id,snapshot};record.outputReason=null;record.outcomeSnapshot=null;
    this.note(snapshot.id,message);return record.pending;
  }
  finish(pending,artifact,message,log){
    const record=this.get(pending.snapshot.id);if(record?.pending!==pending)return false;
    record.pending=null;record.outputReason=null;record.outcomeSnapshot=null;record.result={...artifact,snapshot:pending.snapshot};
    this.note(pending.snapshot.id,message,log);return true;
  }
  fail(pending,message,log,needsPackages=false,reason='failed'){
    const record=this.get(pending.snapshot.id);if(record?.pending!==pending)return false;
    record.pending=null;record.outputReason=reason;record.outcomeSnapshot=pending.snapshot;
    this.note(pending.snapshot.id,record.result?`${message} The previous PDF for this revision is still available.`:message,log,!!log,needsPackages);
    return true;
  }
  abandon(pending){
    const record=this.get(pending.snapshot.id);
    if(record?.pending===pending)record.pending=null;
  }
  evict(ids){
    const evicted=new Set(ids||[]);
    for(const [tab,record] of this.#records)if(record.result&&evicted.has(record.result.id)){
      record.result=null;record.outputReason='released';record.outcomeSnapshot=null;
      if(!record.pending)this.note(tab,'PDF removed from memory. Saved files are unchanged; rebuild to view it again.');
    }
  }
}
