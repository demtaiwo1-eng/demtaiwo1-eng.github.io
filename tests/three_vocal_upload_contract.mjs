import fs from 'node:fs';
import assert from 'node:assert/strict';

const source = fs.readFileSync('studio-engine.js', 'utf8');
const uploadSource = fs.readFileSync('app.js', 'utf8');
const tusStart = uploadSource.indexOf('async function uploadStemFileResumable(');
const tusEnd = uploadSource.indexOf('\n}\n', tusStart);
assert.ok(tusStart >= 0 && tusEnd > tusStart, 'Resumable upload helper is missing');
const tusHelper = uploadSource.slice(tusStart, tusEnd);
assert.ok(tusHelper.includes("xhr.setRequestHeader('Content-Type', 'application/offset+octet-stream')"),
  'TUS creation POST must declare application/offset+octet-stream to avoid Supabase Storage HTTP 415');
const helperStart = source.indexOf('function assignVocalSlots(files)');
const handlerStart = source.indexOf('function addVocalFiles()', helperStart);
assert.ok(helperStart >= 0 && handlerStart > helperStart, 'Vocal slot assignment helper is missing');
const helper = source.slice(helperStart, handlerStart);
const assign = new Function('files', helper + '; return assignVocalSlots(files);');

const scenarios = [
  {files:['Lead.wav','Backup 1.wav','Backup 2.wav'], expected:['Lead Vocal','Backup Vocal 1','Backup Vocal 2']},
  {files:['backup 2.wav','Lead.wav','backup 1.wav'], expected:['Lead Vocal','Backup Vocal 1','Backup Vocal 2']},
  {files:['take-a.wav','take-b.wav','take-c.wav'], expected:['Lead Vocal','Backup Vocal 1','Backup Vocal 2']},
  {files:['lead.wav','backup.wav'], expected:['Lead Vocal','Backup Vocal 1']},
  {files:['BGV2.wav','Lead Vocal.wav','BGV1.wav'], expected:['Lead Vocal','Backup Vocal 1','Backup Vocal 2']}
];
for (const scenario of scenarios) {
  const actual = assign(scenario.files.map(name => ({name}))).map(item => item.slot.name);
  assert.deepEqual(actual, scenario.expected, 'Incorrect vocal slot assignment for ' + scenario.files.join(', '));
}

const end = source.indexOf('\n  async function loginStudio()', handlerStart);
assert.ok(end > handlerStart, 'Could not isolate vocal upload handler');
const handler = source.slice(handlerStart, end);
for (const marker of [
  "track.category='vocals'",
  'track.offset=0',
  "track.role=slot.role",
  "$('#studio-vocal-list').append(track.element)",
  "applyPluginPreset(track,'lead')",
  "applyPluginPreset(track,'backing')",
  "const pan=slot.name==='Backup Vocal 1'?-0.18:0.18",
  'updateGraph()',
  'drawTimeline()',
  'scheduleCloudAutosave()'
]) assert.ok(handler.includes(marker), 'Missing three-vocal import contract: ' + marker);
assert.match(handler, /valid\.length>3/, 'The guided vocal batch must be limited to three tracks');
assert.match(handler, /tracks\.length\+valid\.length>40/, 'The session track limit must be respected');
assert.ok(source.includes('Choose up to three vocal recordings together · STEM adds them automatically as separate editable tracks'),
  'The upload control must explain automatic three-file import');
assert.ok(source.includes("$('#studio-vocal-files').addEventListener('change',e=>{const count=Array.from(e.target.files||[]).length;if(count){setStatus('Adding '+count+' vocal recording(s) to your existing song…');addVocalFiles();}});"),
  'Selecting vocal files must immediately add them to the existing song without an extra button click');
console.log('TUS creation content type and three-vocal filename mapping, timeline insertion, instrumental preservation and cloud-autosave contracts passed.');
