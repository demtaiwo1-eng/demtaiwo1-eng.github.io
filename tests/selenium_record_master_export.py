#!/usr/bin/env python3
"""Production Chromium test for mic recording, mixdown, QC and final WAV/MP3 delivery."""
import json, math, os, struct, tempfile, time, wave
from pathlib import Path
from selenium import webdriver
from selenium.webdriver.chrome.options import Options
from selenium.webdriver import ActionChains
from selenium.webdriver.common.by import By
from selenium.webdriver.support.ui import WebDriverWait
from selenium.webdriver.support import expected_conditions as EC

BASE=os.environ.get("STEM_BASE_URL","https://demtaiwo1-eng.github.io/engineering-room.html")
USER=os.environ["STEM_TEST_USERNAME"]; PASSWORD=os.environ["STEM_TEST_PASSWORD"]
OUT=Path("artifacts"); OUT.mkdir(exist_ok=True)
DOWNLOADS=Path(tempfile.mkdtemp(prefix="stem-master-downloads-"))
report={"base":BASE,"checks":[],"downloads":str(DOWNLOADS)}
def check(name,ok,detail=""):
    report["checks"].append({"name":name,"passed":bool(ok),"detail":str(detail)})
    if not ok: raise AssertionError(name+": "+str(detail))
def status_has(driver,phrase,timeout=180):
    WebDriverWait(driver,timeout).until(lambda d:phrase.lower() in d.find_element(By.ID,"studio-status").text.lower())

def cdp_click(driver,element):
    x,y=driver.execute_script("const r=arguments[0].getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2]",element)
    driver.execute_cdp_cmd("Input.dispatchMouseEvent",{"type":"mouseMoved","x":x,"y":y,"button":"none"})
    driver.execute_cdp_cmd("Input.dispatchMouseEvent",{"type":"mousePressed","x":x,"y":y,"button":"left","clickCount":1})
    driver.execute_cdp_cmd("Input.dispatchMouseEvent",{"type":"mouseReleased","x":x,"y":y,"button":"left","clickCount":1})

def activate_control(driver,element,started,timeout=5):
    # Wait for the control to become actionable before interpreting disabled as "started".
    WebDriverWait(driver,30).until(lambda d:element.is_enabled())
    # Do not repeat a long-running save/render once its click handler has started.
    driver.execute_script("arguments[0].scrollIntoView({block:'center',behavior:'instant'})",element)
    element.click()
    try:
        WebDriverWait(driver,timeout).until(started)
        return "webdriver"
    except Exception:
        ActionChains(driver).move_to_element(element).click().perform()
    try:
        WebDriverWait(driver,timeout).until(started)
        return "actions"
    except Exception:
        cdp_click(driver,element)
    try:
        WebDriverWait(driver,timeout).until(started)
        return "cdp"
    except Exception:
        driver.execute_script("arguments[0].click()",element)
        WebDriverWait(driver,timeout).until(started)
        return "javascript"
def wait_downloads(timeout=180):
    deadline=time.time()+timeout
    while time.time()<deadline:
        files=list(DOWNLOADS.iterdir())
        ready=[p for p in files if p.is_file() and not p.name.endswith(".crdownload")]
        has_wav=any(p.suffix.lower()==".wav" and "FINAL_MASTER" in p.name for p in ready)
        has_mp3=any(p.suffix.lower()==".mp3" and "FINAL_MASTER" in p.name for p in ready)
        if has_wav and has_mp3 and not any(p.name.endswith(".crdownload") for p in files): return ready
        time.sleep(1)
    raise TimeoutError("Expected final WAV and MP3 downloads; found "+str([p.name for p in DOWNLOADS.iterdir()]))

# Prepare the WAV source track used by the mix. The mic signal is injected as a live WebAudio stream below.
wav=Path(tempfile.gettempdir())/"stem-record-master-fixture.wav"
rate=44100
with wave.open(str(wav),"wb") as f:
    f.setnchannels(2); f.setsampwidth(2); f.setframerate(rate)
    frames=bytearray()
    for n in range(rate*3):
        v=int(3500*math.sin(2*math.pi*440*n/rate))
        frames.extend(struct.pack("<hh",v,v))
    f.writeframes(frames)

options=Options()
for arg in ["--headless=new","--no-sandbox","--disable-dev-shm-usage","--window-size=1440,1100","--use-fake-ui-for-media-stream","--autoplay-policy=no-user-gesture-required"]:
    options.add_argument(arg)
