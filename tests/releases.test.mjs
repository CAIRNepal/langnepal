import test from 'node:test';
import assert from 'node:assert/strict';
import {planReleases,nextVersion} from '../scripts/release-plan.mjs';
const current={version:'1.2.3',channel:'stable',schema_version:'1.0.0',month:'2026-11'};
test('first release gets stable SemVer and dated nightly',()=>{const p=planReleases({now:'2026-11-27T00:00:00Z'});assert.equal(p[0].version,'1.0.0-nightly.20261127.0.1');assert.equal(p[1].version,'1.0.0');});
test('stable releases occur once per month, first successful run',()=>{assert.equal(planReleases({entries:[current],now:'2026-11-29T00:00:00Z'}).length,1);assert.equal(planReleases({entries:[current],now:'2026-12-03T00:00:00Z'})[1].version,'1.3.0');});
test('schema breaking changes force major; explicit fixes allow patch',()=>{assert.equal(planReleases({entries:[current],schemaVersion:'2.0.0',channel:'stable'})[0].version,'2.0.0');assert.equal(planReleases({entries:[current],channel:'stable',bump:'patch'})[0].version,'1.2.4');});
test('nightly runs have unique versions and never replace stable',()=>{const a=planReleases({entries:[current],channel:'nightly',run:'123',attempt:'1'}),b=planReleases({entries:[current],channel:'nightly',run:'123',attempt:'2'});assert.equal(a.length,1);assert.notEqual(a[0].version,b[0].version);assert(a[0].version.startsWith('1.3.0-nightly.'));});
test('reject invalid bumps and schema downgrade',()=>{assert.throws(()=>nextVersion('1.2.3','banana'));assert.throws(()=>planReleases({entries:[{...current,schema_version:'2.0.0'}],schemaVersion:'1.0.0'}));assert.throws(()=>planReleases({run:'01'}));});
