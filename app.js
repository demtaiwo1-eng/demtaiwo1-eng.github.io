const $ = selector => document.querySelector(selector);
const apiBase = String(window.STEM_API_BASE || window.STEM_SEPARATION_API_BASE || '').replace(/\/$/, '');

let jobServiceOnline = false;
let stemAccessToken = '';
let stemAccount = null;
const loginForm = $('#separation-login');
const separationAccountPanel = document.querySelector('.separation-account');
const accountStatus = $('#separation-account-status');
const loginButton = $('#separation-login-button');
let loginRequested = false;
let resumeUploadAfterLogin = false;
let resumeSunoImportAfterLogin = false;
const logoutButton = $('#separation-logout');
try { stemAccessToken = sessionStorage.getItem('stemSeparationToken') || ''; stemAccount = JSON.parse(sessionStorage.getItem('stemSeparationAccount') || 'null'); } catch (_) {}
function updateAccountUI() {
  const signedIn = !!stemAccessToken && !!stemAccount;
  if (separationAccountPanel) { separationAccountPanel.classList.toggle('is-signed-in', signedIn); separationAccountPanel.hidden = false; }
  if (accountStatus) accountStatus.textContent = signedIn ? 'Signed in as ' + stemAccount.username + ' · uploads and results are private to this account.' : 'Sign in to enable secure uploads and your private job library.';
  if (loginButton) loginButton.hidden = signedIn;
  if (logoutButton) logoutButton.hidden = !signedIn;
  if (loginForm) loginForm.querySelectorAll('label').forEach(label => label.hidden = signedIn);
  refreshUploadButtonState();
  if (sunoImportButton) sunoImportButton.disabled = !jobServiceOnline || isUploading;
}
if (loginForm) loginForm.addEventListener('submit', async event => {
  event.preventDefault();
  const username = $('#separation-username').value.trim();
  const password = $('#separation-password').value;
  if (!username || !password) return;
  loginButton.disabled = true; loginButton.textContent = 'Signing in…';
  try {
    const response = await fetch(apiBase + '/api/auth/login', { method:'POST', headers:{'Content-Type':'application/json','apikey':String(window.STEM_SUPABASE_KEY||'')}, body:JSON.stringify({username,password}) });
    const data = await response.json();
    if (!response.ok || !data.token || !data.user) throw new Error(data.error || 'Sign-in failed.');
    stemAccessToken = data.token; stemAccount = data.user;
    try { sessionStorage.setItem('stemSeparationToken', stemAccessToken); sessionStorage.setItem('stemSeparationAccount', JSON.stringify(stemAccount)); } catch (_) {}
    sessionStorage.setItem('stemSeparationToken', stemAccessToken);
    sessionStorage.setItem('stemSeparationAccount', JSON.stringify(stemAccount));
    $('#separation-password').value = '';
    updateAccountUI();
    loginRequested = false;
    if (separationAccountPanel) separationAccountPanel.hidden = false;
    await loadAccountJobs();
    if (!readPendingUpload()) await offerResumeTask();
    await restorePendingUpload();
    if (resumeUploadAfterLogin) { resumeUploadAfterLogin = false; form.requestSubmit(); }
    if (resumeSunoImportAfterLogin) { resumeSunoImportAfterLogin = false; sunoImportForm.requestSubmit(); }
  } catch (error) { accountStatus.textContent = error.message; }
  finally { loginButton.disabled = false; loginButton.textContent = 'Sign in to STEM storage →'; }
});
if (logoutButton) logoutButton.addEventListener('click', async () => {
  try { await apiFetch('/api/auth/logout', {method:'POST'}); } catch (_) {}
  stemAccessToken=''; stemAccount=null;
  try { sessionStorage.removeItem('stemSeparationToken'); sessionStorage.removeItem('stemSeparationAccount'); } catch (_) {}
  const resumePanel=$('#resume-task'); if(resumePanel)resumePanel.hidden=true;
  if(startSeparationLater)startSeparationLater.hidden=true;
  if(jobPanel)jobPanel.hidden=true;
  updateAccountUI();
});

const form = $('#upload-form');
const fileInput = $('#audio-file');
const selected = $('#selected-file');
const button = $('#submit-btn');
const sunoImportForm = $('#suno-import-form');
const sunoSongUrl = $('#suno-song-url');
const sunoImportButton = $('#suno-import-btn');
const sunoImportStatus = $('#suno-import-status');
const jobPanel = $('#job');
const startSeparationLater = $('#start-separation-later');
const drop = $('#dropzone');
const serverStatus = $('#server-status');
const servicePill = $('#service-pill');
let pollHandle = null;
let activeJob = null;
let isUploading = false;
let audioSelectionValid = false;
// Derive readiness from the actual assigned FileLists and role selectors as well
// as the selection events. This avoids a stale event-state flag leaving a valid
// four-file selection disabled after the service health check completes.
function hasValidAudioSelection() {
  const vocalPicker = $('#festival-vocal-files');
  const roleIds = ['stem-map-song', 'stem-map-lead', 'stem-map-backup-one', 'stem-map-backup-two'];
  const roles = roleIds.map(id => document.getElementById(id));
  if (!fileInput || fileInput.files.length !== 1 || !vocalPicker || vocalPicker.files.length !== 3 || roles.some(role => !role)) return false;
  const assignments = roles.map(role => role.value);
  return assignments.every(value => value !== '') && new Set(assignments).size === 4;
}
function refreshUploadButtonState() {
  if (!button) return;
  const pending = !!readPendingUpload();
  const selectionReady = audioSelectionValid || hasValidAudioSelection();
  button.disabled = !jobServiceOnline || isUploading || !selectionReady || pending;
  button.classList.toggle('is-processing', isUploading);
  if (!isUploading) button.removeAttribute('aria-disabled');
}
document.addEventListener('stem:selection-valid', () => { audioSelectionValid = true; refreshUploadButtonState(); });
document.addEventListener('stem:selection-invalid', () => { audioSelectionValid = false; refreshUploadButtonState(); });
let activeSessions = [];
let resumeCandidate = null;
let mixerAudioContext = null;
updateAccountUI();
if (stemAccessToken) {
  loadAccountJobs().then(async () => {
    if (!readPendingUpload()) await offerResumeTask();
    await restorePendingUpload();
  });
}

function rememberCompletedJob(id, name) {
  try {
    const history = JSON.parse(localStorage.getItem('stemJobHistory') || '[]');
    const next = [{ id, name: name || 'Finished song', createdAt: Date.now() }, ...history.filter(item => item.id !== id)].slice(0, 30);
    localStorage.setItem('stemJobHistory', JSON.stringify(next));
  } catch (_) {}
}

function setServiceState(online, message) {
  // Keep the upload gate in sync with the health result before recalculating UI state.
  jobServiceOnline = online === true;
  serverStatus.textContent = message;
  servicePill.classList.toggle('is-online', online);
  servicePill.classList.toggle('is-offline', !online);
  refreshUploadButtonState();
  if (sunoImportButton) sunoImportButton.disabled = !online || isUploading;
}

