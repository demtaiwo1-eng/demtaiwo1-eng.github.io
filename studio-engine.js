(function () {
  'use strict';
  const $ = (s, root=document) => root.querySelector(s);
  function setStudioAccountPanel(open){
    const panel=$('.studio-account-panel');
    const toggle=$('.studio-account-toggle');
    if(panel)panel.hidden=!open;
    if(toggle)toggle.setAttribute('aria-expanded',String(!!open));
  }
  const tracks = [];
  const importedSeparationJobs = new Set();
  let ctx = null, master = null, masterLimiter = null, masterReverb = null, masterEqNodes = null, masterGlue = null, analyser = null, raf = 0, sessionName = 'Untitled session', sessionLoop = false, lastQcPassed = false, reviewRendered = false, engineeringGateRequired = false, engineeringGateTotal = 0, engineeringGateReviewed = 0, currentSessionId = null, timelineZoom = 24, timelinePlayhead = 0, timelineDrag = null, previewTrackId = null, playbackMode = 'stopped', playbackStartCtxTime = 0, playbackStartTimeline = 0, selectedTimelineTrackId = null, timelineSnap = true;
  const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
  const fmt = n => { const m=Math.floor(n/60), s=Math.floor(n%60); return m+':'+String(s).padStart(2,'0'); };
  function audioContext(){ const C=window.AudioContext||window.webkitAudioContext; if(!C) throw new Error('Web Audio is not supported in this browser.'); return ctx || (ctx=new C()); }
  let studioToken = null;
  let autosaveTimer=null, autosaveBusy=false, autosavePending=false, restoringProject=false, pendingHandoffJobId=null, pendingHandoffCreatedAt=null;
  const restoredVocalHandoffJobs=new Set();
  let vocalRecorder=null, vocalRecordStream=null, vocalRecordChunks=[], vocalRecordStartedAt=0, vocalRecordClock=null;
  let workflowStep='instruments',completedStages={instruments:false,vocals:false,mix:false};
  let pendingEngineerZipFile=null, seniorEngineerReport=null;
  let completedProductionHandoff=false;
  let savedMixSourceIds=[];
  let undoStack=[],redoStack=[],loopRegion={start:0,end:8,enabled:false},timelineBpm=120;
  let backingLevel=1,backingMuted=false,backingSolo=false,duckEnabled=true,duckAmount=4,duckThreshold=-32,duckAttack=25,duckRelease=260,liveDuckGain=1;
  const studioApi = (path, options={}) => fetch(apiBaseForStudio()+path,{...options,headers:{apikey:window.STEM_SUPABASE_KEY,...(options.headers||{}),...(studioToken?{Authorization:'Bearer '+studioToken}:{})}});
  function makeId(){return crypto.randomUUID?crypto.randomUUID():String(Date.now())+'-'+Math.random().toString(16).slice(2);}
  function buildShell(){
    const host=document.createElement('section'); host.className='pro-studio'; host.id='pro-studio';
    host.innerHTML=`
      <div class="pro-studio-head"><div><div class="eyebrow">STEM STUDIO</div><h2>Your production</h2><p>We’ll guide you through it. You can’t easily lose your work.</p></div><span class="pro-studio-tag">PRIVATE SESSION</span></div>
      <div class="studio-workflow-progress" aria-label="Your four simple steps"><div class="studio-workflow-step is-current" data-workflow-step="instruments" role="button" tabindex="0" aria-label="Step 1: Add your music"><span>1</span><strong>Add music</strong><small>Choose your audio</small></div><div class="studio-workflow-connector"></div><div class="studio-workflow-step" data-workflow-step="vocals" role="button" tabindex="0" aria-label="Step 2: Add vocals"><span>2</span><strong>Add vocals</strong><small>Record or upload</small></div><div class="studio-workflow-connector"></div><div class="studio-workflow-step" data-workflow-step="mix" role="button" tabindex="0" aria-label="Step 3: Balance your sound"><span>3</span><strong>Balance sound</strong><small>Set track levels</small></div><div class="studio-workflow-connector"></div><div class="studio-workflow-step" data-workflow-step="master" role="button" tabindex="0" aria-label="Step 4: Finish your song"><span>4</span><strong>Finish song</strong><small>Save and download</small></div></div><div class="studio-guide" id="studio-guide" role="status" aria-live="polite"><span class="studio-guide-step" id="studio-guide-step">STEP 1 OF 4</span><strong id="studio-guide-title">Start by adding your music</strong><p id="studio-guide-copy">Choose the audio files you want to work on. You can add more later.</p><span class="studio-guide-tip" id="studio-guide-tip">You do not need to change any advanced settings.</span></div>
      <nav class="studio-console-nav" aria-label="Engineering stages" hidden></nav>
      <details class="studio-timeline-fold"><summary>Timeline &amp; clip editing</summary><section class="studio-timeline" aria-label="Multitrack arrangement timeline">
        <div class="studio-timeline-head"><div><span class="studio-console-kicker">ARRANGEMENT · MULTITRACK TIMELINE</span><h3>Arrange your sounds</h3><p>Drag any audio clip left or right to place it wherever it belongs. All tracks stay independent.</p></div><div class="studio-timeline-zoom"><button type="button" id="studio-timeline-zoom-out" aria-label="Zoom out">−</button><span id="studio-timeline-zoom-label">1×</span><button type="button" id="studio-timeline-zoom-in" aria-label="Zoom in">＋</button><button type="button" id="studio-timeline-home">Fit session</button></div></div>
        <div class="studio-timeline-editbar" role="toolbar" aria-label="Clip editing tools"><span id="studio-timeline-selection">Select a clip to edit</span><button type="button" id="studio-trim-left">Trim start to playhead</button><button type="button" id="studio-trim-right">Trim end to playhead</button><button type="button" id="studio-trim-reset">Reset crop</button><button type="button" id="studio-clip-nudge-left" aria-label="Move selected clip left">−0.1s</button><button type="button" id="studio-clip-nudge-right" aria-label="Move selected clip right">＋0.1s</button><button type="button" id="studio-clip-split">Split at playhead</button><button type="button" id="studio-clip-duplicate">Duplicate clip</button><button type="button" id="studio-clip-delete">Delete clip</button><label class="studio-fade-control">Fade in <input type="range" id="studio-fade-in" min="0" max="5" step=".05" value="0"><output id="studio-fade-in-out">0.00s</output></label><label class="studio-fade-control">Fade out <input type="range" id="studio-fade-out" min="0" max="5" step=".05" value="0"><output id="studio-fade-out-out">0.00s</output></label><label><input type="checkbox" id="studio-timeline-snap" checked> Snap grid</label><label>BPM <input id="studio-grid-bpm" type="number" min="40" max="240" value="120"></label><button type="button" id="studio-undo" disabled>Undo</button><button type="button" id="studio-redo" disabled>Redo</button><label>Loop A <input id="studio-loop-a" type="number" min="0" step="0.01" value="0"></label><label>Loop B <input id="studio-loop-b" type="number" min="0" step="0.01" value="8"></label><button type="button" id="studio-loop-set-a">Set A at playhead</button><button type="button" id="studio-loop-set-b">Set B at playhead</button><label><input type="checkbox" id="studio-loop-enabled"> Loop A–B</label><button type="button" id="studio-crossfade">Crossfade with next clip</button></div><div class="studio-timeline-scroll" id="studio-timeline-scroll"><div class="studio-timeline-grid" id="studio-timeline-grid"><div class="studio-timeline-ruler"><span>TRACK</span><div class="studio-timeline-ruler-track" id="studio-timeline-ruler"></div></div><div id="studio-timeline-lanes"><div class="studio-timeline-empty">Add audio tracks to create your arrangement.</div></div><div id="studio-timeline-playhead" class="studio-timeline-playhead" aria-hidden="true"></div></div></div>
        <p class="studio-timeline-hint">Edit clips directly: drag the body to move, pull either edge to crop, split with S, duplicate with Ctrl/⌘+D, or delete with Delete. Set fades in the edit toolbar. Save the session to retain your arrangement.</p>
      </section></details>
      <details class="studio-menu"><summary>Menu</summary><div class="studio-account-fold"><button type="button" class="studio-account-toggle" aria-expanded="false" aria-controls="studio-account-panel">Cloud account · sign in to save and reopen your work</button><div class="studio-vocal-tools studio-account-panel" id="studio-account-panel" hidden><label>STUDIO USERNAME<input id="studio-login-user" autocomplete="username" value=""></label><label>PASSWORD<input id="studio-login-pass" type="password" autocomplete="current-password" value=""></label><button type="button" class="mixer-transport-button is-primary" id="studio-login">Sign in to save online</button><button type="button" class="mixer-transport-button" id="studio-logout" hidden>Sign out</button><span id="studio-account-status" role="status">Sign in to save and reopen your private STEM projects.</span></div></div></details>
      <section class="studio-console is-active" data-console-panel="instruments"><div class="studio-console-heading"><div><span class="studio-console-kicker">STEP 1</span><h3>Add your music</h3><p>Choose the song or audio files you want to work on.</p></div><details class="studio-optional-settings"><summary>Optional sound settings</summary><label class="studio-function-select">PROCESSING FOCUS<select id="instrument-focus"><option value="all">Full channel controls</option><option value="tone">EQ &amp; filtering</option><option value="dynamics">Compression &amp; dynamics</option><option value="space">Stereo &amp; ambience</option><option value="cleanup">AI-stem cleanup review</option></select></label></details></div>
      <div class="studio-import"><label class="studio-file-label" for="studio-zip">Add a ZIP folder (optional)</label><input id="studio-zip" type="file" accept=".zip,application/zip"><label class="studio-function-select">PRODUCTION TYPE<select id="studio-engineer-production-type"><option value="music">Music / song production</option><option value="advertisement">Advertisement / commercial</option><option value="jingle">Jingle / sonic branding</option><option value="voiceover">Voiceover / narration</option><option value="podcast">Podcast / spoken audio</option><option value="other">Other audio production</option></select></label><button type="button" class="mixer-transport-button" id="studio-engineer-submit" disabled>Run Senior Engineer ZIP review</button><p class="studio-console-note">Upload an existing stem ZIP for private extraction, alignment inspection, vocal-role hints and a production-specific engineering work order. This mode does not run stem separation again.</p><div id="studio-engineer-report" class="studio-report" hidden></div><label class="studio-file-label" for="studio-files">Choose your audio files</label><input id="studio-files" type="file" accept="audio/wav,audio/mpeg,audio/flac,audio/mp4,audio/aac,audio/ogg,.wav,.mp3,.flac,.m4a,.ogg,.aac,.opus" multiple><button type="button" id="studio-add" class="mixer-transport-button is-primary">＋ Add my audio</button><span class="studio-track-capacity">Up to 40 audio tracks · add more files any time</span><button type="button" id="studio-save" class="mixer-transport-button">Save my work</button><button type="button" id="studio-restore" class="mixer-transport-button">Open saved work</button></div>
      <div class="studio-session-meta"><label>Name your project <input id="studio-name" value="Untitled session" maxlength="80"></label><span id="studio-count">0 tracks · no audio loaded</span></div>
      <div class="studio-console-note">Tip: Play each track to hear it on its own. You can leave the advanced sound controls unchanged.</div><label class="studio-function-select studio-track-filter">SHOW TRACKS<select id="studio-track-filter"><option value="instruments">Instrument tracks only</option><option value="all">All tracks</option></select></label>
      <div id="studio-track-list" class="studio-track-list"><div class="studio-empty">Choose instrument files below, then classify and balance each channel.</div></div><div class="studio-stage-actions"><span>Next: vocals</span><button type="button" class="mixer-transport-button is-primary" id="studio-next-vocals">Save &amp; continue →</button></div></section>
      <section class="studio-console" data-console-panel="vocals" hidden><div class="studio-console-heading"><div><span class="studio-console-kicker">STEP 2</span><h3>Add your voice</h3><p>Record a new take or add a vocal file. No vocals? Continue to the next step.</p></div><label class="studio-function-select">OPTIONAL VOCAL VIEW<select id="vocal-focus"><option value="all">Full vocal channel controls</option><option value="lead">Lead vocal focus</option><option value="backing">Backing / harmony focus</option><option value="section">Chorus / bridge organisation</option></select></label></div>
      <details class="studio-optional-settings"><summary>About separated vocals</summary><p class="studio-console-note">A separated vocal track may contain lead, backing and chorus together. Labels help organise audio; they do not split those parts apart. Add separate recordings for independent control.</p></details><section class="studio-backing-bridge" aria-label="Instrumental backing and vocal space"><div class="studio-backing-head"><div><span class="studio-console-kicker">YOUR BACKING MUSIC</span><h4>Your music stays with you</h4><p>Keep your instrumental playing while you record. You can also let it lower gently when your voice comes in.</p></div><span class="studio-backing-count" id="studio-backing-count">0 backing tracks</span></div><div class="studio-backing-controls"><label>BACKING MUSIC LEVEL <input id="studio-backing-level" type="range" min="0" max="1.5" step=".01" value="1"><output id="studio-backing-level-out">1.00×</output></label><button type="button" class="mixer-toggle" id="studio-backing-mute">MUTE BACKING</button><button type="button" class="mixer-toggle" id="studio-backing-solo">SOLO BACKING</button></div><div class="studio-duck-panel"><label class="studio-duck-enable"><input type="checkbox" id="studio-duck-enabled" checked> Lower music under my voice automatically</label><p>When vocals are present, the instrumental lowers slightly under the voice and returns smoothly between phrases.</p><div class="studio-duck-controls"><label>DUCK AMOUNT <input id="studio-duck-amount" type="range" min="0" max="12" step=".5" value="4"><output id="studio-duck-amount-out">4 dB</output></label><label>VOICE SENSITIVITY <input id="studio-duck-threshold" type="range" min="-48" max="-12" step="1" value="-32"><output id="studio-duck-threshold-out">−32 dB</output></label><label>ATTACK <input id="studio-duck-attack" type="range" min="5" max="120" step="5" value="25"><output id="studio-duck-attack-out">25 ms</output></label><label>RELEASE <input id="studio-duck-release" type="range" min="80" max="900" step="10" value="260"><output id="studio-duck-release-out">260 ms</output></label></div><div class="studio-duck-status" id="studio-duck-status" aria-live="polite">Ready · gentle vocal space is enabled for the final mix.</div></div><div class="studio-backing-tracks" id="studio-backing-track-list"><span class="studio-empty">Your instrumental tracks will appear here when you enter the vocal stage.</span></div></section><label class="studio-function-select studio-track-filter">SHOW AUDIO<select id="vocal-track-filter"><option value="vocals">Vocal tracks only</option><option value="all" selected>All tracks · instruments + vocals</option></select></label>
      <p class="studio-console-note">Projects and audio are saved to your private STEM account in the backend database and private object storage—not to this browser.</p><div class="studio-vocal-tools"><label>OPTIONAL VOICE EFFECTS<select id="vocal-chain-focus"><option value="complete">Complete vocal channel</option><option value="cleanup">Cleanup &amp; filtering</option><option value="tone">Presence &amp; tone</option><option value="dynamics">Compression &amp; control</option><option value="space">Reverb &amp; ambience</option></select></label><span>Bring in a saved take or add a new recording. A full song must be separated before its vocals can be edited on their own.</span><label>SONGS YOU HAVE SEPARATED<select id="studio-completed-jobs"></select></label><button type="button" class="mixer-transport-button" id="studio-completed-load">Add separated vocals</button><label>PREVIOUSLY SAVED WORK<select id="studio-vocal-library" multiple size="4" aria-label="Previously saved audio tracks"></select></label><section class="studio-recorder" aria-label="Vocal recording">
        <div class="studio-recorder-head"><div><span class="studio-console-kicker">RECORD A VOICE</span><h4>Make a new recording</h4><p>Use your device microphone. Your recording becomes a track you can move, edit and save.</p></div><span class="studio-record-indicator" id="studio-record-indicator">READY</span></div>
        <div class="studio-record-steps">
          <label><span>Recording name</span><input id="studio-record-name" type="text" maxlength="80" placeholder="e.g. Lead vocal verse 1" value="Lead vocal take 1"></label>
          <details class="studio-record-options"><summary>More recording settings</summary><label><span>Voice part · optional</span><select id="studio-record-role"><option value="lead">Lead vocal</option><option value="harmony">Double / harmony</option><option value="backing">Backing vocal / choir</option><option value="adlib">Ad-libs / fills</option><option value="full">Full vocal / reference</option></select></label>
          <label><span>Song section · optional</span><select id="studio-record-section"><option value="verse1">Verse 1</option><option value="chorus">Chorus / hook</option><option value="verse2">Verse 2</option><option value="prechorus">Pre-chorus</option><option value="bridge">Bridge</option><option value="intro">Intro</option><option value="finalchorus">Final chorus</option><option value="outro">Outro</option><option value="full">Full song</option></select></label>
          <label><span>Microphone input</span><select id="studio-record-device"><option value="">Default microphone</option></select></label>
          <label><span>Start time · seconds (manual if sync is off)</span><input id="studio-record-offset" type="number" min="0" max="3600" step="0.01" value="0"></label></details>
          <label class="studio-record-output"><span>Headphone / monitor output</span><select id="studio-record-output-device"><option value="">System default output</option></select></label>
        </div>
        <label class="studio-record-sync"><input id="studio-record-sync" type="checkbox" checked> Play the selected instrumental / backing tracks while recording and align my take to the current timeline playhead</label>
        <details class="studio-record-checks"><summary>Quick recording tips</summary>
          <label><input id="studio-record-headphones" type="checkbox"> I am physically wearing headphones (required to avoid backing-track bleed into the microphone)</label>
          <label><input id="studio-record-level" type="checkbox"> My voice is not too loud or distorted</label>
          <label><input id="studio-record-room" type="checkbox"> My room is quiet</label>
        </details>
        <div class="studio-record-actions"><button type="button" class="mixer-transport-button" id="studio-mic-refresh">Choose microphone</button><button type="button" class="mixer-transport-button is-primary" id="studio-record-start">● Record my voice</button><button type="button" class="mixer-transport-button" id="studio-record-stop" disabled>■ Stop recording</button></div>
        <p id="studio-record-status" class="studio-record-status" role="status" aria-live="polite">Sign in to save your take online. Choose Record my voice when you are ready.</p>
      </section>
      <div class="studio-vocal-composite-actions"><button type="button" class="mixer-transport-button" id="studio-vocal-load">Load selected saved audio</button><label class="studio-file-label" for="studio-vocal-files">Choose up to three vocal recordings together · STEM adds them automatically as separate editable tracks</label><input id="studio-vocal-files" type="file" accept="audio/*,.wav,.mp3,.flac,.m4a,.ogg,.aac,.opus" multiple><button type="button" class="mixer-transport-button is-primary" id="studio-vocal-add">＋ Add vocals (if needed)</button><button type="button" class="mixer-transport-button" id="studio-vocal-save">Save this work</button></div><div class="studio-vocal-composite-actions"><button type="button" class="mixer-transport-button is-primary" id="studio-build-choir">Build choir composite · all vocals</button><button type="button" class="mixer-transport-button" id="studio-build-chorus">Build chorus composite · backing &amp; harmony</button></div></div>
      <div id="studio-vocal-list" class="studio-track-list"><div class="studio-empty">No vocal tracks yet. Import vocal stems or separate vocal recordings.</div></div><div class="studio-stage-actions"><span>Next: mixdown</span><button type="button" class="mixer-transport-button is-primary" id="studio-next-master">Save &amp; continue →</button></div></section>
      <section class="studio-console" data-console-panel="mix" hidden><div class="studio-console-heading"><div><span class="studio-console-kicker">STEP 3</span><h3>Balance your sound</h3><p>Play your song and adjust the volume of each voice and instrument.</p></div><details class="studio-optional-settings"><summary>Optional mixing controls</summary><label class="studio-function-select">MIXING VIEW<select id="master-focus"><option value="complete">Complete mastering chain</option><option value="level">Level &amp; headroom</option><option value="tone">Master EQ</option><option value="glue">Bus compression</option><option value="delivery">QC &amp; delivery</option></select></label></details></div>
      <div class="studio-console-note">All your voice and instrument tracks are combined here. Adjust each track’s volume, mute or solo it, and pan it left or right. You can leave advanced settings unchanged.</div><div class="studio-master-channels"><div><strong>SESSION CHANNELS</strong><span>Adjust volume · mute · solo · left / right</span></div><div id="studio-master-track-list" class="studio-track-list"><div class="studio-empty">Load or restore a production session to see its channels.</div></div></div><div class="studio-stage-actions"><span>Next: mastering</span><button type="button" class="mixer-transport-button is-primary" id="studio-create-premaster">Prepare for mastering →</button></div><div class="studio-vocal-tools"><label>PREVIOUSLY SAVED PROJECT<select id="studio-master-session"></select></label><button type="button" class="mixer-transport-button" id="studio-master-restore">Open saved project</button></div><div class="studio-master"><div><strong>Final sound level</strong><span id="studio-master-meter">Peak — · RMS —</span></div><div class="studio-output-meter" role="meter" aria-label="Master output peak meter" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><div id="studio-output-meter-fill"></div><span class="studio-meter-tick tick-safe">−12</span><span class="studio-meter-tick tick-warn">−6</span><span class="studio-meter-tick tick-clip">0 dBFS</span></div><div id="studio-clip-warning" class="studio-clip-warning" aria-live="polite">Ready to check your sound level.</div><label>Overall song volume <input id="studio-master-level" type="range" min="0" max="1.2" step=".01" value=".85"></label><label class="studio-limiter"><input id="studio-limiter" type="checkbox" checked> Prevent sound from becoming too loud</label><details class="studio-advanced-panel"><summary>Advanced · Adjust bass, middle and treble</summary><div class="studio-master-processing"><label>LOW <input id="master-eq-low" type="range" min="-6" max="6" step=".5" value="0"><output>0 dB</output></label><label>MID <input id="master-eq-mid" type="range" min="-6" max="6" step=".5" value="0"><output>0 dB</output></label><label>HIGH <input id="master-eq-high" type="range" min="-6" max="6" step=".5" value="0"><output>0 dB</output></label></div></details><details class="studio-advanced-panel"><summary>Advanced · Smooth out volume changes</summary><div class="studio-master-processing"><label>THRESHOLD <input id="master-comp-threshold" type="range" min="-30" max="0" step="1" value="0"><output>0 dB</output></label><label>RATIO <input id="master-comp-ratio" type="range" min="1" max="4" step=".1" value="1"><output>1.0:1</output></label></div></details></div>
      <section class="studio-mixdown-phase"><div class="studio-mixdown-controls"><label>Sound file quality<select id="studio-bit-depth"><option value="24" selected>24-bit PCM · recommended</option><option value="16">16-bit PCM · compact delivery</option></select></label><span>Make a test copy first. Final delivery includes a lossless WAV and a 320 kbps MP3.</span><button type="button" class="mixer-transport-button" id="studio-export-review">Make test file</button><button type="button" class="mixer-transport-button is-primary" id="studio-export" disabled>Save finished song</button></div><div class="studio-final-gate"><label><input type="checkbox" id="studio-final-approval"> I listened to the test file and I am happy with how my song sounds.</label><p id="studio-final-gate-status" role="status">Make a test file and listen to it before creating the final song.</p></div></section><div class="studio-stage-actions studio-master-stage-actions"><button type="button" class="mixer-transport-button" id="studio-back-vocals">← Back to vocals</button><span>STEP 3 · CHECK AND SAVE YOUR MIX</span></div></section>
      <section class="studio-console" data-console-panel="master" hidden><div class="studio-console-heading"><div><span class="studio-console-kicker">STEP 4</span><h3>Finish your song</h3><p>Check it, listen to a test file, then create and save your final song.</p></div></div><div class="studio-console-note">Your balanced mix comes here. Follow the four steps below. You can leave the advanced sound settings as they are.</div><ol class="studio-finish-steps"><li><strong>Check</strong><span>Look for sound problems.</span></li><li><strong>Make a test</strong><span>Create a copy to listen to.</span></li><li><strong>Listen</strong><span>Make sure the song sounds right.</span></li><li><strong>Save</strong><span>Create your finished song file.</span></li></ol><div class="studio-vocal-tools"><button type="button" class="mixer-transport-button" id="studio-master-save">Save project online</button><button type="button" class="mixer-transport-button" id="studio-download-saved-master" disabled>Download finished song</button></div><div class="studio-stage-actions"><button type="button" class="mixer-transport-button" id="studio-back-mix">← Back to mix console</button><span>STEP 4 · MASTER &amp; EXPORT</span></div></section>
      <div class="studio-actions"><button type="button" class="mixer-transport-button" id="studio-rewind" aria-label="Rewind five seconds">↶ 5s</button><button type="button" class="mixer-transport-button is-primary" id="studio-play">▶ Play session</button><button type="button" class="mixer-transport-button" id="studio-pause">Ⅱ Pause</button><button type="button" class="mixer-transport-button" id="studio-stop">■ Stop</button><button type="button" class="mixer-transport-button" id="studio-forward" aria-label="Forward five seconds">5s ↷</button><input id="studio-seek" class="mixer-master-seek" type="range" min="0" max="1000" value="0" aria-label="Seek studio session"><span id="studio-clock" class="mixer-clock">0:00 / 0:00</span><label class="mixer-loop"><input id="studio-loop" type="checkbox"> Loop</label><button type="button" class="mixer-transport-button" id="studio-analyze">Analyze sources</button><button type="button" class="mixer-transport-button" id="studio-report">Check my song</button></div>      <p id="studio-status" class="studio-status" role="status">Add instrument files, choose each track type, then save to your private cloud library.</p>
      <div id="studio-source-report" class="studio-report" hidden></div><div id="studio-report-panel" class="studio-report" hidden></div>
      <p class="studio-disclaimer">Engineering note: browser rendering is a useful production preview, not a substitute for critical monitoring in an acoustically controlled room. The QC report measures the rendered signal; it does not certify broadcast or streaming compliance.</p>`;
    // Keep the Mixdown step focused on balancing and premaster creation.
    // Put all mastering controls, QC and final delivery inside the actual Mastering step.
    const mixPanel=host.querySelector('[data-console-panel="mix"]');
    const masterPanel=host.querySelector('[data-console-panel="master"]');
    const masterNote=masterPanel?.querySelector('.studio-console-note');
    const masterBus=mixPanel?.querySelector('.studio-master');
    const delivery=mixPanel?.querySelector('.studio-mixdown-phase');
    const masterActions=mixPanel?.querySelector('.studio-master-stage-actions');
    const qcButton=host.querySelector('#studio-report');
    const deliveryControls=delivery?.querySelector('.studio-mixdown-controls');
    if(masterPanel&&masterNote&&masterBus&&delivery&&deliveryControls){
      masterNote.textContent='Your saved premaster is ready. Adjust the final output, run QC, render a review WAV, then save the approved master to your private cloud project.';
      masterNote.after(masterBus,delivery);
      if(qcButton)deliveryControls.prepend(qcButton);
      if(masterActions)masterActions.querySelector('span').textContent='PREMASTER READY · CONTINUE TO MASTERING';
      const saveButton=masterPanel.querySelector('#studio-master-save');
      if(saveButton)saveButton.textContent='Save my work online';
      const masterBack=masterPanel.querySelector('.studio-stage-actions');
      if(masterBack){const label=masterBack.querySelector('span');if(label)label.textContent='STEP 4 · MASTER, CHECK & EXPORT';}
    }
    const mount=$('#engineering-room-mount'); const workspace=$('.workspace'); if(mount) mount.appendChild(host); else if(workspace) workspace.insertBefore(host, $('#upload-form')); else throw new Error('STEM Engineering Room mount is missing.');
    const startGate=document.createElement('div');startGate.className='studio-separation-gate';startGate.innerHTML=`<div class="studio-separation-card" role="dialog" aria-modal="true" aria-labelledby="studio-separation-title"><span class="studio-console-kicker">BEFORE YOU START</span><h3 id="studio-separation-title">Would you like to separate your audio first?</h3><p>Use the STEM separation machine to create six aligned stems — vocals, drums, bass, guitar, piano and other — then send them straight into this Engineering Room timeline for editing.</p><div class="studio-separation-actions"><button type="button" class="mixer-transport-button is-primary" id="studio-start-separation">Yes, separate audio first</button><button type="button" class="mixer-transport-button" id="studio-skip-separation">No, continue to the current workspace</button></div><small>Choose No if you already have stems or individual tracks ready to edit.</small></div>`;
    let separationChoice=null;
    try{separationChoice=sessionStorage.getItem('stemSeparationChoice');}catch(_){}
    // Start directly in the Engineering Room. Audio separation remains available as a separate workflow, not a blocking first-visit prompt.
    const skipSeparation=$('#studio-skip-separation');
    if(skipSeparation)skipSeparation.addEventListener('click',()=>{
      try{sessionStorage.setItem('stemSeparationChoice','continue');}catch(_){}
      startGate.remove();
      setStatus('Ready to edit. Import your existing audio or restore a saved cloud session.');
    });
    const startSeparation=$('#studio-start-separation');
    if(startSeparation)startSeparation.addEventListener('click',()=>{
      const target=new URL('separation.html',window.location.href);
      const requestedJob=new URLSearchParams(window.location.search).get('job');
      if(requestedJob&&/^[0-9a-f-]{36}$/i.test(requestedJob))target.searchParams.set('job',requestedJob);
      const child=window.open(target.href,'_blank');
      if(!child){setStatus('Your browser blocked the Separation Machine tab. Allow pop-ups for this site, then choose Separate audio first again.',true);return;}
      try{sessionStorage.setItem('stemSeparationChoice','separate');}catch(_){}
      startGate.remove();
      setStatus(requestedJob?'Opening the completed QC rework job; its stems and report will return here automatically.':'Separation Machine opened. Upload and separate your audio there; completed stems will return to this Engineering Room automatically.');
    });

    const accountToggle=$('.studio-account-toggle',host);
    if(accountToggle)accountToggle.addEventListener('click',()=>setStudioAccountPanel(!!$('.studio-account-panel',host)?.hidden));
    drawTimeline();
    $('#studio-add').addEventListener('click', addFiles);
    $('#studio-vocal-add').addEventListener('click', addVocalFiles);
    $('#studio-vocal-files').addEventListener('change',e=>{const count=Array.from(e.target.files||[]).length;if(count){setStatus('Adding '+count+' vocal recording(s) to your existing song…');addVocalFiles();}});
    $('#studio-zip').addEventListener('change', event=>{const file=event.target.files?.[0];if(file){pendingEngineerZipFile=file;const engineerButton=$('#studio-engineer-submit');if(engineerButton)engineerButton.disabled=false;importProductionZip(file);}event.target.value='';});
    $('#studio-engineer-submit').addEventListener('click', submitZipForEngineerReview);
    const recordStart=$('#studio-record-start',host);
    const recordStop=$('#studio-record-stop',host);
    recordStart?.addEventListener('click',event=>{
      event.preventDefault();
      if(window.__STEM_TEST_MODE)document.documentElement.dataset.stemStartHandlerCalled='true';
      startVocalRecording();
    });
    recordStop?.addEventListener('click',event=>{
      event.preventDefault();
      stopVocalRecording();
    });
    // Bind the composite action directly to both controls after the studio
    // markup is mounted. Also keep a document-capture fallback so the action
    // survives panel re-parenting and any future studio-shell refresh.
    const runCompositeFromControl=(button,event)=>{
      if(!button||button.disabled||button.dataset.stemCompositeRunning==='true')return;
      event?.preventDefault();
      const kind=button.id==='studio-build-choir'?'choir':'chorus';
      button.dataset.stemCompositeRunning='true';
      button.setAttribute('aria-busy','true');
      window.__STEM_COMPOSITE_CLICKED=kind;
      window.__STEM_COMPOSITE_STARTED_AT=Date.now();
      Promise.resolve(buildVocalComposite(kind)).catch(error=>{
        window.__STEM_LAST_COMPOSITE_ERROR={kind,message:error?.message||String(error),stack:error?.stack||''};
        setStatus('Could not create '+kind+' composite: '+(error?.message||String(error)),true);
      }).finally(()=>{
        button.dataset.stemCompositeRunning='false';
        button.removeAttribute('aria-busy');
      });
    };
    window.__STEM_COMPOSITE_HANDLER_READY=true;
    ['choir','chorus'].forEach(kind=>{
      const button=$('#studio-build-'+kind,host);
      if(button)button.addEventListener('click',event=>runCompositeFromControl(button,event));
    });
    document.addEventListener('click',event=>{
      const button=event.target instanceof Element?event.target.closest('#studio-build-choir, #studio-build-chorus'):null;
      if(button&&host.contains(button)&&button.dataset.stemCompositeRunning!=='true')runCompositeFromControl(button,event);
    },true);
    host.addEventListener('click',event=>{
      const control=event.target instanceof Element?event.target.closest('.studio-console-tab, .studio-workflow-step'):null;
      if(!control||!host.contains(control))return;
      const target=control.dataset.console||control.dataset.workflowStep;
      if(!['instruments','vocals','mix','master'].includes(target))return;
      event.preventDefault();
      showConsole(target);
      $('#pro-studio').scrollIntoView({behavior:'smooth',block:'start'});
    });
    host.addEventListener('keydown',event=>{const editing=event.target.closest('input,textarea,select,[contenteditable="true"]');if(!editing&&selectedTimelineTrackId){if(event.key==='Delete'||event.key==='Backspace'){event.preventDefault();deleteSelectedClip();return;}if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='d'){event.preventDefault();duplicateSelectedClip();return;}if(!event.ctrlKey&&!event.metaKey&&event.key.toLowerCase()==='s'){event.preventDefault();splitSelectedClip();return;}}});
    host.addEventListener('keydown',event=>{
      const control=event.target.closest('.studio-workflow-step');
      if(!control||!host.contains(control)||!['Enter',' '].includes(event.key))return;
      event.preventDefault();
      showConsole(control.dataset.workflowStep);
      $('#pro-studio').scrollIntoView({behavior:'smooth',block:'start'});
    });
    $('#studio-timeline-zoom-in').addEventListener('click',()=>setTimelineZoom(timelineZoom*1.25));
    $('#studio-timeline-zoom-out').addEventListener('click',()=>setTimelineZoom(timelineZoom/1.25));
    $('#studio-timeline-home').addEventListener('click',()=>{const scroll=$('#studio-timeline-scroll');setTimelineZoom(24);if(scroll)scroll.scrollLeft=0;});
    const ruler=$('#studio-timeline-ruler');let rulerScrubbing=false;ruler.addEventListener('pointerdown',e=>{rulerScrubbing=true;ruler.setPointerCapture?.(e.pointerId);seekTimeline(e.clientX);});ruler.addEventListener('pointermove',e=>{if(rulerScrubbing)seekTimeline(e.clientX);});ruler.addEventListener('pointerup',()=>{rulerScrubbing=false;});ruler.addEventListener('pointercancel',()=>{rulerScrubbing=false;});ruler.addEventListener('click',e=>seekTimeline(e.clientX));
    host.addEventListener('pointerdown',event=>{
      const clip=event.target.closest('.studio-timeline-clip');if(!clip)return;
      const track=tracks.find(t=>t.id===clip.dataset.track);if(!track)return;
      pushUndo();selectedTimelineTrackId=track.id;host.querySelectorAll('.studio-timeline-clip.is-selected').forEach(x=>x.classList.remove('is-selected'));clip.classList.add('is-selected');updateTimelineSelection();const handle=event.target.closest('.studio-clip-trim-handle');timelineDrag={track,clip,mode:handle?.dataset.edge||'move',pointerId:event.pointerId,startX:event.clientX,startOffset:Number(track.offset)||0,startTrimStart:Number(track.trimStart)||0,startTrimEnd:effectiveTrimEnd(track),moved:false};
      clip.setPointerCapture?.(event.pointerId);event.preventDefault();
    });
    host.addEventListener('pointermove',event=>{
      if(!timelineDrag||event.pointerId!==timelineDrag.pointerId)return;
      let delta=(event.clientX-timelineDrag.startX)/timelineScale();if(Math.abs(event.clientX-timelineDrag.startX)>2)timelineDrag.moved=true;if(timelineSnap){const grid=60/Math.max(40,Math.min(240,timelineBpm))/4;delta=Math.round(delta/grid)*grid;}const t=timelineDrag.track;
      if(timelineDrag.mode==='left'){const d=clamp(delta,-timelineDrag.startTrimStart,timelineDrag.startTrimEnd-timelineDrag.startTrimStart-.05);t.trimStart=Math.max(0,timelineDrag.startTrimStart+d);t.offset=Math.max(0,timelineDrag.startOffset+d);}
      else if(timelineDrag.mode==='right'){t.trimEnd=clamp(timelineDrag.startTrimEnd+delta,timelineDrag.startTrimStart+.05,Number.isFinite(t.audio.duration)?t.audio.duration:3600);}
      else t.offset=clamp(timelineDrag.startOffset+delta,0,3600);
      timelineDrag.clip.style.left=(t.offset*timelineScale())+'px';timelineDrag.clip.style.width=Math.max(30,effectiveTrackDuration(t)*timelineScale())+'px';const label=timelineDrag.clip.closest('.studio-timeline-lane')?.querySelector('.studio-timeline-track-label small');if(label)label.textContent=(t.category||'other')+' · '+t.offset.toFixed(2)+' s · '+effectiveTrackDuration(t).toFixed(2)+' s';
      const slider=timelineDrag.track.element?.querySelector('[data-p="offset"]');
      if(slider){slider.value=timelineDrag.track.offset;const output=slider.parentElement.querySelector('output');if(output)output.textContent=timelineDrag.track.offset.toFixed(2)+' s';}
      updateCount();
    });
    const finishTimelineDrag=event=>{
      if(!timelineDrag||event.pointerId!==timelineDrag.pointerId)return;
      const moved=timelineDrag.moved,mode=timelineDrag.mode;timelineDrag=null;
      if(moved){invalidateMasterQC();drawTimeline();setStatus('Clip '+(mode==='left'||mode==='right'?'crop':'position')+' updated. Saving your progress to STEM…');scheduleCloudAutosave();}
    };
    host.addEventListener('pointerup',finishTimelineDrag);host.addEventListener('pointercancel',finishTimelineDrag);
    host.addEventListener('input',event=>{if(event.target.closest('.studio-track'))scheduleCloudAutosave();});
    host.addEventListener('change',event=>{if(event.target.closest('.studio-track'))scheduleCloudAutosave();});
    host.addEventListener('click',event=>{if(event.target.closest('.studio-track button'))scheduleCloudAutosave();});
    const autosaveControls='#studio-backing-level,#studio-duck-enabled,#studio-duck-amount,#studio-duck-threshold,#studio-duck-attack,#studio-duck-release,#studio-master-level,#studio-limiter,#master-eq-low,#master-eq-mid,#master-eq-high,#master-comp-threshold,#master-comp-ratio,#studio-grid-bpm,#studio-loop-a,#studio-loop-b,#studio-loop-enabled';
    host.addEventListener('input',event=>{
      if(event.target.matches(autosaveControls)||event.target.matches('#studio-name,#studio-timeline-snap'))scheduleCloudAutosave();
    });
    host.addEventListener('change',event=>{
      if(event.target.matches(autosaveControls)||event.target.matches('#studio-name,#studio-timeline-snap'))scheduleCloudAutosave();
    });
    host.addEventListener('click',event=>{if(event.target.closest('#studio-backing-mute,#studio-backing-solo,#studio-loop-set-a,#studio-loop-set-b,#studio-crossfade,#studio-clip-trim-reset,#studio-clip-split,#studio-clip-duplicate,#studio-clip-delete,#studio-clip-nudge-left,#studio-clip-nudge-right'))scheduleCloudAutosave();});
    $('#studio-timeline-snap').addEventListener('change',e=>{timelineSnap=e.target.checked;});$('#studio-grid-bpm').addEventListener('change',e=>{timelineBpm=clamp(Number(e.target.value)||120,40,240);e.target.value=timelineBpm;});$('#studio-undo').addEventListener('click',undoEdit);$('#studio-redo').addEventListener('click',redoEdit);$('#studio-loop-a').addEventListener('change',e=>setLoopRegion('start',e.target.value));$('#studio-loop-b').addEventListener('change',e=>setLoopRegion('end',e.target.value));$('#studio-loop-set-a').addEventListener('click',()=>setLoopRegion('start',timelinePlayhead));$('#studio-loop-set-b').addEventListener('click',()=>setLoopRegion('end',timelinePlayhead));$('#studio-loop-enabled').addEventListener('change',e=>{loopRegion.enabled=e.target.checked;setStatus(loopRegion.enabled?'Loop A–B enabled.':'Loop A–B disabled.');});$('#studio-crossfade').addEventListener('click',applyCrossfade);$('#studio-clip-split').addEventListener('click',splitSelectedClip);$('#studio-clip-duplicate').addEventListener('click',duplicateSelectedClip);$('#studio-clip-delete').addEventListener('click',deleteSelectedClip);$('#studio-fade-in').addEventListener('input',e=>setSelectedFade('fadeIn',e.target.value));$('#studio-fade-out').addEventListener('input',e=>setSelectedFade('fadeOut',e.target.value));$('#studio-trim-left').addEventListener('click',()=>trimSelectedAtPlayhead('left'));$('#studio-trim-right').addEventListener('click',()=>trimSelectedAtPlayhead('right'));$('#studio-trim-reset').addEventListener('click',resetSelectedCrop);$('#studio-clip-nudge-left').addEventListener('click',()=>nudgeSelectedClip(-.1));$('#studio-clip-nudge-right').addEventListener('click',()=>nudgeSelectedClip(.1));
        $('#studio-next-vocals').addEventListener('click',e=>sendSongToSeparation(e.currentTarget));
    $('#studio-next-master').addEventListener('click',e=>continueWorkflow('mix',e.currentTarget));
    $('#studio-create-premaster').addEventListener('click',e=>renderMixdownAndContinue(e.currentTarget));
    $('#studio-back-vocals').addEventListener('click',()=>showConsole('vocals'));
    $('#studio-back-mix').addEventListener('click',()=>showConsole('mix'));
    $('#studio-master-save').addEventListener('click',saveSettings);
    $('#studio-track-filter').addEventListener('change',filterTrackLists);
    $('#vocal-track-filter').addEventListener('change',filterTrackLists);
    $('#vocal-focus').addEventListener('change',filterTrackLists);
    $('#studio-vocal-load').addEventListener('click',loadVocalLibrarySelection);
    $('#studio-completed-load').addEventListener('click',loadCompletedJob);
    $('#studio-mic-refresh').addEventListener('click',refreshRecordingDevices);
    $('#studio-record-output-device').addEventListener('change',()=>applyAudioOutputDevice().catch(error=>setRecordStatus('Could not select the headphone output: '+error.message,true)));
    $('#studio-vocal-save').addEventListener('click',saveSettings);
    $('#studio-backing-level').addEventListener('input',e=>{backingLevel=Number(e.target.value);$('#studio-backing-level-out').textContent=backingLevel.toFixed(2)+'×';invalidateMasterQC();updateGraph();});
    $('#studio-backing-mute').addEventListener('click',()=>{backingMuted=!backingMuted;$('#studio-backing-mute').classList.toggle('is-active',backingMuted);$('#studio-backing-mute').textContent=backingMuted?'UNMUTE BACKING':'MUTE BACKING';updateGraph();invalidateMasterQC();});
    $('#studio-backing-solo').addEventListener('click',()=>{backingSolo=!backingSolo;$('#studio-backing-solo').classList.toggle('is-active',backingSolo);$('#studio-backing-solo').textContent=backingSolo?'UNSOLO BACKING':'SOLO BACKING';updateGraph();});
    $('#studio-duck-enabled').addEventListener('change',e=>{duckEnabled=e.target.checked;$('#studio-duck-status').textContent=duckEnabled?'Automatic vocal space enabled · instrumental dips under the voice.':'Automatic vocal space disabled · backing stays at its set level.';invalidateMasterQC();updateGraph();});
    [['amount','studio-duck-amount',v=>duckAmount=Number(v),v=>v+' dB'],['threshold','studio-duck-threshold',v=>duckThreshold=Number(v),v=>(Number(v)<0?'−':'')+Math.abs(Number(v))+' dB'],['attack','studio-duck-attack',v=>duckAttack=Number(v),v=>v+' ms'],['release','studio-duck-release',v=>duckRelease=Number(v),v=>v+' ms']].forEach(([key,id,set,fmt])=>$('#'+id).addEventListener('input',e=>{set(e.target.value);$('#studio-duck-'+key+'-out').textContent=fmt(e.target.value);invalidateMasterQC();}));

    $('#studio-login').addEventListener('click',loginStudio);
    $('#studio-logout').addEventListener('click',logoutStudio);
    $('#studio-master-restore').addEventListener('click',()=>restoreSettings($('#studio-master-session').value,'master').catch(error=>setStatus('Could not load project for mastering: '+error.message,true)));
    $('#studio-files').addEventListener('change',e=>{const files=Array.from(e.target.files||[]);if(files.length)setStatus(files.length+' audio file(s) selected. Press “Add selected tracks” to load them into the instrumental desk.');});
    $('#studio-play').addEventListener('click',()=>playbackMode==='session'||playbackMode==='preview'?pauseAll():playAll());
    $('#studio-pause').addEventListener('click',pauseAll);
    $('#studio-rewind').addEventListener('click',()=>nudgePlayback(-5));
    $('#studio-forward').addEventListener('click',()=>nudgePlayback(5));
    host.addEventListener('keydown',event=>{const tag=event.target?.tagName?.toLowerCase();if(event.code==='Space'&&!['input','textarea','select','button'].includes(tag)&&!event.target?.isContentEditable){event.preventDefault();tracks.some(t=>!t.audio.paused)?pauseAll():playAll();}else if(event.code==='Home'&&!['input','textarea','select'].includes(tag)){stopAll();}});
    $('#studio-seek').addEventListener('input',seekAll);
    $('#studio-loop').addEventListener('change',e=>sessionLoop=e.target.checked);
    $('#studio-stop').addEventListener('click', stopAll);
    $('#studio-export').addEventListener('click', exportMix);
    $('#studio-export-review').addEventListener('click', exportReviewMix);
    $('#studio-download-saved-master').addEventListener('click',downloadSavedMaster);
    $('#studio-final-approval').addEventListener('change', updateFinalGateStatus);
    $('#studio-analyze').addEventListener('click', analyzeSources);
    $('#studio-report').addEventListener('click', runQC);
    $('#studio-save').addEventListener('click',e=>{if(workflowStep==='instruments')continueWorkflow('vocals',e.currentTarget);else saveSettings(e);});
    $('#studio-restore').addEventListener('click',()=>{const id=$('#studio-master-session').value;if(id)restoreSettings(id,'master').catch(error=>setStatus('Could not restore cloud project: '+error.message,true));else setStatus('Sign in and select a saved project first.',true);});
    refreshProjectPickers().catch(error=>setStatus('Saved-work library unavailable: '+error.message,true));
    $('#studio-name').addEventListener('input', e=>{sessionName=e.target.value;scheduleCloudAutosave();});
    $('#studio-master-level').addEventListener('input',()=>{invalidateMasterQC();updateMaster();});
    ['master-eq-low','master-eq-mid','master-eq-high','master-comp-threshold','master-comp-ratio'].forEach(id=>$('#'+id).addEventListener('input',()=>{invalidateMasterQC();updateMaster();const input=$('#'+id),out=input.parentElement.querySelector('output');out.textContent=id==='master-comp-ratio'?Number(input.value).toFixed(1)+':1':(Number(input.value)<0?'−':'')+Math.abs(Number(input.value))+' dB';}));
    $('#studio-limiter').addEventListener('change',()=>{invalidateMasterQC();updateLimiter();});
    ['instrument-focus','vocal-focus','vocal-chain-focus','master-focus'].forEach(id=>$('#'+id).addEventListener('change',e=>{const panel=e.target.closest('.studio-console');if(panel)panel.dataset.focus=e.target.value;if(id==='master-focus'){panel?.querySelectorAll('.studio-advanced-panel').forEach(d=>{d.open=e.target.value==='complete'||(e.target.value==='tone'&&d.textContent.includes('EQ'))||(e.target.value==='glue'&&d.textContent.includes('compression'));});}else if(id!=='vocal-focus'){const focus=e.target.value;panel?.querySelectorAll('.studio-track-tools').forEach(d=>{const title=d.querySelector('summary')?.textContent.toLowerCase()||'';d.open=focus==='all'||(focus==='tone'&&title.includes('eq'))||(focus==='cleanup'&&(title.includes('eq')||title.includes('identity')))||(focus==='dynamics'&&title.includes('dynamics'))||(focus==='space'&&title.includes('space'));});}}));
  }
  function refreshBackingBridge(){const list=$('#studio-backing-track-list');if(!list)return;const instruments=tracks.filter(t=>t.category!=='vocals');$('#studio-backing-count').textContent=instruments.length+' backing track'+(instruments.length===1?'':'s');if(!instruments.length){list.innerHTML='<span class="studio-empty">No instrumental tracks found. Return to Instrument Console and add or classify your backing tracks.</span>';return;}list.innerHTML='';instruments.forEach(t=>{const row=document.createElement('div');row.className='studio-backing-row';const name=document.createElement('strong');name.textContent=t.name;const level=document.createElement('input');level.type='range';level.min='0';level.max='1.5';level.step='.01';level.value=String(t.level);level.setAttribute('aria-label',t.name+' level');const value=document.createElement('output');value.textContent=Number(t.level).toFixed(2)+'×';level.addEventListener('input',()=>{t.level=Number(level.value);value.textContent=t.level.toFixed(2)+'×';const main=$('[data-track="'+t.id+'"] [data-p="level"]');if(main){main.value=level.value;main.dispatchEvent(new Event('input',{bubbles:true}));}else updateGraph();invalidateMasterQC();});const mute=document.createElement('button');mute.type='button';mute.className='mixer-toggle'+(t.mute?' is-active':'');mute.textContent=t.mute?'UNMUTE':'MUTE';mute.addEventListener('click',()=>{t.mute=!t.mute;mute.classList.toggle('is-active',t.mute);mute.textContent=t.mute?'UNMUTE':'MUTE';const main=$('[data-track="'+t.id+'"] .studio-mute');if(main){main.classList.toggle('is-active',t.mute);main.setAttribute('aria-pressed',String(t.mute));}updateGraph();invalidateMasterQC();});const solo=document.createElement('button');solo.type='button';solo.className='mixer-toggle'+(t.solo?' is-active':'');solo.textContent=t.solo?'UNSOLO':'SOLO';solo.addEventListener('click',()=>{t.solo=!t.solo;solo.classList.toggle('is-active',t.solo);solo.textContent=t.solo?'UNSOLO':'SOLO';const main=$('[data-track="'+t.id+'"] .studio-solo');if(main){main.classList.toggle('is-active',t.solo);main.setAttribute('aria-pressed',String(t.solo));}updateGraph();});row.append(name,level,value,mute,solo);list.append(row);});$('#studio-backing-level').value=String(backingLevel);$('#studio-backing-level-out').textContent=backingLevel.toFixed(2)+'×';$('#studio-backing-mute').classList.toggle('is-active',backingMuted);$('#studio-backing-mute').textContent=backingMuted?'UNMUTE BACKING':'MUTE BACKING';$('#studio-backing-solo').classList.toggle('is-active',backingSolo);$('#studio-backing-solo').textContent=backingSolo?'UNSOLO BACKING':'SOLO BACKING';$('#studio-duck-enabled').checked=duckEnabled;$('#studio-duck-amount').value=String(duckAmount);$('#studio-duck-amount-out').textContent=duckAmount+' dB';$('#studio-duck-threshold').value=String(duckThreshold);$('#studio-duck-threshold-out').textContent=(duckThreshold<0?'−':'')+Math.abs(duckThreshold)+' dB';$('#studio-duck-attack').value=String(duckAttack);$('#studio-duck-attack-out').textContent=duckAttack+' ms';$('#studio-duck-release').value=String(duckRelease);$('#studio-duck-release-out').textContent=duckRelease+' ms';}
  function updateStudioGuide(name){
    const guide={
      instruments:{step:'STEP 1 OF 4',title:'Add your music',copy:'Choose the song parts or audio files you want to work on. You can add more than one file.',tip:'Start with the music or instrumental. You can leave the extra settings alone.'},
      vocals:{step:'STEP 2 OF 4',title:'Add your voice',copy:'Record a new vocal or add a voice recording from your device. Your music stays with you.',tip:'No vocals to add? You can still use the music you already added.'},
      mix:{step:'STEP 3 OF 4',title:'Balance the sound',copy:'Play your song and adjust the volume of each part until they sound good together.',tip:'Use Play to listen. Use Save my work to keep your changes.'},
      master:{step:'STEP 4 OF 4',title:'Finish your song',copy:'Listen to the test version first. When you are happy with it, create and save your final version.',tip:'Your final file can be downloaded to your device and saved to your STEM account.'}
    }[name];
    if(!guide)return;
    const step=$('#studio-guide-step'),title=$('#studio-guide-title'),copy=$('#studio-guide-copy'),tip=$('#studio-guide-tip');
    if(step)step.textContent=guide.step;if(title)title.textContent=guide.title;if(copy)copy.textContent=guide.copy;if(tip)tip.textContent=guide.tip;
  }
  function showConsole(name){workflowStep=name;updateWorkflowProgress();updateStudioGuide(name);const masterPanel=$('[data-console-panel="master"]'),masterControls=$('.studio-master'),deliveryControls=$('.studio-mixdown-phase');if(name==='master'||name==='mix'){if(masterControls&&!masterPanel.contains(masterControls))masterPanel.append(masterControls);if(deliveryControls&&!masterPanel.contains(deliveryControls))masterPanel.append(deliveryControls);}if(name==='vocals'){const filter=$('#vocal-track-filter');if(filter)filter.value='all';refreshBackingBridge();refreshProjectPickers().catch(error=>setStatus('Could not refresh saved work: '+error.message,true));}$$('.studio-console-tab').forEach(tab=>{const active=tab.dataset.console===name;tab.classList.toggle('is-active',active);tab.setAttribute('aria-pressed',String(active));});$$('.studio-console').forEach(panel=>{const active=panel.dataset.consolePanel===name;panel.hidden=!active;panel.classList.toggle('is-active',active);});filterTrackLists();if(!restoringProject&&tracks.length)scheduleCloudAutosave();}
  function updateWorkflowProgress(){const order=['instruments','vocals','mix','master'];$$('[data-workflow-step]').forEach(el=>{const step=el.dataset.workflowStep;el.classList.toggle('is-current',step===workflowStep);el.classList.toggle('is-complete',step==='master'?workflowStep==='master'&&lastQcPassed:!!completedStages[step]);el.setAttribute('aria-current',step===workflowStep?'step':'false');});}
  async function sendSongToSeparation(button){
    if(!tracks.length){setStatus('Add the song you want to separate first.',true);return;}
    const files=tracks.map(track=>track.file).filter(file=>file instanceof File);
    if(!files.length){setStatus('The uploaded audio file is no longer available in this session. Please add it again, then choose Save & continue.',true);return;}
    if(files.some(file=>file.size>50*1024*1024)){setStatus('A source file is over the 50 MiB separation upload limit. Please use a smaller audio file.',true);return;}
    const label=button.textContent;button.disabled=true;button.textContent='Preparing your song…';
    try{
      await new Promise((resolve,reject)=>{
        const request=indexedDB.open('stem-audio-handoff',2);
    request.onupgradeneeded=()=>{if(!request.result.objectStoreNames.contains('uploads'))request.result.createObjectStore('uploads');};
        request.onerror=()=>reject(request.error);
        request.onsuccess=()=>{const db=request.result,tx=db.transaction('uploads','readwrite');tx.objectStore('uploads').put(files,'pending-separation');tx.oncomplete=()=>{db.close();resolve();};tx.onerror=()=>{db.close();reject(tx.error);};};
      });
      setStatus('Your song is ready. Opening the separation workspace…');
      location.href='separation.html?fromStudio=1';
    }catch(error){setStatus('Could not prepare your song for separation: '+error.message,true);button.disabled=false;button.textContent=label;}
  }
  async function continueWorkflow(next,button){
    const allowed={instruments:'vocals',vocals:'mix'};
    if(allowed[workflowStep]!==next){setStatus('Complete and save the current stage before continuing.',true);return;}
    if(!tracks.length){setStatus('Add audio tracks before continuing.',true);return;}
    if(next==='vocals'&&!tracks.some(t=>t.category!=='vocals')){setStatus('Add an instrumental track before continuing.',true);return;}
    const previous=workflowStep,prior={...completedStages};completedStages[previous]=true;workflowStep=next;updateWorkflowProgress();
    const saved=await saveSettings({currentTarget:button});
    if(!saved){workflowStep=previous;completedStages=prior;updateWorkflowProgress();return;}
    showConsole(next);setStatus(next==='vocals'?'Instrumental session saved. Your instrumental tracks are ready alongside the vocal console.':tracks.some(t=>t.category==='vocals')?'Vocal production saved. Balance all instrumental and vocal tracks together in the mix console.':'Your instrumental session is saved. You can balance the music now, or add vocals later.');
    $('#pro-studio').scrollIntoView({behavior:'smooth',block:'start'});
  }
  async function renderMixdownAndContinue(button){
    button.disabled=true;const label=button.textContent;let mixdowns=[];
    const controls={level:$('#studio-master-level').value,low:$('#master-eq-low').value,mid:$('#master-eq-mid').value,high:$('#master-eq-high').value,threshold:$('#master-comp-threshold').value,ratio:$('#master-comp-ratio').value,limiter:$('#studio-limiter').checked};
    try{
      // Render the premaster with a neutral master bus. Store it as safe-sized WAV parts
      // because the private storage bucket has a 50 MiB per-object limit.
      $('#studio-master-level').value='1';$('#master-eq-low').value='0';$('#master-eq-mid').value='0';$('#master-eq-high').value='0';$('#master-comp-threshold').value='0';$('#master-comp-ratio').value='1';$('#studio-limiter').checked=false;
      button.textContent='Rendering full mix…';const buffer=await render();
      const channels=buffer.numberOfChannels,bytesPerFrame=channels*3,targetBytes=40*1024*1024;
      const framesPerPart=Math.max(1,Math.floor(targetBytes/bytesPerFrame));
      const partCount=Math.ceil(buffer.length/framesPerPart);
      if(tracks.length+partCount>60)throw new Error('This session would exceed the safe track count after premaster splitting. Reduce the number or duration of source tracks.');
      tracks.forEach(t=>{if(t.category!=='mixdown'){t.preMixMute=!!t.mute;t.preMixSolo=!!t.solo;t.mute=true;t.solo=false;}});
      for(let part=0;part<partCount;part++){
        const startFrame=part*framesPerPart,endFrame=Math.min(buffer.length,startFrame+framesPerPart),length=endFrame-startFrame;
        const segment=audioContext().createBuffer(channels,length,buffer.sampleRate);
        for(let ch=0;ch<channels;ch++)segment.copyToChannel(buffer.getChannelData(ch).subarray(startFrame,endFrame),ch);
        const file=new File([encodeWav(segment,24)],(sessionName||'STEM').replace(/[^a-z0-9_-]+/gi,'_')+'_PREMASTER_PART_'+String(part+1).padStart(2,'0')+'_24bit.wav',{type:'audio/wav'});
        const track=makeTrack(file,URL.createObjectURL(file),'mixdown');track.category='mixdown';track.name='Stereo Premaster · '+(part+1)+'/'+partCount;track.level=1;track.mute=false;track.solo=false;track.offset=startFrame/buffer.sampleRate;mixdowns.push(track);
        setStatus('Preparing premaster part '+(part+1)+' of '+partCount+' for private cloud storage…');
      }
      savedMixSourceIds=tracks.filter(t=>!mixdowns.includes(t)).map(t=>t.id);
      completedStages.mix=true;workflowStep='master';updateGraph();updateMaster();updateWorkflowProgress();
      if(!await saveSettings({currentTarget:button}))throw new Error('Cloud save failed. The premaster was not handed to mastering.');
      showConsole('master');setStatus('Premaster rendered at '+buffer.sampleRate+' Hz, 24-bit PCM in '+partCount+' storage-safe part(s). All parts are saved to your private project and aligned automatically in mastering.');
    }catch(error){
      mixdowns.forEach(mix=>{const index=tracks.indexOf(mix);if(index>=0)tracks.splice(index,1);mix.audio.pause();if(mix.url.startsWith('blob:'))URL.revokeObjectURL(mix.url);mix.element?.remove();});
      tracks.forEach(t=>{if(t.preMixMute!==undefined)t.mute=t.preMixMute;if(t.preMixSolo!==undefined)t.solo=t.preMixSolo;});
      completedStages.mix=false;workflowStep='mix';updateGraph();updateWorkflowProgress();setStatus('Mixdown handoff failed: '+error.message,true);
    }finally{
      $('#studio-master-level').value=controls.level;$('#master-eq-low').value=controls.low;$('#master-eq-mid').value=controls.mid;$('#master-eq-high').value=controls.high;$('#master-comp-threshold').value=controls.threshold;$('#master-comp-ratio').value=controls.ratio;$('#studio-limiter').checked=controls.limiter;
      button.disabled=false;button.textContent=label;
    }
  }
  function filterTrackLists(){const im=$('#studio-track-filter')?.value||'instruments',vm=$('#vocal-track-filter')?.value||'vocals',vf=$('#vocal-focus')?.value||'all',ip=$('[data-console-panel="instruments"]')?.classList.contains('is-active'),vp=$('[data-console-panel="vocals"]')?.classList.contains('is-active'),mp=$('[data-console-panel="master"]')?.classList.contains('is-active'),xp=$('[data-console-panel="mix"]')?.classList.contains('is-active');tracks.forEach(t=>{if(!t.element)return;const vocal=t.category==='vocals',target=(mp||xp)?$('#studio-master-track-list'):ip&&im==='all'?$('#studio-track-list'):vp&&vm==='all'?$('#studio-vocal-list'):(vocal?$('#studio-vocal-list'):$('#studio-track-list'));if(t.element.parentElement!==target){$('.studio-empty',target)?.remove();target.append(t.element);}const vocalMatch=vf==='all'||(vf==='lead'&&t.role==='lead')||(vf==='backing'&&(t.role==='backing'||t.role==='harmony'))||(vf==='section'&&t.section!=='full');const show=(mp||xp)?true:ip?(im==='all'||!vocal):vp?(vm==='all'||vocal)&&vocalMatch:false;t.element.hidden=!show;});}
  function setStatus(message, error=false){ const el=$('#studio-status'); if(el){el.textContent=message;el.classList.toggle('is-error',error);} }
  function inferCategory(filename=''){const n=String(filename).toLowerCase();if(/vocal|vox|bgv|backing|harmony|voice|sing|choir|chorus|adlib|acapella/.test(n))return 'vocals';if(/drum|perc|kick|snare|hat|cymbal/.test(n))return 'drums';if(/bass|sub/.test(n))return 'bass';if(/guitar/.test(n))return 'guitar';if(/piano|keys|keyboard|organ/.test(n))return 'keys';if(/string|violin|cello|viola/.test(n))return 'strings';if(/brass|horn|trumpet|sax|trombone|woodwind/.test(n))return 'brass';if(/synth|electronic|fx|pad/.test(n))return 'synth';return 'other';}
  function inferVocalRole(filename=''){
    const n=String(filename).toLowerCase();
    if(/lead|main.?vox|lead.?vox/.test(n))return 'lead';
    if(/harmony|harmon|double|doubled/.test(n))return 'harmony';
    if(/back|bgv|choir|chorus|gang/.test(n))return 'backing';
    if(/ad.?lib|adlib/.test(n))return 'adlib';
    return 'full';
  }
  function inferVocalSection(filename=''){
    const n=String(filename).toLowerCase();
    if(/final.?chorus|last.?chorus/.test(n))return 'finalchorus';
    if(/chorus|hook|refrain/.test(n))return 'chorus';
    if(/verse.?1/.test(n))return 'verse1';
    if(/verse.?2/.test(n))return 'verse2';
    if(/pre.?chorus/.test(n))return 'prechorus';
    if(/bridge/.test(n))return 'bridge';
    if(/intro/.test(n))return 'intro';
    if(/outro/.test(n))return 'outro';
    return 'full';
  }
  function makeTrack(file, url, source='multitrack'){
    const track={id:crypto.randomUUID?crypto.randomUUID():String(Date.now()+Math.random()),name:file.name.replace(/\.[^.]+$/,''),file,url,source,category:inferCategory(file.name),role:inferVocalRole(file.name),section:inferVocalSection(file.name),level:.85,pan:0,offset:0,trimStart:0,trimEnd:null,fadeIn:0,fadeOut:0,invert:false,mute:false,solo:false,hpf:25,low:0,mid:0,high:0,lowFreq:120,midFreq:1200,midQ:1,highFreq:8000,threshold:0,ratio:1,attack:12,release:180,reverb:0,fxChoir:0,fxDouble:0,fxWidth:0,fxDelay:0,fxDeEss:0,fxWarmth:0,vocalPreset:'custom',plugins:[],audio:new Audio(),nodes:null};
    track.audio.src=url; track.audio.preload='auto'; track.audio.crossOrigin='anonymous';
    track.audio.addEventListener('loadedmetadata', updateCount);
    track.audio.addEventListener('ended',()=>{const active=tracks.filter(x=>!x.mute&&(!tracks.some(y=>y.solo)||y.solo));if(sessionLoop&&active.length&&active.every(x=>x.audio.ended)){stopAll();playAll();}});
    track.audio.addEventListener('error',()=>setStatus('Could not load '+track.name+'. Try a WAV or MP3 file.',true));
    track.audio.load();
    tracks.push(track); drawTrack(track); updateCount(); invalidateMasterQC(); return track;
  }
  function applySeniorEngineerStarterChains(plan){
    const presets={lead_vocal:"lead",backing_vocal:"backing",drums_percussion:"drums",bass:"bass",guitar:"guitar",keys_synth:"keys"};
    let applied=0,skippedExisting=0,notLoaded=0;
    (plan?.track_actions||[]).forEach(item=>{
      const preset=presets[item.role];
      if(!preset)return;
      const fileName=String(item.file||"").split(/[\\/]/).pop().replace(/\.[^.]+$/,"").toLowerCase();
      const track=tracks.find(candidate=>candidate.name.toLowerCase()===fileName);
      if(!track){notLoaded++;return;}
      if(track.plugins?.length){skippedExisting++;return;}
      applyPluginPreset(track,preset);
      applied++;
    });
    if(applied)scheduleCloudAutosave();
    setStatus("Senior Engineer starter chains applied to "+applied+" matching track(s). "+skippedExisting+" track(s) with existing effects were left untouched; "+notLoaded+" report track(s) were not loaded in this session. Audition and adjust every chain before release.");
  }
  function renderSeniorEngineerReport(report, downloadUrl, files){
    const panel=$('#studio-engineer-report');if(!panel)return;
    panel.hidden=false;panel.replaceChildren();
    const heading=document.createElement('h3');heading.textContent='Senior Engineer · Production review';panel.append(heading);
    const summary=document.createElement('p');
    summary.textContent='Production type: '+(report.production_type||report.engineering_action_plan?.production_type||'music')+'. '+(report.processable_asset_count||0)+' of '+(report.asset_count||0)+' audio assets are readable. '+((report.rework_queue||[]).length)+' item(s) require engineering review. Release status: HOLD until listening and sign-off.';
    panel.append(summary);
    const gate=document.createElement('p');gate.className='studio-report-note';gate.textContent='Automated checks are complete, but the system does not certify artistic quality or automatically approve release.';panel.append(gate);
    const queue=Array.isArray(report.rework_queue)?report.rework_queue:[];
    if(queue.length){
      const list=document.createElement('ol');
      queue.forEach(item=>{const li=document.createElement('li');const title=document.createElement('strong');title.textContent=(item.severity||'review').toUpperCase()+' · '+(item.file||'Session');const detail=document.createElement('p');detail.textContent=(item.issue||'Engineering review')+' — '+(item.action||'Audition this track against the reference.');li.append(title,detail);list.append(li);});
      panel.append(list);
    }else{const clear=document.createElement('p');clear.textContent='No automatic ingest blockers were detected. Complete the listening and release checks before approval.';panel.append(clear);}
    const actionPlan=report.engineering_action_plan;
    if(actionPlan){
      const planDetails=document.createElement('details');planDetails.className='studio-engineer-action-plan';
      const planSummary=document.createElement('summary');planSummary.textContent='Track-by-track engineer work order · '+((actionPlan.track_actions||[]).length)+' track(s)';planDetails.append(planSummary);
      const planNote=document.createElement('p');planNote.textContent='Evidence-led recommendations only. No audio has been changed automatically; approve each adjustment and retain the original source.';planDetails.append(planNote);
      (actionPlan.production_directives||report.production_directives||[]).forEach(item=>{const directive=document.createElement('p');directive.textContent='Production brief: '+item;planDetails.append(directive);});
      if(actionPlan.timeline_alignment){
        const alignment=document.createElement('p');alignment.textContent='Timeline check: '+actionPlan.timeline_alignment.status+' · duration spread '+(actionPlan.timeline_alignment.duration_spread_seconds??'unknown')+' seconds. '+actionPlan.timeline_alignment.note;planDetails.append(alignment);
      }
      (actionPlan.track_actions||[]).forEach(track=>{
        const section=document.createElement('section'),title=document.createElement('h4'),list=document.createElement('ul');
        title.textContent=(track.role||'Track')+' · '+track.file;section.append(title);
        (track.actions||[]).forEach(action=>{const li=document.createElement('li');li.textContent=action;list.append(li);});
        section.append(list);planDetails.append(section);
      });
      panel.append(planDetails);
      const applyButton=document.createElement('button');
      applyButton.type='button';applyButton.id='studio-engineer-apply-chains';
      applyButton.className='mixer-transport-button is-primary';
      applyButton.textContent='Apply Senior Engineer starter chains to matching tracks';
      applyButton.addEventListener('click',()=>applySeniorEngineerStarterChains(actionPlan));
      panel.append(applyButton);
    }
    const assets=Array.isArray(report.assets)?report.assets:[];
    if(assets.length){const list=document.createElement('ul');assets.forEach(asset=>{const li=document.createElement('li');li.textContent=asset.file+' · '+(asset.duration_seconds||0)+' s · '+(asset.sample_rate_hz||'unknown')+' Hz · '+(asset.filename_role_hint||'unclassified');list.append(li);});panel.append(list);}
    const comparison=report.lead_vocal_comparison;
    if(comparison){
      const compareHeading=document.createElement('h4');compareHeading.textContent='Lead vocal reference comparison';panel.append(compareHeading);
      const compareStatus=document.createElement('p');compareStatus.textContent=comparison.status==='READY_FOR_ENGINEER_A_B_REVIEW'?'Reference: '+comparison.reference_file+' · Artist take: '+comparison.artist_take_file:'Awaiting the artist re-recorded lead vocal and the original reference vocal in the ZIP package.';panel.append(compareStatus);
      const target=document.createElement('p');target.textContent=comparison.improvement_target||'Compare the new take against the reference after loudness matching.';panel.append(target);
      if(comparison.integrated_lufs){const levels=document.createElement('p');levels.textContent='Integrated loudness: reference '+comparison.integrated_lufs.reference+' LUFS · artist take '+comparison.integrated_lufs.artist_take+' LUFS · difference '+comparison.integrated_lufs.difference_lu+' LU.';panel.append(levels);}
      (comparison.review_rubric||[]).forEach(item=>{const li=document.createElement('p');li.textContent='Engineer review: '+item;panel.append(li);});
    }
    if(downloadUrl){const link=document.createElement('a');link.href=downloadUrl;link.textContent='Download Senior Engineer report package';link.target='_blank';link.rel='noopener';panel.append(link);}
    (files||[]).forEach(file=>{if(!file.streamUrl)return;const link=document.createElement('a');link.href=file.streamUrl;link.textContent='Download '+(file.stem==='fl_studio_import_map'?'FL Studio import map':file.stem==='engineering_action_plan'?'Senior Engineer action plan':file.stem==='session_manifest'?'session manifest':file.stem==='studio_report'?'full engineering report':'engineer guide');link.target='_blank';link.rel='noopener';panel.append(link);});
  }
  // Existing-stem ZIPs use the dedicated inspection processor; they are never sent through Demucs again.
  async function submitZipForEngineerReview(){
    const sourceFile=pendingEngineerZipFile,button=$('#studio-engineer-submit');
    if(!sourceFile){setStatus('Choose a ZIP package first.',true);return;}
    if(!studioToken){const menu=$('.studio-menu');if(menu)menu.open=true;setStudioAccountPanel(true);$('.studio-account-fold')?.scrollIntoView({behavior:'smooth',block:'center'});setStatus('Sign in to your STEM account before sending a ZIP to the Senior Engineer.',true);return;}
    if(sourceFile.size>50*1024*1024){setStatus('The Senior Engineer upload limit is 50 MiB per ZIP. Split the package into smaller ZIP files.',true);return;}
    if(!window.tus?.Upload){setStatus('Resumable upload support is unavailable. Refresh the Engineering Room and try again.',true);return;}
    if(!window.JSZip){setStatus('ZIP metadata support is unavailable. Refresh the Engineering Room and try again.',true);return;}
    button.disabled=true;let reservationId=null,uploadFinalized=false;button.textContent='Preparing production brief…';
    try{
      const productionType=$('#studio-engineer-production-type')?.value||'music';
      const archive=await window.JSZip.loadAsync(sourceFile,{checkCRC32:true});
      archive.file('STEM-Studio-Session/production-brief.json',JSON.stringify({schema_version:'1.0',production_type:productionType}));
      const preparedBlob=await archive.generateAsync({type:'blob',compression:'DEFLATE',compressionOptions:{level:1}});
      const file=new File([preparedBlob],sourceFile.name,{type:'application/zip',lastModified:Date.now()});
      if(file.size>50*1024*1024)throw new Error('The ZIP with its production brief exceeds 50 MiB. Split the package into smaller ZIP files.');
      const contentType='application/zip';
      const reserveResponse=await studioApi('/api/jobs/upload-url',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:file.name,sizeBytes:file.size,contentType,sourceType:'zip',processor:'studio-engineer',outputFormat:'wav'})});
      const reservation=await reserveResponse.json();if(!reserveResponse.ok)throw new Error(reservation.error||reservation.message||'Could not reserve the private ZIP upload.');reservationId=reservation.id;
      if(!reservation.upload?.accessToken||!reservation.upload?.path||!reservation.upload?.bucket)throw new Error('The secure ZIP upload reservation is incomplete.');
      button.textContent='Uploading ZIP…';
      await new Promise((resolve,reject)=>{
        const upload=new window.tus.Upload(file,{endpoint:(window.STEM_STORAGE_URL||window.STEM_SUPABASE_URL).replace(/\/$/,'')+'/storage/v1/upload/resumable',chunkSize:6*1024*1024,retryDelays:[0,1000,3000,5000,10000],headers:{apikey:window.STEM_SUPABASE_KEY,Authorization:'Bearer '+reservation.upload.accessToken},metadata:{bucketName:reservation.upload.bucket,objectName:reservation.upload.path,contentType,cacheControl:'3600'},onError:reject,onProgress:(sent,total)=>{button.textContent='Uploading '+Math.round(sent/total*100)+'%';},onSuccess:resolve});
        upload.start();
      });
      const finalizeResponse=await studioApi('/api/jobs',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:reservation.id,key:reservation.key,name:file.name,sizeBytes:file.size,contentType,sourceType:'zip',processor:'studio-engineer',outputFormat:'wav'})});
      const finalized=await finalizeResponse.json();if(!finalizeResponse.ok)throw new Error(finalized.error||finalized.message||'The ZIP upload could not be queued.');uploadFinalized=true;
      const jobId=finalized.id||reservation.id;button.textContent='Senior Engineer reviewing…';setStatus('ZIP uploaded privately. The Senior Engineer is inspecting the existing stems without re-separating them.');
      const deadline=Date.now()+45*60*1000;
      while(Date.now()<deadline){
        await new Promise(resolve=>setTimeout(resolve,5000));
        const statusResponse=await studioApi('/api/jobs/'+encodeURIComponent(jobId));const status=await statusResponse.json();
        if(!statusResponse.ok)throw new Error(status.error||'Could not read the Senior Engineer job status.');
        if(status.status==='failed')throw new Error(status.message||'Senior Engineer processing failed.');
        if(status.status==='completed'){
          seniorEngineerReport=status.studioReport||{};
          let resultFiles=[];
          try{const resultResponse=await studioApi('/api/jobs/'+encodeURIComponent(jobId)+'/results');if(resultResponse.ok){const resultData=await resultResponse.json();resultFiles=resultData.files||[];}}catch(_){}
          renderSeniorEngineerReport(seniorEngineerReport,status.downloadUrl,resultFiles);
          setStatus('Senior Engineer review completed. The report and FL Studio import map are ready; the release gate remains on hold for human listening and approval.');
          button.textContent='Review another ZIP';button.disabled=false;return;
        }
        button.textContent='Engineer '+Math.max(0,Math.min(99,Number(status.progress)||0))+'% · checking';
        if(status.message)setStatus(status.message);
      }
      throw new Error('The Senior Engineer review is taking longer than expected. Your job remains in the private job queue.');
    }catch(error){if(reservationId&&!uploadFinalized){try{await studioApi('/api/jobs/'+encodeURIComponent(reservationId)+'/abort',{method:'POST'});}catch(_){}}setStatus('Senior Engineer ZIP review failed: '+error.message,true);button.textContent='Retry Senior Engineer review';button.disabled=false;}
  }
  async function importProductionZip(file){
    if(!window.JSZip){setStatus('ZIP support could not load. Check your internet connection and refresh the page, or extract the ZIP and add its audio files individually.',true);return;}
    if(file.size>250*1024*1024){setStatus('This ZIP exceeds the 250 MB browser import limit. Split it into smaller packages.',true);return;}
    const button=$('#studio-add');if(button)button.disabled=true;
    setStatus('Opening '+file.name+' locally. Your ZIP is not uploaded.');
    try{
      const archive=await window.JSZip.loadAsync(file,{checkCRC32:true});
      const audioPattern=/\.(wav|mp3|flac|m4a|ogg|aac|opus)$/i;
      const entries=Object.values(archive.files).filter(entry=>!entry.dir&&!entry.name.split('/').pop().startsWith('.')&&audioPattern.test(entry.name));
      if(!entries.length)throw new Error('No supported audio files were found. Include WAV, MP3, FLAC, M4A, OGG, AAC or OPUS tracks.');
      if(entries.length>20)throw new Error('This package contains '+entries.length+' audio tracks. The local workflow limit is 20 tracks per ZIP.');
      if(tracks.length+entries.length>40)throw new Error('This would exceed the 40-track session limit. Save and split the production into smaller sessions.');
      let added=0,extractedBytes=0;
      for(const entry of entries){
        setStatus('Extracting '+(added+1)+' of '+entries.length+': '+entry.name);
        const blob=await entry.async('blob');
        if(blob.size>50*1024*1024)throw new Error(entry.name+' exceeds STEM private storage 50 MiB per-file limit. Split or convert this track before importing.');
        extractedBytes+=blob.size;
        if(extractedBytes>500*1024*1024)throw new Error('The extracted audio exceeds 500 MB. Split the ZIP into smaller sessions.');
        const name=entry.name.split('/').pop();
        const fileType=blob.type||(/\.wav$/i.test(name)?'audio/wav':'application/octet-stream');
        const audioFile=new File([blob],name,{type:fileType,lastModified:Date.now()});
        makeTrack(audioFile,URL.createObjectURL(audioFile),'zip-multitrack');added++;
      }
      const nonAudio=Object.values(archive.files).filter(e=>!e.dir&&!audioPattern.test(e.name));
      const notes=nonAudio.length?' Also found '+nonAudio.length+' non-audio reference file(s) (such as MIDI, lyrics or DAW notes); they are not interpreted by this browser mixer.':'';
      setStatus('Imported '+added+' audio tracks from '+file.name+' entirely on this device. Tracks are not AI-separated; review their labels, timing and phase before building composites or mixing.'+notes);
      showConsole('instruments');scheduleCloudAutosave();
    }catch(error){setStatus('ZIP import failed: '+error.message,true);}
    finally{if(button)button.disabled=false;}
  }
  function addFiles(){
    const input=$('#studio-files'), files=Array.from(input.files||[]);
    if(!files.length){setStatus('Choose one or more audio files first.',true);return;}
    const valid=files.filter(f=>/\.(wav|mp3|flac|m4a|ogg|aac|opus)$/i.test(f.name));
    const bytes=valid.reduce((n,f)=>n+f.size,0);
    if(valid.length!==files.length){setStatus('One or more files are not a supported audio format.',true);return;}
    if(valid.some(f=>f.size>50*1024*1024)){setStatus('Each audio track must be 50 MiB or smaller for private cloud storage. Split or convert larger files first.',true);return;} if(bytes>500*1024*1024){setStatus('For browser stability, add no more than 500 MB in one batch.',true);return;} if(tracks.length+valid.length>40){setStatus('A production session can contain up to 40 audio tracks. Save this session before adding more.',true);return;}
    valid.forEach(f=>makeTrack(f,URL.createObjectURL(f)));
    input.value=''; setStatus(valid.length+' track(s) added. Your progress will save automatically.');scheduleCloudAutosave();
  }
  async function refreshRecordingDevices(){
    const button=$('#studio-mic-refresh'),inputSelect=$('#studio-record-device'),outputSelect=$('#studio-record-output-device');
    if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder){setRecordStatus('This browser does not support microphone recording. Use a current Chrome, Edge or Safari browser over HTTPS.',true);return;}
    button.disabled=true;button.textContent='Checking audio devices…';
    try{
      const permission=await navigator.mediaDevices.getUserMedia({audio:true});
      permission.getTracks().forEach(track=>track.stop());
      const devices=await navigator.mediaDevices.enumerateDevices();
      const inputs=devices.filter(device=>device.kind==='audioinput'),outputs=devices.filter(device=>device.kind==='audiooutput');
      const selectedInput=inputSelect.value,selectedOutput=outputSelect.value;
      inputSelect.replaceChildren();const inputFallback=document.createElement('option');inputFallback.value='';inputFallback.textContent='Default microphone';inputSelect.append(inputFallback);
      inputs.forEach((device,index)=>{const option=document.createElement('option');option.value=device.deviceId;option.textContent=device.label||'Microphone '+(index+1);inputSelect.append(option);});
      if(selectedInput&&inputs.some(device=>device.deviceId===selectedInput))inputSelect.value=selectedInput;
      outputSelect.replaceChildren();const outputFallback=document.createElement('option');outputFallback.value='';outputFallback.textContent='System default output';outputSelect.append(outputFallback);
      outputs.forEach((device,index)=>{const option=document.createElement('option');option.value=device.deviceId;option.textContent=device.label||'Audio output '+(index+1);outputSelect.append(option);});
      if(selectedOutput&&outputs.some(device=>device.deviceId===selectedOutput))outputSelect.value=selectedOutput;
      const canRoute=typeof audioContext().setSinkId==='function';
      outputSelect.disabled=!canRoute;
      setRecordStatus(inputs.length+' microphone input(s) and '+outputs.length+' output device(s) found. '+(canRoute?'Choose your headphones in Monitor output; STEM will route the backing mix there.':'This browser cannot select an output from Web Audio. Use your operating system’s headphone output, then continue.'));
    }catch(error){setRecordStatus('Audio-device permission or discovery failed: '+error.message,true);}
    finally{button.disabled=false;button.textContent='Enable microphone & list audio devices';}
  }
  async function applyAudioOutputDevice(){
    const select=$('#studio-record-output-device'),deviceId=select?.value||'';
    if(!deviceId)return true;
    const c=graph();
    if(typeof c.setSinkId!=='function'){setRecordStatus('This browser cannot route Web Audio to a selected output. Set your headphones as the system output instead.',true);return false;}
    await c.setSinkId(deviceId);
    setRecordStatus('Session playback is routed to '+(select.selectedOptions[0]?.textContent||'the selected output')+'.');
    return true;
  }
  function setRecordStatus(message,error=false){
    const status=$('#studio-record-status');
    if(status){status.textContent=message;status.classList.toggle('is-error',error);}
    const recording=vocalRecorder?.state==='recording';
    const badge=$('#studio-record-indicator');
    if(badge){badge.textContent=error?'CHECK INPUT':recording?'RECORDING':'READY';badge.classList.toggle('is-recording',recording);}
    const studioHost=document.querySelector('#engineering-room-mount .pro-studio')||document.querySelector('.pro-studio');
    if(studioHost){
      studioHost.dataset.recordingState=!studioToken?'signed-out':vocalRecorder?.state||'inactive';
      studioHost.querySelectorAll('#studio-record-stop').forEach(button=>{button.disabled=!recording;});
    }
  }
  async function startVocalRecording(){
    if(!studioToken){setRecordStatus('Sign in to your STEM account before recording so the take can be saved to your private cloud project.',true);return;}
    if(tracks.length>=40){setRecordStatus('This project has reached the 40-track limit. Save or remove a track before recording another take.',true);return;}
    const name=$('#studio-record-name').value.trim(),role=$('#studio-record-role').value,section=$('#studio-record-section').value,manualOffset=Number($('#studio-record-offset').value),syncToTimeline=$('#studio-record-sync').checked;
    let offset=syncToTimeline?clamp(timelinePlayhead,0,3600):manualOffset;
    if(!name||!Number.isFinite(offset)||offset<0||offset>3600){setRecordStatus('Enter a take name and a valid timeline start position.',true);return;}
    if(!$('#studio-record-headphones').checked||!$('#studio-record-level').checked||!$('#studio-record-room').checked){setRecordStatus('Complete all three recording checks before starting: headphones, input level and quiet recording space.',true);return;}
    if(!window.MediaRecorder||!navigator.mediaDevices?.getUserMedia){setRecordStatus('Microphone recording is not supported in this browser. Open STEM over HTTPS in a current browser.',true);return;}
    const button=$('#studio-record-start');button.disabled=true;
    setRecordStatus('Requesting microphone access…');
    try{
      const deviceId=$('#studio-record-device').value;
      vocalRecordStream=await navigator.mediaDevices.getUserMedia({audio:{...(deviceId?{deviceId:{exact:deviceId}}:{}),echoCancellation:false,noiseSuppression:false,autoGainControl:false}});
      if(!await applyAudioOutputDevice())throw new Error('Select headphones as the system output before recording.');
      if(syncToTimeline){
        previewTrackId=null;
        const active=activePlaybackTracks();
        if(!active.length)throw new Error('No backing tracks are selected for monitoring. Unmute the instrumentals/backing tracks or turn off timeline sync.');
        await Promise.all(active.map(waitForTrackReady));
        offset=clamp(timelinePlayhead,0,3600);
      }
      const mimeTypes=['audio/webm;codecs=opus','audio/webm','audio/mp4','audio/ogg;codecs=opus'];
      const mimeType=mimeTypes.find(type=>MediaRecorder.isTypeSupported(type));
      vocalRecorder=new MediaRecorder(vocalRecordStream,mimeType?{mimeType}:undefined);vocalRecordChunks=[];
      let discardVocalRecording=false;
      vocalRecorder.addEventListener('dataavailable',event=>{if(event.data?.size)vocalRecordChunks.push(event.data);});
      vocalRecorder.addEventListener('error',event=>setRecordStatus('Recording error: '+(event.error?.message||'microphone capture failed'),true),{once:true});
      vocalRecordStartedAt=Date.now();vocalRecorder.addEventListener('stop',async()=>{
        clearInterval(vocalRecordClock);vocalRecordClock=null;
        vocalRecordStream?.getTracks().forEach(track=>track.stop());vocalRecordStream=null;
        if(discardVocalRecording){discardVocalRecording=false;vocalRecordChunks=[];return;}
        const blob=new Blob(vocalRecordChunks,{type:vocalRecorder?.mimeType||vocalRecordChunks[0]?.type||'audio/webm'});
        vocalRecordChunks=[];
        if(!blob.size){setRecordStatus('No audio data was captured. Check the microphone permission and try again.',true);return;}
        if(blob.size>50*1024*1024){setRecordStatus('This take is larger than the 50 MiB per-file cloud limit. Record a shorter take.',true);return;}
        const extension=blob.type.includes('mp4')?'m4a':blob.type.includes('ogg')?'ogg':'webm';
        const safeName=name.replace(/[^a-z0-9 _-]/gi,'').trim()||'Vocal take';
        const file=new File([blob],safeName+'.'+extension,{type:blob.type,lastModified:Date.now()});
        const track=makeTrack(file,URL.createObjectURL(file),'recorded-vocal');
        track.name=safeName;track.category='vocals';track.role=role;track.section=section;track.offset=offset;
        $('.studio-track-top strong',track.element).textContent=safeName;
        $('.studio-category',track.element).value='vocals';$('.studio-role',track.element).value=role;$('.studio-section',track.element).value=section;
        $('.studio-vocal-fx',track.element).hidden=false;$('.studio-export-dry',track.element).hidden=false;
        const offsetControl=track.element.querySelector('[data-p="offset"]');if(offsetControl){offsetControl.value=String(offset);offsetControl.dispatchEvent(new Event('input',{bubbles:true}));}
        $('#vocal-track-filter').value='all';showConsole('vocals');filterTrackLists();updateGraph();updateCount();
        const duration=((Date.now()-vocalRecordStartedAt)/1000).toFixed(1);
        setRecordStatus('Captured '+safeName+' ('+duration+' seconds). Added as an independent vocal track at '+offset.toFixed(2)+' seconds. Saving audio and timeline settings to your private cloud project…');
        const saved=await saveSettings({currentTarget:$('#studio-vocal-save')});
        if(saved)setRecordStatus('Cloud saved: '+safeName+' is now stored in your STEM project and available in the timeline on other devices. Record another take or adjust this track.');
        else setRecordStatus('The take is in this session, but cloud saving failed. Check the STEM account status and press “Save this work” to retry.',true);
        $('#studio-record-start').disabled=false;$('#studio-record-stop').disabled=true;
      },{once:true});
      vocalRecorder.start(250);$('#studio-record-stop').disabled=false;
      if(syncToTimeline&&playbackMode!=='session'){
        await playAll();
        if(playbackMode!=='session'){
          discardVocalRecording=true;vocalRecorder.stop();
          throw new Error('The selected backing tracks could not start. Check the timeline playback and try recording again.');
        }
      }
      setRecordStatus(syncToTimeline?'Recording with the selected timeline mix in your headphone output. The microphone is captured separately, and the take is aligned to the playhead. Press Stop & add take when finished.':'Recording microphone only at the manually selected timeline offset. Press Stop & add take when finished.');
      vocalRecordClock=setInterval(()=>{const seconds=Math.floor((Date.now()-vocalRecordStartedAt)/1000);$('#studio-record-indicator').textContent='REC '+Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');},500);
    }catch(error){
      vocalRecordStream?.getTracks().forEach(track=>track.stop());vocalRecordStream=null;button.disabled=false;
      setRecordStatus('Could not start microphone recording: '+error.message,true);
    }
  }
  function stopVocalRecording(){
    const recorder=vocalRecorder,stopButton=$('#studio-record-stop'),startButton=$('#studio-record-start');
    if(!recorder){setRecordStatus('There is no active microphone recording to stop.',true);return;}
    if(recorder.state!=='recording'&&recorder.state!=='paused'){
      setRecordStatus('The microphone recorder is '+recorder.state+'. Start a new take if you still need to record.',true);
      return;
    }
    try{
      recorder.stop();
      if(stopButton){stopButton.disabled=true;stopButton.textContent='Saving take…';}
      if(startButton)startButton.disabled=true;
      setRecordStatus('Recording stopped. Finishing the take and saving it to your private STEM project…');
    }catch(error){
      setRecordStatus('Could not stop microphone recording: '+error.message,true);
    }
  }
  function assignVocalSlots(files){
    const slots=[{role:'lead',name:'Lead Vocal'},{role:'backing',name:'Backup Vocal 1'},{role:'backing',name:'Backup Vocal 2'}];
    const assignments=files.map((file,index)=>({file,index,slotIndex:-1,preferred:-1}));
    const preferredSlot=file=>{
      const name=String(file.name||'').toLowerCase().replace(/[_-]+/g,' ').replace(/\s+/g,' ').trim();
      if(/\b(lead|main vox|lead vox)\b/.test(name))return 0;
      if(/\b(backup|backing|bgv|harmony|double)\s*(?:vocal\s*)?(?:2|two|ii|second)\b|\b(?:2|two|ii|second)\s*(?:backup|backing|bgv|harmony)\b/.test(name))return 2;
      if(/\b(backup|backing|bgv|harmony|double)\s*(?:vocal\s*)?(?:1|one|i|first)\b|\b(?:1|one|i|first)\s*(?:backup|backing|bgv|harmony)\b/.test(name))return 1;
      if(/\b(backing|backup|bgv|harmony|double|choir)\b/.test(name))return 1;
      return -1;
    };
    assignments.forEach(item=>{item.preferred=preferredSlot(item.file);});
    const used=new Set();
    assignments.forEach(item=>{
      if(item.preferred>=0&&!used.has(item.preferred)){item.slotIndex=item.preferred;used.add(item.slotIndex);}
    });
    assignments.forEach(item=>{
      if(item.slotIndex<0){item.slotIndex=[0,1,2].find(slot=>!used.has(slot));if(item.slotIndex!==undefined)used.add(item.slotIndex);}
    });
    return assignments.filter(item=>item.slotIndex>=0).map(item=>({...item,slot:slots[item.slotIndex]})).sort((a,b)=>a.slotIndex-b.slotIndex);
  }
  function addVocalPlacementControl(track){
    const actions=$('.studio-track-actions',track.element);
    if(!actions||actions.querySelector('.studio-place-vocal'))return;
    const button=document.createElement('button');
    button.type='button';button.className='mixer-transport-button studio-place-vocal';
    button.textContent='Place at timeline playhead';
    button.setAttribute('aria-label','Place '+track.name+' at the current timeline playhead');
    button.addEventListener('click',()=>{
      track.offset=Math.max(0,Number(timelinePlayhead)||0);
      track.placementPending=false;track.mute=false;
      const mute=$('.studio-mute',track.element);if(mute){mute.classList.remove('is-active');mute.setAttribute('aria-pressed','false');}
      button.remove();invalidateMasterQC();drawTimeline();updateGraph();scheduleCloudAutosave();
      setStatus(track.name+' placed at '+track.offset.toFixed(2)+' seconds. You can now drag, trim, split and fade this vocal on the timeline.');
    });
    actions.append(button);
  }
  function addVocalFiles(){
    const input=$('#studio-vocal-files'),files=Array.from(input.files||[]);
    if(!files.length){setStatus('Choose your vocal recordings first. Select Lead Vocal, Backup Vocal 1 and Backup Vocal 2 together when available.',true);return false;}
    const valid=files.filter(file=>/\.(wav|mp3|flac|m4a|ogg|aac|opus)$/i.test(file.name));
    if(valid.length!==files.length){setStatus('Choose supported WAV, MP3, FLAC, M4A, OGG, AAC or OPUS vocal files.',true);return false;}
    if(valid.length>3){setStatus('Add up to three performances in one pass: Lead Vocal, Backup Vocal 1 and Backup Vocal 2.',true);return false;}
    if(valid.some(file=>file.size>50*1024*1024)){setStatus('Each vocal file must be 50 MiB or smaller for private cloud storage.',true);return false;}
    if(valid.reduce((total,file)=>total+file.size,0)>500*1024*1024){setStatus('The selected vocal uploads exceed the 500 MB batch limit.',true);return false;}
    if(tracks.length+valid.length>40){setStatus('A production session can contain up to 40 tracks.',true);return false;}
    const ordered=assignVocalSlots(valid);
    const added=[];
    try{
      ordered.forEach(({file,slot})=>{
        const url=URL.createObjectURL(file);
        let track;
        try{track=makeTrack(file,url,'local-vocal');}
        catch(error){URL.revokeObjectURL(url);throw error;}
        track.name=slot.name;
        track.category='vocals';
        track.role=slot.role;
        track.section=inferVocalSection(file.name);
        track.offset=0;
        track.placementPending=true;
        track.mute=true;
        const muteButton=$('.studio-mute',track.element);if(muteButton){muteButton.classList.add('is-active');muteButton.setAttribute('aria-pressed','true');}
        track.trimStart=0;
        track.trimEnd=null;
        $('.studio-track-top strong',track.element).textContent=track.name;
        $('.studio-category',track.element).value='vocals';
        $('.studio-role',track.element).value=slot.role;
        $('.studio-section',track.element).value=track.section;
        $('.studio-vocal-fx',track.element).hidden=false;
        $('.studio-export-dry',track.element).hidden=false;
        addVocalPlacementControl(track);
        $('#studio-vocal-list').append(track.element);
        if(slot.role==='lead'){
          applyPluginPreset(track,'lead');
        }else{
          const pan=slot.name==='Backup Vocal 1'?-0.18:0.18;
          const panControl=$('[data-p="pan"]',track.element);
          if(panControl){panControl.value=String(pan);panControl.dispatchEvent(new Event('input'));}
          applyPluginPreset(track,'backing');
        }
        added.push(track);
      });
    }catch(error){
      added.forEach(track=>removeTrack(track.id));
      setStatus('The vocal tracks could not all be added. No partial vocal batch was kept: '+error.message,true);
      return false;
    }
    input.value='';
    showConsole('vocals');
    $('#vocal-track-filter').value='all';
    filterTrackLists();
    updateGraph();
    drawTimeline();
    setStatus(added.length+' vocal track(s) added to the vocal review list. They are not placed at 0:00 or mixed automatically. Preview each take, move the timeline playhead to its intended entry point, then choose Place at timeline playhead. Trim and align each vocal after placement.');
    scheduleCloudAutosave();
    return true;
  }
  async function loginStudio(){
    const button=$('#studio-login');button.disabled=true;button.textContent='Signing in…';
    try{
      let response=null,lastNetworkError=null;
      for(let attempt=1;attempt<=3;attempt++){
        try{
          response=await fetch(apiBaseForStudio()+'/api/auth/login',{
            method:'POST',
            headers:{'Content-Type':'application/json','Accept':'application/json','apikey':window.STEM_SUPABASE_KEY||''},
            body:JSON.stringify({username:$('#studio-login-user').value,password:$('#studio-login-pass').value})
          });
          break;
        }catch(error){
          lastNetworkError=error;
          if(attempt<3)await new Promise(resolve=>setTimeout(resolve,500*attempt));
        }
      }
      if(!response)throw lastNetworkError||new Error('STEM sign-in service could not be reached.');
      const responseText=await response.text();
      let data;
      try{data=JSON.parse(responseText);}catch(_){
        const type=response.headers.get('content-type')||'unknown';
        throw new Error('STEM sign-in service returned '+type+' (HTTP '+response.status+') instead of JSON. Check the published API address and backend deployment.');
      }
      if(!response.ok)throw new Error(data.error||'Sign-in failed.');
      if(!data.token||!data.user)throw new Error('STEM sign-in response did not include an account session.');
      studioToken=data.token;
      try{sessionStorage.setItem('stemSeparationToken',studioToken);sessionStorage.setItem('stemSeparationAccount',JSON.stringify(data.user));}catch(_){}
      setRecordStatus('Signed in. You can record a new take and save it to your private cloud project.');
      $('#studio-account-status').textContent='Signed in as '+data.user.username+'. Your projects are stored privately on STEM servers.';
      $('#studio-logout').hidden=false;button.hidden=true;
      setStudioAccountPanel(false);const menu=$('.studio-menu');if(menu)menu.open=false;
      // Authentication is successful even if the project list has a temporary
      // network problem. Keep the session and let the library refresh retry.
      try{
        await refreshProjectPickers();
        setStatus('Signed in. Your private cloud project library is ready.');
      }catch(error){
        setStatus('Signed in, but your saved-project list could not refresh yet: '+error.message,true);
      }
      scheduleCloudAutosave();
    }catch(error){
      studioToken=null;
      setStatus('STEM sign-in failed: '+error.message,true);
      $('#studio-account-status').textContent=error.message;
    }finally{
      button.disabled=false;button.textContent='Sign in to save projects';
    }
  }
  async function logoutStudio(){try{if(studioToken)await studioApi('/api/auth/logout',{method:'POST'});}catch(_){}studioToken=null;setRecordStatus('Sign in to save your take online. Choose Record my voice when you are ready.',true);const menu=$('.studio-menu');if(menu)menu.open=true;setStudioAccountPanel(true);try{sessionStorage.removeItem('stemSeparationToken');sessionStorage.removeItem('stemSeparationAccount');}catch(_){}$('#studio-login').hidden=false;$('#studio-logout').hidden=true;$('#studio-account-status').textContent='Signed out. Sign in to access your private cloud projects.';await refreshProjectPickers();}
  async function refreshProjectPickers(){
    const library=$('#studio-vocal-library'),masterSelect=$('#studio-master-session');
    if(!studioToken){[library,masterSelect].forEach(select=>{if(select){select.replaceChildren();const o=document.createElement('option');o.disabled=true;o.textContent='Sign in to view your private cloud projects';select.append(o);}});return;}
    let response=null,lastError=null;
    for(let attempt=1;attempt<=3;attempt++){
      try{response=await studioApi('/api/studio/projects');break;}
      catch(error){lastError=error;if(attempt<3)await new Promise(resolve=>setTimeout(resolve,400*attempt));}
    }
    if(!response)throw lastError||new Error('Could not reach the private project library.');
    const data=await response.json();if(!response.ok)throw new Error(data.error||'Could not load saved projects.');
    const projects=Array.isArray(data.projects)?data.projects:[];
    if(library){library.replaceChildren();projects.forEach(project=>{const option=document.createElement('option');option.value=project.id;option.textContent=project.name+' · '+project.trackCount+' track(s)';library.append(option);});if(!projects.length){const o=document.createElement('option');o.disabled=true;o.textContent='No saved cloud projects yet';library.append(o);}}
    if(masterSelect){masterSelect.replaceChildren();projects.forEach(project=>{const option=document.createElement('option');option.value=project.id;option.textContent=project.name+' · '+new Date(project.updatedAt).toLocaleString();masterSelect.append(option);});if(!projects.length){const o=document.createElement('option');o.disabled=true;o.textContent='No saved projects yet';masterSelect.append(o);}}
  }
  async function loadCompletedJob(){const id=$('#studio-completed-jobs').value;if(!id||!window.STEMJobs?.load){setStatus('Choose a completed song from the list first.',true);return;}const button=$('#studio-completed-load');button.disabled=true;button.textContent='Loading stems…';try{const data=await window.STEMJobs.load(id),stems=data.files||[],assets=(data.studioAssets||[]).filter(item=>item.streamUrl||item.downloadUrl).map(asset=>({...asset,stem:'vocals',track:asset.fileName||'Vocal composite',generated:true,streamUrl:asset.streamUrl||asset.downloadUrl}));if(!stems.length&&!assets.length)throw new Error('The finished job has no audio stems to load.');if(stems.length)addStemTracks(stems,apiBaseForStudio());if(assets.length)addStemTracks(assets,assets[0].streamUrl.startsWith('http')?'':apiBaseForStudio());showConsole('vocals');$('#vocal-track-filter').value='all';filterTrackLists();setStatus('Loaded '+(stems.length+assets.length)+' finished-song audio tracks into the Vocal Console. These are the source stems from the completed job; review them before processing.');}catch(error){setStatus('Could not load finished song: '+error.message,true);}finally{button.disabled=false;button.textContent='Load finished song stems';}}
  function apiBaseForStudio(){return String(window.STEM_API_BASE||'').replace(/\/$/,'');}
  async function loadVocalLibrarySelection(){
    const selected=Array.from($('#studio-vocal-library').selectedOptions||[]).filter(o=>!o.disabled).map(o=>o.value);
    if(!selected.length){setStatus('Select a saved cloud project first.',true);return;}
    try{for(const id of selected)await restoreSettings(id,'vocals');showConsole('vocals');$('#vocal-track-filter').value='all';filterTrackLists();}
    catch(error){setStatus('Could not load cloud project: '+error.message,true);}
  }
  function timelineScale(){return timelineZoom;}
  function effectiveTrimEnd(t){const end=t.trimEnd!==null&&t.trimEnd!==undefined&&Number.isFinite(Number(t.trimEnd))?Number(t.trimEnd):(Number.isFinite(t.audio.duration)?t.audio.duration:30);return Math.max(Number(t.trimStart)||0,end);}
  function effectiveTrackDuration(t){return Math.max(.05,effectiveTrimEnd(t)-(Number(t.trimStart)||0));}
  function updateTimelineSelection(){const t=tracks.find(x=>x.id===selectedTimelineTrackId),label=$('#studio-timeline-selection');if(label)label.textContent=t?'Selected: '+t.name+' · '+effectiveTrackDuration(t).toFixed(2)+' s':'Select a clip to edit';['studio-trim-left','studio-trim-right','studio-trim-reset','studio-clip-nudge-left','studio-clip-nudge-right','studio-clip-split','studio-clip-duplicate','studio-clip-delete','studio-fade-in','studio-fade-out'].forEach(id=>{const b=$('#'+id);if(b)b.disabled=!t;});if(t){$('#studio-fade-in').value=String(t.fadeIn||0);$('#studio-fade-out').value=String(t.fadeOut||0);$('#studio-fade-in-out').textContent=(t.fadeIn||0).toFixed(2)+'s';$('#studio-fade-out-out').textContent=(t.fadeOut||0).toFixed(2)+'s';}}
  function trimSelectedAtPlayhead(edge){const t=tracks.find(x=>x.id===selectedTimelineTrackId);if(!t)return;pushUndo();const sourceAt=(Number(t.trimStart)||0)+timelinePlayhead-(Number(t.offset)||0);if(edge==='left'){if(sourceAt<=(Number(t.trimStart)||0)+.05||sourceAt>=effectiveTrimEnd(t)-.05){setStatus('Place the playhead inside the selected clip before trimming its start.',true);return;}t.trimStart=Math.max(0,sourceAt);t.offset=Math.max(0,timelinePlayhead);}else{if(sourceAt<=(Number(t.trimStart)||0)+.05){setStatus('Move the playhead inside the selected clip before trimming its end.',true);return;}t.trimEnd=Math.min(Number.isFinite(t.audio.duration)?t.audio.duration:sourceAt,sourceAt);}invalidateMasterQC();drawTimeline();setStatus('Clip '+(edge==='left'?'start':'end')+' trimmed at '+fmt(timelinePlayhead)+'. Original audio is preserved; save the project to keep this crop.');}
  function resetSelectedCrop(){const t=tracks.find(x=>x.id===selectedTimelineTrackId);if(!t)return;pushUndo();t.offset=Math.max(0,(Number(t.offset)||0)-(Number(t.trimStart)||0));t.trimStart=0;t.trimEnd=null;invalidateMasterQC();drawTimeline();setStatus('Crop reset for '+t.name+'.');}
  function nudgeSelectedClip(delta){const t=tracks.find(x=>x.id===selectedTimelineTrackId);if(!t)return;pushUndo();t.offset=clamp(Math.round((t.offset+delta)*100)/100,0,3600);invalidateMasterQC();drawTimeline();setStatus(t.name+' moved '+(delta<0?'earlier':'later')+'.');}
  function setSelectedFade(key,value){const t=tracks.find(x=>x.id===selectedTimelineTrackId);if(!t)return;if(!t._fadeHistory){pushUndo();t._fadeHistory=true;setTimeout(()=>{t._fadeHistory=false;},500);}t[key]=clamp(Number(value)||0,0,Math.min(5,effectiveTrackDuration(t)));const out=$('#studio-'+(key==='fadeIn'?'fade-in':'fade-out')+'-out');if(out)out.textContent=t[key].toFixed(2)+'s';const clip=$('.studio-timeline-clip[data-track="'+t.id+'"]'),mark=clip?.querySelector(key==='fadeIn'?'.studio-clip-fade-in':'.studio-clip-fade-out');if(mark)mark.style.width=(t[key]/effectiveTrackDuration(t)*100)+'%';invalidateMasterQC();if(t.nodes?.clipGain)applyLiveClipFade(t);}
  function applyLiveClipFade(t){if(!ctx||!t.nodes?.clipGain)return;const g=t.nodes.clipGain.gain,now=ctx.currentTime,playing=playbackMode==='session'||playbackMode==='preview',globalNow=playing?timelinePlayhead:0,local=globalNow-(Number(t.offset)||0),fi=Math.min(effectiveTrackDuration(t),Math.max(0,Number(t.fadeIn)||0)),fo=Math.min(effectiveTrackDuration(t),Math.max(0,Number(t.fadeOut)||0)),dur=effectiveTrackDuration(t);g.cancelScheduledValues(now);if(!playing){g.setValueAtTime(1,now);return;}if(local<0){const start=now-local;g.setValueAtTime(0,now);if(fi)g.linearRampToValueAtTime(1,start+fi);else g.setValueAtTime(1,start);}else if(fi&&local<fi){g.setValueAtTime(local/fi,now);g.linearRampToValueAtTime(1,now+(fi-local));}else g.setValueAtTime(1,now);if(fo){const fadeStart=Number(t.offset)+dur-fo;if(globalNow<fadeStart)g.setValueAtTime(1,now+fadeStart-globalNow);g.linearRampToValueAtTime(0,now+Math.max(0,Number(t.offset)+dur-globalNow));}}
  function refreshClonedTrack(t){if(t.element){const title=$('.studio-track-top strong',t.element);if(title)title.textContent=t.name;$('.studio-category',t.element).value=t.category;$('.studio-role',t.element).value=t.role;$('.studio-section',t.element).value=t.section;$('.studio-vocal-fx',t.element).hidden=t.category!=='vocals';$('.studio-export-dry',t.element).hidden=t.category!=='vocals';renderPluginRack(t,t.element);}if(ctx)graph();filterTrackLists();updateCount();}
  function splitSelectedClip(){const t=tracks.find(x=>x.id===selectedTimelineTrackId);if(!t)return;pushUndo();const sourceAt=(Number(t.trimStart)||0)+timelinePlayhead-(Number(t.offset)||0);if(sourceAt<=(Number(t.trimStart)||0)+.05||sourceAt>=effectiveTrimEnd(t)-.05){setStatus('Place the playhead inside the selected clip to split it.',true);return;}const oldEnd=t.trimEnd;t.trimEnd=sourceAt;const next=makeTrack(t.file,t.url,'clip-split');Object.assign(next,Object.fromEntries(Object.keys(t).filter(k=>!['id','audio','nodes','element','file','url'].includes(k)).map(k=>[k,t[k]])));next.name=t.name+' · Split';next.trimStart=sourceAt;next.trimEnd=oldEnd;next.offset=timelinePlayhead;next.fadeIn=0;next.fadeOut=t.fadeOut||0;t.fadeOut=0;refreshClonedTrack(next);selectedTimelineTrackId=next.id;invalidateMasterQC();drawTimeline();updateGraph();setStatus('Clip split at '+fmt(timelinePlayhead)+'. Both sections remain editable. Save the session to keep the split.');}
  function duplicateSelectedClip(){const t=tracks.find(x=>x.id===selectedTimelineTrackId);if(!t)return;pushUndo();const next=makeTrack(t.file,t.url,'clip-duplicate');const copy={...t};delete copy.id;delete copy.audio;delete copy.nodes;delete copy.element;delete copy.file;delete copy.url;Object.assign(next,copy);next.name=t.name+' · Copy';next.offset=t.offset+effectiveTrackDuration(t)+.25;refreshClonedTrack(next);selectedTimelineTrackId=next.id;invalidateMasterQC();drawTimeline();updateGraph();setStatus('Created an independent editable copy of '+t.name+'.');}
  function deleteSelectedClip(){const i=tracks.findIndex(x=>x.id===selectedTimelineTrackId);if(i<0)return;pushUndo();const [t]=tracks.splice(i,1);t.audio.pause();if(t.nodes){try{t.nodes.source?.stop();}catch(_){}Object.values(t.nodes).forEach(n=>{try{n?.disconnect?.();}catch(_){}});(t.nodes.rackNodes||[]).forEach(n=>{try{n?.stop?.();n?.disconnect?.();}catch(_){}});}t.element?.remove();selectedTimelineTrackId=tracks[Math.min(i,tracks.length-1)]?.id||null;invalidateMasterQC();drawTimeline();updateGraph();updateCount();setStatus('Removed timeline clip '+t.name+'. Original uploaded file remains in the cloud project until you save the updated session.');}
  function timelineLabelWidth(){return window.innerWidth<=650?112:136;}
  function drawTimeline(){
    const lanes=$('#studio-timeline-lanes'),grid=$('#studio-timeline-grid'),ruler=$('#studio-timeline-ruler');
    if(!lanes||!grid||!ruler)return;
    const arrangedTracks=tracks.filter(t=>!t.placementPending);
    const longest=Math.max(60,...arrangedTracks.map(t=>effectiveTrackDuration(t)+Math.max(0,t.offset||0)));
    const width=Math.max(1200,Math.ceil(Math.min(3600,longest+10)*timelineScale()));
    grid.style.width=(timelineLabelWidth()+width)+'px';
    ruler.style.width=width+'px';ruler.replaceChildren();
    const tickStep=timelineScale()>=48?5:10;
    for(let sec=0;sec<=Math.min(3600,longest+10);sec+=tickStep){
      const tick=document.createElement('span');tick.className='studio-timeline-tick';tick.style.left=(sec*timelineScale())+'px';tick.textContent=fmt(sec);ruler.append(tick);
    }
    lanes.replaceChildren();
    if(!arrangedTracks.length){const empty=document.createElement('div');empty.className='studio-timeline-empty';empty.textContent=tracks.some(t=>t.placementPending)?'Your three vocal takes are in the review list above. Move the playhead and place each vocal when you are ready.':'Add audio tracks to create your arrangement.';lanes.append(empty);}
    arrangedTracks.forEach(t=>{
      const lane=document.createElement('div');lane.className='studio-timeline-lane';lane.dataset.track=t.id;
      const label=document.createElement('div');label.className='studio-timeline-track-label';
      const name=document.createElement('strong');name.textContent=t.name;
      const kind=document.createElement('small');kind.textContent=(t.category||'other')+' · '+Number(t.offset||0).toFixed(2)+' s · '+effectiveTrackDuration(t).toFixed(2)+' s';
      label.append(name,kind);
      const area=document.createElement('div');area.className='studio-timeline-track-area';area.style.width=width+'px';area.style.backgroundSize=timelineScale()+'px 100%';
      const clip=document.createElement('button');clip.type='button';clip.className='studio-timeline-clip';clip.dataset.track=t.id;
      const seconds=effectiveTrackDuration(t);clip.style.left=(Math.max(0,t.offset||0)*timelineScale())+'px';clip.style.width=Math.max(30,seconds*timelineScale())+'px';clip.classList.toggle('is-selected',t.id===selectedTimelineTrackId);clip.title='Drag body to move · drag left/right edge to crop '+t.name;const leftHandle=document.createElement('span');leftHandle.className='studio-clip-trim-handle is-left';leftHandle.dataset.edge='left';leftHandle.setAttribute('aria-label','Trim clip start');const rightHandle=document.createElement('span');rightHandle.className='studio-clip-trim-handle is-right';rightHandle.dataset.edge='right';rightHandle.setAttribute('aria-label','Trim clip end');const fadeInMark=document.createElement('span');fadeInMark.className='studio-clip-fade-in';fadeInMark.style.width=(Math.min(1,(t.fadeIn||0)/seconds)*100)+'%';const fadeOutMark=document.createElement('span');fadeOutMark.className='studio-clip-fade-out';fadeOutMark.style.width=(Math.min(1,(t.fadeOut||0)/seconds)*100)+'%';const wave=document.createElement('span');wave.className='studio-timeline-wave';const caption=document.createElement('strong');caption.textContent=t.name;clip.append(leftHandle,fadeInMark,wave,caption,fadeOutMark,rightHandle);area.append(clip);lane.append(label,area);lanes.append(lane);
    });
    const playhead=$('#studio-timeline-playhead');if(playhead)playhead.style.left=(timelineLabelWidth()+timelinePlayhead*timelineScale())+'px';
    const zoomLabel=$('#studio-timeline-zoom-label');if(zoomLabel)zoomLabel.textContent=(timelineZoom/24).toFixed(2).replace(/0+$/,'').replace(/\.$/,'')+'×';updateTimelineSelection();
  }
  function setTimelineZoom(next){
    const scroll=$('#studio-timeline-scroll'),old=timelineZoom,anchor=scroll?scroll.scrollLeft+scroll.clientWidth/2:0;
    timelineZoom=clamp(next,8,96);drawTimeline();
    if(scroll)scroll.scrollLeft=Math.max(0,anchor*(timelineZoom/old)-scroll.clientWidth/2);
  }
  function captureEditState(){return {trackRefs:tracks.slice(),items:tracks.map(t=>({id:t.id,offset:t.offset,trimStart:t.trimStart,trimEnd:t.trimEnd,fadeIn:t.fadeIn,fadeOut:t.fadeOut,level:t.level,plugins:(t.plugins||[]).map(p=>({...p}))}))};}
  function restoreEditState(state){tracks.forEach(t=>t.element?.remove());tracks.splice(0,tracks.length,...state.trackRefs);state.items.forEach(v=>{const t=tracks.find(x=>x.id===v.id);if(t){Object.assign(t,{offset:v.offset,trimStart:v.trimStart,trimEnd:v.trimEnd,fadeIn:v.fadeIn,fadeOut:v.fadeOut,level:v.level,plugins:v.plugins.map(p=>({...p}))});t.element=null;drawTrack(t);}});if(ctx)updateGraph();drawTimeline();updateCount();filterTrackLists();invalidateMasterQC();}
  function updateHistoryButtons(){const u=$('#studio-undo'),r=$('#studio-redo');if(u)u.disabled=!undoStack.length;if(r)r.disabled=!redoStack.length;}
  function pushUndo(){undoStack.push(captureEditState());if(undoStack.length>80)undoStack.shift();redoStack=[];updateHistoryButtons();}
  function undoEdit(){if(!undoStack.length)return;redoStack.push(captureEditState());restoreEditState(undoStack.pop());updateHistoryButtons();setStatus('Undo complete.');}
  function redoEdit(){if(!redoStack.length)return;undoStack.push(captureEditState());restoreEditState(redoStack.pop());updateHistoryButtons();setStatus('Redo complete.');}
  function setLoopRegion(which,value){loopRegion[which]=Math.max(0,Number(value)||0);if(loopRegion.end<=loopRegion.start)loopRegion.end=loopRegion.start+1;$('#studio-loop-a').value=loopRegion.start.toFixed(2);$('#studio-loop-b').value=loopRegion.end.toFixed(2);}
  function applyCrossfade(){const a=tracks.find(x=>x.id===selectedTimelineTrackId);if(!a)return;const b=tracks.filter(x=>x.id!==a.id).sort((x,y)=>x.offset-y.offset).find(x=>x.offset>=a.offset+effectiveTrackDuration(a)-.05);if(!b){setStatus('No following clip found to crossfade with.',true);return;}const overlap=Math.min(3,effectiveTrackDuration(a)/2,effectiveTrackDuration(b)/2);if(overlap<.05)return;pushUndo();a.fadeOut=Math.max(a.fadeOut||0,overlap);b.offset=Math.max(0,a.offset+effectiveTrackDuration(a)-overlap);b.fadeIn=Math.max(b.fadeIn||0,overlap);invalidateMasterQC();drawTimeline();setStatus('Crossfade created between '+a.name+' and '+b.name+'. Adjust fade lengths for a smoother blend.');}
  function seekTimeline(clientX){
    const ruler=$('#studio-timeline-ruler'),scroll=$('#studio-timeline-scroll');if(!ruler||!scroll)return;
    const rect=ruler.getBoundingClientRect(),seconds=clamp((clientX-rect.left+scroll.scrollLeft)/timelineScale(),0,sessionDuration()||3600);
    timelinePlayhead=seconds;if(playbackMode==='session'||playbackMode==='preview'){playbackStartTimeline=seconds;playbackStartCtxTime=ctx?.currentTime||0;tracks.forEach(applyLiveClipFade);syncTimelineAudio();}else tracks.forEach(t=>{try{t.audio.currentTime=Math.min(effectiveTrimEnd(t),(Number(t.trimStart)||0)+Math.max(0,seconds-(Number(t.offset)||0)));}catch(_){}});updateStudioClock();
  }

  const pluginCatalog=[{type:'eq',name:'Parametric EQ',amount:50,frequency:1200},{type:'notch',name:'Notch / feedback remover',amount:50,frequency:1000},{type:'gate',name:'Noise gate (expander-style)',amount:45},{type:'phaser',name:'Phaser',amount:25},{type:'bitcrusher',name:'Bitcrusher / lo-fi',amount:18},{type:'stereodelay',name:'Stereo ping-pong delay',amount:20},{type:'transient',name:'Transient punch / control',amount:40}, {type:'hpf',name:'High-pass filter',amount:25,frequency:80},{type:'lpf',name:'Low-pass filter',amount:65,frequency:12000},{type:'compressor',name:'Compressor',amount:45},{type:'limiter',name:'Limiter',amount:65},{type:'deesser',name:'De-esser',amount:35,frequency:6800},{type:'reverb',name:'Room / plate reverb',amount:22},{type:'delay',name:'Echo / tempo delay',amount:18},{type:'chorus',name:'Chorus',amount:24},{type:'flanger',name:'Flanger',amount:18},{type:'tremolo',name:'Tremolo',amount:18},{type:'autopan',name:'Auto-pan',amount:20},{type:'saturation',name:'Tape saturation',amount:22},{type:'distortion',name:'Distortion',amount:12},{type:'width',name:'Stereo width',amount:50}];
  function createPluginImpulse(c,seconds){const n=Math.max(1,Math.floor(c.sampleRate*(seconds||2))),b=c.createBuffer(2,n,c.sampleRate);for(let ch=0;ch<2;ch++){const d=b.getChannelData(ch);for(let i=0;i<n;i++){const x=Math.sin((i+1)*(ch+1)*12.9898)*43758.5453;d[i]=(x-Math.floor(x))*Math.pow(1-i/n,2.8);}}return b;}
  function createPluginRack(c,input,output,plugins=[]){const nodes=[];let prev=input;const add=n=>(nodes.push(n),n);(plugins||[]).filter(p=>p&&p.enabled!==false).forEach(p=>{const a=clamp(Number(p.amount??50),0,100)/100,f=clamp(Number(p.frequency||1200),20,20000),type=p.type,next=add(c.createGain());if(['eq','hpf','lpf','deesser','notch'].includes(type)){const q=add(c.createBiquadFilter());q.type=type==='hpf'?'highpass':type==='lpf'?'lowpass':type==='notch'?'notch':'peaking';q.frequency.value=type==='deesser'?Math.max(3500,f):f;q.Q.value=type==='notch'?2+a*18:1;q.gain.value=type==='eq'?(a-.5)*24:type==='deesser'?-a*12:0;prev.connect(q);q.connect(next);}else if(type==='compressor'||type==='limiter'||type==='transient'||type==='gate'){const q=add(c.createDynamicsCompressor());q.threshold.value=type==='limiter'?-1:type==='gate'?-48+a*30:-6-a*36;q.knee.value=type==='limiter'||type==='gate'?0:12;q.ratio.value=type==='limiter'?20:type==='gate'?1+a*18:type==='transient'?1+a*5:1+a*9;q.attack.value=type==='transient'?.001+.02*(1-a):.003+.03*(1-a);q.release.value=.08+a*.25;prev.connect(q);q.connect(next);}else if(type==='reverb'){const dry=add(c.createGain()),wet=add(c.createGain()),v=add(c.createConvolver());dry.gain.value=1-a*.55;wet.gain.value=a*.65;v.buffer=createPluginImpulse(c,1.1+a*2.4);prev.connect(dry);dry.connect(next);prev.connect(v);v.connect(wet);wet.connect(next);}else if(type==='delay'){const dry=add(c.createGain()),wet=add(c.createGain()),d=add(c.createDelay(2)),fb=add(c.createGain());dry.gain.value=1-a*.35;wet.gain.value=a*.45;d.delayTime.value=.08+a*.42;fb.gain.value=Math.min(.62,a*.58);prev.connect(dry);dry.connect(next);prev.connect(d);d.connect(fb);fb.connect(d);d.connect(wet);wet.connect(next);}else if(type==='chorus'||type==='flanger'){const dry=add(c.createGain()),wet=add(c.createGain()),d=add(c.createDelay(.12)),osc=add(c.createOscillator()),depth=add(c.createGain());dry.gain.value=1-a*.28;wet.gain.value=a*.55;d.delayTime.value=type==='chorus'?.022:.004;osc.frequency.value=type==='chorus'?.22+a*.8:.08+a*.25;depth.gain.value=type==='chorus'?.002+a*.006:.001+a*.004;osc.connect(depth);depth.connect(d.delayTime);osc.start();prev.connect(dry);dry.connect(next);prev.connect(d);d.connect(wet);wet.connect(next);}else if(type==='tremolo'||type==='autopan'){const mod=type==='tremolo'?add(c.createGain()):add(c.createStereoPanner()),osc=add(c.createOscillator()),depth=add(c.createGain());osc.frequency.value=.8+a*6;depth.gain.value=type==='tremolo'?a*.45:a;if(type==='tremolo'){osc.connect(depth);depth.connect(mod.gain);prev.connect(mod);mod.connect(next);}else{osc.connect(depth);depth.connect(mod.pan);prev.connect(mod);mod.connect(next);}osc.start();}else if(type==='saturation'||type==='distortion'){const sh=add(c.createWaveShaper()),curve=new Float32Array(2048),drive=type==='distortion'?1+a*35:1+a*7;for(let i=0;i<curve.length;i++){const x=i*2/(curve.length-1)-1;curve[i]=Math.tanh(x*drive)/Math.tanh(drive);}sh.curve=curve;sh.oversample='4x';prev.connect(sh);sh.connect(next);}else if(type==='phaser'){const dry=add(c.createGain()),wet=add(c.createGain()),f1=add(c.createBiquadFilter()),f2=add(c.createBiquadFilter()),osc=add(c.createOscillator()),depth=add(c.createGain());f1.type=f2.type='allpass';f1.frequency.value=500;f2.frequency.value=1400;osc.frequency.value=.12+a*.9;depth.gain.value=350+a*900;osc.connect(depth);depth.connect(f1.frequency);prev.connect(dry);dry.gain.value=.8;dry.connect(next);prev.connect(f1);f1.connect(f2);f2.connect(wet);wet.gain.value=.35+a*.5;wet.connect(next);osc.start();}else if(type==='bitcrusher'){const sh=add(c.createWaveShaper()),steps=Math.max(8,Math.round(256-a*240)),curve=new Float32Array(2048);for(let i=0;i<curve.length;i++){const x=i*2/(curve.length-1)-1;curve[i]=Math.round(x*steps)/steps;}sh.curve=curve;sh.oversample='none';prev.connect(sh);sh.connect(next);}else if(type==='stereodelay'){const split=add(c.createChannelSplitter(2)),merge=add(c.createChannelMerger(2)),dl=add(c.createDelay(1)),dr=add(c.createDelay(1)),gl=add(c.createGain()),gr=add(c.createGain());dl.delayTime.value=.12+a*.28;dr.delayTime.value=.18+a*.36;gl.gain.value=.35+a*.35;gr.gain.value=.35+a*.35;prev.connect(split);split.connect(dl,0);split.connect(dr,1);dl.connect(gl);dr.connect(gr);gl.connect(merge,0,1);gr.connect(merge,0,0);merge.connect(next);}else if(type==='width'){const split=add(c.createChannelSplitter(2)),merge=add(c.createChannelMerger(2)),ll=add(c.createGain()),lr=add(c.createGain()),rl=add(c.createGain()),rr=add(c.createGain()),w=a*2;ll.gain.value=(1+w)/2;lr.gain.value=(1-w)/2;rl.gain.value=(1-w)/2;rr.gain.value=(1+w)/2;prev.connect(split);split.connect(ll,0);split.connect(lr,1);split.connect(rl,0);split.connect(rr,1);ll.connect(merge,0,0);lr.connect(merge,0,0);rl.connect(merge,0,1);rr.connect(merge,0,1);merge.connect(next);}else prev.connect(next);prev=next;});prev.connect(output);return nodes;}
  function rebuildPluginRack(t){if(!t.nodes?.rackInput||!t.nodes?.rackOutput)return;t.nodes.rackInput.disconnect();(t.nodes.rackNodes||[]).forEach(n=>{try{if(n.stop)n.stop();n.disconnect();}catch(_){}});t.nodes.rackNodes=createPluginRack(ctx,t.nodes.rackInput,t.nodes.rackOutput,t.plugins||[]);}
  function renderPluginRack(t,el){const rack=$('.studio-plugin-list',el);if(!rack)return;rack.replaceChildren();(t.plugins||[]).forEach((p,i)=>{const card=document.createElement('div');card.className='studio-plugin-card';card.draggable=true;const head=document.createElement('div');head.className='studio-plugin-card-head';const name=document.createElement('strong');name.textContent=pluginCatalog.find(x=>x.type===p.type)?.name||p.type;const enabled=document.createElement('input');enabled.type='checkbox';enabled.checked=p.enabled!==false;const remove=document.createElement('button');remove.type='button';remove.textContent='Remove';head.append(name,enabled,remove);const lab=document.createElement('label');lab.textContent='AMOUNT';const amount=document.createElement('input');amount.type='range';amount.min='0';amount.max='100';amount.value=String(p.amount??50);const out=document.createElement('output');out.textContent=amount.value+'%';lab.append(amount,out);const freqLab=document.createElement('label');freqLab.textContent='FREQUENCY';const freq=document.createElement('input');freq.type='range';freq.min='20';freq.max='20000';freq.step='10';freq.value=String(p.frequency||1200);freq.hidden=!['eq','hpf','lpf','deesser','notch'].includes(p.type);freqLab.append(freq);enabled.onchange=()=>{p.enabled=enabled.checked;invalidateMasterQC();rebuildPluginRack(t);};amount.oninput=()=>{p.amount=Number(amount.value);out.textContent=amount.value+'%';invalidateMasterQC();rebuildPluginRack(t);};freq.oninput=()=>{p.frequency=Number(freq.value);invalidateMasterQC();rebuildPluginRack(t);};remove.onclick=()=>{t.plugins.splice(i,1);invalidateMasterQC();renderPluginRack(t,el);rebuildPluginRack(t);};card.ondragstart=e=>{e.dataTransfer.setData('text/plain',String(i));e.dataTransfer.effectAllowed='move';};card.ondragover=e=>{e.preventDefault();};card.ondrop=e=>{e.preventDefault();const from=Number(e.dataTransfer.getData('text/plain'));if(!Number.isInteger(from)||from===i||!t.plugins[from])return;const [item]=t.plugins.splice(from,1);t.plugins.splice(i,0,item);invalidateMasterQC();renderPluginRack(t,el);rebuildPluginRack(t);};card.append(head,lab,freqLab);rack.append(card);});if(!t.plugins?.length){const empty=document.createElement('p');empty.textContent='No insert effects yet. Choose an effect above.';rack.append(empty);}}
  function applyPluginPreset(t,key){const chains={lead:[['eq',58,2800],['compressor',48],['deesser',38,6800],['reverb',12],['delay',8]],backing:[['eq',55,4200],['compressor',38],['chorus',32],['width',72],['reverb',24]],drums:[['hpf',18,35],['eq',62,110],['compressor',72],['saturation',28]],bass:[['hpf',10,30],['eq',54,90],['compressor',65],['saturation',18]],guitar:[['eq',60,3200],['compressor',35],['chorus',18],['reverb',18]],keys:[['eq',58,6500],['width',68],['chorus',20],['reverb',25]]};if(!chains[key]){setStatus('Choose a quick effect chain first.',true);return;}t.plugins=chains[key].map(([type,amount,frequency])=>({id:makeId(),type,amount,frequency:frequency||1200,enabled:true}));invalidateMasterQC();renderPluginRack(t,t.element);if(ctx)rebuildPluginRack(t);setStatus('Inserted '+key+' effect chain on '+t.name+'. Save the cloud project to retain it.');}
  function addTrackPlugin(t,type){const d=pluginCatalog.find(x=>x.type===type);if(!d)return;t.plugins=t.plugins||[];t.plugins.push({id:makeId(),type,amount:d.amount,frequency:d.frequency||1200,enabled:true});invalidateMasterQC();renderPluginRack(t,t.element);if(ctx)rebuildPluginRack(t);setStatus(d.name+' inserted on '+t.name+'. Active in playback and mix render; save the project to retain it.');}
  function drawTrack(t){
    const root=t.category==='vocals'?$('#studio-vocal-list'):$('#studio-track-list'); $('.studio-empty',root)?.remove();
    const el=document.createElement('article'); el.className='studio-track'; el.dataset.track=t.id;
    el.innerHTML=`
      <div class="studio-track-top"><strong></strong><span class="studio-track-time">Loading audio…</span><button type="button" class="studio-remove" aria-label="Remove track">×</button></div>
      <details class="studio-advanced-panel studio-track-tools studio-plugin-rack"><summary>More · Insert effects</summary><div class="studio-plugin-insert"><select class="studio-plugin-select"><optgroup label="Tone"><option value="eq">Parametric EQ</option><option value="notch">Notch / feedback remover</option><option value="hpf">High-pass filter</option><option value="lpf">Low-pass filter</option></optgroup><optgroup label="Dynamics"><option value="gate">Noise gate / expander</option><option value="transient">Transient punch / control</option><option value="compressor">Compressor</option><option value="limiter">Limiter</option><option value="deesser">De-esser</option></optgroup><optgroup label="Space"><option value="reverb">Room / plate reverb</option><option value="delay">Echo / tempo delay</option><option value="stereodelay">Stereo ping-pong delay</option></optgroup><optgroup label="Modulation"><option value="phaser">Phaser</option><option value="chorus">Chorus</option><option value="flanger">Flanger</option><option value="tremolo">Tremolo</option><option value="autopan">Auto-pan</option></optgroup><optgroup label="Harmonics"><option value="bitcrusher">Bitcrusher / lo-fi</option><option value="saturation">Tape saturation</option><option value="distortion">Distortion</option></optgroup><option value="width">Stereo width</option></select><button type="button" class="studio-plugin-add">＋ Insert effect</button></div><div class="studio-plugin-quick"><select class="studio-plugin-preset"><option value="">Quick insert chain…</option><option value="lead">Lead vocal polish</option><option value="backing">Backing vocal wide</option><option value="drums">Drum punch</option><option value="bass">Bass control</option><option value="guitar">Guitar shine</option><option value="keys">Keys space</option></select><button type="button" class="studio-plugin-quick-add">Apply chain</button></div><div class="studio-plugin-list"></div><p class="studio-classification-note">Effects run in rack order, can be bypassed or removed, and are included in playback, track export and final mix render. Built-in STEM processors, not third-party VST/AU binaries.</p></details>
      <div class="studio-track-actions"><button type="button" class="mixer-mini-button studio-preview">▶ Preview</button><button type="button" class="mixer-toggle studio-mute" aria-pressed="false">MUTE</button><button type="button" class="mixer-toggle studio-solo" aria-pressed="false">SOLO</button><button type="button" class="mixer-toggle studio-phase" aria-pressed="false" title="Invert polarity">Ø PHASE</button><span class="studio-source"></span><button type="button" class="mixer-transport-button studio-export-track">Export processed WAV</button><button type="button" class="mixer-transport-button studio-export-dry">Send dry vocal to FL Studio</button></div>
      <details class="studio-advanced-panel studio-track-tools studio-vocal-fx"><summary>Vocal plug-in rack · FL-style enhancement</summary><div class="studio-classification"><label>VOCAL PRESET<select data-vocal-preset><option value="custom">Manual settings</option><option value="studio">Studio polish</option><option value="choir">Choir / ensemble</option><option value="wide">Wide doubles</option><option value="airy">Airy harmony</option><option value="intimate">Intimate lead</option></select></label><p class="studio-classification-note">Built-in real-time and exportable DSP: modulated chorus, stereo doubles, delay, warmth and sibilance softening. These are native STEM effects, not third-party VST plug-ins.</p></div><div class="studio-dynamics">
        <label>CHOIR THICKNESS <input data-p="fxChoir" type="range" min="0" max="100" step="1" value="0"><output>0%</output></label>
        <label>DOUBLE / HARMONY <input data-p="fxDouble" type="range" min="0" max="100" step="1" value="0"><output>0%</output></label>
        <label>STEREO WIDTH <input data-p="fxWidth" type="range" min="0" max="100" step="1" value="0"><output>0%</output></label>
        <label>SLAP / TEMPO DELAY <input data-p="fxDelay" type="range" min="0" max="100" step="1" value="0"><output>0%</output></label>
        <label>SIBILANCE SOFTENING <input data-p="fxDeEss" type="range" min="0" max="100" step="1" value="0"><output>0%</output></label>
        <label>ANALOG WARMTH <input data-p="fxWarmth" type="range" min="0" max="100" step="1" value="0"><output>0%</output></label>
      </div></details>
      <details class="studio-advanced-panel studio-track-tools"><summary>Track identity · role · song section</summary><div class="studio-classification"><label>INSTRUMENT / VOCAL GROUP<select class="studio-category"><option value="vocals">Vocals</option><option value="drums">Drums &amp; percussion</option><option value="bass">Bass</option><option value="guitar">Guitar</option><option value="keys">Piano &amp; keys</option><option value="strings">Strings</option><option value="brass">Brass &amp; winds</option><option value="synth">Synths &amp; electronic</option><option value="other">Other / mixed</option></select></label><label>PART / ROLE<select class="studio-role"><option value="full">Full stem / not separated</option><option value="lead">Lead / main part</option><option value="backing">Backing part</option><option value="harmony">Harmony / doubles</option><option value="adlib">Ad-libs / fills</option><option value="rhythm">Rhythm part</option><option value="solo">Solo / featured part</option><option value="fx">Effects / texture</option></select></label><label>SONG SECTION<select class="studio-section"><option value="full">Full song / entire recording</option><option value="intro">Intro</option><option value="verse1">Verse 1</option><option value="prechorus">Pre-chorus</option><option value="chorus">Chorus</option><option value="verse2">Verse 2</option><option value="bridge">Bridge</option><option value="finalchorus">Final chorus</option><option value="outro">Outro</option><option value="custom">Other / custom section</option></select></label><p class="studio-classification-note">These labels organise and name tracks; they do not split audio into isolated lead, backing, chorus or bridge recordings. The original six-stem vocal output remains one combined vocal stem. Specialist lead, backing, dry and reverb-residual files are separate model estimates; they may overlap and are not guaranteed clean singer-by-singer isolation.</p></div></details>
      <label class="studio-param">LEVEL <input data-p="level" type="range" min="0" max="1.5" step=".01" value=".85"><output>0.85</output></label>
      <label class="studio-param">PAN <input data-p="pan" type="range" min="-1" max="1" step=".01" value="0"><output>C</output></label><label class="studio-param">TIMELINE POSITION <input data-p="offset" type="range" min="0" max="3600" step=".01" value="0"><output>0.00 s</output></label>
      <details class="studio-advanced-panel studio-track-tools"><summary>EQ · filtering</summary><div class="studio-eq"><strong>EQ / FILTER</strong>
        <label>HPF <input data-p="hpf" type="range" min="20" max="400" step="1" value="25"><output>25 Hz</output></label>
        <label>LOW FREQ <input data-p="lowFreq" type="range" min="40" max="400" step="5" value="120"><output>120 Hz</output></label><label>LOW <input data-p="low" type="range" min="-12" max="12" step=".5" value="0"><output>0 dB</output></label>
        <label>MID FREQ <input data-p="midFreq" type="range" min="200" max="8000" step="50" value="1200"><output>1200 Hz</output></label><label>MID Q <input data-p="midQ" type="range" min=".3" max="4" step=".1" value="1"><output>1.0</output></label><label>MID <input data-p="mid" type="range" min="-12" max="12" step=".5" value="0"><output>0 dB</output></label>
        <label>HIGH FREQ <input data-p="highFreq" type="range" min="2000" max="16000" step="100" value="8000"><output>8000 Hz</output></label><label>HIGH <input data-p="high" type="range" min="-12" max="12" step=".5" value="0"><output>0 dB</output></label>
      </div></details>
      <details class="studio-advanced-panel studio-track-tools"><summary>Dynamics · compression</summary><div class="studio-dynamics"><strong>DYNAMICS</strong>
        <label>THRESHOLD <input data-p="threshold" type="range" min="-48" max="0" step="1" value="0"><output>0 dB</output></label>
        <label>RATIO <input data-p="ratio" type="range" min="1" max="12" step=".1" value="1"><output>1.0:1</output></label>
        <label>ATTACK <input data-p="attack" type="range" min="1" max="100" step="1" value="12"><output>12 ms</output></label>
        <label>RELEASE <input data-p="release" type="range" min="30" max="600" step="5" value="180"><output>180 ms</output></label>
      </div></details>
      <details class="studio-advanced-panel studio-track-tools"><summary>Space · reverb send</summary><label class="studio-param">REVERB SEND <input data-p="reverb" type="range" min="0" max=".6" step=".01" value="0"><output>0%</output></label></details>`;
    $('.studio-track-top strong',el).textContent=t.name;
    $('.studio-source',el).textContent=t.source==='separated'?'AI-separated source':'Multitrack input';
    $('.studio-category',el).value=t.category||'other';$('.studio-role',el).value=t.role||'full';$('.studio-section',el).value=t.section||'full';$('[data-vocal-preset]',el).value=t.vocalPreset||'custom';
    $('.studio-category',el).addEventListener('change',e=>{t.category=e.target.value;$('.studio-vocal-fx',el).hidden=t.category!=='vocals';$('.studio-export-dry',el).hidden=t.category!=='vocals';if(t.category!=='vocals')Object.assign(t,{fxChoir:0,fxDouble:0,fxWidth:0,fxDelay:0,fxDeEss:0,fxWarmth:0});updateGraph();filterTrackLists();});
    $('.studio-role',el).addEventListener('change',e=>{t.role=e.target.value;});
    $('.studio-section',el).addEventListener('change',e=>{t.section=e.target.value;});
    $('.studio-track-top button',el).addEventListener('click',()=>removeTrack(t.id));
    $('.studio-preview',el).addEventListener('click',()=>previewTrack(t));
    $('.studio-export-track',el).addEventListener('click',e=>exportTrack(t,e.currentTarget));
    $('.studio-export-dry',el).hidden=t.category!=='vocals';
    $('.studio-export-dry',el).addEventListener('click',e=>exportDryTrack(t,e.currentTarget));
    $('.studio-vocal-fx',el).hidden=t.category!=='vocals';
    $('[data-vocal-preset]',el).addEventListener('change',e=>applyVocalPreset(t,e.target.value,el));
    $('.studio-mute',el).addEventListener('click',e=>{invalidateMasterQC();t.mute=!t.mute;e.currentTarget.classList.toggle('is-active',t.mute);e.currentTarget.setAttribute('aria-pressed',String(t.mute));updateGraph();});
    $('.studio-solo',el).addEventListener('click',e=>{invalidateMasterQC();t.solo=!t.solo;e.currentTarget.classList.toggle('is-active',t.solo);e.currentTarget.setAttribute('aria-pressed',String(t.solo));updateGraph();});
    $('.studio-phase',el).addEventListener('click',e=>{invalidateMasterQC();t.invert=!t.invert;e.currentTarget.classList.toggle('is-active',t.invert);e.currentTarget.setAttribute('aria-pressed',String(t.invert));updateGraph();});
    $$('[data-p]',el).forEach(input=>input.addEventListener('input',()=>{invalidateMasterQC();const key=input.dataset.p;t[key]=Number(input.value);const out=input.parentElement.querySelector('output');out.textContent=key==='pan'?(t.pan===0?'C':t.pan<0?'L '+Math.round(-t.pan*100):'R '+Math.round(t.pan*100)):key==='hpf'||key==='lowFreq'||key==='midFreq'||key==='highFreq'?t[key]+' Hz':key==='midQ'?t.midQ.toFixed(1):key==='threshold'?'−'+Math.abs(t.threshold)+' dB':key==='ratio'?t.ratio.toFixed(1)+':1':key==='attack'||key==='release'?t[key]+' ms':key==='reverb'?Math.round(t.reverb*100)+'%':key==='offset'?t.offset.toFixed(2)+' s':key==='level'?t.level.toFixed(2):key.startsWith('fx')?Math.round(t[key])+'%':t[key]+' dB';updateGraph();if(key==='offset')drawTimeline();}));
    $('#studio-track-list').append(el);
    t.element=el;
    renderPluginRack(t,el);
    $('.studio-plugin-add',el).addEventListener('click',()=>addTrackPlugin(t,$('.studio-plugin-select',el).value));
    $('.studio-plugin-quick-add',el).addEventListener('click',()=>applyPluginPreset(t,$('.studio-plugin-preset',el).value));
    filterTrackLists();
    t.audio.addEventListener('loadedmetadata',()=>{$('.studio-track-time',el).textContent=fmt(t.audio.duration||0);drawTimeline();});
    drawTimeline();
  }
  function $$(s,root=document){return Array.from(root.querySelectorAll(s));}
  function removeTrack(id){const i=tracks.findIndex(t=>t.id===id);if(i<0)return;const [t]=tracks.splice(i,1);invalidateMasterQC();t.audio.pause();if(t.nodes){Object.values(t.nodes).forEach(node=>{try{node&&node.disconnect();}catch(_){}});t.nodes.fx?.voices?.forEach(v=>{try{v.lfo.stop();v.lfo.disconnect();}catch(_){}});Object.values(t.nodes.fx||{}).forEach(group=>{if(Array.isArray(group))group.forEach(item=>Object.values(item).forEach(node=>{try{node?.disconnect?.();}catch(_){}}));else if(group&&typeof group==='object')Object.values(group).forEach(node=>{try{node?.disconnect?.();}catch(_){}});});}if(t.url.startsWith('blob:'))URL.revokeObjectURL(t.url);t.element.remove();updateCount();if(!tracks.some(x=>x.category!=='vocals'))$('#studio-track-list').innerHTML='<div class="studio-empty">No instrument tracks. Use Add selected tracks to add more audio.</div>';if(!tracks.some(x=>x.category==='vocals'))$('#studio-vocal-list').innerHTML='<div class="studio-empty">No vocal tracks. Select vocal files and press Add selected vocal tracks.</div>';drawTimeline();updateGraph();setStatus('Deleted '+t.name+'. '+tracks.length+' track(s) remain. Save the project to keep this change in your cloud session.');}
  function updateCount(){const n=tracks.length, duration=Math.max(0,...tracks.map(t=>Number.isFinite(t.audio.duration)?t.audio.duration+t.offset:0));$('#studio-count').textContent=n+' tracks · '+(duration?fmt(duration)+' longest':'loading durations');}
  function vocalFxCurve(amount){
    const n=256,curve=new Float32Array(n),drive=1+Math.max(0,amount)/100*5;
    for(let i=0;i<n;i++){const x=(i*2)/(n-1)-1;curve[i]=amount>0?Math.tanh(x*drive)/Math.tanh(drive):x;}
    return curve;
  }
  function makeVocalFxChain(audioCtx,input,output,t){
    if(t.category!=='vocals'){input.connect(output);return null;}
    const nodes={};
    const deEss=audioCtx.createBiquadFilter();deEss.type='highshelf';deEss.frequency.value=6800;deEss.gain.value=0;input.connect(deEss);
    const warmth=audioCtx.createWaveShaper();warmth.oversample='2x';warmth.curve=vocalFxCurve(0);deEss.connect(warmth);
    const dry=audioCtx.createGain();dry.gain.value=1;warmth.connect(dry);dry.connect(output);
    nodes.deEss=deEss;nodes.warmth=warmth;nodes.dry=dry;nodes.voices=[];
    for(let i=0;i<3;i++){
      const delay=audioCtx.createDelay(.08),lfo=audioCtx.createOscillator(),depth=audioCtx.createGain(),voiceGain=audioCtx.createGain(),pan=audioCtx.createStereoPanner();
      delay.delayTime.value=.018+i*.007;lfo.type='sine';lfo.frequency.value=.13+i*.08;depth.gain.value=.003;
      lfo.connect(depth);depth.connect(delay.delayTime);warmth.connect(delay);delay.connect(voiceGain);voiceGain.connect(pan);pan.connect(output);lfo.start();
      nodes.voices.push({delay,lfo,depth,voiceGain,pan});
    }
    nodes.doubleDelays=[];
    for(const side of [-1,1]){
      const delay=audioCtx.createDelay(.06),gain=audioCtx.createGain(),pan=audioCtx.createStereoPanner();
      delay.delayTime.value=side<0?.014:.023;warmth.connect(delay);delay.connect(gain);gain.connect(pan);pan.connect(output);
      pan.pan.value=side*.75;nodes.doubleDelays.push({delay,gain,pan,side});
    }
    const echo=audioCtx.createDelay(1),feedback=audioCtx.createGain(),echoWet=audioCtx.createGain();
    echo.delayTime.value=.24;feedback.gain.value=.18;warmth.connect(echo);echo.connect(echoWet);echo.connect(feedback);feedback.connect(echo);echoWet.connect(output);
    nodes.echo={echo,feedback,echoWet};
    nodes.update=(track)=>{
      const choir=Math.max(0,Math.min(100,Number(track.fxChoir)||0))/100;
      const doubler=Math.max(0,Math.min(100,Number(track.fxDouble)||0))/100;
      const width=Math.max(0,Math.min(100,Number(track.fxWidth)||0))/100;
      const delay=Math.max(0,Math.min(100,Number(track.fxDelay)||0))/100;
      const deess=Math.max(0,Math.min(100,Number(track.fxDeEss)||0))/100;
      const warm=Math.max(0,Math.min(100,Number(track.fxWarmth)||0))/100;
      const now=audioCtx.currentTime||0;
      deEss.gain.setTargetAtTime(-7*deess,now,.02);warmth.curve=vocalFxCurve(warm*55);
      (Array.isArray(nodes.voices)?nodes.voices:[]).forEach((v,i)=>{v.depth.gain.setTargetAtTime(.001+choir*.008,now,.02);v.voiceGain.gain.setTargetAtTime(choir*(.12+i*.015),now,.02);v.pan.pan.setTargetAtTime((i-1)*(.45+width*.5),now,.02);});
      (Array.isArray(nodes.doubleDelays)?nodes.doubleDelays:[]).forEach(v=>{v.gain.gain.setTargetAtTime(doubler*(.12+width*.04),now,.02);v.pan.pan.setTargetAtTime(v.side*(.35+width*.6),now,.02);});
      echoWet.gain.setTargetAtTime(delay*.2,now,.02);feedback.gain.setTargetAtTime(.12+delay*.2,now,.02);
    };
    nodes.update(t);return nodes;
  }
  function applyVocalPreset(track,preset,element){
    const presets={custom:{},studio:{fxChoir:8,fxDouble:18,fxWidth:22,fxDelay:8,fxDeEss:35,fxWarmth:18},choir:{fxChoir:88,fxDouble:58,fxWidth:82,fxDelay:12,fxDeEss:20,fxWarmth:12},wide:{fxChoir:38,fxDouble:82,fxWidth:95,fxDelay:8,fxDeEss:22,fxWarmth:8},airy:{fxChoir:58,fxDouble:38,fxWidth:88,fxDelay:16,fxDeEss:32,fxWarmth:8},intimate:{fxChoir:0,fxDouble:8,fxWidth:8,fxDelay:5,fxDeEss:42,fxWarmth:24}};
    if(preset==='custom')return;
    const values=presets[preset]||presets.studio;Object.assign(track,values);track.vocalPreset=preset;
    Object.entries(values).forEach(([key,value])=>{const input=$('[data-p="'+key+'"]',element);if(input){input.value=value;input.dispatchEvent(new Event('input'));}});
    updateGraph();setStatus('Applied '+preset+' vocal rack preset to '+track.name+'. Audition and adjust to suit the recording.');
  }
  function chainFor(t, audioCtx, destination, convolver, masterBus){
    const source=audioCtx.createMediaElementSource(t.audio), vocalSense=audioCtx.createAnalyser(), hp=audioCtx.createBiquadFilter(), low=audioCtx.createBiquadFilter(), mid=audioCtx.createBiquadFilter(), high=audioCtx.createBiquadFilter(), comp=audioCtx.createDynamicsCompressor(), gain=audioCtx.createGain(), pan=audioCtx.createStereoPanner();
    hp.type='highpass';hp.frequency.value=t.hpf;hp.Q.value=.707;
    low.type='lowshelf';low.frequency.value=t.lowFreq;low.gain.value=t.low;
    mid.type='peaking';mid.frequency.value=t.midFreq;mid.Q.value=t.midQ;mid.gain.value=t.mid;
    high.type='highshelf';high.frequency.value=t.highFreq;high.gain.value=t.high;
    comp.threshold.value=t.threshold;comp.knee.value=12;comp.ratio.value=t.ratio;comp.attack.value=t.attack/1000;comp.release.value=t.release/1000;
    gain.gain.value=t.level;pan.pan.value=t.pan;
    vocalSense.fftSize=512;source.connect(vocalSense);source.connect(hp);hp.connect(low);low.connect(mid);mid.connect(high);high.connect(comp);
    const rackInput=audioCtx.createGain(),rackOutput=audioCtx.createGain(),clipGain=audioCtx.createGain();comp.connect(rackInput);const rackNodes=createPluginRack(audioCtx,rackInput,rackOutput,t.plugins||[]);const fx=makeVocalFxChain(audioCtx,rackOutput,gain,t);gain.connect(clipGain);clipGain.connect(pan);pan.connect(destination);
    let send=null;if(convolver&&t.reverb>0){send=audioCtx.createGain();send.gain.value=t.reverb;pan.connect(send);send.connect(convolver);}
    t.nodes={source,vocalSense,hp,low,mid,high,comp,gain,clipGain,pan,send,fx,rackInput,rackOutput,rackNodes};applyLiveClipFade(t);return t.nodes;
  }
  function makeImpulse(audioCtx){const len=Math.floor(audioCtx.sampleRate*1.8), b=audioCtx.createBuffer(2,len,audioCtx.sampleRate);for(let c=0;c<2;c++){const d=b.getChannelData(c);for(let i=0;i<len;i++){const seed=Math.sin((i+1)*(c+1)*12.9898)*43758.5453;d[i]=(seed-Math.floor(seed))*2-1;d[i]*=Math.pow(1-i/len,2.7);}}return b;}
  function graph(){
    const c=audioContext();if(c.state==='suspended')c.resume();
    if(!master){
      master=c.createGain();master.gain.value=Number($('#studio-master-level').value);
      analyser=c.createAnalyser();analyser.fftSize=2048;
      const ml=c.createBiquadFilter(),mm=c.createBiquadFilter(),mh=c.createBiquadFilter();
      ml.type='lowshelf';ml.frequency.value=120;mm.type='peaking';mm.frequency.value=1200;mm.Q.value=1;mh.type='highshelf';mh.frequency.value=8000;
      masterEqNodes={low:ml,mid:mm,high:mh};
      masterGlue=c.createDynamicsCompressor();masterGlue.knee.value=12;masterGlue.attack.value=.02;masterGlue.release.value=.18;
      masterLimiter=c.createDynamicsCompressor();
      masterReverb=c.createConvolver();masterReverb.buffer=makeImpulse(c);
      const verbReturn=c.createGain();verbReturn.gain.value=.18;masterReverb.connect(verbReturn);verbReturn.connect(master);
      master.connect(ml);ml.connect(mm);mm.connect(mh);mh.connect(masterGlue);masterGlue.connect(masterLimiter);masterLimiter.connect(analyser);analyser.connect(c.destination);
      updateMaster();updateLimiter();
    }
    tracks.forEach(t=>{if(!t.nodes)chainFor(t,c,master,masterReverb);});
    updateGraph();
    return c;
  }
  function updateGraph(){
    const solo=tracks.some(t=>t.solo);
    tracks.forEach(t=>{if(!t.nodes)return;const isBacking=t.category!=='vocals',audible=(!t.mute||previewTrackId===t.id)&&(!t.placementPending||previewTrackId===t.id)&&(!solo||t.solo)&&(!backingMuted||!isBacking)&&(!backingSolo||isBacking)&&(!previewTrackId||t.id===previewTrackId);const group=isBacking?backingLevel:1;const duck=isBacking&&duckEnabled?liveDuckGain:1;t.nodes.gain.gain.setTargetAtTime(audible?t.level*group*duck*(t.invert?-1:1):0,ctx.currentTime,.015);t.nodes.pan.pan.setTargetAtTime(t.pan,ctx.currentTime,.015);t.nodes.hp.frequency.setTargetAtTime(t.hpf,ctx.currentTime,.015);t.nodes.low.frequency.setTargetAtTime(t.lowFreq,ctx.currentTime,.015);t.nodes.low.gain.setTargetAtTime(t.low,ctx.currentTime,.015);t.nodes.mid.frequency.setTargetAtTime(t.midFreq,ctx.currentTime,.015);t.nodes.mid.Q.setTargetAtTime(t.midQ,ctx.currentTime,.015);t.nodes.mid.gain.setTargetAtTime(t.mid,ctx.currentTime,.015);t.nodes.high.frequency.setTargetAtTime(t.highFreq,ctx.currentTime,.015);t.nodes.high.gain.setTargetAtTime(t.high,ctx.currentTime,.015);t.nodes.comp.threshold.setTargetAtTime(t.threshold,ctx.currentTime,.015);t.nodes.comp.ratio.setTargetAtTime(t.ratio,ctx.currentTime,.015);t.nodes.comp.attack.setTargetAtTime(t.attack/1000,ctx.currentTime,.015);t.nodes.comp.release.setTargetAtTime(t.release/1000,ctx.currentTime,.015);if(t.nodes.send)t.nodes.send.gain.setTargetAtTime(t.reverb,ctx.currentTime,.015);if(t.nodes.fx?.update)t.nodes.fx.update(t);});
    if(master)master.gain.setTargetAtTime(Number($('#studio-master-level').value),ctx.currentTime,.015);
  }
  function updateLimiter(){if(!masterLimiter)return;const on=$('#studio-limiter').checked;masterLimiter.threshold.setTargetAtTime(on?-1:0,ctx.currentTime,.015);masterLimiter.knee.setTargetAtTime(on?0:20,ctx.currentTime,.015);masterLimiter.ratio.setTargetAtTime(on?20:1,ctx.currentTime,.015);}
  function updateMaster(){if(!master)return;master.gain.setTargetAtTime(Number($('#studio-master-level').value),ctx.currentTime,.015);if(masterEqNodes){masterEqNodes.low.gain.setTargetAtTime(Number($('#master-eq-low').value),ctx.currentTime,.015);masterEqNodes.mid.gain.setTargetAtTime(Number($('#master-eq-mid').value),ctx.currentTime,.015);masterEqNodes.high.gain.setTargetAtTime(Number($('#master-eq-high').value),ctx.currentTime,.015);}if(masterGlue){masterGlue.threshold.setTargetAtTime(Number($('#master-comp-threshold').value),ctx.currentTime,.015);masterGlue.ratio.setTargetAtTime(Number($('#master-comp-ratio').value),ctx.currentTime,.015);}}
  async function waitForTrackReady(t){if(t.audio.readyState>=2)return;await new Promise((resolve,reject)=>{let settled=false;const finish=(error)=>{if(settled)return;settled=true;clearTimeout(timer);t.audio.removeEventListener('canplay',ready);t.audio.removeEventListener('error',failed);error?reject(error):resolve();};const ready=()=>finish();const failed=()=>finish(new Error('Audio could not be decoded for '+t.name+'. Try WAV or MP3.'));const timer=setTimeout(()=>finish(new Error('Timed out loading '+t.name+'. Check the file or cloud connection.')),15000);t.audio.addEventListener('canplay',ready,{once:true});t.audio.addEventListener('error',failed,{once:true});t.audio.load();});}
  function sessionDuration(){return Math.max(0,...tracks.filter(t=>!t.placementPending).map(t=>effectiveTrackDuration(t)+Math.max(0,Number(t.offset)||0)));}
  function activePlaybackTracks(){const solo=tracks.some(t=>t.solo);return tracks.filter(t=>(!t.mute||previewTrackId===t.id)&&(!t.placementPending||previewTrackId===t.id)&&(!solo||t.solo)&&(!previewTrackId||t.id===previewTrackId));}
  function positionTrackAtTimeline(t,seconds){const local=(Number(t.trimStart)||0)+Math.max(0,seconds-(Number(t.offset)||0)),end=effectiveTrimEnd(t);if(seconds<(Number(t.offset)||0)-.015){if(!t.audio.paused)t.audio.pause();return;}if(local>=end-.005){if(!t.audio.paused)t.audio.pause();return;}if(Math.abs((t.audio.currentTime||0)-local)>.18){try{t.audio.currentTime=Math.min(local,end);}catch(_){}}if(t.audio.paused){const c=ctx;if(c?.state==='running')t.audio.play().catch(error=>setStatus('Could not start '+t.name+': '+error.message,true));}}
  function syncTimelineAudio(){const active=activePlaybackTracks();tracks.forEach(t=>{if(!active.includes(t)){if(!t.audio.paused)t.audio.pause();return;}positionTrackAtTimeline(t,timelinePlayhead);});}
  async function previewTrack(t){try{stopAll(false);const c=graph();if(c.state==='suspended')await c.resume();await waitForTrackReady(t);previewTrackId=t.id;timelinePlayhead=Math.max(0,Number(t.offset)||0);playbackMode='preview';playbackStartTimeline=timelinePlayhead;playbackStartCtxTime=c.currentTime;updateGraph();tracks.forEach(applyLiveClipFade);syncTimelineAudio();$('#studio-play').textContent='Ⅱ Preview playing';setStatus('Previewing only '+t.name+'. The other tracks are excluded from the master output until session playback resumes.');if(raf)cancelAnimationFrame(raf);meterLoop();}catch(e){previewTrackId=null;playbackMode='stopped';updateGraph();setStatus('Track preview could not start: '+e.message,true);}}
  async function playAll(){try{if(!tracks.length)throw new Error('Add at least one audio track before pressing Play.');const c=graph();if(c.state==='suspended')await c.resume();previewTrackId=null;const active=activePlaybackTracks();if(!active.length)throw new Error('All tracks are muted or excluded by Solo. Clear Mute/Solo to hear the session.');await Promise.all(active.map(waitForTrackReady));playbackMode='session';playbackStartTimeline=timelinePlayhead;playbackStartCtxTime=c.currentTime;updateGraph();tracks.forEach(applyLiveClipFade);syncTimelineAudio();const started=active.filter(t=>timelinePlayhead>=(Number(t.offset)||0)-.015&&(!Number.isFinite(t.audio.duration)||timelinePlayhead-(Number(t.offset)||0)<t.audio.duration));if(!started.length&&timelinePlayhead>=sessionDuration())timelinePlayhead=0;playbackStartTimeline=timelinePlayhead;playbackStartCtxTime=c.currentTime;syncTimelineAudio();$('#studio-play').textContent='Ⅱ Playing';setStatus('Session playback · '+active.length+' track(s) in the arrangement. The playhead follows the timeline and respects each clip position.');if(raf)cancelAnimationFrame(raf);meterLoop();}catch(e){tracks.forEach(t=>t.audio.pause());playbackMode='stopped';$('#studio-play').textContent='▶ Play session';setStatus(e.message,true);}}
  function nudgePlayback(delta){timelinePlayhead=clamp(timelinePlayhead+delta,0,sessionDuration());if(playbackMode!=='stopped'){playbackStartTimeline=timelinePlayhead;playbackStartCtxTime=ctx?.currentTime||0;tracks.forEach(applyLiveClipFade);syncTimelineAudio();}else tracks.forEach(t=>{try{t.audio.currentTime=Math.min(effectiveTrimEnd(t),(Number(t.trimStart)||0)+Math.max(0,timelinePlayhead-(Number(t.offset)||0)));}catch(_){}});updateStudioClock();}
  function pauseAll(){if(playbackMode==='stopped')return;if(ctx&&playbackMode!=='stopped')timelinePlayhead=clamp(playbackStartTimeline+(ctx.currentTime-playbackStartCtxTime),0,sessionDuration());tracks.forEach(t=>t.audio.pause());playbackMode='paused';if(raf)cancelAnimationFrame(raf);$('#studio-play').textContent='▶ Resume session';updateStudioClock();setStatus('Playback paused at '+fmt(timelinePlayhead)+'. Resume continues from this timeline position.');}
  function seekAll(){const duration=sessionDuration();timelinePlayhead=Number($('#studio-seek').value)/1000*duration;if(playbackMode==='session'||playbackMode==='preview'){playbackStartTimeline=timelinePlayhead;playbackStartCtxTime=ctx?.currentTime||0;tracks.forEach(applyLiveClipFade);syncTimelineAudio();}else tracks.forEach(t=>{try{t.audio.currentTime=Math.min(effectiveTrimEnd(t),(Number(t.trimStart)||0)+Math.max(0,timelinePlayhead-(Number(t.offset)||0)));}catch(_){}});updateStudioClock();}
  function updateStudioClock(){const duration=sessionDuration();if(playbackMode==='session'||playbackMode==='preview'){const elapsed=(ctx?.currentTime||playbackStartCtxTime)-playbackStartCtxTime;timelinePlayhead=clamp(playbackStartTimeline+elapsed,0,duration);if(loopRegion.enabled&&loopRegion.end>loopRegion.start&&timelinePlayhead>=loopRegion.end){timelinePlayhead=loopRegion.start;playbackStartTimeline=timelinePlayhead;playbackStartCtxTime=ctx?.currentTime||0;syncTimelineAudio();}}$('#studio-clock').textContent=fmt(timelinePlayhead)+' / '+fmt(duration);$('#studio-seek').value=duration?String(Math.round(timelinePlayhead/duration*1000)):'0';const playhead=$('#studio-timeline-playhead');if(playhead)playhead.style.left=(timelineLabelWidth()+timelinePlayhead*timelineScale())+'px';}
  function stopAll(reset=true){tracks.forEach(t=>{t.audio.pause();if(reset){try{t.audio.currentTime=0;}catch(_){}}});if(raf)cancelAnimationFrame(raf);playbackMode='stopped';previewTrackId=null;if(reset)timelinePlayhead=0;$('#studio-play').textContent='▶ Play session';updateGraph();updateStudioClock();setStatus(reset?'Playback stopped. Timeline returned to 0:00.':'Previous playback stopped.');}
  function meterLoop(){if(!analyser)return;const vocalTracks=tracks.filter(t=>t.category==='vocals'&&!t.mute&&t.nodes?.vocalSense&&(!tracks.some(x=>x.solo)||t.solo));let vocalRms=0;if(duckEnabled&&vocalTracks.length){for(const t of vocalTracks){const d=new Float32Array(t.nodes.vocalSense.fftSize);t.nodes.vocalSense.getFloatTimeDomainData(d);let sum=0;for(let i=0;i<d.length;i++)sum+=d[i]*d[i];vocalRms=Math.max(vocalRms,Math.sqrt(sum/d.length));}}const vocalDb=20*Math.log10(Math.max(vocalRms,1e-8));const reduction=duckEnabled?clamp((vocalDb-duckThreshold)/12,0,1)*duckAmount:0;const target= Math.pow(10,-reduction/20);liveDuckGain+=(target-liveDuckGain)*(target<liveDuckGain?clamp(1-Math.exp(-.016/(duckAttack/1000)),0,1):clamp(1-Math.exp(-.016/(duckRelease/1000)),0,1));tracks.filter(t=>t.category!=='vocals'&&t.nodes?.gain).forEach(t=>{const solo=tracks.some(x=>x.solo);const audible=!t.mute&&(!solo||t.solo)&&(!backingMuted)&&(!backingSolo||t.category!=='vocals')&&(!previewTrackId||t.id===previewTrackId);t.nodes.gain.gain.setTargetAtTime(audible?t.level*backingLevel*liveDuckGain*(t.invert?-1:1):0,ctx.currentTime,.012);});const duckStatus=$('#studio-duck-status');if(duckStatus)duckStatus.textContent=duckEnabled&&vocalTracks.length?'Vocal space active · '+reduction.toFixed(1)+' dB instrumental reduction':'Ready · add or play a vocal to activate automatic ducking.';const data=new Float32Array(analyser.fftSize);analyser.getFloatTimeDomainData(data);let peak=0,sum=0;data.forEach(v=>{peak=Math.max(peak,Math.abs(v));sum+=v*v;});const peakDb=20*Math.log10(Math.max(peak,1e-8)),rmsDb=20*Math.log10(Math.max(Math.sqrt(sum/data.length),1e-8));$('#studio-master-meter').textContent='Peak '+peakDb.toFixed(1)+' dBFS · RMS '+rmsDb.toFixed(1)+' dBFS';const pct=clamp((peakDb+60)/60*100,0,100),fill=$('#studio-output-meter-fill'),meter=$('.studio-output-meter'),warning=$('#studio-clip-warning');if(fill)fill.style.width=pct+'%';if(meter)meter.setAttribute('aria-valuenow',String(Math.round(pct)));if(warning){warning.textContent=peakDb>=-1?'CLIP RISK · Output is at or above −1 dBFS. Reduce track or master gain.':peakDb>=-6?'HEADROOM LOW · Peaks are approaching the ceiling. Check transients.':peakDb>=-12?'Healthy peak margin · Continue checking the mix by ear.':'Low output level · Raise gain only if the source needs it.';warning.classList.toggle('is-danger',peakDb>=-1);warning.classList.toggle('is-warning',peakDb>=-6&&peakDb< -1);}if(playbackMode==='session'||playbackMode==='preview'){const end=sessionDuration();updateStudioClock();syncTimelineAudio();if(timelinePlayhead>=end&&end>0){if(sessionLoop){timelinePlayhead=0;playbackStartTimeline=0;playbackStartCtxTime=ctx.currentTime;syncTimelineAudio();}else{tracks.forEach(t=>t.audio.pause());playbackMode='stopped';previewTrackId=null;$('#studio-play').textContent='▶ Play session';updateGraph();setStatus('Playback reached the end of the arrangement.');}}}raf=requestAnimationFrame(meterLoop);}
  function encodeWav(buffer,bitDepth=24){const channels=buffer.numberOfChannels,rate=buffer.sampleRate,frames=buffer.length,bytes=bitDepth===16?2:3,view=new DataView(new ArrayBuffer(44+frames*channels*bytes));const str=(o,s)=>{for(let i=0;i<s.length;i++)view.setUint8(o+i,s.charCodeAt(i));};str(0,'RIFF');view.setUint32(4,36+frames*channels*bytes,true);str(8,'WAVE');str(12,'fmt ');view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,channels,true);view.setUint32(24,rate,true);view.setUint32(28,rate*channels*bytes,true);view.setUint16(32,channels*bytes,true);view.setUint16(34,bitDepth,true);str(36,'data');view.setUint32(40,frames*channels*bytes,true);let off=44;for(let i=0;i<frames;i++)for(let c=0;c<channels;c++){const x=clamp(buffer.getChannelData(c)[i],-1,1);if(bitDepth===16){view.setInt16(off,Math.round(x<0?x*32768:x*32767),true);off+=2;}else{const v=Math.round(x<0?x*8388608:x*8388607);view.setUint8(off,v&255);view.setUint8(off+1,(v>>8)&255);view.setUint8(off+2,(v>>16)&255);off+=3;}}return new Blob([view],{type:'audio/wav'});}
  function encodeMp3(buffer,bitrate=320){
    if(!window.lamejs?.Mp3Encoder)throw new Error('The MP3 encoder library is unavailable.');
    const channels=buffer.numberOfChannels>1?2:1,rate=buffer.sampleRate;
    const encoder=new window.lamejs.Mp3Encoder(channels,rate,bitrate),leftFloat=buffer.getChannelData(0),rightFloat=channels===2?buffer.getChannelData(1):null;
    const toPcm=(samples,start,end)=>{const pcm=new Int16Array(end-start);for(let i=start;i<end;i++){const value=clamp(samples[i],-1,1);pcm[i-start]=Math.round(value<0?value*32768:value*32767);}return pcm;};
    const chunks=[],frameSize=1152;
    for(let start=0;start<buffer.length;start+=frameSize){
      const end=Math.min(buffer.length,start+frameSize),left=toPcm(leftFloat,start,end),encoded=channels===2?encoder.encodeBuffer(left,toPcm(rightFloat,start,end)):encoder.encodeBuffer(left);
      if(encoded?.length)chunks.push(new Uint8Array(encoded));
    }
    const tail=encoder.flush();if(tail?.length)chunks.push(new Uint8Array(tail));
    if(!chunks.length)throw new Error('MP3 encoder returned an empty file.');
    return new Blob(chunks,{type:'audio/mpeg'});
  }
  async function buildVocalComposite(kind){
    const button=$('#studio-build-'+kind);
    const original=button.textContent;
    button.disabled=true;button.textContent='Building WAV…';
    try{
      const vocalTracks=tracks.filter(t=>t.category==='vocals'&&!/(?:choir|chorus)[ _-]*(?:composite|enhancement)/i.test(t.name)&&!t.mute);
      const labelledBacking=vocalTracks.filter(t=>t.role==='backing'||t.role==='harmony'||t.role==='adlib'||t.section==='chorus'||t.section==='finalchorus');
      const selected=kind==='choir'?vocalTracks:(labelledBacking.length?labelledBacking:vocalTracks);
      const syntheticChorus=kind==='chorus'&&!labelledBacking.length;
      if(!selected.length)throw new Error('No vocal audio is loaded. Load a completed vocal stem or upload one or more vocal recordings first.');
      const decoded=await Promise.all(selected.map(async t=>{
        const response=await fetch(t.url);
        if(!response.ok)throw new Error('Could not read vocal track '+t.name+'.');
        return audioContext().decodeAudioData(await response.arrayBuffer());
      }));
      const Offline=window.OfflineAudioContext||window.webkitOfflineAudioContext;
      if(!Offline)throw new Error('Offline audio rendering is not supported in this browser.');
      const rate=Math.max(48000,...decoded.map(b=>b.sampleRate));
      const duration=Math.max(...selected.map(t=>effectiveTrackDuration(t)+Math.max(0,t.offset)));
      if(duration>60*20)throw new Error('Vocal composite exceeds the 20-minute browser render limit. Split the session into sections.');
      const frames=Math.ceil(duration*rate);
      const sourceSamples=decoded.reduce((n,b)=>n+b.length*b.numberOfChannels,0);
      if(sourceSamples>120000000)throw new Error('Vocal source set is too large for safe browser rendering. Render fewer or shorter takes.');
      const off=new Offline(2,frames,rate);
      const bus=off.createGain();bus.gain.value=1/Math.max(1,Math.sqrt(selected.length));
      const limiter=off.createDynamicsCompressor();limiter.threshold.value=-1;limiter.knee.value=0;limiter.ratio.value=20;limiter.attack.value=.003;limiter.release.value=.15;
      bus.connect(limiter);limiter.connect(off.destination);
      selected.forEach((track,index)=>{
        const source=off.createBufferSource();source.buffer=decoded[index];
        const gain=off.createGain();gain.gain.value=track.level*(track.invert?-1:1);
        const pan=off.createStereoPanner();pan.pan.value=track.pan;
        source.connect(gain);
        const rackOutput=off.createGain();createPluginRack(off,gain,rackOutput,track.plugins||[]);
        const enhanced={...track,category:'vocals',fxChoir:Math.max(Number(track.fxChoir)||0,kind==='choir'?84:syntheticChorus?78:55),fxDouble:Math.max(Number(track.fxDouble)||0,kind==='choir'?58:syntheticChorus?54:38),fxWidth:Math.max(Number(track.fxWidth)||0,kind==='choir'?82:syntheticChorus?78:55),fxDelay:Math.max(Number(track.fxDelay)||0,syntheticChorus?10:6)};
        makeVocalFxChain(off,rackOutput,pan,enhanced);pan.connect(bus);
        source.start(Math.max(0,track.offset),Number(track.trimStart)||0,effectiveTrackDuration(track));
      });
      const rendered=await off.startRendering();
      let peak=0;
      for(let channel=0;channel<rendered.numberOfChannels;channel++){
        const samples=rendered.getChannelData(channel);
        for(let i=0;i<samples.length;i++)peak=Math.max(peak,Math.abs(samples[i]));
      }
      if(peak>0.8912509){
        const attenuation=0.8912509/peak;
        for(let channel=0;channel<rendered.numberOfChannels;channel++){
          const samples=rendered.getChannelData(channel);
          for(let i=0;i<samples.length;i++)samples[i]*=attenuation;
        }
      }
      const blob=encodeWav(rendered,24);
      const label=kind==='choir'?'choir':'chorus';
      const filename='STEM_'+(syntheticChorus?'chorus_enhancement_layer':label+'_composite')+'_24bit.wav';
      download(blob,filename);
      const url=URL.createObjectURL(blob);
      const generated=makeTrack({name:filename},url,'generated');
      generated.category='vocals';generated.role=kind==='chorus'?'backing':'full';generated.section=kind==='chorus'?'chorus':'full';
      $('.studio-category',generated.element).value='vocals';$('.studio-role',generated.element).value=generated.role;$('.studio-section',generated.element).value=generated.section;
      setStatus((kind==='choir'?'Choir':'Chorus')+' '+(syntheticChorus?'enhancement layer':'composite')+' created from '+selected.length+' vocal track(s), with modulation, stereo doubles and controlled width. '+(syntheticChorus?'No backing tracks were labelled, so this is an effect-generated chorus layer from the available vocal stem; it does not isolate or invent separate singers.':'Labelled backing and harmony tracks were used.')+' Exported as 24-bit WAV. Check timing, phase, pitch and balance before mixing.');
      scheduleCloudAutosave();
    }catch(error){window.__STEM_LAST_COMPOSITE_ERROR={kind,message:error?.message||String(error),stack:error?.stack||''};setStatus('Could not create '+kind+' composite: '+(error?.message||String(error)),true);}
    finally{button.disabled=false;button.textContent=original;}
  }
  async function render(){
    if(!tracks.length)throw new Error('Add at least one track before rendering.');
    const renderTracks=tracks.filter(t=>t.source!=='final-master');
    const anySolo=renderTracks.some(t=>t.solo);
    const activeTracks=renderTracks.filter(t=>!t.mute&&(!anySolo||t.solo)&&!(backingMuted&&t.category!=='vocals'&&t.category!=='mixdown')&&!(backingSolo&&t.category==='vocals'));
    if(!activeTracks.length)throw new Error('All tracks are muted. Unmute at least one channel before rendering.');
    const decoded=await Promise.all(activeTracks.map(async t=>{const r=await fetch(t.url);if(!r.ok)throw new Error('Could not read audio track '+t.name+'.');const b=await r.arrayBuffer();return audioContext().decodeAudioData(b);}));
    const rate=Math.max(44100,...decoded.map(b=>b.sampleRate)),duration=Math.max(...activeTracks.map(t=>effectiveTrackDuration(t)+t.offset)),frames=Math.ceil(duration*rate),sourceSamples=decoded.reduce((n,b)=>n+b.length*b.numberOfChannels,0);
    if(sourceSamples>120000000)throw new Error('This active mix is too large for safe browser rendering. Render fewer tracks or shorter sections.');
    if(frames>rate*60*20)throw new Error('Browser offline rendering is limited to 20 minutes per mix. Split longer sessions into sections.');
    const Offline=window.OfflineAudioContext||window.webkitOfflineAudioContext;if(!Offline)throw new Error('Offline rendering is not supported by this browser.');
    const off=new Offline(2,frames,rate),bus=off.createGain();bus.gain.value=Number($('#studio-master-level').value);
    const ml=off.createBiquadFilter(),mm=off.createBiquadFilter(),mh=off.createBiquadFilter();ml.type='lowshelf';ml.frequency.value=120;ml.gain.value=Number($('#master-eq-low').value);mm.type='peaking';mm.frequency.value=1200;mm.Q.value=1;mm.gain.value=Number($('#master-eq-mid').value);mh.type='highshelf';mh.frequency.value=8000;mh.gain.value=Number($('#master-eq-high').value);
    const glue=off.createDynamicsCompressor();glue.threshold.value=Number($('#master-comp-threshold').value);glue.knee.value=12;glue.ratio.value=Number($('#master-comp-ratio').value);glue.attack.value=.02;glue.release.value=.18;
    const limit=off.createDynamicsCompressor(),enabled=$('#studio-limiter').checked;limit.threshold.value=enabled?-1:0;limit.knee.value=enabled?0:20;limit.ratio.value=enabled?20:1;limit.attack.value=.003;limit.release.value=.15;bus.connect(ml);ml.connect(mm);mm.connect(mh);mh.connect(glue);glue.connect(limit);limit.connect(off.destination);
    const rev=off.createConvolver();rev.buffer=makeImpulse(off);const ret=off.createGain();ret.gain.value=.18;rev.connect(ret);ret.connect(bus);
    const vocalIndexes=activeTracks.map((t,i)=>({t,i})).filter(x=>x.t.category==='vocals');
    const duckBlock=Math.max(1,Math.round(rate*.01)),duckFrames=Math.ceil(frames/duckBlock);let duckEnvelope=null;
    if(duckEnabled&&duckAmount>0&&vocalIndexes.length){duckEnvelope=new Float32Array(duckFrames);let smoothed=1;for(let block=0;block<duckFrames;block++){const start=block*duckBlock,end=Math.min(frames,start+duckBlock);let peakRms=0;for(const item of vocalIndexes){const track=item.t,buffer=decoded[item.i],offsetSeconds=track.offset+track.trimStart,a=Math.max(0,Math.floor((start/rate-offsetSeconds)*buffer.sampleRate)),b=Math.min(buffer.length,Math.ceil(Math.min(end/rate-offsetSeconds,effectiveTrackDuration(track))*buffer.sampleRate));if(b<=a)continue;let sum=0,count=0;for(let ch=0;ch<buffer.numberOfChannels;ch++){const data=buffer.getChannelData(ch);for(let j=a;j<b;j+=2){sum+=data[j]*data[j];count++;}}if(count)peakRms=Math.max(peakRms,Math.sqrt(sum/count));}const db=20*Math.log10(Math.max(peakRms,1e-8)),reduction=clamp((db-duckThreshold)/12,0,1)*duckAmount,target=Math.pow(10,-reduction/20),seconds=(end-start)/rate,tc=target<smoothed?duckAttack/1000:duckRelease/1000,alpha=1-Math.exp(-seconds/Math.max(.005,tc));smoothed+=(target-smoothed)*alpha;duckEnvelope[block]=smoothed;}}
    activeTracks.forEach((t,i)=>{const isBacking=t.category!=='vocals'&&t.category!=='mixdown';const src=off.createBufferSource();src.buffer=decoded[i];const hp=off.createBiquadFilter(),lo=off.createBiquadFilter(),mi=off.createBiquadFilter(),hi=off.createBiquadFilter(),co=off.createDynamicsCompressor(),ga=off.createGain(),pa=off.createStereoPanner();hp.type='highpass';hp.frequency.value=t.hpf;lo.type='lowshelf';lo.frequency.value=t.lowFreq;lo.gain.value=t.low;mi.type='peaking';mi.frequency.value=t.midFreq;mi.Q.value=t.midQ;mi.gain.value=t.mid;hi.type='highshelf';hi.frequency.value=t.highFreq;hi.gain.value=t.high;co.threshold.value=t.threshold;co.knee.value=12;co.ratio.value=t.ratio;co.attack.value=t.attack/1000;co.release.value=t.release/1000;ga.gain.value=t.level*(isBacking?backingLevel:1)*(t.invert?-1:1);if(isBacking&&duckEnvelope){ga.gain.setValueAtTime(ga.gain.value,0);for(let block=0;block<duckEnvelope.length;block++){const at=Math.min(frames/rate,(block+1)*duckBlock/rate);ga.gain.linearRampToValueAtTime(t.level*backingLevel*(t.invert?-1:1)*duckEnvelope[block],at);}}pa.pan.value=t.pan;src.connect(hp);hp.connect(lo);lo.connect(mi);mi.connect(hi);hi.connect(co);const rackIn=off.createGain(),rackOut=off.createGain(),clipGain=off.createGain();co.connect(rackIn);createPluginRack(off,rackIn,rackOut,t.plugins||[]);makeVocalFxChain(off,rackOut,ga,t);ga.connect(clipGain);clipGain.connect(pa);const fi=Math.min(effectiveTrackDuration(t),Math.max(0,t.fadeIn||0)),fo=Math.min(effectiveTrackDuration(t),Math.max(0,t.fadeOut||0)),clipStart=t.offset,clipEnd=t.offset+effectiveTrackDuration(t);clipGain.gain.setValueAtTime(fi?0:1,clipStart);if(fi)clipGain.gain.linearRampToValueAtTime(1,clipStart+fi);if(fo){clipGain.gain.setValueAtTime(1,Math.max(clipStart+fi,clipEnd-fo));clipGain.gain.linearRampToValueAtTime(0,clipEnd);}pa.connect(bus);if(t.reverb>0){const send=off.createGain();send.gain.value=t.reverb;pa.connect(send);send.connect(rev);}src.start(t.offset,Number(t.trimStart)||0,effectiveTrackDuration(t));});
    return await off.startRendering();
  }
  async function exportDryTrack(t,button){
    button.disabled=true;const label=button.textContent;button.textContent='Preparing dry WAV…';
    try{
      const response=await fetch(t.url);if(!response.ok)throw new Error('Could not read the source vocal.');
      const decoded=await audioContext().decodeAudioData(await response.arrayBuffer());
      if(decoded.length*decoded.numberOfChannels>120000000)throw new Error('This vocal is too large for browser export. Split it into shorter sections.');
      const Offline=window.OfflineAudioContext||window.webkitOfflineAudioContext;
      const frames=Math.ceil((decoded.duration+Math.max(0,t.offset))*decoded.sampleRate);
      const off=new Offline(2,frames,decoded.sampleRate),source=off.createBufferSource();source.buffer=decoded;source.connect(off.destination);source.start(Math.max(0,t.offset),Number(t.trimStart)||0,effectiveTrackDuration(t));
      const dry=await off.startRendering();
      download(encodeWav(dry,24),(t.name||'STEM-vocal').replace(/[^a-z0-9_-]+/gi,'_')+'_DRY_FOR_FL_STUDIO_24bit.wav');
      setStatus('Dry, unprocessed 24-bit vocal exported for FL Studio. Import the WAV into FL Studio, add your licensed VST effects, then export the processed WAV and upload it back into STEM.');
    }catch(error){setStatus('Dry vocal export failed: '+error.message,true);}
    finally{button.disabled=false;button.textContent=label;}
  }
  async function exportTrack(t,button){
    button.disabled=true;const label=button.textContent;button.textContent='Rendering…';
    try{
      const response=await fetch(t.url);if(!response.ok)throw new Error('Could not read the source audio.');
      const decoded=await audioContext().decodeAudioData(await response.arrayBuffer());
      if(decoded.length*decoded.numberOfChannels>120000000)throw new Error('This recording is too large for safe browser rendering. Split it into shorter sections.');
      const Offline=window.OfflineAudioContext||window.webkitOfflineAudioContext;
      const off=new Offline(2,Math.ceil((decoded.duration+t.offset)*decoded.sampleRate),decoded.sampleRate);
      const bus=off.createGain();bus.gain.value=Number($('#studio-master-level').value);const rev=off.createConvolver();rev.buffer=makeImpulse(off);const ret=off.createGain();ret.gain.value=.18;rev.connect(ret);ret.connect(bus);
      const lim=off.createDynamicsCompressor(),enabled=$('#studio-limiter').checked;lim.threshold.value=enabled?-1:0;lim.knee.value=enabled?0:20;lim.ratio.value=enabled?20:1;lim.attack.value=.003;lim.release.value=.15;bus.connect(lim);lim.connect(off.destination);
      const src=off.createBufferSource();src.buffer=decoded;const hp=off.createBiquadFilter(),lo=off.createBiquadFilter(),mi=off.createBiquadFilter(),hi=off.createBiquadFilter(),co=off.createDynamicsCompressor(),ga=off.createGain(),pa=off.createStereoPanner();
      hp.type='highpass';hp.frequency.value=t.hpf;lo.type='lowshelf';lo.frequency.value=t.lowFreq;lo.gain.value=t.low;mi.type='peaking';mi.frequency.value=t.midFreq;mi.Q.value=t.midQ;mi.gain.value=t.mid;hi.type='highshelf';hi.frequency.value=t.highFreq;hi.gain.value=t.high;co.threshold.value=t.threshold;co.knee.value=12;co.ratio.value=t.ratio;co.attack.value=t.attack/1000;co.release.value=t.release/1000;ga.gain.value=t.level*(t.invert?-1:1);pa.pan.value=t.pan;
      src.connect(hp);hp.connect(lo);lo.connect(mi);mi.connect(hi);hi.connect(co);const fxGain=off.createGain();makeVocalFxChain(off,co,ga,t);ga.connect(fxGain);const fi=Math.min(effectiveTrackDuration(t),Math.max(0,t.fadeIn||0)),fo=Math.min(effectiveTrackDuration(t),Math.max(0,t.fadeOut||0)),clipStart=t.offset,clipEnd=t.offset+effectiveTrackDuration(t);fxGain.gain.setValueAtTime(fi?0:1,clipStart);if(fi)fxGain.gain.linearRampToValueAtTime(1,clipStart+fi);if(fo){fxGain.gain.setValueAtTime(1,Math.max(clipStart+fi,clipEnd-fo));fxGain.gain.linearRampToValueAtTime(0,clipEnd);}fxGain.connect(pa);pa.connect(bus);if(t.reverb>0){const send=off.createGain();send.gain.value=t.reverb;pa.connect(send);send.connect(rev);}src.start(t.offset,Number(t.trimStart)||0,effectiveTrackDuration(t));
      const rendered=await off.startRendering();download(encodeWav(rendered,24),(t.name||'STEM-track').replace(/[^a-z0-9_-]+/gi,'_')+'_'+(t.category||'other')+'_'+(t.role||'full')+'_'+(t.section||'full')+'_processed_24bit.wav');setStatus('Processed 24-bit WAV exported: '+t.name+' · '+t.category+' · '+t.role+' · '+t.section);
    }catch(error){setStatus('Track export failed: '+error.message,true);}finally{button.disabled=false;button.textContent=label;}
  }
  function download(blob,name){const u=URL.createObjectURL(blob),a=document.createElement('a');a.href=u;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),60000);}
  async function exportReviewMix(){
    const btn=$('#studio-export-review');btn.disabled=true;btn.textContent='Rendering review…';
    setEnhancementProgress(55,'Rendering a review WAV from the current arrangement and track effects…');
    try{
      const buffer=await render();
      download(encodeWav(buffer,24),(sessionName||'STEM-mix').replace(/[^a-z0-9_-]+/gi,'_')+'_REVIEW_ONLY_24bit.wav');
      reviewRendered=true;updateFinalGateStatus();
      setEnhancementProgress(72,'Review WAV rendered. Listen carefully, adjust any track that needs work, then approve the mix.');
      setStatus('Review-only WAV exported at '+buffer.sampleRate+' Hz, 24-bit PCM. Measure this exact file and complete listening / reference checks before running final QC and signing off. It is not an approved master.');
    }catch(error){setEnhancementProgress(55,'Review render failed. Correct the issue and retry.');setStatus('Review render failed: '+error.message,true);}
    finally{btn.disabled=false;btn.textContent='Render review WAV · not final';}
  }
  function updateSavedMasterButton(){
    const button=$('#studio-download-saved-master');
    if(button)button.disabled=!tracks.some(t=>t.source==='final-master');
  }
  async function downloadSavedMaster(){
    const button=$('#studio-download-saved-master');
    const parts=tracks.filter(t=>t.source==='final-master').sort((a,b)=>Number(a.offset||0)-Number(b.offset||0));
    if(!parts.length){setStatus('No saved final master is loaded in this project.',true);return;}
    if(button){button.disabled=true;button.textContent='Preparing WAV…';}
    try{
      const decoded=await Promise.all(parts.map(async track=>{
        const response=await fetch(track.url);if(!response.ok)throw new Error('Could not read '+track.name+'.');
        return audioContext().decodeAudioData(await response.arrayBuffer());
      }));
      const rate=decoded[0].sampleRate;
      if(decoded.some(buffer=>buffer.sampleRate!==rate))throw new Error('Saved master parts have different sample rates and cannot be joined safely.');
      const endFrame=Math.max(...decoded.map((buffer,i)=>Math.round(Number(parts[i].offset||0)*rate)+buffer.length));
      const joined=audioContext().createBuffer(2,endFrame,rate);
      decoded.forEach((buffer,i)=>{
        const start=Math.round(Number(parts[i].offset||0)*rate);
        for(let channel=0;channel<2;channel++){
          const source=buffer.getChannelData(Math.min(channel,buffer.numberOfChannels-1));
          joined.getChannelData(channel).set(source.subarray(0,Math.max(0,endFrame-start)),start);
        }
      });
      const depth=/16bit/i.test(parts[0].name)?16:24;
      const wav=encodeWav(joined,depth);
      const safeName=(sessionName||'STEM-mix').replace(/[^a-z0-9_-]+/gi,'_');
      download(wav,safeName+'_FINAL_MASTER_'+depth+'bit.wav');
      setStatus('Combined '+parts.length+' private cloud master part(s) into one '+depth+'-bit WAV download.');
    }catch(error){setStatus('Could not rebuild the saved master: '+error.message,true);}
    finally{if(button){button.disabled=false;button.textContent='Download saved master';updateSavedMasterButton();}}
  }
  async function exportMix(){
    const btn=$('#studio-export');
    if(!lastQcPassed||!reviewRendered||!$('#studio-final-approval').checked){updateFinalGateStatus();setStatus('Final export is locked. Pass mix QC and complete the required engineering sign-off first.',true);return;}
    btn.disabled=true;btn.textContent='Rendering master…';setEnhancementProgress(84,'Rendering the approved festival master and checking output peaks…');setStatus('Rendering the approved master and preparing cloud-safe WAV parts.');
    try{
      const b=await render();let peak=0,clips=0;
      for(let channel=0;channel<b.numberOfChannels;channel++){const samples=b.getChannelData(channel);for(let i=0;i<samples.length;i++){const value=Math.abs(samples[i]);peak=Math.max(peak,value);if(value>=.999)clips++;}}
      const peakDb=20*Math.log10(Math.max(peak,1e-9));
      if(clips||peakDb>-1.0){invalidateMasterQC();throw new Error('Final render failed the sample-peak gate ('+peakDb.toFixed(2)+' dBFS; '+clips+' clipped samples). Reduce levels and run QC again.');}
      const depth=Number($('#studio-bit-depth').value),wav=encodeWav(b,depth),safeName=(sessionName||'STEM-mix').replace(/[^a-z0-9_-]+/gi,'_');
      const fileName=safeName+'_FINAL_MASTER_'+depth+'bit.wav';
      const targetBytes=40*1024*1024,bytesPerFrame=b.numberOfChannels*(depth/8);
      const framesPerPart=Math.max(1,Math.floor((targetBytes-128)/bytesPerFrame));
      const partCount=Math.ceil(b.length/framesPerPart);
      const previousMasterTracks=tracks.filter(t=>t.source==='final-master');
      const nonMasterTrackCount=tracks.length-previousMasterTracks.length;
      if(nonMasterTrackCount+partCount>40)throw new Error('The final master needs '+partCount+' cloud-safe parts, but this session would exceed the 40-track limit. Remove unused source tracks before exporting.');
      previousMasterTracks.forEach(t=>removeTrack(t.id));
      for(let part=0;part<partCount;part++){
        const startFrame=part*framesPerPart,endFrame=Math.min(b.length,startFrame+framesPerPart),length=endFrame-startFrame;
        const segment=audioContext().createBuffer(b.numberOfChannels,length,b.sampleRate);
        for(let channel=0;channel<b.numberOfChannels;channel++)segment.copyToChannel(b.getChannelData(channel).subarray(startFrame,endFrame),channel);
        const partName=safeName+'_FINAL_MASTER_PART_'+String(part+1).padStart(2,'0')+'_OF_'+String(partCount).padStart(2,'0')+'_'+depth+'bit.wav';
        const file=new File([encodeWav(segment,depth)],partName,{type:'audio/wav',lastModified:Date.now()});
        const track=makeTrack(file,URL.createObjectURL(file),'final-master');
        track.category='mixdown';track.role='full';track.section='full';track.mute=true;track.level=1;track.offset=startFrame/b.sampleRate;
        const category=$('.studio-category',track.element);if(category)category.value='mixdown';
        const mute=$('.studio-mute',track.element);if(mute){mute.classList.add('is-active');mute.setAttribute('aria-pressed','true');mute.textContent='UNMUTE';}
      }
      updateGraph();drawTimeline();updateSavedMasterButton();
      download(wav,fileName);
      let mp3Ready=false;
      try{const mp3=encodeMp3(b,320);download(mp3,safeName+'_FINAL_MASTER_320kbps.mp3');mp3Ready=true;}
      catch(mp3Error){console.warn('MP3 export unavailable:',mp3Error);setStatus('The lossless WAV master was downloaded. MP3 encoding was unavailable in this browser; refresh and retry after the encoder loads.',true);}
      setStatus((mp3Ready?'The 24-bit WAV master and 320 kbps MP3 were downloaded. ':'The lossless WAV master was downloaded; MP3 export is unavailable. ')+'Saving '+partCount+' cloud-safe WAV part(s) and the complete project to your private STEM library…');
      const saved=await saveSettings({currentTarget:btn});
      if(!saved){setEnhancementProgress(96,'Master rendered, but private cloud saving did not complete.');setStatus('The full master was downloaded. Its '+partCount+' parts remain in this session, but cloud save failed; the project has not been confirmed in cloud storage.',true);return;}
      setEnhancementProgress(100,'Complete · final WAV/MP3 rendered and the project saved to your private cloud library.');
      setStatus('Final master saved in your private cloud project as '+partCount+' aligned WAV part(s). Use “Download saved master” after restoring the project to rebuild one continuous WAV. The complete master was also downloaded locally.');
    }catch(error){setEnhancementProgress(84,'Mastering stopped before completion. Resolve the issue and retry.');setStatus('Final mastering save failed: '+error.message,true);}
    finally{btn.disabled=false;btn.textContent='Render final stereo master';updateFinalGateStatus();updateSavedMasterButton();}
  }
  async function analyzeSources(){
    const btn=$('#studio-analyze');btn.disabled=true;btn.textContent='Analysing…';
    try{
      if(!tracks.length)throw new Error('Add at least one recording first.');
      const panel=$('#studio-source-report');panel.hidden=false;panel.replaceChildren();
      const heading=document.createElement('h3');heading.textContent='Recording preparation report';panel.append(heading);
      const list=document.createElement('div');list.className='studio-source-analysis-list';panel.append(list);
      const issues=[];
      for(const t of tracks){
        setStatus('Inspecting '+t.name+'…');
        const response=await fetch(t.url);if(!response.ok)throw new Error('Could not read '+t.name+'.');
        const decoded=await audioContext().decodeAudioData(await response.arrayBuffer());
        let peak=0,sum=0,count=0,clipped=0,silent=0;
        for(let c=0;c<decoded.numberOfChannels;c++){const d=decoded.getChannelData(c);for(let i=0;i<d.length;i++){const v=Math.abs(d[i]);peak=Math.max(peak,v);if(v>=.999)clipped++;if(v<.001)silent++;sum+=d[i]*d[i];count++;}}
        const peakDb=20*Math.log10(Math.max(peak,1e-9)),rmsDb=20*Math.log10(Math.max(Math.sqrt(sum/count),1e-9)),silencePct=silent/count*100;
        const notes=[];if(clipped)notes.push(clipped+' samples at/near full scale');if(silencePct>35)notes.push(silencePct.toFixed(1)+'% near-silent samples');if(peakDb<-50)notes.push('very low peak level');
        if(notes.length)issues.push(t.name+': '+notes.join(', '));
        const card=document.createElement('article');card.className='studio-source-analysis';
        const name=document.createElement('strong');name.textContent=t.name;
        const details=document.createElement('span');details.textContent=decoded.sampleRate+' Hz · '+decoded.numberOfChannels+' channel(s) · '+fmt(decoded.duration);
        const levels=document.createElement('span');levels.textContent='Peak '+peakDb.toFixed(1)+' dBFS · RMS '+rmsDb.toFixed(1)+' dBFS · near-silence '+silencePct.toFixed(1)+'%';
        const note=document.createElement('p');note.textContent=notes.length?notes.join(' · '):'No obvious clipping or excessive silence detected.';
        card.append(name,details,levels,note);list.append(card);
      }
      const caveat=document.createElement('p');caveat.className='studio-report-note';caveat.textContent='This analysis reads decoded audio, so it reports decoded sample rate and channel count; original encoded bit depth and a calibrated acoustic noise floor are not reliably available for every input format. Treat warnings as review prompts, not automatic repair instructions.';panel.append(caveat);
      setStatus('Source analysis complete for '+tracks.length+' tracks. '+issues.length+' track(s) need review.');
    }catch(error){setStatus('Source analysis failed: '+error.message,true);}finally{btn.disabled=false;btn.textContent='Analyze source tracks';}
  }
  async function runQC(){const btn=$('#studio-report');btn.disabled=true;btn.textContent='Analysing…';setEnhancementProgress(20,'Checking track levels, clipping and mix headroom…');try{const b=await render();let peak=0,sum=0,count=0,clips=0;for(let c=0;c<b.numberOfChannels;c++){const d=b.getChannelData(c);for(let i=0;i<d.length;i++){const a=Math.abs(d[i]);peak=Math.max(peak,a);if(a>=.999)clips++;sum+=d[i]*d[i];count++;}}const peakDb=20*Math.log10(Math.max(peak,1e-9)),rmsDb=20*Math.log10(Math.max(Math.sqrt(sum/count),1e-9)),crest=peakDb-rmsDb;const issues=[];if(peakDb>-1.0)issues.push('BLOCKING: sample peak exceeds the −1.0 dBFS safety ceiling; reduce master or track levels.');if(clips)issues.push('BLOCKING: '+clips+' samples reached the digital ceiling.');if(crest<6)issues.push('REVIEW: low crest factor; the mix may be heavily compressed or dense.');if(peakDb<-12)issues.push('REVIEW: large peak headroom; check whether this is intentional before mastering.');lastQcPassed=clips===0&&peakDb<=-1.0;setEnhancementProgress(lastQcPassed?45:25,lastQcPassed?'Mix QC passed. Make and listen to a review WAV next.':'QC found a blocking issue. Adjust the mix and run QC again.');updateWorkflowProgress();$('#studio-final-approval').checked=false;updateFinalGateStatus();const panel=$('#studio-report-panel');panel.hidden=false;panel.innerHTML='<h3>Mix quality report</h3><div class="studio-report-grid"><div><strong>'+peakDb.toFixed(2)+' dBFS</strong><span>Sample peak</span></div><div><strong>'+rmsDb.toFixed(2)+' dBFS</strong><span>RMS level</span></div><div><strong>'+crest.toFixed(2)+' dB</strong><span>Crest factor</span></div><div><strong>'+b.sampleRate+' Hz</strong><span>Render sample rate</span></div></div><p>'+(issues.length?issues.join(' '):'No sample-peak or basic dynamics warnings detected.')+'</p><p class="studio-report-note">This is a technical screening, not an EBU R128/ITU-R BS.1770 LUFS or oversampled true-peak measurement. Listen on calibrated monitors and verify delivery loudness with a dedicated meter before release.</p>';setStatus('QC render complete. '+issues.length+' item(s) require review.');}catch(e){invalidateMasterQC();setEnhancementProgress(20,'QC could not finish. Correct the issue and retry.');setStatus('QC failed: '+e.message,true);}finally{btn.disabled=false;btn.textContent='Run mix QC';}}
  function setEngineeringGate(report, reviewedCount=0){
    engineeringGateRequired=Boolean(report);
    const issues=Array.isArray(report?.rework_queue)?report.rework_queue.length:0;
    const checks=Array.isArray(report?.quality_gate?.blocking_checks)?report.quality_gate.blocking_checks.length:0;
    engineeringGateTotal=issues+checks;
    engineeringGateReviewed=Math.max(0,Math.min(engineeringGateTotal,Number(reviewedCount)||0));
    updateFinalGateStatus();
  }
  function invalidateMasterQC(){
    lastQcPassed=false;reviewRendered=false;engineeringGateReviewed=0;
    document.querySelectorAll('#studio-qc-report input[data-engineering-check]').forEach(input=>{input.checked=false;});
    const approval=$('#studio-final-approval');
    if(approval)approval.checked=false;
    const button=$('#studio-export');
    if(button)button.disabled=true;
    updateFinalGateStatus();
  }
  function updateFinalGateStatus(){
    const approval=$('#studio-final-approval');
    const button=$('#studio-export');
    const status=$('#studio-final-gate-status');
    if(!approval||!button||!status)return;
    const engineeringGateClear=!engineeringGateRequired||engineeringGateReviewed>=engineeringGateTotal;
    const ready=lastQcPassed&&engineeringGateClear&&reviewRendered&&approval.checked;
    button.disabled=!ready;
    status.textContent=!lastQcPassed
      ? 'LOCKED · Run mix QC again after your latest mix change. The sample-peak gate must pass.'
      : !engineeringGateClear
        ? 'REVIEW REQUIRED · Complete every source rework item and mandatory engineering check in the report ('+engineeringGateReviewed+'/'+engineeringGateTotal+').'
        : !reviewRendered
        ? 'QC PASS · Render the review WAV, measure that exact file for LUFS / true peak, and complete listening checks.'
        : !approval.checked
          ? 'REVIEW WAV READY · Confirm your independent loudness, true-peak, reference and listening checks above.'
          : 'ENGINEER ATTESTATION RECORDED · Final render will be rechecked for clipping and sample peak.';
  }
  function settings(){return {version:6,timelineBpm,timelineSnap,loopRegion:{...loopRegion},name:$('#studio-name').value,workflowStep,completedStages:{...completedStages},masterLevel:Number($('#studio-master-level').value),masterEqLow:Number($('#master-eq-low').value),masterEqMid:Number($('#master-eq-mid').value),masterEqHigh:Number($('#master-eq-high').value),masterCompThreshold:Number($('#master-comp-threshold').value),masterCompRatio:Number($('#master-comp-ratio').value),limiter:$('#studio-limiter').checked,backingLevel,backingMuted,backingSolo,duckEnabled,duckAmount,duckThreshold,duckAttack,duckRelease,tracks:tracks.map(t=>({id:t.id,name:t.name,source:t.source,category:t.category,role:t.role,section:t.section,placementPending:!!t.placementPending,preMixMute:t.preMixMute,preMixSolo:t.preMixSolo,vocalPreset:t.vocalPreset||'custom',level:t.level,pan:t.pan,offset:t.offset,invert:t.invert,mute:t.mute,solo:t.solo,hpf:t.hpf,low:t.low,mid:t.mid,high:t.high,lowFreq:t.lowFreq,midFreq:t.midFreq,midQ:t.midQ,highFreq:t.highFreq,threshold:t.threshold,ratio:t.ratio,attack:t.attack,release:t.release,reverb:t.reverb,fxChoir:t.fxChoir||0,fxDouble:t.fxDouble||0,fxWidth:t.fxWidth||0,fxDelay:t.fxDelay||0,fxDeEss:t.fxDeEss||0,fxWarmth:t.fxWarmth||0,trimStart:Number(t.trimStart)||0,trimEnd:t.trimEnd!==null&&t.trimEnd!==undefined&&Number.isFinite(Number(t.trimEnd))?Number(t.trimEnd):null,fadeIn:Number(t.fadeIn)||0,fadeOut:Number(t.fadeOut)||0,plugins:(t.plugins||[]).map(p=>({...p}))}))};}
  function audioExtensionForMime(blobType,fileName){
    const raw=String(blobType||'').split(';')[0].trim().toLowerCase();
    const known={'audio/webm':'.webm','audio/ogg':'.ogg','application/ogg':'.ogg','audio/mp4':'.m4a','audio/x-m4a':'.m4a','audio/mpeg':'.mp3','audio/mp3':'.mp3','audio/wav':'.wav','audio/x-wav':'.wav','audio/wave':'.wav','audio/flac':'.flac','audio/aac':'.aac','audio/x-aac':'.aac','audio/vnd.dlna.adts':'.aac'};
    if(known[raw])return known[raw];
    return String(fileName||'').match(/\.[a-z0-9]{2,8}$/i)?.[0]?.toLowerCase()||'.wav';
  }
  function storageAudioMime(blobType,fileName){
    const raw=String(blobType||'').split(';')[0].trim().toLowerCase();
    const ext=String(fileName||'').match(/\.([a-z0-9]{2,8})$/i)?.[1]?.toLowerCase()||'';
    // Supabase Storage rejects the DLNA ADTS alias some browsers assign to AAC files.
    if(raw==='audio/vnd.dlna.adts'||raw==='audio/x-aac'||raw==='audio/aacp'||(ext==='aac'&&(!raw||raw==='application/octet-stream')))return 'audio/aac';
    if(raw==='audio/mp3'||raw==='audio/x-mpeg'||raw==='audio/mpeg3')return 'audio/mpeg';
    if(raw==='audio/x-wav'||raw==='audio/wave')return 'audio/wav';
    if(raw==='audio/x-m4a')return 'audio/mp4';
    if(raw==='application/ogg')return 'audio/ogg';
    return raw||'application/octet-stream';
  }
  function scheduleCloudAutosave(){
    if(!studioToken||!tracks.length||restoringProject)return;
    clearTimeout(autosaveTimer);
    autosaveTimer=setTimeout(async()=>{
      if(autosaveBusy){autosavePending=true;return;}
      autosaveBusy=true;
      const saved=await saveSettings();
      autosaveBusy=false;
      if(!saved)setStatus('Automatic cloud save did not complete. Your current work is still on this screen; sign in or check the connection, then press Save my work.',true);
      if(autosavePending){autosavePending=false;scheduleCloudAutosave();}
    },1800);
  }
  let cloudSaveInFlight=null,cloudSaveAgain=false;
  async function saveSettings(event){
    if(cloudSaveInFlight){
      cloudSaveAgain=true;
      setStatus('A cloud save is already running. Your latest changes are queued for the next save.');
      return cloudSaveInFlight;
    }
    const pending=(async()=>{
      let result=false;
      do{
        cloudSaveAgain=false;
        result=await performSaveSettings(event);
      }while(cloudSaveAgain);
      return result;
    })();
    cloudSaveInFlight=pending;
    try{return await pending;}
    finally{if(cloudSaveInFlight===pending)cloudSaveInFlight=null;}
  }
  async function performSaveSettings(event){
    if(!studioToken){const menu=$('.studio-menu');if(menu)menu.open=true;setStudioAccountPanel(true);const account=$('.studio-account-fold');if(account)account.scrollIntoView({behavior:'smooth',block:'center'});const password=$('#studio-login-pass');if(password)password.focus();$('#studio-account-status').textContent='Sign in with the shared STEM account before saving. Your work will stay on this screen until cloud saving succeeds.';setStatus('Please sign in above first. Your work has not been moved to the next stage or confirmed in cloud storage.',true);return false;}
    if(!tracks.length){setStatus('Add at least one audio track before saving.',true);return false;}
    const button=event?.currentTarget||$('#studio-save'),buttonLabel=button?.textContent||'Save session';
    if(button){button.disabled=true;button.textContent='Saving project online…';}
    const projectId=currentSessionId||makeId();
    const pendingUploads=[];
    let projectCommitAttempted=false;
    try{
      const assets=[];
      const storageBase=String(window.STEM_SUPABASE_URL||'').replace(/\/$/,'');
      const publicKey=String(window.STEM_SUPABASE_KEY||'');
      if(!storageBase||!publicKey)throw new Error('Private STEM storage is not configured on this page.');
      for(let i=0;i<tracks.length;i++){
        const track=tracks[i];
        setStatus('Preparing audio '+(i+1)+' of '+tracks.length+': '+track.name);
        const response=await fetch(track.url);
        if(!response.ok)throw new Error('Could not read '+track.name+' for upload.');
        const blob=await response.blob();
        if(!blob.size)throw new Error('Audio file is empty: '+track.name);
        if(blob.size>50*1024*1024)throw new Error(track.name+' exceeds the 50 MiB private storage limit.');
        const sourceName=track.file instanceof File?track.file.name:'';
        const mime=storageAudioMime(blob.type||track.file?.type,sourceName);
        const ext=audioExtensionForMime(mime,sourceName);
        const baseName=(track.name||'audio').replace(/\.[a-z0-9]{2,8}$/i,'').replace(/[^a-z0-9._-]/gi,'_');
        const fileName=(baseName||'audio')+ext;
        setStatus('Creating private upload session '+(i+1)+' of '+tracks.length+': '+fileName);
        const preparedResponse=await studioApi('/api/studio/projects/upload-url',{
          method:'POST',
          headers:{'Content-Type':'application/json'},
          body:JSON.stringify({projectId,index:i,fileName,contentType:mime})
        });
        const prepared=await preparedResponse.json();
        if(!preparedResponse.ok||!prepared.bucket||!prepared.path||!prepared.accessToken)throw new Error(prepared.error||'Could not prepare private storage for '+fileName+'.');
        pendingUploads.push({path:prepared.path});
        const storageUrl=storageBase+'/storage/v1/object/'+encodeURIComponent(prepared.bucket)+'/'+String(prepared.path).split('/').map(encodeURIComponent).join('/');
        setStatus('Uploading private project audio '+(i+1)+' of '+tracks.length+': '+fileName);
        await new Promise((resolve,reject)=>{
          const request=new XMLHttpRequest();
          request.open('POST',storageUrl);
          request.setRequestHeader('apikey',publicKey);
          request.setRequestHeader('Authorization','Bearer '+prepared.accessToken);
          request.setRequestHeader('Content-Type',prepared.contentType||mime);
          request.setRequestHeader('x-upsert','false');
          request.upload.onprogress=progress=>{
            if(progress.lengthComputable){
              const percent=Math.round(progress.loaded/progress.total*100);
              setStatus('Uploading private project audio '+(i+1)+' of '+tracks.length+': '+percent+'%');
            }
          };
          request.onerror=()=>reject(new Error('Network error while uploading '+fileName+' to private STEM storage.'));
          request.onabort=()=>reject(new Error('Upload was interrupted for '+fileName+'.'));
          request.onload=()=>{
            let result={};
            try{result=JSON.parse(request.responseText||'{}');}catch(_){}
            if(request.status<200||request.status>=300)reject(new Error(result.message||result.error||'Private storage rejected '+fileName+' (HTTP '+request.status+').'));
            else resolve(result);
          };
          request.send(new File([blob],fileName,{type:mime}));
        });
        assets.push({path:prepared.path,fileName,contentType:mime,sizeBytes:blob.size});
      }
      setStatus('Registering '+assets.length+' uploaded audio file(s) in your private project…');
      projectCommitAttempted=true;
      const saved=await studioApi('/api/studio/projects',{
        method:'POST',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({projectId,name:sessionName||'Untitled session',metadata:settings(),assets})
      });
      const result=await saved.json();
      if(!saved.ok)throw new Error(result.error||'Project registration failed after the audio upload.');
      currentSessionId=result.id;
      // A separation handoff is acknowledged only after its imported audio has
      // reached private cloud storage and the project record has been committed.
      if(pendingHandoffJobId||pendingHandoffCreatedAt){
        try{
          const pending=JSON.parse(localStorage.getItem('stemPendingSeparationHandoff')||'null');
          const sameJob=pending&&pending.jobId&&pendingHandoffJobId&&String(pending.jobId)===String(pendingHandoffJobId);
          const sameCreated=pending&&pending.createdAt&&pendingHandoffCreatedAt&&Number(pending.createdAt)===Number(pendingHandoffCreatedAt);
          if(sameJob||sameCreated){
            localStorage.removeItem('stemPendingSeparationHandoff');
            await clearPendingVocalHandoff();
            pendingHandoffJobId=null;pendingHandoffCreatedAt=null;
          }
        }catch(_){}
      }
      try{await refreshProjectPickers();}
      catch(refreshError){setStatus('Project saved successfully. The saved-project lists could not refresh yet: '+refreshError.message,true);}
      setStatus('Cloud project saved: '+result.name+' · '+result.trackCount+' audio file(s). Your project can now be reopened from your private STEM library.');
      return true;
    }catch(error){
      // If the final project registration was not attempted, remove any partial
      // uploads and their short-lived storage identities. Once registration has
      // been sent, leave the objects intact because the server may have committed
      // the project even if the browser lost the response.
      if(!projectCommitAttempted){
        await Promise.all(pendingUploads.map(async upload=>{
          try{await studioApi('/api/studio/projects/asset-abort',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({path:upload.path})});}catch(_){}
        }));
      }
      setStatus('Could not save cloud project: '+error.message,true);
      return false;
    }finally{
      if(button){button.disabled=false;button.textContent=buttonLabel;}
    }
  }
  async function restoreSettings(sessionId,destination){
    if(!studioToken)throw new Error('Sign in to your STEM account first.');
    restoringProject=true;
    let restorePhase='requesting the saved project';
    try{
      const response=await studioApi('/api/studio/projects/'+encodeURIComponent(sessionId));
      const project=await response.json();
      if(!response.ok)throw new Error(project.error||'Could not retrieve project.');
      restorePhase='checking saved project data';
      if(!project||typeof project!=='object')throw new Error('The saved project response was empty or invalid.');
      const data=project.metadata&&typeof project.metadata==='object'?project.metadata:{};
      const assets=Array.isArray(project.assets)?project.assets.filter(asset=>asset&&typeof asset==='object'):[];
      if(!assets.length)throw new Error('This cloud project contains no audio assets.');
      const savedTracks=Array.isArray(data.tracks)?data.tracks:[];
      // Download and validate every private asset before replacing the open session.
      // A failed restore must never wipe the user's current unsaved workspace.
      const stagedAssets=[];
      for(let assetIndex=0;assetIndex<assets.length;assetIndex++){
        const asset=assets[assetIndex];
        restorePhase='downloading audio asset '+(assetIndex+1)+' of '+assets.length;
        const downloadUrl=asset.downloadurl||asset.downloadUrl;
        if(!downloadUrl)throw new Error('Audio asset '+(asset.file_name||assetIndex+1)+' has no download link.');
        const downloadResponse=await fetch(downloadUrl);
        if(!downloadResponse.ok)throw new Error('Could not download '+(asset.file_name||'audio asset '+(assetIndex+1))+' from private storage.');
        const blob=await downloadResponse.blob();
        if(!blob.size)throw new Error('Downloaded audio asset is empty: '+(asset.file_name||assetIndex+1)+'.');
        stagedAssets.push({asset,blob});
      }
      restorePhase='clearing the previous screen';
      tracks.splice(0).forEach(t=>{t.audio?.pause?.();if(typeof t.url==='string'&&t.url.startsWith('blob:'))URL.revokeObjectURL(t.url);t.element?.remove?.();});
      $('#studio-track-list').innerHTML='<div class="studio-empty">Restoring cloud project…</div>';
      $('#studio-vocal-list').innerHTML='<div class="studio-empty">Restoring cloud project…</div>';
      currentSessionId=project.id;
      sessionName=project.name||data.name||'Untitled session';
      $('#studio-name').value=sessionName;
      workflowStep=data.workflowStep||destination||'instruments';
      completedStages=Object.assign({instruments:false,vocals:false,mix:false},data.completedStages&&typeof data.completedStages==='object'?data.completedStages:{});
      updateWorkflowProgress();
      timelineBpm=clamp(Number(data.timelineBpm)||120,40,240);
      timelineSnap=data.timelineSnap!==false;$('#studio-timeline-snap').checked=timelineSnap;
      loopRegion=Object.assign({start:0,end:8,enabled:false},data.loopRegion&&typeof data.loopRegion==='object'?data.loopRegion:{});
      $('#studio-grid-bpm').value=timelineBpm;
      $('#studio-loop-a').value=loopRegion.start;
      $('#studio-loop-b').value=loopRegion.end;
      $('#studio-loop-enabled').checked=!!loopRegion.enabled;
      undoStack=[];redoStack=[];updateHistoryButtons();
      $('#studio-master-level').value=data.masterLevel??.85;
      $('#studio-limiter').checked=data.limiter!==false;
      $('#master-eq-low').value=data.masterEqLow??0;
      $('#master-eq-mid').value=data.masterEqMid??0;
      $('#master-eq-high').value=data.masterEqHigh??0;
      $('#master-comp-threshold').value=data.masterCompThreshold??0;
      $('#master-comp-ratio').value=data.masterCompRatio??1;
      backingLevel=data.backingLevel??1;
      backingMuted=!!data.backingMuted;
      backingSolo=!!data.backingSolo;
      duckEnabled=data.duckEnabled!==false;
      duckAmount=data.duckAmount??4;
      duckThreshold=data.duckThreshold??-32;
      duckAttack=data.duckAttack??25;
      duckRelease=data.duckRelease??260;
      for(let assetIndex=0;assetIndex<stagedAssets.length;assetIndex++){
        const {asset,blob}=stagedAssets[assetIndex];
        const rawIndex=Number(asset.track_index);
        const meta=Number.isInteger(rawIndex)&&rawIndex>=0&&savedTracks[rawIndex]&&typeof savedTracks[rawIndex]==='object'?savedTracks[rawIndex]:{};
        const name=asset.file_name||'restored-audio.wav';
        restorePhase='rebuilding track '+(assetIndex+1)+' of '+assets.length+' ('+name+')';
        const file=new File([blob],name,{type:asset.content_type||blob.type||'audio/wav'});
        const track=makeTrack(file,URL.createObjectURL(blob),'saved-cloud');
        Object.assign(track,meta);
        // Restore the user-facing track label from session metadata. The stored
        // object filename is sanitized for Storage and must not replace the
        // original editable track name (for example, "Lead Vocal").
        $('.studio-track-top strong',track.element).textContent=track.name||name.replace(/\\.[^.]+$/,'');
        track.plugins=Array.isArray(meta.plugins)?meta.plugins:[];
        renderPluginRack(track,track.element);
        track.category=meta.category||inferCategory(name);
        if(track.category==='vocals'){$('#studio-vocal-list').append(track.element);if(track.placementPending)addVocalPlacementControl(track);}
        track.role=meta.role||inferVocalRole(name);
        track.section=meta.section||inferVocalSection(name);
        $('.studio-category',track.element).value=track.category;
        $('.studio-role',track.element).value=track.role;
        $('.studio-section',track.element).value=track.section;
        $('.studio-vocal-fx',track.element).hidden=track.category!=='vocals';
        $('.studio-export-dry',track.element).hidden=track.category!=='vocals';
        if(track.category==='vocals'&&track.placementPending)addVocalPlacementControl(track);
        $$('[data-p]',track.element).forEach(input=>{
          if(Number.isFinite(Number(track[input.dataset.p]))){
            input.value=track[input.dataset.p];
            input.dispatchEvent(new Event('input'));
          }
        });
        $('.studio-mute',track.element).classList.toggle('is-active',!!track.mute);
        $('.studio-solo',track.element).classList.toggle('is-active',!!track.solo);
        $('.studio-phase',track.element).classList.toggle('is-active',!!track.invert);
      }
      restorePhase='rebuilding mixer and timeline';
      updateGraph();updateMaster();updateLimiter();invalidateMasterQC();drawTimeline();updateSavedMasterButton();
      restorePhase='refreshing saved-project list';
      await refreshProjectPickers();
      restoringProject=false;
      // Reopen the exact production stage saved with the project, rather than
      // forcing every recovered session into the final mastering panel.
      showConsole(workflowStep||destination||'instruments');
      if(workflowStep==='vocals')refreshBackingBridge();
      setStatus('Restored '+assets.length+' audio track(s) from private cloud project '+sessionName+'. Run fresh QC before final export.');
    }catch(error){
      restoringProject=false;
      console.error('[STEM project restore]',restorePhase,error);
      const message=error&&error.message?error.message:String(error);
      throw new Error(message+' (restore stage: '+restorePhase+')');
    }
  }
  function addStemTracks(items, base){
    const vocalLayers={
      lead_vocals:{label:'Lead Vocals',role:'lead'},
      backing_vocals:{label:'Backing Vocals',role:'backing'},
      vocals_dry:{label:'Dry Vocal Layer',role:'full'},
      vocals_reverb:{label:'Vocal Reverb Residual',role:'full'}
    };
    items.forEach(item=>{
      const sourceUrl=String(item.streamUrl||'');
      const url=/^(https?:|data:|blob:)/i.test(sourceUrl)?sourceUrl:base+sourceUrl;
      const stem=String(item.stem||'other').toLowerCase();
      const names={vocals:'vocals',drums:'drums',bass:'bass',guitar:'guitar',piano:'keys',other:'other'};
      const layer=vocalLayers[stem];
      const label=layer?layer.label:stem.replaceAll('_',' ');
      const name=(item.track||'Separated track')+' — '+label;
      const t=makeTrack({name},url,item.generated?'generated':'separated');
      t.name=name;
      t.category=names[stem]||inferCategory(stem);
      if(layer)t.category='vocals';
      t.role=layer?layer.role:'full';
      t.section='full';
      $('.studio-track-top strong',t.element).textContent=name;
      $('.studio-category',t.element).value=t.category;
      $('.studio-role',t.element).value=t.role;
      $('.studio-section',t.element).value=t.section;
      $('.studio-vocal-fx',t.element).hidden=t.category!=='vocals';
      $('.studio-export-dry',t.element).hidden=t.category!=='vocals';
    });
    drawTimeline();
    const vocalCount=items.filter(item=>vocalLayers[String(item.stem||'').toLowerCase()]).length;
    setStatus(items.length+' separated tracks added and categorised'+(vocalCount?' · '+vocalCount+' specialist vocal layers added as independently editable tracks':'')+'. The original six Demucs stems remain in the session.');
    scheduleCloudAutosave();
  }
  function renderSeparationQc(report, jobId){
    const qc=report&&report.stem_qc;
    let panel=$('#studio-separation-qc');
    if(!panel){
      panel=document.createElement('section');
      panel.id='studio-separation-qc';
      panel.className='studio-console-note studio-separation-qc';
      const instruments=$('[data-console-panel="instruments"]');
      const heading=instruments&&instruments.querySelector('.studio-console-heading');
      if(heading)heading.after(panel);else if(instruments)instruments.prepend(panel);
    }
    panel.replaceChildren();
    const title=document.createElement('strong');
    title.textContent='AUTOMATIC STEM QUALITY REPORT'+(jobId?' · '+jobId.slice(0,8):'');
    const summary=document.createElement('p');
    summary.textContent=qc
      ? (qc.stem_count||0)+' original stems checked · '+(qc.pass_count||0)+' passed · '+(qc.review_count||0)+' need engineer review. The worker checked signal level, possible dropout sections, clipping, duration alignment and export format.'
      : 'No detailed per-stem QC report was attached to this older separation job. Audition every stem before mixing.';
    panel.append(title,summary);
    const vocalLayers=report&&report.vocal_layers;
    if(vocalLayers){
      const layerSummary=document.createElement('p');
      layerSummary.textContent='Specialist vocal extraction: '+String(vocalLayers.status||'NOT RUN')+' · '+String(vocalLayers.layer_count||0)+' additional layer(s) created (lead, backing, dry and reverb residual). These are alternative model estimates; do not sum every variant together by default.';
      panel.append(layerSummary);
      (vocalLayers.unavailable_tracks||[]).forEach(item=>{
        const note=document.createElement('p');
        note.className='studio-report-note';
        note.textContent=String(item.track||'Track')+' vocal extraction '+String(item.status||'unavailable').toLowerCase()+': '+String(item.reason||'No further details were supplied.');
        panel.append(note);
      });
    }
    const list=document.createElement('ul');
    const flagged=qc&&Array.isArray(qc.stems)?qc.stems.filter(item=>Array.isArray(item.flags)&&item.flags.length):[];
    if(flagged.length){
      flagged.forEach(item=>{
        item.flags.forEach(flag=>{
          const li=document.createElement('li');
          const where=flag.regions&&flag.regions.length?' · possible gap(s): '+flag.regions.map(region=>region.start_seconds+'–'+region.end_seconds+' s').join(', '):'';
          li.textContent='['+String(flag.severity||'review').toUpperCase()+'] '+item.track+' / '+item.stem+': '+flag.issue+where+' — '+flag.action;
          list.append(li);
        });
      });
    }else{
      const li=document.createElement('li');
      li.textContent=qc?'No automatic signal-integrity flags were detected. Critical listening is still required.':'Run or reopen a separation job with the updated QC worker to receive detailed diagnostics.';
      list.append(li);
    }
    panel.append(list);
  }
  function importSeparationResults(payload){
    const jobId=String(payload.jobId||'');
    if(jobId&&importedSeparationJobs.has(jobId)){
      setStatus('This separation job has already been imported. Its stems are still in the current Engineering Room session.');
      showConsole('instruments');
      return true;
    }
    const allFiles=(payload.files||[]).filter(file=>file&&file.streamUrl&&file.stem);
    const wavFiles=allFiles.filter(file=>/\.wav$/i.test(String(file.fileName||'')));
    const usable=wavFiles.length?wavFiles:allFiles;
    if(!usable.length){setStatus('The separation machine returned no importable stem files.',true);return;}
    addStemTracks(usable,payload.apiBase||apiBaseForStudio());
    completedProductionHandoff=true;
    renderSeparationQc(payload.studioReport||null,jobId);
    if(jobId)importedSeparationJobs.add(jobId);
    pendingHandoffJobId=jobId||null;
    pendingHandoffCreatedAt=Number(payload.createdAt)||null;
    showConsole('instruments');
    const qc=payload.studioReport&&payload.studioReport.stem_qc;
    setStatus('Imported '+usable.length+' aligned stem file(s) into the Instrument console'+(qc?' · '+(qc.review_count||0)+' QC item(s) require listening/review':'')+'. The QC report is attached above. Save this session to keep it in your private cloud library.');
    $('#pro-studio').scrollIntoView({behavior:'smooth',block:'start'});
    return true;
  }
  function lockOutSecondUpload(){
    const host=$('#pro-studio');if(!host)return;
    host.dataset.productionHandoff='pending';
    ['label[for="studio-vocal-files"]','#studio-vocal-files','#studio-vocal-add','#studio-files','#studio-add','#studio-zip','#studio-engineer-submit'].forEach(selector=>{const node=$(selector,host);if(node)node.hidden=true;});
    const copy=$('#studio-guide-copy',host);if(copy)copy.textContent='Your preparation uploads are being brought into this session automatically. You do not need to upload your music or vocals again.';
    const title=$('#studio-guide-title',host);if(title)title.textContent='Restoring your completed production';
  }
  async function clearPendingVocalHandoff(){
    try{
      await new Promise((resolve,reject)=>{
        const request=indexedDB.open('stem-audio-handoff',2);
        request.onupgradeneeded=()=>{if(!request.result.objectStoreNames.contains('uploads'))request.result.createObjectStore('uploads');};
        request.onerror=()=>reject(request.error);
        request.onsuccess=()=>{
          const db=request.result,tx=db.transaction('uploads','readwrite');
          tx.objectStore('uploads').delete('pending-vocals');
          tx.oncomplete=()=>{db.close();resolve();};
          tx.onerror=()=>{const error=tx.error;db.close();reject(error);};
        };
      });
    }catch(_){}
  }
  async function restorePendingVocalUploads(attempt=0){
    const input=$('#studio-vocal-files');
    if(!input||!importedSeparationJobs.size)return;
    const jobKey=String(pendingHandoffJobId||'');
    if(jobKey&&restoredVocalHandoffJobs.has(jobKey))return;
    lockOutSecondUpload();
    try{
      const stored=await new Promise((resolve,reject)=>{
        const request=indexedDB.open('stem-audio-handoff',2);
        request.onupgradeneeded=()=>{if(!request.result.objectStoreNames.contains('uploads'))request.result.createObjectStore('uploads');};
        request.onerror=()=>reject(request.error);
        request.onsuccess=()=>{
          const db=request.result,get=db.transaction('uploads','readonly').objectStore('uploads').get('pending-vocals');
          get.onsuccess=()=>{const value=get.result||null;db.close();resolve(value);};
          get.onerror=()=>{const error=get.error;db.close();reject(error);};
        };
      });
      const record=Array.isArray(stored)?{files:stored}:stored;
      if(record?.jobId&&jobKey&&String(record.jobId)!==jobKey){
        setStatus('The saved vocal files belong to a different separation job. They have been kept safely and were not added to this session.',true);
        return;
      }
      const files=Array.isArray(record?.files)?record.files:[];
      if(!files.length){
        if(attempt<24){setTimeout(()=>restorePendingVocalUploads(attempt+1),250);return;}
        setStatus('The preparation handoff arrived, but the saved vocal files could not be recovered automatically. Your Engineering Room session remains open; your preparation files have not been deleted. Return to Prepare Audio and press Continue again.',true);
        return;
      }
      const transfer=new DataTransfer();files.forEach(file=>transfer.items.add(file));input.files=transfer.files;
      if(!addVocalFiles())return;
      if(jobKey)restoredVocalHandoffJobs.add(jobKey);
      // Keep the original vocal Blobs in IndexedDB until a private cloud save
      // succeeds. This is what makes a hard refresh recover all nine tracks.
      if(completedProductionHandoff&&tracks.length===9){
        const host=$('#pro-studio');
        if(host)host.dataset.productionHandoff='complete';
        completedStages.instruments=true;completedStages.vocals=true;sessionName='Festival production';
        const projectName=$('#studio-name');if(projectName)projectName.value='Festival production';
        updateWorkflowProgress();
        const title=$('.pro-studio-head h2');if(title)title.textContent='Your festival production';
        const intro=$('.pro-studio-head p');if(intro)intro.textContent='Your six original instrumental stems and three vocal recordings are together in one session. You do not need to upload them again.';
        const banner=$('.studio-beginner-banner');if(banner){const strong=$('strong',banner),copy=$('p',banner);if(strong)strong.textContent='All 9 source tracks are ready.';if(copy)copy.textContent='Your six instrumentals and three vocals have been carried into this Engineering Room. Continue with arrangement, mixing and mastering—no re-upload is needed.';}
        ['label[for="studio-zip"]','#studio-zip','#studio-engineer-production-type','#studio-engineer-submit','label[for="studio-files"]','#studio-files','#studio-add','label[for="studio-vocal-files"]','#studio-vocal-files','#studio-vocal-add'].forEach(selector=>{const node=$(selector);if(node)node.hidden=true;});
        const timeline=$('.studio-timeline-fold');if(timeline)timeline.open=true;
        $('#vocal-track-filter').value='all';showConsole('mix');filterTrackLists();drawTimeline();
        const hostDone=$('#pro-studio');if(hostDone)hostDone.dataset.productionHandoff='complete';
        const guide=$('#studio-guide-title');if(guide)guide.textContent='Your festival production is ready';
        const guideCopy=$('#studio-guide-copy');if(guideCopy)guideCopy.textContent='All six instrumental stems and all three vocal recordings are loaded. Continue straight to arrangement, mixing and mastering.';
        setStatus('All 9 source tracks are loaded: 6 original instrumentals + Lead Vocal + Backup Vocal 1 + Backup Vocal 2. No further uploads are required.');
      }else{
        setStatus('Your three vocal recordings have been added to the same Engineering Room session as the separated instrumentals. The current session contains '+tracks.length+' tracks.');
      }
    }catch(error){
      if(attempt<24){setTimeout(()=>restorePendingVocalUploads(attempt+1),250);return;}
      setStatus('Automatic vocal restoration could not finish: '+error.message+'. Your preparation files have not been deleted. Return to Prepare Audio and press Continue again; do not upload vocals inside Engineering Room.',true);
    }
  }
  function consumePendingSeparationHandoff(raw){
    // Restoration replaces the active track list. Defer a concurrent handoff
    // until restoreSettings has rebuilt the saved project.
    if(restoringProject||!raw)return false;
    try{
      const payload=typeof raw==='string'?JSON.parse(raw):raw;
      if(!payload||payload.type!=='STEM_SEPARATION_RESULTS'||!Array.isArray(payload.files))return false;
      // Do not delete the recovery copy here. It is cleared by saveSettings
      // only after the imported stem files are confirmed in private cloud storage.
      return !!importSeparationResults(payload);
    }catch(error){setStatus('Separated stems are waiting to be imported: '+error.message,true);return false;}
  }
  function ensureEnhancementProgressUI(){
    const panel=$('[data-console-panel="master"]');
    if(!panel||$('#studio-enhancement-progress'))return;
    const section=document.createElement('section');section.className='studio-enhancement-progress';section.setAttribute('aria-live','polite');
    section.innerHTML='<div class="studio-enhancement-progress-head"><strong>Festival song enhancement</strong><output id="studio-enhancement-percent">0%</output></div><progress id="studio-enhancement-progress" max="100" value="0" aria-label="Festival song mastering progress"></progress><p id="studio-enhancement-stage">Ready · arrange and balance your nine tracks before mastering.</p>';
    const note=panel.querySelector('.studio-console-note');if(note)note.after(section);else panel.prepend(section);
  }
  function setEnhancementProgress(value,message){
    const bar=$('#studio-enhancement-progress'),percent=$('#studio-enhancement-percent'),stage=$('#studio-enhancement-stage');
    if(!bar||!percent||!stage)return;
    const next=clamp(Number(value)||0,0,100);bar.value=next;percent.textContent=Math.round(next)+'%';stage.textContent=message||'Processing…';
  }
  buildShell();
  ensureEnhancementProgressUI();
  document.querySelectorAll('.stem-flow-nav a[href="#studio-final-approval"]').forEach(link=>link.addEventListener('click',event=>{
    event.preventDefault();
    const masterStep=$('[data-workflow-step="master"]');
    if(masterStep)masterStep.click();
    history.replaceState(null,'','#studio-final-approval');
    setTimeout(()=>$('#studio-final-approval')?.scrollIntoView({behavior:'smooth',block:'center'}),120);
  }));
  if(location.hash==='#studio-final-approval'){
    const masterStep=$('[data-workflow-step="master"]');
    if(masterStep)masterStep.click();
  }
  try{
    studioToken=sessionStorage.getItem('stemSeparationToken')||null;
    const account=JSON.parse(sessionStorage.getItem('stemSeparationAccount')||'null');
    if(studioToken&&account){
      $('#studio-login').hidden=true;$('#studio-logout').hidden=false;
      $('#studio-account-status').textContent='Signed in as '+account.username+'. Your saved STEM work is available.';
      setStudioAccountPanel(false);const menu=$('.studio-menu');if(menu)menu.open=false;
      refreshProjectPickers().catch(error=>setStatus('Could not load your saved projects: '+error.message,true));
    }
  }catch(_){}
  // Saved projects are still opened only through the private project library.
  // A just-completed separation is the one intentional exception: restore its
  // same-origin handoff so a same-tab return from separation.html does not lose
  // the newly generated tracks. Signed stream URLs last one hour.
  const resumeProjectId=null;
  window.STEMStudio={addStemTracks,importSeparationResults,trackCount:()=>tracks.length,trackSummary:()=>tracks.map(track=>({name:track.name,category:track.category,role:track.role,offset:Number(track.offset)||0,duration:Number.isFinite(track.audio?.duration)?track.audio.duration:null,readyState:track.audio?.readyState??0})),settings,setEngineeringGate,setAudioOutputDevice:applyAudioOutputDevice};
  try{
    const raw=localStorage.getItem('stemPendingSeparationHandoff');
    if(raw){
      const pending=JSON.parse(raw);
      const age=Date.now()-Number(pending.createdAt||0);
      if(pending.type==='STEM_SEPARATION_RESULTS'&&age>=0&&age<55*60*1000){
        consumePendingSeparationHandoff(pending);
      }else{
        localStorage.removeItem('stemPendingSeparationHandoff');
        setStatus('A previous separation handoff has expired. Reopen its completed job in Prepare Audio and send the stems again.',true);
      }
    }
  }catch(error){
    setStatus('The saved separation handoff could not be restored: '+error.message,true);
  }
  if(importedSeparationJobs.size)lockOutSecondUpload();
  setTimeout(()=>restorePendingVocalUploads(0),0);
  window.addEventListener('storage',event=>{
    if(event.key==='stemPendingSeparationHandoff'&&event.newValue){
      consumePendingSeparationHandoff(event.newValue);
    }
  });
  window.addEventListener('message',event=>{
    if(event.origin!==location.origin)return;
    const payload=event.data;
    if(!payload||payload.type!=='STEM_SEPARATION_RESULTS'||!Array.isArray(payload.files))return;
    consumePendingSeparationHandoff(payload);
  });
  // Do not revive audio from browser storage on a fresh visit. New separation
  // results are accepted only through the live same-origin message handoff.
})();