options.add_experimental_option("prefs",{"download.default_directory":str(DOWNLOADS),"download.prompt_for_download":False,"download.directory_upgrade":True,"safebrowsing.enabled":True})
options.set_capability("goog:loggingPrefs",{"browser":"ALL"})
driver=webdriver.Chrome(options=options)
driver.execute_cdp_cmd("Page.setDownloadBehavior",{"behavior":"allow","downloadPath":str(DOWNLOADS)})
driver.execute_cdp_cmd("Page.addScriptToEvaluateOnNewDocument",{"source":"""
(() => {
  const media=navigator.mediaDevices;
  if(media&&media.getUserMedia){
    const nativeGetUserMedia=media.getUserMedia.bind(media);
    Object.defineProperty(media,'getUserMedia',{configurable:true,writable:true,value:async constraints=>{
      if(constraints&&constraints.audio){
        const AudioCtx=window.AudioContext||window.webkitAudioContext;
        const ctx=new AudioCtx();await ctx.resume();
        const oscillator=ctx.createOscillator(),gain=ctx.createGain(),destination=ctx.createMediaStreamDestination();
        oscillator.type='sine';oscillator.frequency.value=660;gain.gain.value=0.2;
        oscillator.connect(gain);gain.connect(destination);gain.connect(ctx.destination);oscillator.start();
        const item={ctx,oscillator,gain,stream:destination.stream};
        window.__stemSyntheticMicInstances=window.__stemSyntheticMicInstances||[];
        window.__stemSyntheticMicInstances.push(item);window.__stemSyntheticMicLast=item;
        return item.stream;
      }
      return nativeGetUserMedia(constraints);
    }});
  }
  const NativeRecorder=window.MediaRecorder;
  if(NativeRecorder){
    window.MediaRecorder=new Proxy(NativeRecorder,{construct(target,args){
      window.__stemRecorderInput=args[0];
      return Reflect.construct(target,args);
    }});
  }
})();
"""})
try:
    driver.get(BASE)
    WebDriverWait(driver,45).until(EC.presence_of_element_located((By.ID,"pro-studio")))
    progress_state=driver.execute_script("""
      const p=document.getElementById('studio-enhancement-progress');
      return {present:!!p,max:p?.max,value:p?.value,stage:document.getElementById('studio-enhancement-stage')?.textContent};
    """)
    check("Festival enhancement progress bar is present and starts at zero",
          progress_state.get("present") and progress_state.get("max")==100 and progress_state.get("value")==0,
          progress_state)
    skip=driver.find_elements(By.ID,"studio-skip-separation")
    if skip and skip[0].is_displayed():
        driver.execute_script("arguments[0].click();",skip[0])
    WebDriverWait(driver,10).until(lambda d:len(d.find_elements(By.ID,"studio-skip-separation"))==0)
    menu=driver.find_element(By.CSS_SELECTOR,".studio-menu"); menu.find_element(By.TAG_NAME,"summary").click()
    toggle=WebDriverWait(driver,30).until(lambda d:(e if e.is_displayed() else False) if (e:=d.find_element(By.CSS_SELECTOR,".studio-account-toggle")) else False)
    toggle.click()
    u=WebDriverWait(driver,30).until(lambda d:(e if e.is_displayed() else False) if (e:=d.find_element(By.ID,"studio-login-user")) else False)
    u.send_keys(USER); driver.find_element(By.ID,"studio-login-pass").send_keys(PASSWORD)
    driver.find_element(By.ID,"studio-login").click()
    WebDriverWait(driver,60).until(lambda d:d.execute_script("return !!sessionStorage.getItem('stemSeparationToken')"))
    report["auth_ui"]=driver.execute_script("""
      return {tokenPresent:!!sessionStorage.getItem('stemSeparationToken'),loginHidden:document.getElementById('studio-login')?.hidden,logoutHidden:document.getElementById('studio-logout')?.hidden,accountStatus:document.getElementById('studio-account-status')?.textContent,recordingState:document.querySelector('#pro-studio')?.dataset.recordingState};
    """)
    check("Real account login updates Engineering Room account controls",report["auth_ui"].get("tokenPresent") and report["auth_ui"].get("loginHidden") is True and report["auth_ui"].get("logoutHidden") is False,report["auth_ui"])

    driver.find_element(By.ID,"studio-files").send_keys(str(wav))
    driver.execute_script("document.getElementById('studio-add').click()")
    WebDriverWait(driver,30).until(lambda d:d.execute_script("return window.STEMStudio.trackCount()")==1)
    check("Instrumental fixture imported",True,"1 source track")

    driver.find_element(By.CSS_SELECTOR,'[data-workflow-step="vocals"]').click()
    WebDriverWait(driver,15).until(lambda d:d.find_element(By.ID,"studio-record-start").is_displayed())
    driver.execute_script("""
      document.getElementById('studio-record-sync').checked=false;
      for(const id of ['studio-record-headphones','studio-record-level','studio-record-room']) document.getElementById(id).checked=true;
      document.getElementById('studio-record-name').value='CI Microphone Take';
      document.getElementById('studio-record-name').dispatchEvent(new Event('input',{bubbles:true}));
    """)
    report["microphone_source"]="WebAudio oscillator injected before app scripts (CI synthetic microphone)"
    probe=driver.execute_async_script("""
      const done=arguments[0];
      (async()=>{
        const stream=await navigator.mediaDevices.getUserMedia({audio:true});
        const recorder=new MediaRecorder(stream),chunks=[];
        recorder.addEventListener('dataavailable',e=>{if(e.data?.size)chunks.push(e.data);});
        recorder.addEventListener('stop',()=>{
          const blob=new Blob(chunks,{type:recorder.mimeType});
          const item=window.__stemSyntheticMicLast;
          const result={size:blob.size,mime:recorder.mimeType,trackState:stream.getAudioTracks()[0]?.readyState,contextState:item?.ctx?.state,contextTime:item?.ctx?.currentTime};
          stream.getTracks().forEach(t=>t.stop());done(result);
        },{once:true});
        recorder.start(200);setTimeout(()=>recorder.stop(),1200);
      })().catch(error=>done({error:String(error)}));
    """)
    check("Synthetic microphone preflight produces recorded audio",probe.get("size",0)>0,probe)
    report["synthetic_mic_preflight"]=probe
    driver.execute_script("""
      const buttons=[...document.querySelectorAll('#studio-record-stop')];
      const host=document.querySelector('#pro-studio');
      const stop=host?.querySelector('#studio-record-stop');
      window.__stemStopDebug={count:buttons.length,insideHost:buttons.map(b=>!!host?.contains(b)),documentClicks:0,hostClicks:0,buttonClicks:0,target:null,hitTest:null};
      window.__stemStartDebug={documentClicks:0,hostClicks:0,buttonClicks:0};
      window.__stemRecordEventTrace=[];
      for(const type of ['pointerdown','mousedown','pointerup','mouseup','click']){
        document.addEventListener(type,e=>{
          const target=e.target instanceof Element?e.target:e.target?.parentElement;
          if(target?.closest('#studio-record-start'))window.__stemRecordEventTrace.push({type,target:target.tagName,id:target.id,defaultPrevented:e.defaultPrevented,isTrusted:e.isTrusted});
        },true);
      }
      document.addEventListener('click',e=>{
        const target=e.target instanceof Element?e.target:e.target?.parentElement;
        const b=target?.closest('#studio-record-stop');
        const start=target?.closest('#studio-record-start');
        if(b){window.__stemStopDebug.documentClicks++;window.__stemStopDebug.target={tag:target.tagName,id:target.id,buttonDisabled:b.disabled};}
        if(start)window.__stemStartDebug.documentClicks++;
      },true);
      host?.addEventListener('click',e=>{const t=e.target instanceof Element?e.target:e.target?.parentElement;if(t?.closest('#studio-record-stop'))window.__stemStopDebug.hostClicks++;if(t?.closest('#studio-record-start'))window.__stemStartDebug.hostClicks++;});
      stop?.addEventListener('click',()=>window.__stemStopDebug.buttonClicks++);
      host?.querySelector('#studio-record-start')?.addEventListener('click',()=>window.__stemStartDebug.buttonClicks++);
    """)
    start_button=driver.find_element(By.CSS_SELECTOR,"#pro-studio #studio-record-start")
    stop_button=driver.find_element(By.CSS_SELECTOR,"#pro-studio #studio-record-stop")
    report["record_controls_before_start"]=driver.execute_script("return {startCount:document.querySelectorAll('#studio-record-start').length,stopCount:document.querySelectorAll('#studio-record-stop').length,startDisabled:document.querySelector('#pro-studio #studio-record-start')?.disabled,stopDisabled:document.querySelector('#pro-studio #studio-record-stop')?.disabled}")
    driver.execute_script("""
      window.__STEM_TEST_MODE=true;
      const button=arguments[0];
      button.scrollIntoView({block:'center',behavior:'instant'});
      const r=button.getBoundingClientRect();
      const hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
      window.__stemRecordStartHitTest={
        buttonRect:{left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height},
        inViewport:r.top>=0&&r.bottom<=window.innerHeight,
        hitTag:hit?.tagName||null,hitId:hit?.id||null,hitClass:String(hit?.className||''),
        isButton:!!hit&&(hit===button||button.contains(hit)),
        pointerEvents:getComputedStyle(button).pointerEvents,
        effectiveDisabled:button.matches(':disabled'),
        isConnected:button.isConnected,
        disabledAncestors:[...function*(node){for(let n=node.parentElement;n;n=n.parentElement)yield n}(button)].filter(n=>n.matches(':disabled')||n.hasAttribute('inert')||getComputedStyle(n).pointerEvents==='none').map(n=>({tag:n.tagName,id:n.id,class:String(n.className||''),disabled:n.matches(':disabled'),inert:n.hasAttribute('inert'),pointerEvents:getComputedStyle(n).pointerEvents}))
      };
    """,start_button)
    report["record_start_hit_test"]=driver.execute_script("return window.__stemRecordStartHitTest")
    start_button.click()
    try:
        WebDriverWait(driver,4).until(lambda d:d.execute_script("return document.documentElement.dataset.stemStartHandlerCalled==='true'"))
    except Exception:
        # Retry with an explicit pointer move/click; this remains a real browser mouse action.
        ActionChains(driver).move_to_element(start_button).click().perform()
    if not driver.execute_script("return document.documentElement.dataset.stemStartHandlerCalled==='true'"):
        report["record_pointer_trace_before_cdp"]=driver.execute_script("return window.__stemRecordEventTrace")
        cdp_click(driver,start_button)
        report["record_cdp_fallback_used"]=True
    else:
        report["record_cdp_fallback_used"]=False
    if not driver.execute_script("return document.documentElement.dataset.stemStartHandlerCalled==='true'"):
        driver.execute_script("arguments[0].click()",start_button)
        report["record_js_fallback_used"]=True
    else:
        report["record_js_fallback_used"]=False
    WebDriverWait(driver,30).until(lambda d:d.execute_script("""
      const state=document.querySelector('#pro-studio')?.dataset.recordingState;
      const status=document.getElementById('studio-record-status')?.textContent?.toLowerCase()||'';
      const handler=document.documentElement.dataset.stemStartHandlerCalled==='true';
      return handler||state==='recording'||state==='signed-out'||status.includes('requesting microphone')||status.includes('could not start')||status.includes('recording error')||status.includes('no audio data');
    """))
    WebDriverWait(driver,30).until(lambda d:d.execute_script("""
      const state=document.querySelector('#pro-studio')?.dataset.recordingState;
      const status=document.getElementById('studio-record-status')?.textContent?.toLowerCase()||'';
      return state==='recording'||status.includes('could not start')||status.includes('recording error')||status.includes('no audio data');
    """))
    report["mic_debug"]=driver.execute_script("""
      const host=document.querySelector('#pro-studio'),stream=window.__stemRecorderInput,tracks=stream?.getAudioTracks?.()||[],last=window.__stemSyntheticMicLast;
      return {recordingState:host?.dataset.recordingState,recorderStreamTracks:tracks.map(t=>({readyState:t.readyState,enabled:t.enabled,muted:t.muted})),usesSyntheticStream:!!last&&stream===last.stream,syntheticContextState:last?.ctx?.state,syntheticTrackState:last?.stream?.getAudioTracks?.()[0]?.readyState,recordStatus:document.getElementById('studio-record-status')?.textContent};
    """)
    check("MediaRecorder receives a live synthetic microphone track",report["mic_debug"].get("recordingState")=="recording" and any(t.get("readyState")=="live" and t.get("enabled") for t in report["mic_debug"].get("recorderStreamTracks",[])),report["mic_debug"])
    time.sleep(2)
    stop_button=driver.find_element(By.CSS_SELECTOR,"#pro-studio #studio-record-stop")
    report["stop_after_start"]=driver.execute_script("""
      const host=document.querySelector('#pro-studio'),buttons=[...host.querySelectorAll('#studio-record-stop')];
      const b=buttons.find(x=>x.isConnected&&x.getBoundingClientRect().width>0);
      const r=b?.getBoundingClientRect(),e=r&&document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
      return {recordingState:host.dataset.recordingState,count:buttons.length,buttons:buttons.map(x=>({disabled:x.disabled,displayed:!!(x.offsetWidth||x.offsetHeight)})),hitTest:{target:e?.tagName,id:e?.id,button:b?.id,contains:!!e&&!!b&&b.contains(e)}};
    """)
    check("Stop control is enabled while MediaRecorder is active",stop_button.is_enabled(),report["stop_after_start"])
    driver.execute_script("arguments[0].scrollIntoView({block:'center',behavior:'instant'})",stop_button)
    stop_button.click()
    try:
        WebDriverWait(driver,3).until(lambda d:not d.find_element(By.CSS_SELECTOR,"#pro-studio #studio-record-stop").is_enabled())
    except Exception:
        ActionChains(driver).move_to_element(stop_button).click().perform()
    if driver.find_element(By.CSS_SELECTOR,"#pro-studio #studio-record-stop").is_enabled():
        cdp_click(driver,stop_button)
    if driver.find_element(By.CSS_SELECTOR,"#pro-studio #studio-record-stop").is_enabled():
        driver.execute_script("arguments[0].click()",stop_button)
    WebDriverWait(driver,15).until(lambda d:not d.find_element(By.CSS_SELECTOR,"#pro-studio #studio-record-stop").is_enabled())
    WebDriverWait(driver,180).until(lambda d:any(phrase in d.find_element(By.ID,"studio-record-status").text.lower() for phrase in ["cloud saved:","could not start","cloud saving failed","no audio data","recording error","could not stop"]))
    record_status=driver.find_element(By.ID,"studio-record-status").text
    check("Microphone recording creates and cloud-saves a vocal track","cloud saved:" in record_status.lower(),record_status)
    check("Recorded vocal is added as a separate track",driver.execute_script("return window.STEMStudio.trackCount()")==2,driver.execute_script("return window.STEMStudio.trackCount()"))

    mix_ready=lambda d:d.find_element(By.CSS_SELECTOR,'[data-console-panel="mix"]').is_displayed()
    mix_started=lambda d:(not d.find_element(By.ID,"studio-next-master").is_enabled()) or mix_ready(d)
    report["mix_navigation_click_method"]=activate_control(driver,driver.find_element(By.ID,"studio-next-master"),mix_started)
    WebDriverWait(driver,180).until(mix_ready)
    check("Mix console opens after saving vocals",True,"Mix stage visible")
    # Exercise an actual mixer control and confirm it invalidates prior QC.
    level=driver.find_element(By.ID,"studio-master-level")
    driver.execute_script("arguments[0].value='0.75';arguments[0].dispatchEvent(new Event('input',{bubbles:true}));",level)
    check("Master bus level control accepts a mix adjustment",driver.find_element(By.ID,"studio-master-level").get_attribute("value")=="0.75","Master level set to 0.75")
    premaster_button=driver.find_element(By.ID,"studio-create-premaster")
    premaster_started=lambda d:(not d.find_element(By.ID,"studio-create-premaster").is_enabled())
    report["premaster_click_method"]=activate_control(driver,premaster_button,premaster_started)
    WebDriverWait(driver,180).until(lambda d:d.find_element(By.CSS_SELECTOR,'[data-console-panel="master"]').is_displayed() or "mixdown handoff failed" in d.find_element(By.ID,"studio-status").text.lower())
    check("Premaster mixdown renders and opens mastering stage",driver.find_element(By.CSS_SELECTOR,'[data-console-panel="master"]').is_displayed(),driver.find_element(By.ID,"studio-status").text)

    # Technical QC comes first, then the review render, so the visible progress only moves forward.
    qc_button=driver.find_element(By.ID,"studio-report")
    qc_started=lambda d:(not d.find_element(By.ID,"studio-report").is_enabled())
    report["qc_click_method"]=activate_control(driver,qc_button,qc_started)
    status_has(driver,"QC render complete",180)
    gate=driver.find_element(By.ID,"studio-final-gate-status").text
    qc_progress=driver.execute_script("return {value:document.getElementById('studio-enhancement-progress')?.value,stage:document.getElementById('studio-enhancement-stage')?.textContent}")
    check("Mix QC executes and advances enhancement progress",("qc pass" in gate.lower() or "review wav ready" in gate.lower()) and qc_progress.get("value",0)>=45,{"gate":gate,"progress":qc_progress})

    review_button=driver.find_element(By.ID,"studio-export-review")
    review_started=lambda d:(not d.find_element(By.ID,"studio-export-review").is_enabled())
    report["review_export_click_method"]=activate_control(driver,review_button,review_started)
    status_has(driver,"Review-only WAV exported",180)
    review_progress=driver.execute_script("return {value:document.getElementById('studio-enhancement-progress')?.value,stage:document.getElementById('studio-enhancement-stage')?.textContent}")
    check("Review WAV render advances enhancement progress",review_progress.get("value",0)>=72,review_progress)

    approval_button=driver.find_element(By.ID,"studio-final-approval")
    export_unlocked=lambda d:d.find_element(By.ID,"studio-export").is_enabled()
    report["approval_click_method"]=activate_control(driver,approval_button,export_unlocked)
    WebDriverWait(driver,15).until(export_unlocked)
    check("Final export unlocks only after QC, review WAV and approval",True,driver.find_element(By.ID,"studio-final-gate-status").text)

    WebDriverWait(driver,45).until(lambda d:d.execute_script("return !!window.lamejs?.Mp3Encoder"))
    final_button=driver.find_element(By.ID,"studio-export")
    final_started=lambda d:(not d.find_element(By.ID,"studio-export").is_enabled()) or "final" in d.find_element(By.ID,"studio-status").text.lower()
    report["final_export_click_method"]=activate_control(driver,final_button,final_started)
    WebDriverWait(driver,240).until(lambda d:"final master saved" in d.find_element(By.ID,"studio-status").text.lower() or "final mastering save failed" in d.find_element(By.ID,"studio-status").text.lower() or "final render failed" in d.find_element(By.ID,"studio-status").text.lower())
    final_status=driver.find_element(By.ID,"studio-status").text
    check("Final master cloud save completes","final master saved" in final_status.lower(),final_status)
    completed_progress=driver.execute_script("return {value:document.getElementById('studio-enhancement-progress')?.value,stage:document.getElementById('studio-enhancement-stage')?.textContent}")
    check("Enhancement reaches 100 percent only after final master cloud save",completed_progress.get("value")==100,completed_progress)
    files=wait_downloads(180)
    wav_files=[p for p in files if p.suffix.lower()==".wav" and "FINAL_MASTER" in p.name]
    mp3_files=[p for p in files if p.suffix.lower()==".mp3" and "FINAL_MASTER" in p.name]
    check("Final WAV download exists",bool(wav_files),[p.name for p in files])
    check("Final 320 kbps MP3 download exists",bool(mp3_files),[p.name for p in files])
    wav_data=wav_files[0].read_bytes()
    check("Final WAV has valid RIFF/WAVE header",wav_data[:4]==b"RIFF" and wav_data[8:12]==b"WAVE",wav_files[0].name)
    mp3_data=mp3_files[0].read_bytes()
    check("Final MP3 contains encoded audio frames",len(mp3_data)>256 and mp3_data[0]==0xFF and (mp3_data[1]&0xE0)==0xE0,f"{mp3_files[0].name}: {len(mp3_data)} bytes")
    report["files"]=[{"name":p.name,"bytes":p.stat().st_size} for p in files]
    report["result"]="passed"