function askToSeparateUploaded(file){
  return new Promise(resolve=>{
    const layer=document.createElement('div');layer.style.cssText='position:fixed;inset:0;z-index:100000;background:rgba(12,20,32,.58);display:grid;place-items:center;padding:20px';
    layer.innerHTML='<section role="dialog" aria-modal="true" aria-labelledby="uploaded-separate-title" style="width:min(460px,100%);background:#fff;color:#263244;border:1px solid #dfe5ec;border-radius:18px;padding:26px;box-shadow:0 24px 80px rgba(0,0,0,.2)"><div style="font-size:11px;letter-spacing:.12em;color:#718096;font-weight:700">UPLOAD COMPLETE</div><h2 id="uploaded-separate-title" style="font-size:23px;margin:10px 0">Your audio has been uploaded.</h2><p id="uploaded-separate-description" style="color:#5c6878;line-height:1.55;margin:0 0 20px"></p><div style="display:flex;gap:10px;flex-wrap:wrap"><button type="button" id="uploaded-separate-go" style="border:0;border-radius:10px;padding:12px 16px;background:#d8eee6;color:#183c32;font-weight:700;cursor:pointer">Go ahead and separate</button><button type="button" id="uploaded-separate-later" style="border:1px solid #d7dee7;border-radius:10px;padding:12px 16px;background:#fff;color:#39485a;cursor:pointer">Not now</button></div></section>';
    layer.querySelector('#uploaded-separate-description').textContent='Would you like STEM to split '+file.name+' into separate vocal, drum, bass and instrument tracks now?';
    document.body.append(layer);
    const finish=value=>{layer.remove();resolve(value);};
    layer.querySelector('#uploaded-separate-go').onclick=()=>finish(true);
    layer.querySelector('#uploaded-separate-later').onclick=()=>finish(false);
  });
}
function readPendingUpload(){
  try{return JSON.parse(sessionStorage.getItem('stemPendingUpload')||'null');}catch(_){return null;}
}
function renderPendingUpload(pending){
  if(!pending||!stemAccessToken||!stemAccount)return false;
  if(pending.ownerUsername&&pending.ownerUsername!==stemAccount.username){
    setMessage('A pending upload belongs to a different STEM account. Sign in to the account that uploaded it to continue.');
    return false;
  }
  jobPanel.hidden=false;
  $('#upload-progress').hidden=true;
  $('#job-title').textContent='Your audio is uploaded';
  $('#job-state').textContent='UPLOADED';
  fileInput.value='';
  selected.hidden=true;
  selected.textContent='';
  setProgress(0);
  setMessage('Your audio is stored privately. Start separation now, or return to this tab later. The upload reservation is kept for up to six hours.');
  if(startSeparationLater){startSeparationLater.hidden=false;startSeparationLater.disabled=false;startSeparationLater.textContent='Start separation now →';startSeparationLater.classList.remove('is-processing');startSeparationLater.removeAttribute('aria-disabled');}
  refreshUploadButtonState();button.classList.remove('is-processing');button.removeAttribute('aria-disabled');
  button.textContent='Upload another audio →';
  return true;
}
async function restorePendingUpload(){
  const pending=readPendingUpload();
  if(!pending){if(startSeparationLater)startSeparationLater.hidden=true;return false;}
  return renderPendingUpload(pending);
}
async function queuePendingUpload(pending){
  if(!stemAccessToken)throw new Error('Sign in to your STEM account before starting separation.');
  if(!pending||!pending.id||!pending.key)throw new Error('The saved upload reservation is incomplete. Please upload your audio again.');
  const response=await apiFetch('/api/jobs',{
    method:'POST',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({
      id:pending.id,key:pending.key,name:pending.name,
      sizeBytes:pending.sizeBytes,contentType:pending.contentType,
      outputFormat:pending.outputFormat,sourceType:pending.sourceType
    })
  });
  const data=await response.json();
  if(!response.ok)throw new Error(data.error||'STEM could not queue your uploaded audio.');
  if(!data.id)throw new Error('The upload finished but STEM did not return a saved job.');
  try{sessionStorage.removeItem('stemPendingUpload');}catch(_){}
  if(startSeparationLater){startSeparationLater.hidden=false;startSeparationLater.disabled=true;startSeparationLater.textContent='Separation started ✓';startSeparationLater.classList.add('is-processing');startSeparationLater.setAttribute('aria-disabled','true');}
  activeJob=data.id;
  rememberCompletedJob(activeJob,pending.name);
  try{localStorage.setItem('stemActiveJob',activeJob);}catch(_){}
  setUploadProgress(100);
  jobPanel.hidden=false;
  $('#upload-progress').hidden=true;
  $('#job-title').textContent='Your song is saved and queued';
  $('#job-state').textContent='QUEUED';
  setProgress(5);
  setMessage(data.message||'Your song is saved to your STEM account and queued for separation.');
  button.disabled=true;
  button.classList.add('is-processing');
  button.setAttribute('aria-disabled','true');
  button.textContent='Separation started ✓';
  poll(activeJob);
  loadAccountJobs();
  return data;
}
if(startSeparationLater)startSeparationLater.addEventListener('click',async()=>{
  const pending=readPendingUpload();
  if(!pending){startSeparationLater.hidden=true;return;}
  startSeparationLater.disabled=true;
  startSeparationLater.textContent='Starting separation…';
  isUploading=true;
  button.disabled=true;
  try{await queuePendingUpload(pending);}
  catch(error){
    isUploading=false;
    startSeparationLater.disabled=false;
    startSeparationLater.textContent='Retry separation →';
    button.disabled=!jobServiceOnline;
    button.textContent='Upload audio →';
    setMessage('Your audio is still uploaded, but separation did not start: '+error.message);
  }
});
async function apiFetch(path, options = {}) {
  if (!apiBase) throw new Error('The secure processing service has not been connected yet.');
  return fetch(apiBase + path, {
    ...options,
    headers: { 'apikey': String(window.STEM_SUPABASE_KEY || ''), ...(options.headers || {}), ...(stemAccessToken ? { Authorization: 'Bearer ' + stemAccessToken } : {}) }
  });
}

function assetUrl(value) {
  const path = String(value || '');
  return /^https?:\/\//i.test(path) ? path : apiBase + path;
}

// Signed Supabase URLs already contain a token query parameter. Use URLSearchParams
// so the download flag is appended correctly instead of corrupting that token.
function downloadAssetUrl(value) {
  const url = new URL(assetUrl(value), window.location.href);
  url.searchParams.set('download', '1');
  return url.toString();
}

let serviceCheckInFlight = false;
async function checkService() {
  if (serviceCheckInFlight) return;
  if (!apiBase) {
    setServiceState(false, 'The secure STEM processing API is not configured.');
    servicePill.textContent = ' API not connected';
    return;
  }
  serviceCheckInFlight = true;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  servicePill.textContent = ' Checking service…';
  try {
    const response = await apiFetch('/health', { signal: controller.signal, cache: 'no-store' });
    const raw = await response.text();
    let data;
    try { data = JSON.parse(raw); }
    catch (_) { throw new Error('Health endpoint returned non-JSON data (HTTP ' + response.status + ').'); }
    if (!response.ok) throw new Error('Health endpoint returned HTTP ' + response.status + (data.error ? ': ' + data.error : '.'));
    if (data.ok !== true || data.objectStorage !== true) throw new Error('API responded, but private storage readiness is false.');
    if (data.database !== 'connected') throw new Error('API responded, but database readiness is not confirmed.');
    if (!data.workerConfigured || data.processing !== 'github-actions-cpu') {
      setServiceState(false, 'STEM storage is online, but the secure CPU worker is not fully configured.');
      servicePill.textContent = ' Worker setup pending';
      return;
    }
    setServiceState(true, data.workerOnline
      ? 'The free GitHub Actions CPU runner is active. Your upload will enter the processing queue.'
      : 'The secure queue is ready. A free GitHub-hosted CPU runner will pick up your audio; it may take a little time to start.');
    servicePill.textContent = data.workerOnline ? ' GitHub Actions · Active' : ' GitHub Actions · Queue ready';
  } catch (error) {
    const detail = error && error.name === 'AbortError'
      ? 'The STEM health check timed out after 15 seconds. The API did not answer this browser request in time.'
      : 'STEM readiness check failed: ' + String(error && error.message || error).slice(0, 180);
    setServiceState(false, detail + ' The upload button will remain disabled until the service is confirmed.');
    servicePill.textContent = ' Service check failed';
  } finally {
    clearTimeout(timeout);
    serviceCheckInFlight = false;
  }
}

// Check immediately and retry after a transient cold start or network interruption.
checkService();
setInterval(() => { if (!jobServiceOnline) checkService(); }, 20000);

fileInput.addEventListener('change', () => showFile(fileInput.files[0]));
restoreStudioUpload();

function showFile(file) {
  if (!file) return;
  selected.hidden = false;
  selected.textContent = file.name + ' · ' + (file.size / 1048576).toFixed(1) + ' MB';
}
async function clearStudioUploadHandoff(){
  await new Promise((resolve,reject)=>{
    const request=indexedDB.open('stem-audio-handoff',2);
    request.onupgradeneeded=()=>{if(!request.result.objectStoreNames.contains('uploads'))request.result.createObjectStore('uploads');};
    request.onerror=()=>reject(request.error);
    request.onsuccess=()=>{
      const db=request.result;
      if(!db.objectStoreNames.contains('uploads')){db.close();resolve();return;}
      const transaction=db.transaction('uploads','readwrite');
      transaction.objectStore('uploads').delete('pending-separation');
      transaction.oncomplete=()=>{db.close();resolve();};
      transaction.onerror=()=>{const error=transaction.error;db.close();reject(error);};
    };
  });
}
async function restoreStudioUpload(){
  if(new URLSearchParams(location.search).get('fromStudio')!=='1')return;
  try{
    const files=await new Promise((resolve,reject)=>{const req=indexedDB.open('stem-audio-handoff',2);req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains('uploads'))req.result.createObjectStore('uploads');};req.onerror=()=>reject(req.error);req.onsuccess=()=>{const db=req.result,get=db.transaction('uploads','readonly').objectStore('uploads').get('pending-separation');get.onsuccess=()=>{const value=get.result||[];db.close();resolve(value);};get.onerror=()=>reject(get.error);};});
    if(!files.length)return;
    const transfer=new DataTransfer();files.forEach(file=>transfer.items.add(file));fileInput.files=transfer.files;
    showFile(files[0]);selected.textContent=files.length===1?files[0].name+' · ready to separate':files.length+' audio files ready to separate';
    const heading=document.querySelector('.section-head h2');if(heading)heading.textContent='Your audio is ready — go ahead and separate';
    button.textContent='Upload audio →';button.disabled=!jobServiceOnline;
    const status=document.querySelector('#server-status');if(status)status.textContent='Your audio is ready. Choose Upload audio; STEM will ask you to sign in so it can save the job.';
    if(stemAccessToken){
      await checkService();
      if(jobServiceOnline){
        if(status)status.textContent='Your audio is ready. Starting the secure upload now…';
        setTimeout(()=>form.requestSubmit(),0);
      }else if(status){
        status.textContent='Your audio is ready, but STEM is temporarily unavailable. Choose Upload audio when the service is ready.';
      }
    }else if(status){
      status.textContent='Your audio is ready. Choose Upload audio when you are ready; signing in is only required to save and queue a private processing job.';
    }
  }catch(error){showMessage('Could not restore the audio selected in the Engineering Room: '+error.message);}
}


// The redesigned Prepare Audio page no longer renders the legacy dropzone.
 // Keep drag-and-drop support on pages that still provide it, without aborting
 // the entire application script when this optional element is absent.
if (drop) {
  ['dragenter', 'dragover'].forEach(eventName => drop.addEventListener(eventName, event => {
    event.preventDefault();
    drop.classList.add('drag');
  }));

  ['dragleave', 'drop'].forEach(eventName => drop.addEventListener(eventName, event => {
    event.preventDefault();
    drop.classList.remove('drag');
  }));

  drop.addEventListener('drop', event => {
    const file = event.dataTransfer.files[0];
    if (!file) return;
    fileInput.files = event.dataTransfer.files;
    showFile(file);
    audioSelectionValid = true;
    refreshUploadButtonState();
  });
}

