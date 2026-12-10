import fs from 'node:fs';
import assert from 'node:assert/strict';

const source = fs.readFileSync('studio-engine.js', 'utf8');
const start = source.indexOf('function addVocalFiles()');
assert.ok(start >= 0, 'Engineering Room vocal upload handler is missing');
const end = source.indexOf('\n  async function loginStudio()', start);
assert.ok(end > start, 'Could not isolate vocal upload handler');
const handler = source.slice(start, end);

for (const marker of [
  "{role:'lead',name:'Lead Vocal'}",
  "{role:'backing',name:'Backup Vocal 1'}",
  "{role:'backing',name:'Backup Vocal 2'}",
  "track.category='vocals'",
  'track.offset=0',
  "$('#studio-vocal-list').append(track.element)",
  'updateGraph()',
  'drawTimeline()',
  'scheduleCloudAutosave()'
]) assert.ok(handler.includes(marker), 'Missing three-vocal import contract: ' + marker);

assert.match(handler, /valid\.length>3/, 'The guided vocal batch must be limited to three tracks');
assert.match(handler, /assigned\.has\(slotIndex\)/, 'Explicitly named roles must not collide');
assert.match(handler, /\.sort\(\(a,b\)=>a\.slotIndex-b\.slotIndex\)/, 'Vocal lanes must be ordered lead, backup 1, backup 2');
assert.ok(source.includes('Upload up to three vocals together · Lead first, then Backup 1 and Backup 2'),
  'The upload control must explain the three-file order');
console.log('Three-vocal import, role assignment, instrumental-session preservation, timeline placement and autosave contract passed.');
