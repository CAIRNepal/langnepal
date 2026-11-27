import assert from 'node:assert/strict';
export const stablePattern=/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
export function compareVersions(a,b) {const x=a.split('.').map(Number),y=b.split('.').map(Number);return x[0]-y[0]||x[1]-y[1]||x[2]-y[2];}
export function nextVersion(previous,bump='minor') {
  assert(['major','minor','patch'].includes(bump),'Invalid version bump');
  if(!previous)return '1.0.0';
  assert(stablePattern.test(previous),'Invalid stable version');
  let [a,b,c]=previous.split('.').map(Number);
  return bump==='major'?`${a+1}.0.0`:bump==='minor'?`${a}.${b+1}.0`:`${a}.${b}.${c+1}`;
}
export function planReleases({entries=[],now=new Date().toISOString(),channel='auto',bump='minor',schemaVersion='1.0.0',run='0',attempt='1'}) {
  assert(['auto','nightly','stable'].includes(channel),'Invalid channel');
  assert(/^\d{4}-\d{2}-\d{2}T/.test(now)&&!Number.isNaN(Date.parse(now)),'Invalid release date');
  assert(/^(0|[1-9]\d*)$/.test(String(run))&&/^(0|[1-9]\d*)$/.test(String(attempt)),'Invalid run identifier');
  assert(stablePattern.test(schemaVersion),'Invalid schema version');
  const stable=entries.filter(e=>e.channel==='stable').sort((a,b)=>compareVersions(b.version,a.version))[0];
  const schemaMajor=Number(schemaVersion.split('.')[0]);
  if(stable&&schemaMajor<Number(stable.schema_version.split('.')[0]))throw new Error('Schema version cannot decrease');
  if(stable&&schemaMajor>Number(stable.schema_version.split('.')[0]))bump='major';
  const next=nextVersion(stable?.version,bump);
  const month=now.slice(0,7),day=now.slice(0,10).replaceAll('-','');
  const result=[];
  if(channel!=='stable')result.push({version:`${next}-nightly.${day}.${run}.${attempt}`,channel:'nightly',schema_version:schemaVersion,created_at:now,month});
  if(channel==='stable'||(channel==='auto'&&!entries.some(e=>e.channel==='stable'&&e.month===month)))result.push({version:next,channel:'stable',schema_version:schemaVersion,created_at:now,month});
  return result;
}