async function uploadStemFileResumable({ file, storageBase, bucket, objectPath, accessToken, signature, apiKey, onProgress }) {
  if (!signature) throw new Error('Supabase did not return the signed upload token. Please request a new upload session.');
  const endpoint = (storageBase.endsWith('/') ? storageBase.slice(0, -1) : storageBase) + '/storage/v1/upload/resumable';
  const encode = value => btoa(unescape(encodeURIComponent(String(value))));
  const metadata = [
    'bucketName ' + encode(bucket),
    'objectName ' + encode(objectPath),
    'contentType ' + encode(file.type || 'application/octet-stream'),
    'cacheControl ' + encode('3600')
  ].join(',');
  const create = await new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', endpoint);
    xhr.timeout = 60000;
    // Supabase Storage validates the media type on the TUS creation request too.
    // The POST has no body, but must still declare the TUS offset-stream media type.
    xhr.setRequestHeader('Content-Type', 'application/offset+octet-stream');
    xhr.setRequestHeader('apikey', apiKey);
    xhr.setRequestHeader('Authorization', 'Bearer ' + accessToken);
    // Supabase createSignedUploadUrl tokens must be sent as x-signature for TUS.
    xhr.setRequestHeader('x-signature', signature);
    xhr.setRequestHeader('Tus-Resumable', '1.0.0');
    xhr.setRequestHeader('Upload-Length', String(file.size));
    xhr.setRequestHeader('Upload-Metadata', metadata);
    xhr.setRequestHeader('x-upsert', 'false');
    xhr.onload = () => {
      if (xhr.status !== 201) return reject(new Error('Private storage could not start a resumable upload (HTTP ' + xhr.status + '). ' + (xhr.responseText || '').slice(0, 240)));
      const location = xhr.getResponseHeader('Location');
      if (!location) return reject(new Error('Private storage did not return a resumable upload location.'));
      resolve(new URL(location, endpoint).toString());
    };
    xhr.onerror = () => reject(new Error('Network error while opening a resumable private upload.'));
    xhr.ontimeout = () => reject(new Error('Timed out while opening a private upload. Check your connection and retry.'));
    xhr.send(null);
  });

  // Smaller chunks avoid long stalls on mobile or slower connections. If a
  // PATCH response is lost after Storage accepted the bytes, HEAD reconciles the
  // server offset before retrying so the same bytes are never appended twice.
  const chunkSize = 1 * 1024 * 1024;
  let offset = 0;
  const readServerOffset = () => new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('HEAD', create);
    xhr.timeout = 30000;
    xhr.setRequestHeader('apikey', apiKey);
    xhr.setRequestHeader('Authorization', 'Bearer ' + accessToken);
    xhr.setRequestHeader('x-signature', signature);
    xhr.setRequestHeader('Tus-Resumable', '1.0.0');
    xhr.onload = () => {
      if (xhr.status < 200 || xhr.status >= 300) return reject(new Error('Could not verify the resumable upload position (HTTP ' + xhr.status + ').'));
      const remoteOffset = Number(xhr.getResponseHeader('Upload-Offset'));
      if (!Number.isFinite(remoteOffset) || remoteOffset < 0 || remoteOffset > file.size) return reject(new Error('Private storage returned an invalid resumable upload position.'));
      resolve(remoteOffset);
    };
    xhr.onerror = () => reject(new Error('Network error while checking the resumable upload position.'));
    xhr.ontimeout = () => reject(new Error('Timed out while checking the resumable upload position.'));
    xhr.send(null);
  });
  while (offset < file.size) {
    const start = offset;
    const chunk = file.slice(start, Math.min(start + chunkSize, file.size));
    let attempt = 0;
    while (true) {
      try {
        const nextOffset = await new Promise((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          xhr.open('PATCH', create);
          xhr.timeout = 120000;
          xhr.setRequestHeader('apikey', apiKey);
          xhr.setRequestHeader('Authorization', 'Bearer ' + accessToken);
          xhr.setRequestHeader('x-signature', signature);
          xhr.setRequestHeader('Tus-Resumable', '1.0.0');
          xhr.setRequestHeader('Upload-Offset', String(start));
          xhr.setRequestHeader('Content-Type', 'application/offset+octet-stream');
          xhr.upload.onprogress = event => {
            if (event.lengthComputable) onProgress(Math.min(99, Math.round((start + event.loaded) / file.size * 100)));
          };
          xhr.onload = () => {
            if (xhr.status !== 204) return reject(new Error('Private storage stopped a resumable audio chunk (HTTP ' + xhr.status + '). ' + (xhr.responseText || '').slice(0, 240)));
            const confirmedOffset = Number(xhr.getResponseHeader('Upload-Offset'));
            if (!Number.isFinite(confirmedOffset) || confirmedOffset <= start) return reject(new Error('Private storage did not confirm the uploaded audio chunk.'));
            resolve(confirmedOffset);
          };
          xhr.onerror = () => reject(new Error('Network error while transferring an audio chunk.'));
          xhr.ontimeout = () => reject(new Error('Audio upload timed out while transferring a chunk.'));
          xhr.send(chunk);
        });
        offset = nextOffset;
        onProgress(Math.min(99, Math.round(offset / file.size * 100)));
        break;
      } catch (error) {
        attempt += 1;
        let remoteOffset;
        try {
          remoteOffset = await readServerOffset();
        } catch (statusError) {
          if (attempt >= 3) throw new Error(error.message + ' Upload position could not be verified: ' + statusError.message);
        }
        if (Number.isFinite(remoteOffset) && remoteOffset > start) {
          offset = remoteOffset;
          onProgress(Math.min(99, Math.round(offset / file.size * 100)));
          break;
        }
        if (Number.isFinite(remoteOffset) && remoteOffset !== start) {
          throw new Error('Private storage upload position changed unexpectedly. Please restart the upload.');
        }
        if (attempt >= 4) throw new Error(error.message + ' Retried 4 times without progress. Please check your connection and retry.');
        await new Promise(resolve => setTimeout(resolve, Math.min(8000, attempt * 2000)));
      }
    }
  }
  if (offset !== file.size) throw new Error('Private storage received an incomplete audio file.');
  return { uploadedBytes: offset };
}