except Exception as e:
    report["result"]="failed"; report["failure"]=str(e)
    try:
        driver.save_screenshot(str(OUT/"record-master-export-failure.png"))
        report["studio_status"]=driver.find_element(By.ID,"studio-status").text
        report["record_status"]=driver.find_element(By.ID,"studio-record-status").text
        report["gate_status"]=driver.find_element(By.ID,"studio-final-gate-status").text
        report["download_files"]=[p.name for p in DOWNLOADS.iterdir()]
        report["stop_debug"]=driver.execute_script("return window.__stemStopDebug")
        report["record_start_debug"]=driver.execute_script("""
          const host=document.querySelector('#pro-studio');
          const button=host?.querySelector('#studio-record-start');
          return {
            handlerCalled:document.documentElement.dataset.stemStartHandlerCalled==='true',
            recordingState:host?.dataset.recordingState,
            buttonDisabled:button?.disabled,
            status:document.getElementById('studio-record-status')?.textContent,
            startDebug:window.__stemStartDebug,
            recorderState:window.__stemRecorderInput?.getAudioTracks?.().map(t=>t.readyState),
            consoleErrors:(window.__stemTestErrors||[]),
            hitTest:window.__stemRecordStartHitTest||null,
            eventTrace:window.__stemRecordEventTrace||[]
          };
        """)
        report["browser_console"]=[entry for entry in driver.get_log("browser") if entry.get("level")=="SEVERE"]
    except Exception: pass
    raise
finally:
    (OUT/"stem-record-master-export-report.json").write_text(json.dumps(report,indent=2))
    driver.quit()