form.addEventListener('submit', event => {
  event.preventDefault();
  const file = fileInput.files[0];
  if (!file) return showMessage('Choose an audio file first.');
  if (!stemAccessToken) { loginRequested = true; resumeUploadAfterLogin = true; if (separationAccountPanel) separationAccountPanel.hidden = false; const status = $('#separation-account-status'); if (status) status.textContent = 'Sign in now to save this song and its separation job to your STEM library.'; separationAccountPanel?.scrollIntoView({behavior:'smooth',block:'center'}); $('#separation-username')?.focus(); return; }
  const extension = (file.name.split('.').pop() || '').toLowerCase();
  if (!['mp3','wav','flac','m4a','aac','ogg','opus','zip'].includes(extension)) return showMessage('Choose an MP3, WAV, FLAC, M4A, AAC, OGG, OPUS or ZIP file.');
  if (file.size > 50 * 1024 * 1024) return showMessage('Choose a file 50 MB or smaller.');
  if (!apiBase) return showMessage('The STEM separation API is not connected.');
  if (!(audioSelectionValid || hasValidAudioSelection())) return showMessage('Select and assign the song plus all three vocals before uploading.');
  isUploading = true;
  refreshUploadButtonState();
  try { localStorage.removeItem('stemActiveJob'); } catch (_) {}
  activeJob = null;
  const vocalPicker=$('#festival-vocal-files');
  if(vocalPicker)vocalPicker.dataset.stemsReady='false';
  document.dispatchEvent(new Event('stem:instrumentals-reset'));
  button.disabled = true;
  button.textContent = 'Uploading audio…';
  jobPanel.hidden = true;
  $('#results-panel').hidden = true;
  $('#download-link').hidden = true;
    $('#upload-progress').hidden = false;
  $('#job-title').textContent = 'Uploading your audio';
  $('#job-state').textContent = 'UPLOADING';
  $('#upload-stage').textContent = 'Sending your audio to private STEM storage…';
  setUploadProgress(0);
  (async () => {
    let uploadSession = null;
    let jobQueued = false;
    let keepUploadReservation = false;
    let pendingUpload = null;
    try {
      const outputFormat = $('#output-format').value;
      const extension = (file.name.split('.').pop() || '').toLowerCase();
      const sourceType = extension === 'zip' ? 'zip' : 'audio';
      const contentType = file.type || ({
        mp3:'audio/mpeg', wav:'audio/wav', flac:'audio/flac', m4a:'audio/mp4',
        aac:'audio/aac', ogg:'audio/ogg', opus:'audio/opus', zip:'application/zip'
      }[extension] || 'application/octet-stream');
      $('#upload-stage').textContent = 'Creating a private upload session…';
        const reservationController = new AbortController();
        const reservationTimeout = setTimeout(() => reservationController.abort(), 60000);
        let reservationResponse;
        try {
          reservationResponse = await apiFetch('/api/jobs/upload-url', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: reservationController.signal,
            body: JSON.stringify({
              name: file.name,
              sizeBytes: file.size,
              contentType,
              outputFormat,
              sourceType
            })
          });
        } catch (error) {
          if (error.name === 'AbortError') throw new Error('STEM did not respond within 60 seconds while preparing the upload. Check your connection and retry.');
          throw error;
        } finally {
          clearTimeout(reservationTimeout);
        }
        const reservation = await reservationResponse.json();
        if (!reservationResponse.ok || !reservation.id || !reservation.upload?.accessToken) {
          throw new Error(reservation.error || 'STEM could not create a secure upload session.');
        }
        uploadSession = reservation;

        const storageBase = String(window.STEM_STORAGE_URL || window.STEM_SUPABASE_URL || '').replace(/\/$/, '');
        if (!storageBase) throw new Error('The private STEM storage endpoint is not configured.');
        const storagePath = String(reservation.upload.path || '').split('/').map(encodeURIComponent).join('/');
        const storageBucket = encodeURIComponent(String(reservation.upload.bucket || ''));
        if (!storagePath || !storageBucket) throw new Error('STEM returned an incomplete private upload destination.');
        $('#upload-stage').textContent = 'Opening a resumable private upload…';
        await uploadStemFileResumable({
          file,
          storageBase,
          bucket: reservation.upload.bucket,
          objectPath: reservation.upload.path,
          accessToken: reservation.upload.accessToken,
          signature: reservation.upload.token,
          apiKey: String(window.STEM_SUPABASE_KEY || ''),
          onProgress: percent => {
            const overall = Math.round(percent * 0.9);
            setUploadProgress(overall);
            $('#upload-stage').textContent = 'Uploading to private STEM storage in secure chunks · ' + percent + '%';
          }
        });

        $('#upload-stage').textContent = 'Verifying the private upload before you choose what happens next…';
        setUploadProgress(96);
        try { await clearStudioUploadHandoff(); } catch (_) {}
        pendingUpload = {
          id: reservation.id, key: reservation.key, name: file.name,
          sizeBytes: file.size, contentType, outputFormat, sourceType,
          ownerUsername: stemAccount?.username || ''
        };
        try {
          sessionStorage.setItem('stemPendingUpload', JSON.stringify(pendingUpload));
          keepUploadReservation = true;
        } catch (_) {}
        const separateNow = await askToSeparateUploaded(file);
        if (!separateNow && !keepUploadReservation) {
          throw new Error('This browser could not keep the uploaded file ready for later. Please choose “Go ahead and separate” or retry in a browser that allows session storage.');
        }
        if (separateNow) {
          await queuePendingUpload(pendingUpload);
          jobQueued = true;
        } else {
          isUploading = false;
          refreshUploadButtonState();
          renderPendingUpload(pendingUpload);
          return;
        }
    } catch(error) {
      if (uploadSession?.id && !jobQueued && !keepUploadReservation) {
        try { await apiFetch('/api/jobs/' + encodeURIComponent(uploadSession.id) + '/abort', { method: 'POST' }); } catch (_) {}
      }
      isUploading = false;
      refreshUploadButtonState();
      if (keepUploadReservation && pendingUpload) {
        renderPendingUpload(pendingUpload);
        $('#job-state').textContent = 'NOT QUEUED';
        setMessage('Your upload is safely stored, but separation has not started: ' + error.message + ' Choose Start separation to retry.');
        button.disabled = !jobServiceOnline;
        button.textContent = 'Upload another audio →';
      } else {
        $('#upload-progress').hidden = false;
        $('#job-title').textContent = 'Audio upload did not finish';
        $('#upload-stage').textContent = error.message + ' Your audio was not queued; choose the file and retry.';
        $('#job-state').textContent = 'ERROR';
        refreshUploadButtonState();
        button.innerHTML = 'Retry upload <span>→</span>';
      }
    }
  })();
});

if (sunoImportForm) sunoImportForm.addEventListener('submit', async event => {
  event.preventDefault();
  const url = String(sunoSongUrl?.value || '').trim();
  const confirmRights = $('#suno-rights-confirm')?.checked === true;
  if (!url) { if (sunoImportStatus) sunoImportStatus.textContent = 'Paste your Suno song or share link first.'; return; }
  if (!confirmRights) { if (sunoImportStatus) sunoImportStatus.textContent = 'Please confirm that you own this song or have permission to process it.'; return; }
  if (!stemAccessToken) {
    loginRequested = true; resumeSunoImportAfterLogin = true;
    if (separationAccountPanel) separationAccountPanel.hidden = false;
    if (accountStatus) accountStatus.textContent = 'Sign in to import this Suno song into your private STEM library.';
    separationAccountPanel?.scrollIntoView({behavior:'smooth',block:'center'});
    $('#separation-username')?.focus();
    return;
  }
  if (!apiBase) { if (sunoImportStatus) sunoImportStatus.textContent = 'The STEM separation API is not connected.'; return; }
  isUploading = true;
  updateAccountUI();
  sunoImportButton.textContent = 'Importing Suno audio…';
  if (sunoImportStatus) sunoImportStatus.textContent = 'Checking the public Suno link and importing its audio to your private STEM storage…';
  try {
    const response = await apiFetch('/api/jobs/import-suno', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, confirmRights: true, outputFormat: $('#output-format').value })
    });
    const data = await response.json();
    if (!response.ok || !data.id) throw new Error(data.error || 'STEM could not import this Suno song.');
    activeJob = data.id;
    rememberCompletedJob(activeJob, 'Suno-' + (url.match(/([0-9a-f-]{36})/i)?.[1] || 'song') + '.mp3');
    try { localStorage.setItem('stemActiveJob', activeJob); } catch (_) {}
    jobPanel.hidden = false;
    $('#results-panel').hidden = true;
    $('#download-link').hidden = true;
    const vocalPicker=$('#festival-vocal-files');
   if(vocalPicker)vocalPicker.dataset.stemsReady='false';
   document.dispatchEvent(new Event('stem:instrumentals-reset'));
    $('#upload-progress').hidden = true;
    $('#job-title').textContent = 'Suno audio saved and queued';
    $('#job-state').textContent = 'QUEUED';
    setProgress(3);
    setMessage(data.message || 'Your Suno audio is saved privately and queued for separation.');
    sunoImportButton.textContent = 'Suno audio queued ✓';
    if (sunoImportStatus) sunoImportStatus.textContent = 'Import complete. STEM is now processing the song; your results will appear here.';
    poll(activeJob);
    loadAccountJobs();
    jobPanel.scrollIntoView({behavior:'smooth',block:'start'});
  } catch (error) {
    isUploading = false;
    updateAccountUI();
    sunoImportButton.textContent = 'Import Suno audio →';
    if (sunoImportStatus) sunoImportStatus.textContent = error.message + ' If the link is unavailable, download the audio from Suno and use the file upload above.';
  }
});

function setUploadProgress(value) {
  const percent = Math.max(0, Math.min(100, value));
  $('#upload-progress-bar').style.width = percent + '%';
  $('#upload-percent').textContent = percent + '%';
}

function failUpload(message) {
  $('#upload-stage').textContent = message;
  $('#job-state').textContent = 'ERROR';
  button.disabled = false;
  button.innerHTML = 'Try again <span>→</span>';
}

async function loadAccountJobs() {
  if (!stemAccessToken) return;
  try {
    const response = await apiFetch('/api/jobs'); const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Could not load your private job history.');
    const history = data.jobs || [];
    const library = $('#separation-library');
    if (library) {
      library.replaceChildren();
      if (!history.length) { const empty=document.createElement('span'); empty.textContent='No saved separations yet. Upload your first recording above.'; library.append(empty); }
      history.forEach(job => {
        const item=document.createElement('button'); item.type='button'; item.className='separation-library-item';
        const name=document.createElement('strong'); name.textContent=job.name || 'Untitled recording';
        const meta=document.createElement('small');
      const pending=readPendingUpload();
      meta.textContent=(pending&&pending.id===job.id?'UPLOADED · NOT SEPARATED':String(job.status||'queued').toUpperCase())+' · '+new Date(job.createdAt).toLocaleString();
        item.dataset.jobId=job.id; item.append(name,meta);
        item.addEventListener('click', async () => {
          activeJob=job.id; jobPanel.hidden=false; $('#results-panel').hidden=true;
          $('#job-title').textContent=job.status==='completed'?'Your saved stems are ready':'Saved separation job';
          $('#job-state').textContent=String(job.status||'queued').toUpperCase();
          setProgress(job.progress||0); setMessage(job.message||'Loading your saved job…');
          try {
            const statusResponse=await apiFetch('/api/jobs/'+encodeURIComponent(job.id)); const status=await statusResponse.json();
            if(!statusResponse.ok) throw new Error(status.error||'Could not open this saved job.');
            if(status.status==='completed') { await loadResults(job.id); $('#download-link').hidden=false; $('#download-link').onclick=downloadZip; $('#send-to-engineering').hidden=false; }
            else poll(job.id);
            jobPanel.scrollIntoView({behavior:'smooth',block:'start'});
          } catch(error) { showMessage(error.message); }
        });
        library.append(item);
      });
    }
    if (history.length) accountStatus.textContent = 'Signed in as ' + stemAccount.username + ' · ' + history.length + ' saved separation job(s) in your private library.';
  } catch (error) { accountStatus.textContent = error.message; }
}

async function offerResumeTask() {
  if (!stemAccessToken) return;
  const panel=$('#resume-task');
  if(!panel || panel.dataset.checked==='true') return;
  panel.dataset.checked='true';
  try {
    const [jobsResponse,projectsResponse]=await Promise.all([apiFetch('/api/jobs'),apiFetch('/api/studio/projects')]);
    const jobsData=await jobsResponse.json(), projectsData=await projectsResponse.json();
    if(!jobsResponse.ok)throw new Error(jobsData.error||'Could not check saved separation tasks.');
    if(!projectsResponse.ok)throw new Error(projectsData.error||'Could not check saved studio projects.');
    const jobs=(jobsData.jobs||[]).map(item=>({...item,kind:'job',when:new Date(item.createdAt||0).getTime()}));
    const projects=(projectsData.projects||[]).map(item=>({...item,kind:'project',when:new Date(item.updatedAt||item.createdAt||0).getTime()}));
    const latest=[...jobs,...projects].filter(item=>Number.isFinite(item.when)).sort((a,b)=>b.when-a.when)[0];
    if(!latest)return;
    resumeCandidate=latest;
    $('#resume-task-title').textContent='Would you like to continue where you stopped?';
    $('#resume-task-description').textContent=latest.kind==='project'
      ? 'Your latest studio project is “'+(latest.name||'Untitled project')+'”. We’ll reopen it at its last saved step.'
      : 'Your latest separation task is “'+(latest.name||'Untitled song')+'” · '+String(latest.status||'saved').toUpperCase()+'. We’ll reopen its saved processing progress or completed stems.';
    $('#resume-task-yes').textContent=latest.kind==='project'?'Yes, reopen my last studio project →':'Yes, continue my last separation →';
    panel.hidden=false;
  } catch(error) {
    const status=$('#separation-account-status');
    if(status)status.textContent='Signed in, but saved-work recovery could not be checked: '+error.message;
  }
}
$('#resume-task-yes')?.addEventListener('click',()=>{
  if(!resumeCandidate)return;
  if(resumeCandidate.kind==='project'){location.href='engineering-room.html?resumeProject='+encodeURIComponent(resumeCandidate.id);return;}
  const item=$('#separation-library [data-job-id="'+CSS.escape(resumeCandidate.id)+'"]');
  if(item)item.click();
});
$('#resume-task-no')?.addEventListener('click',()=>{
  const panel=$('#resume-task');if(panel)panel.hidden=true;
  $('#audio-file')?.focus();
  $('.workspace')?.scrollIntoView({behavior:'smooth',block:'start'});
});

function poll(id) {
  if (pollHandle) clearInterval(pollHandle);
  const check = async () => {
    try {
      const response = await apiFetch('/api/jobs/' + encodeURIComponent(id));
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not read job status.');
      setProgress(data.progress || 5);
      setMessage(data.message || data.status);
      $('#job-state').textContent = data.status.toUpperCase();
      $('#job-title').textContent = data.status === 'completed'
        ? 'Your stems are ready'
        : data.status === 'failed' ? 'Processing needs attention' : 'Separating your audio';

      if (data.status === 'completed') {
        clearInterval(pollHandle);
        isUploading = false;
        button.disabled = false;
        button.innerHTML = 'Separate another song <span>→</span>';
        if (sunoImportButton) { sunoImportButton.disabled = false; sunoImportButton.textContent = 'Import another Suno song →'; }
        const link = $('#download-link');
        link.hidden = false;
        link.onclick = downloadZip;
        try { await loadResults(id);  if (window.opener && !window.opener.closed) await sendStemsToEngineering(); }
        catch (error) { setMessage('Your stems completed, but the mixer or Engineering Room handoff could not finish: ' + error.message + ' Use Send stems to Engineering Room to retry.');  }
      } else if (data.status === 'failed') {
        clearInterval(pollHandle);
        isUploading = false;
        button.disabled = false;
        button.innerHTML = 'Try another upload <span>→</span>';
        if (sunoImportButton) { sunoImportButton.disabled = false; sunoImportButton.textContent = 'Import Suno audio →'; }
      }
    } catch (error) {
      clearInterval(pollHandle);
      setMessage(error.message);
      $('#job-state').textContent = 'DISCONNECTED';
      button.disabled = false;
      button.innerHTML = 'Try again <span>→</span>';
      if (sunoImportButton) { sunoImportButton.disabled = false; sunoImportButton.textContent = 'Import Suno audio →'; }
    }
  };
  check();
  pollHandle = setInterval(check, 3000);
}

async function saveFestivalVocalHandoff(files,jobId){
  const record={jobId:String(jobId||''),createdAt:Date.now(),files};
  await new Promise((resolve,reject)=>{
    const request=indexedDB.open('stem-audio-handoff',2);
    request.onupgradeneeded=()=>{if(!request.result.objectStoreNames.contains('uploads'))request.result.createObjectStore('uploads');};
    request.onerror=()=>reject(request.error);
    request.onsuccess=()=>{
      const db=request.result,tx=db.transaction('uploads','readwrite');
      tx.objectStore('uploads').put(record,'pending-vocals');
      tx.oncomplete=()=>{db.close();resolve();};
      tx.onerror=()=>{const error=tx.error;db.close();reject(error);};
    };
  });
}
async function sendStemsToEngineering() {
  const vocalInput=$('#festival-vocal-files'), vocalFiles=Array.from(vocalInput?.files||[]);
  const vocalStatus=$('#festival-vocal-status'), sendButton=$('#send-to-engineering');
  if(vocalFiles.length!==3){if(vocalStatus)vocalStatus.textContent='Select exactly three vocal recordings before continuing.';vocalInput?.focus();return;}
  const supported=/\.(wav|mp3|flac|m4a|ogg|aac|opus)$/i;
  if(vocalFiles.some(file=>!supported.test(file.name))){if(vocalStatus)vocalStatus.textContent='Use WAV, MP3, FLAC, M4A, OGG, AAC or OPUS files.';return;}
  if(vocalFiles.some(file=>file.size>50*1024*1024)){if(vocalStatus)vocalStatus.textContent='Each vocal recording must be 50 MiB or smaller.';return;}
  if(vocalFiles.reduce((sum,file)=>sum+file.size,0)>500*1024*1024){if(vocalStatus)vocalStatus.textContent='The three recordings exceed the 500 MiB total upload limit.';return;}
  let cached=null;
  try{const candidate=JSON.parse(localStorage.getItem('stemPendingSeparationHandoff')||'null');const age=Date.now()-Number(candidate?.createdAt||0);if(candidate?.type==='STEM_SEPARATION_RESULTS'&&candidate.jobId&&age>=0&&age<55*60*1000&&Array.isArray(candidate.files))cached=candidate;}catch(_){}
  const id=activeJob||cached?.jobId;
  if(!id){if(vocalStatus)vocalStatus.textContent='No completed instrumental separation is ready. Return to your completed job; your selected vocals are still on this page.';return;}
  sendButton.disabled=true;sendButton.textContent='Preparing your production…';
  try{
    await saveFestivalVocalHandoff(vocalFiles,id);
    let data;
    if(activeJob){const response=await apiFetch('/api/jobs/'+encodeURIComponent(id)+'/results');data=await response.json();if(!response.ok)throw new Error(data.error||'Could not retrieve the separated stems.');}
    else data={files:cached.files,studioReport:cached.studioReport||null};
    const canonical=new Set(['vocals','drums','bass','guitar','piano','other']);
    const allFiles=(data.files||[]).filter(file=>file&&file.streamUrl&&canonical.has(String(file.stem||'').toLowerCase()));
    const wavFiles=allFiles.filter(file=>/\.wav$/i.test(String(file.fileName||'')));
    const files=wavFiles.length?wavFiles:allFiles.filter(file=>/\.mp3$/i.test(String(file.fileName||'')));
    const present=new Set(files.map(file=>String(file.stem||'').toLowerCase()));
    const missing=[...canonical].filter(stem=>!present.has(stem));
    if(missing.length)throw new Error('The completed job is missing original instrumental stem(s): '+missing.join(', ')+'. Your vocals are safely held for retry.');
    const handoff={type:'STEM_SEPARATION_RESULTS',jobId:id,apiBase,files,studioReport:data.studioReport||null,createdAt:Date.now()};
    localStorage.setItem('stemPendingSeparationHandoff',JSON.stringify(handoff));
    sendButton.textContent='Opening Engineering Room…';
    $('#job-message').textContent='Your six original instrumental stems and three vocal recordings are ready. Opening one nine-track Engineering Room session now.';
    window.location.assign('engineering-room.html?continue=1');
  }catch(error){sendButton.disabled=false;sendButton.textContent='Continue to Engineering Room →';showMessage(error.message);}
}
$('#send-to-engineering')?.addEventListener('click', sendStemsToEngineering);

function saveDownloadedBlob(blob, fileName) {
  if (!blob || !blob.size) throw new Error('The server returned an empty download.');
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

function downloadFileName(item, outputFormat) {
  const type = String(item.contentType || '').toLowerCase();
  const ext = type === 'audio/mpeg' ? 'mp3' : type === 'audio/wav' ? 'wav'
    : (String(item.fileName || '').match(/\.([a-z0-9]+)$/i)?.[1] || outputFormat || 'wav').toLowerCase();
  const raw = String(item.fileName || '').replace(/^.*[\\/]/, '');
  const stemName = raw.replace(/\.[^.]+$/, '') || [item.track, item.stem].filter(Boolean).join('_') || 'stem';
  return stemName.replace(/[^a-z0-9._-]+/gi, '_') + '.' + ext;
}

async function downloadJobStem(index, item, outputFormat) {
  if (!activeJob) throw new Error('No completed separation job is selected.');
  const response = await apiFetch('/api/jobs/' + encodeURIComponent(activeJob) + '/stems/' + index + '?download=1');
  if (!response.ok) {
    let message = 'Could not download this stem.';
    try { const data = await response.json(); message = data.error || message; } catch (_) {}
    throw new Error(message);
  }
  const contentType = String(response.headers.get('content-type') || '').toLowerCase();
  if (!contentType.startsWith('audio/')) throw new Error('The stem download endpoint did not return an audio file.');
  const disposition = response.headers.get('content-disposition') || '';
  const match = disposition.match(/filename="?([^";]+)"?/i);
  saveDownloadedBlob(await response.blob(), match?.[1] || downloadFileName(item, outputFormat));
}

async function ensureZipLibrary() {
  if (window.JSZip) return window.JSZip;
  // jsDelivr is the primary script source in separation.html. Retry through
  // cdnjs if that CDN was blocked or failed to load on the user's network.
  await new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js';
    script.crossOrigin = 'anonymous';
    script.onload = resolve;
    script.onerror = () => reject(new Error('ZIP packaging library could not be loaded. Check your connection and retry.'));
    document.head.appendChild(script);
  });
  if (!window.JSZip) throw new Error('ZIP packaging library loaded without its JSZip API.');
  return window.JSZip;
}

async function downloadZip(event) {
  event.preventDefault();
  try {
    if (!activeJob) throw new Error('No completed separation job is selected.');
    setMessage('Preparing your complete stem pack…');
    // Check the job manifest first. When the worker skipped the single-object
    // ZIP because it exceeded the storage limit, downloadUrl is null and we can
    // go straight to browser packaging instead of waiting on a failing archive
    // request (which may time out at the edge gateway).
    const jobPath = '/api/jobs/' + encodeURIComponent(activeJob);
    const statusResponse = await apiFetch(jobPath);
    const job = await statusResponse.json();
    if (!statusResponse.ok) throw new Error(job.error || 'Could not inspect the completed STEM job.');
    if (job.status !== 'completed') throw new Error('The stem pack is not ready yet.');

    if (job.downloadUrl) {
      const response = await apiFetch(jobPath + '/download');
      if (response.ok) {
        const contentType = String(response.headers.get('content-type') || '').toLowerCase();
        if (!contentType.includes('application/zip')) throw new Error('The complete stem pack endpoint did not return a ZIP archive.');
        const disposition = response.headers.get('content-disposition') || '';
        const match = disposition.match(/filename="?([^";]+)"?/i);
        const blob = await response.blob();
        if (blob.size < 4) throw new Error('The downloaded stem pack is empty or incomplete.');
        const signature = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
        if (signature[0] !== 0x50 || signature[1] !== 0x4b) throw new Error('The downloaded file is not a valid ZIP archive.');
        saveDownloadedBlob(blob, match?.[1] || 'STEM-results.zip');
        setMessage('Complete stem pack downloaded.');
        return;
      }
      // A transient edge/storage failure must not block the per-stem fallback.
      if (response.status !== 404 && response.status < 500) {
        let message = 'Could not download your complete stem pack.';
        try { const detail = await response.json(); message = detail.error || message; } catch (_) {}
        throw new Error(message);
      }
    }

    // Large packs are assembled in the browser from authenticated individual
    // results. This avoids the storage provider's single-object size limit.
    const resultsResponse = await apiFetch(jobPath + '/results');
    const data = await resultsResponse.json();
    if (!resultsResponse.ok) throw new Error(data.error || 'Could not load the completed stems.');
    if (!(data.files || []).length) throw new Error('No separated stems are available to package.');
    const JSZipClass = await ensureZipLibrary();
    const zip = new JSZipClass();
    const files = data.files || [];
    // Fetch a few audio files at a time. A sequential loop can take longer
    // than browser download timeouts for a full ten-stem session.
    const batchSize = 3;
    for (let offset = 0; offset < files.length; offset += batchSize) {
      const batch = files.slice(offset, offset + batchSize);
      const downloaded = await Promise.all(batch.map(async (file, batchIndex) => {
        const index = offset + batchIndex;
        setMessage('Downloading ' + (file.fileName || file.stem || ('stem ' + (index + 1))) +
          ' · ' + (index + 1) + '/' + files.length);
        let audio = await apiFetch(jobPath + '/stems/' + index);
        // A signed private URL is returned with this same authenticated manifest.
        if (!audio.ok && file.streamUrl) audio = await fetch(file.streamUrl, { cache: 'no-store' });
        if (!audio.ok) {
          let message = 'Could not retrieve ' + (file.fileName || file.stem) + ' for the ZIP.';
          try { const detail = await audio.json(); message = detail.error || message; } catch (_) {}
          throw new Error(message);
        }
        const contentType = String(audio.headers.get('content-type') || '').toLowerCase();
        if (!contentType.startsWith('audio/')) throw new Error('A stem download returned a non-audio response.');
        const bytes = await audio.blob();
        if (bytes.size <= 44) throw new Error('A stem download was empty: ' + (file.fileName || file.stem));
        return { file, bytes };
      }));
      for (const item of downloaded) {
        zip.file(downloadFileName(item.file, data.outputFormat), item.bytes);
      }
    }
    setMessage('Building your ZIP archive…');
    const archive = await zip.generateAsync(
      { type: 'blob', compression: 'STORE' },
      metadata => setMessage('Building your ZIP archive… ' + Math.round(metadata.percent) + '%')
    );
    const signature = new Uint8Array(await archive.slice(0, 4).arrayBuffer());
    if (archive.size < 4 || signature[0] !== 0x50 || signature[1] !== 0x4b) {
      throw new Error('The generated stem pack is not a valid ZIP archive.');
    }
    saveDownloadedBlob(archive, 'STEM-results.zip');
    setMessage('Complete stem pack downloaded.');
  } catch (error) {
    setMessage('ZIP download failed: ' + error.message);
  }
}

function displayStemName(value) {
  const key=String(value||'stem').toLowerCase();
  const labels={
    vocals:'Original Combined Vocals',
    drums:'Drums',
    bass:'Bass',
    guitar:'Guitar',
    piano:'Piano',
    other:'Other Instruments',
    vocals_dry:'Dry Vocal Layer',
    vocals_reverb:'Vocal Reverb Residual',
    lead_vocals:'Lead Vocals',
    backing_vocals:'Backing Vocals'
  };
  return labels[key] || key.replaceAll('_',' ').replace(/\b\w/g,letter=>letter.toUpperCase());
}

function formatClock(seconds) {
  if (!Number.isFinite(seconds)) return '--:--';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60).toString().padStart(2, '0');
  return mins + ':' + secs;
}

function ensureAudioGraph(channel) {
  if (!window.AudioContext && !window.webkitAudioContext) return;
  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!mixerAudioContext) mixerAudioContext = new AudioContextClass();
    if (!channel.sourceNode) {
      channel.sourceNode = mixerAudioContext.createMediaElementSource(channel.audio);
      channel.gainNode = mixerAudioContext.createGain();
      channel.panNode = mixerAudioContext.createStereoPanner();
      channel.sourceNode.connect(channel.gainNode);
      channel.gainNode.connect(channel.panNode);
      channel.panNode.connect(mixerAudioContext.destination);
      channel.audio.volume = 1;
    }
    if (mixerAudioContext.state === 'suspended') mixerAudioContext.resume();
    applySessionMix(channel.session);
  } catch (error) {
    channel.graphUnavailable = true;
    console.warn('STEM browser mixer is using basic playback controls:', error);
  }
}

function applySessionMix(session) {
  const hasSolo = session.channels.some(channel => channel.solo);
  for (const channel of session.channels) {
    const audible = !channel.muted && (!hasSolo || channel.solo);
    const gain = audible ? channel.level : 0;
    if (channel.gainNode) channel.gainNode.gain.value = gain;
    else channel.audio.volume = Math.max(0, Math.min(1, gain));
    if (channel.panNode) channel.panNode.pan.value = channel.pan;
  }
}

function updateSessionClock(session) {
  const primary = session.channels.find(channel => Number.isFinite(channel.audio.duration)) || session.channels[0];
  if (!primary) return;
  const duration = Number.isFinite(primary.audio.duration) ? primary.audio.duration : 0;
  const current = primary.audio.currentTime || 0;
  session.clock.textContent = formatClock(current) + ' / ' + formatClock(duration);
  if (duration > 0) session.seek.value = String(Math.round(current / duration * 1000));
  for (const channel of session.channels) {
    if (channel !== primary && !channel.audio.paused && Number.isFinite(channel.audio.currentTime)) {
      const drift = channel.audio.currentTime - current;
      if (Math.abs(drift) > 0.22) {
        try { channel.audio.currentTime = current; } catch (_) {}
      }
    }
  }
}

function pauseSession(session) {
  for (const channel of session.channels) {
    channel.audio.pause();
    if (channel.playButton) channel.playButton.textContent = '▶';
  }
  session.playButton.textContent = '▶ Play all';
}

function seekSession(session, seconds) {
  for (const channel of session.channels) {
    if (Number.isFinite(channel.audio.duration) && channel.audio.duration > 0) {
      try { channel.audio.currentTime = Math.min(seconds, channel.audio.duration); } catch (_) {}
    }
  }
  updateSessionClock(session);
}

async function playSession(session) {
  if (!session.channels.length) return;
  if (mixerAudioContext && mixerAudioContext.state === 'suspended') {
    try { await mixerAudioContext.resume(); } catch (_) {}
  }
  const primary = session.channels[0].audio;
  const position = Number.isFinite(primary.currentTime) ? primary.currentTime : 0;
  for (const channel of session.channels) {
    if (Number.isFinite(channel.audio.duration) && channel.audio.duration > 0) {
      try { channel.audio.currentTime = Math.min(position, channel.audio.duration); } catch (_) {}
    }
    ensureAudioGraph(channel);
  }
  const results = await Promise.allSettled(session.channels.map(channel => channel.audio.play()));
  const failed = results.filter(result => result.status === 'rejected');
  if (failed.length) {
    session.message.textContent = 'One or more stems could not start. Check the connection and press Play all to retry.';
  } else {
    session.message.textContent = 'All stems playing in sync. Use channel controls to shape the monitor mix.';
  }
  session.playButton.textContent = 'Ⅱ Pause all';
}

function renderStudioQc(data){
  const panel=$('#studio-qc-report');
  const report=data.studioReport;
  const assets=Array.isArray(data.studioAssets)?data.studioAssets:[];
  if(!report&&!assets.length){
    panel.hidden=true;
    window.STEMStudio?.setEngineeringGate?.(null,0);
    return;
  }
  panel.hidden=false;panel.replaceChildren();
  const heading=document.createElement('h3');heading.textContent='Studio engineering review';panel.append(heading);
  const gate=document.createElement('p');gate.className='studio-report-note';
  const status=report?.quality_gate?.status||'HOLD_FOR_ENGINEER_REVIEW';
  gate.textContent='Final gate: '+status.replaceAll('_',' ')+' · Every listed rework item and mandatory engineering check must be reviewed before final export.';
  panel.append(gate);
  const stemQc=report?.stem_qc;
  if(stemQc){
    const sub=document.createElement('h4');sub.textContent='Separated-stem signal check';panel.append(sub);
    const summary=document.createElement('p');summary.className='studio-report-note';
    summary.textContent=String(stemQc.stem_count||0)+' stems checked · '+String(stemQc.pass_count||0)+' passed · '+String(stemQc.review_count||0)+' need review. Possible silent/dropout regions are flagged for listening; no audio has been invented or silently filled.';
    panel.append(summary);
  }
  if(assets.length){
    const sub=document.createElement('h4');sub.textContent='Vocal composites';panel.append(sub);
    const list=document.createElement('div');list.className='studio-server-assets';
    assets.forEach(asset=>{
      const link=document.createElement('a');link.href=downloadAssetUrl(asset.streamUrl || asset.downloadUrl);
      link.textContent=String(asset.fileName||'Vocal composite').split('/').pop()+' · Download WAV';
      link.className='secondary result-download';list.append(link);
    });
    panel.append(list);
  }
  const queue=Array.isArray(report?.rework_queue)?report.rework_queue:[];
  const addChecklist=(title,items,formatItem)=>{
    const sub=document.createElement('h4');sub.textContent=title+' · '+items.length+' check(s)';panel.append(sub);
    const ul=document.createElement('ul');ul.className='studio-server-issues';
    if(!items.length){const li=document.createElement('li');li.textContent='No automatic flags in this section.';ul.append(li);}
    items.forEach(issue=>{
      const li=document.createElement('li');
      const label=document.createElement('label');label.className='studio-server-check';
      const checkbox=document.createElement('input');checkbox.type='checkbox';checkbox.dataset.engineeringCheck='true';checkbox.setAttribute('aria-label','Confirm reviewed or completed: '+formatItem(issue));
      const strong=document.createElement('strong');strong.textContent='['+String(issue.severity||'required').toUpperCase()+'] ';
      const description=document.createElement('span');description.textContent=formatItem(issue);
      const confirmation=document.createElement('small');confirmation.className='studio-check-confirmation';confirmation.textContent='Reviewed / corrected';
      label.append(checkbox,strong,description,confirmation);
      checkbox.addEventListener('change',refreshGate);
      li.append(label);ul.append(li);
    });
    panel.append(ul);
  };
  function refreshGate(){
    const reviewed=panel.querySelectorAll('input[data-engineering-check]:checked').length;
    window.STEMStudio?.setEngineeringGate?.(report,reviewed);
  }
  addChecklist('Engineering rework queue',queue,issue=>(issue.file||'Session')+': '+(issue.issue||'Review required')+' — '+(issue.action||'Inspect manually'));
  const checks=Array.isArray(report?.quality_gate?.blocking_checks)?report.quality_gate.blocking_checks:[];
  addChecklist('Required before final approval',checks,check=>String(check));
  refreshGate();
}

async function loadResults(id) {
  const response = await apiFetch('/api/jobs/' + encodeURIComponent(id) + '/results');
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Could not load result previews.');
  renderStudioQc(data);

  const grid = $('#results-grid');
  const sessionsRoot = $('#mixer-sessions');
  const mixer = $('#studio-mixer');
  grid.replaceChildren();
  sessionsRoot.replaceChildren();
  activeSessions = [];

  const grouped = new Map();
  const resultFiles = data.files || [];
  const wavFiles = resultFiles.filter(item => /\.wav$/i.test(String(item.fileName || '')));
  const playbackFiles = wavFiles.length ? wavFiles : resultFiles;
  for (const item of playbackFiles) {
    const trackName = String(item.track || 'Main recording');
    if (!grouped.has(trackName)) grouped.set(trackName, []);
    grouped.get(trackName).push(item);
  }

  let sessionNumber = 0;
  for (const [trackName, files] of grouped) {
    sessionNumber += 1;
    const session = {
      name: trackName,
      channels: [],
      loop: false,
      playButton: null,
      seek: null,
      clock: null,
      message: null,
      root: null
    };
    const section = document.createElement('section');
    section.className = 'mixer-session';
    const heading = document.createElement('div');
    heading.className = 'mixer-session-heading';
    const title = document.createElement('h4');
    title.textContent = trackName;
    const count = document.createElement('span');
    count.textContent = files.length + ' stem channels';
    heading.append(title, count);

    const transport = document.createElement('div');
    transport.className = 'mixer-transport';
    const playAll = document.createElement('button');
    playAll.type = 'button';
    playAll.className = 'mixer-transport-button is-primary';
    playAll.textContent = '▶ Play all';
    playAll.addEventListener('click', () => {
      if (session.channels.some(channel => !channel.audio.paused)) pauseSession(session);
      else playSession(session);
    });
    const stop = document.createElement('button');
    stop.type = 'button';
    stop.className = 'mixer-transport-button';
    stop.textContent = '■ Stop';
    stop.addEventListener('click', () => {
      pauseSession(session);
      seekSession(session, 0);
    });
    const seek = document.createElement('input');
    seek.type = 'range';
    seek.className = 'mixer-master-seek';
    seek.min = '0';
    seek.max = '1000';
    seek.value = '0';
    seek.step = '1';
    seek.setAttribute('aria-label', 'Seek all stems in ' + trackName);
    seek.addEventListener('input', () => {
      const primary = session.channels[0] && session.channels[0].audio;
      if (primary && Number.isFinite(primary.duration)) {
        seekSession(session, Number(seek.value) / 1000 * primary.duration);
      }
    });
    const clock = document.createElement('span');
    clock.className = 'mixer-clock';
    clock.textContent = '0:00 / --:--';
    const loopLabel = document.createElement('label');
    loopLabel.className = 'mixer-loop';
    const loop = document.createElement('input');
    loop.type = 'checkbox';
    loop.addEventListener('change', () => { session.loop = loop.checked; });
    loopLabel.append(loop, document.createTextNode('Loop'));
    transport.append(playAll, stop, seek, clock, loopLabel);
    session.playButton = playAll;
    session.seek = seek;
    session.clock = clock;

    const message = document.createElement('p');
    message.className = 'mixer-session-message';
    message.textContent = 'Preparing aligned channels…';
    session.message = message;
    const channelList = document.createElement('div');
    channelList.className = 'mixer-channel-list';

    for (const item of files) {
      const channel = {
        item,
        session,
        audio: document.createElement('audio'),
        level: 0.85,
        pan: 0,
        muted: false,
        solo: false,
        sourceNode: null,
        gainNode: null,
        panNode: null,
        playButton: null,
        graphUnavailable: false
      };
      channel.audio.preload = 'metadata';
      channel.audio.controls = true;
      channel.audio.className = 'mixer-native-audio';
      channel.audio.crossOrigin = 'anonymous';
      channel.audio.src = String(item.streamUrl).startsWith('http') ? item.streamUrl : assetUrl(item.streamUrl);
      channel.audio.setAttribute('aria-label', displayStemName(item.stem) + ' track for ' + trackName);
      channel.audio.addEventListener('loadedmetadata', () => {
        updateSessionClock(session);
        const durations = session.channels.map(entry => entry.audio.duration).filter(Number.isFinite);
        if (durations.length > 1 && Math.max(...durations) - Math.min(...durations) > 0.25) {
          message.textContent = 'Duration mismatch detected. These channels may not align perfectly; review before export.';
          message.classList.add('has-warning');
        } else if (durations.length === session.channels.length) {
          message.textContent = 'Channel durations match. Ready for synchronised playback.';
        }
      });
      channel.audio.addEventListener('timeupdate', () => {
        if (session.channels[0] === channel) updateSessionClock(session);
      });
      channel.audio.addEventListener('ended', () => {
        if (session.channels[0] === channel && session.loop) {
          seekSession(session, 0);
          playSession(session);
        } else if (session.channels.every(entry => entry.audio.paused || entry.audio.ended)) {
          pauseSession(session);
        }
      });
      channel.audio.addEventListener('canplay', () => {
        message.textContent = displayStemName(item.stem) + ' is ready. Use its own audio player to audition this stem, or Play all to hear the aligned mix.';
        message.classList.remove('has-warning');
      });
      channel.audio.addEventListener('error', () => {
        const mediaError = channel.audio.error;
        const reason = mediaError ? ({1:'loading was aborted',2:'a network error occurred',3:'the audio format could not be decoded',4:'the audio format or stream is unsupported'}[mediaError.code] || 'an unknown media error occurred') : 'the stream could not be loaded';
        message.textContent = 'Could not play ' + item.stem + ': ' + reason + '. Check your connection and retry the track.';
        message.classList.add('has-warning');
      });

      const strip = document.createElement('article');
      strip.className = 'mixer-channel';
      const channelTop = document.createElement('div');
      channelTop.className = 'mixer-channel-top';
      const channelName = document.createElement('strong');
      channelName.textContent = displayStemName(item.stem || 'Stem');
      const fileInfo = document.createElement('span');
      fileInfo.textContent = (Number(item.sizeBytes || 0) / 1048576).toFixed(1) + ' MB';
      channelTop.append(channelName, fileInfo);

      const actions = document.createElement('div');
      actions.className = 'mixer-channel-actions';
      const preview = document.createElement('button');
      preview.type = 'button';
      preview.className = 'mixer-mini-button';
      preview.textContent = '▶';
      preview.setAttribute('aria-label', 'Preview ' + displayStemName(item.stem));
      preview.addEventListener('click', async () => {
        activeSessions.forEach(otherSession => otherSession.channels.forEach(other => {
          if (other !== channel) {
            other.audio.pause();
            if (other.playButton) other.playButton.textContent = '▶';
          }
        }));
        ensureAudioGraph(channel);
        try {
          await channel.audio.play();
          preview.textContent = 'Ⅱ';
        } catch (_) {
          message.textContent = 'Could not play ' + item.stem + '. Check the connection and try again.';
          message.classList.add('has-warning');
        }
      });
      channel.playButton = preview;
      channel.audio.addEventListener('play', () => { ensureAudioGraph(channel); preview.textContent = 'Ⅱ'; });
      channel.audio.addEventListener('pause', () => { if (!channel.audio.ended) preview.textContent = '▶'; });

      const mute = document.createElement('button');
      mute.type = 'button';
      mute.className = 'mixer-toggle';
      mute.textContent = 'M';
      mute.setAttribute('aria-label', 'Mute ' + displayStemName(item.stem));
      mute.setAttribute('aria-pressed', 'false');
      mute.addEventListener('click', () => {
        channel.muted = !channel.muted;
        mute.classList.toggle('is-active', channel.muted);
        mute.setAttribute('aria-pressed', String(channel.muted));
        applySessionMix(session);
      });
      const solo = document.createElement('button');
      solo.type = 'button';
      solo.className = 'mixer-toggle';
      solo.textContent = 'S';
      solo.setAttribute('aria-label', 'Solo ' + displayStemName(item.stem));
      solo.setAttribute('aria-pressed', 'false');
      solo.addEventListener('click', () => {
        channel.solo = !channel.solo;
        solo.classList.toggle('is-active', channel.solo);
        solo.setAttribute('aria-pressed', String(channel.solo));
        applySessionMix(session);
      });
      actions.append(preview, mute, solo);

      const levelLabel = document.createElement('label');
      levelLabel.className = 'mixer-control';
      const levelText = document.createElement('span');
      levelText.textContent = 'LEVEL';
      const level = document.createElement('input');
      level.type = 'range';
      level.min = '0';
      level.max = '1';
      level.step = '0.01';
      level.value = String(channel.level);
      level.setAttribute('aria-label', displayStemName(item.stem) + ' channel level');
      level.addEventListener('input', () => {
        channel.level = Number(level.value);
        applySessionMix(session);
      });
      levelLabel.append(levelText, level);

      const panLabel = document.createElement('label');
      panLabel.className = 'mixer-control';
      const panText = document.createElement('span');
      panText.textContent = 'PAN';
      const pan = document.createElement('input');
      pan.type = 'range';
      pan.min = '-1';
      pan.max = '1';
      pan.step = '0.01';
      pan.value = '0';
      pan.setAttribute('aria-label', displayStemName(item.stem) + ' stereo pan');
      pan.addEventListener('input', () => {
        channel.pan = Number(pan.value);
        ensureAudioGraph(channel);
        applySessionMix(session);
      });
      panLabel.append(panText, pan);
      const footer = document.createElement('div');
      footer.className = 'mixer-channel-footer';
      const download = document.createElement('a');
      const fileIndex = (data.files || []).indexOf(item);
      download.href = '#';
      download.addEventListener('click', event => {
        event.preventDefault();
        downloadJobStem(fileIndex, item, data.outputFormat).catch(error => setMessage(error.message));
      });
      download.textContent = 'Download stem ↓';
      footer.append(download);
      strip.append(channelTop, actions, channel.audio, levelLabel, panLabel, footer);
      channelList.appendChild(strip);
      session.channels.push(channel);
    }

    session.root = section;
    section.append(heading, transport, message, channelList);
    sessionsRoot.appendChild(section);
    activeSessions.push(session);
  }

  for (const item of data.files || []) {
    const card = document.createElement('article');
    card.className = 'result-card export-card';
    const title = document.createElement('h3');
    title.textContent = displayStemName(item.stem || 'Audio stem');
    const meta = document.createElement('p');
    const fileFormat = String(item.fileName || '').split('.').pop().toUpperCase() || String(data.outputFormat || 'AUDIO').toUpperCase();
    meta.textContent = [item.track, (Number(item.sizeBytes || 0) / 1048576).toFixed(1) + ' MB', fileFormat].filter(Boolean).join(' · ');
    const download = document.createElement('a');
    download.className = 'secondary result-download';
    const fileIndex = (data.files || []).indexOf(item);
    download.href = '#';
    download.addEventListener('click', event => {
      event.preventDefault();
      downloadJobStem(fileIndex, item, data.outputFormat).catch(error => setMessage(error.message));
    });
    download.textContent = 'Download ' + fileFormat;
    card.append(title, meta, download);
    grid.appendChild(card);
  }

  if (window.STEMStudio && typeof window.STEMStudio.addStemTracks === 'function') {
    window.STEMStudio.addStemTracks(data.files || [], '');
    const studioTracks=(data.studioAssets||[]).filter(item=>item.streamUrl||item.downloadUrl).map(item=>({
      ...item,
      stem:'vocals',
      generated:true,
      track:String(item.fileName||'Vocal composite').toLowerCase().includes('chorus')?'Chorus composite':'Choir composite',
      streamUrl:item.streamUrl||item.downloadUrl
    }));
    if(studioTracks.length)window.STEMStudio.addStemTracks(studioTracks,studioTracks[0].streamUrl.startsWith('http')?'':apiBase);
  }
  mixer.hidden = !activeSessions.some(session => session.channels.length);
  $('#results-panel').hidden = false;
  const vocalInput=$('#festival-vocal-files');
  if(vocalInput){
    vocalInput.dataset.stemsReady='true';
    document.dispatchEvent(new Event('stem:instrumentals-ready'));
    const vocalFiles=Array.from(vocalInput.files||[]);
    const vocalPanel=$('#festival-vocal-results'),vocalList=$('#festival-vocal-results-list');
    if(vocalPanel&&vocalList){
      vocalList.replaceChildren();
      vocalFiles.forEach((file,index)=>{const item=document.createElement('li');item.textContent=(index===0?'Lead Vocal':index===1?'Backup Vocal 1':'Backup Vocal 2')+' · '+file.name+' · '+(file.size/1048576).toFixed(1)+' MB';vocalList.append(item);});
      vocalPanel.hidden=vocalFiles.length!==3;
    }
  }
  if (!mixer.hidden) {
    const label = activeSessions.length === 1 ? '1 session loaded' : activeSessions.length + ' sessions loaded';
    $('#job-message').textContent += ' ' + label + ' in the producer mixer.';
  }
}

window.STEMJobs = {
  async listCompleted() {
    let history = [];
    try { history = JSON.parse(localStorage.getItem('stemJobHistory') || '[]'); } catch (_) {}
    const completed = [];
    for (const item of history.slice(0, 30)) {
      try {
        const response = await apiFetch('/api/jobs/' + encodeURIComponent(item.id));
        if (!response.ok) continue;
        const job = await response.json();
        if (job.status === 'completed') completed.push({ id: item.id, name: item.name || job.name || 'Finished song', createdAt: job.createdAt || item.createdAt });
      } catch (_) {}
    }
    return completed;
  },
  async load(id) {
    const response = await apiFetch('/api/jobs/' + encodeURIComponent(id) + '/results');
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Could not load the finished song stems.');
    return data;
  }
};

function setProgress(value) {
  $('#progress-bar').style.width = Math.max(2, Math.min(100, value)) + '%';
}

function setMessage(value) {
  $('#job-message').textContent = value;
}

function showMessage(value) {
  serverStatus.textContent = value;
}

checkService();
setInterval(checkService, 30000);
try {
  const requestedJob = new URLSearchParams(window.location.search).get('job');
  const pendingUpload = readPendingUpload();
  // Private job history is restored only after the user has an authenticated session.
  // A deferred upload takes priority over the previous job and must never be auto-queued.
  const savedJob = stemAccessToken && !pendingUpload
    ? (requestedJob && /^[0-9a-f-]{36}$/i.test(requestedJob)
        ? requestedJob
        : localStorage.getItem('stemActiveJob'))
    : null;
  if (savedJob && /^[0-9a-f-]{36}$/i.test(savedJob)) {
    rememberCompletedJob(savedJob, requestedJob ? 'QC reworked recording' : 'Previous STEM job');
    if (requestedJob) localStorage.setItem('stemActiveJob', requestedJob);
    activeJob = savedJob;
    jobPanel.hidden = false;
    $('#job-title').textContent = 'Restoring your STEM session';
    $('#job-state').textContent = 'RECONNECTING';
    setMessage('Reconnecting to your saved processing job…');
    poll(savedJob);
  }
} catch (_) {}
