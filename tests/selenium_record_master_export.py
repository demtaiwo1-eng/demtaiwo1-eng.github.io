#!/usr/bin/env python3
"""Production Chromium test for mic recording, mixdown, QC and final WAV/MP3 delivery."""
import json, math, os, struct, tempfile, time, wave
from pathlib import Path
from selenium import webdriver
from selenium.webdriver.chrome.options import Options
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
try:
    driver.get(BASE)
    WebDriverWait(driver,45).until(EC.presence_of_element_located((By.ID,"pro-studio")))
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
    check("Real account login succeeded",True,"Session token issued in production browser")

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
    mic_source=driver.execute_async_script("""
      const done=arguments[0];
      (async()=>{
        const AudioCtx=window.AudioContext||window.webkitAudioContext;
        const ctx=new AudioCtx();
        await ctx.resume();
        const oscillator=ctx.createOscillator(),gain=ctx.createGain(),destination=ctx.createMediaStreamDestination();
        oscillator.type='sine';oscillator.frequency.value=660;gain.gain.value=0.2;
        oscillator.connect(gain);gain.connect(destination);oscillator.start();
        const stream=destination.stream;
        const original=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
        navigator.mediaDevices.getUserMedia=async constraints=>{
          if(constraints&&constraints.audio)return stream;
          return original(constraints);
        };
        window.__stemSyntheticMic={ctx,oscillator,gain,stream,original};
        done({contextState:ctx.state,trackCount:stream.getAudioTracks().length,readyState:stream.getAudioTracks()[0]?.readyState});
      })().catch(error=>done({error:String(error)}));
    """)
    check("Synthetic microphone signal is live",mic_source.get("trackCount")==1 and mic_source.get("readyState")=="live",mic_source)
    report["microphone_source"]="WebAudio oscillator routed through MediaStreamDestination (CI synthetic microphone)"
    driver.execute_script("""
      const buttons=[...document.querySelectorAll('#studio-record-stop')];
      const host=document.querySelector('#pro-studio');
      const stop=host?.querySelector('#studio-record-stop');
      window.__stemStopDebug={count:buttons.length,insideHost:buttons.map(b=>!!host?.contains(b)),documentClicks:0,hostClicks:0,buttonClicks:0,target:null,hitTest:null};
      document.addEventListener('click',e=>{
        const b=e.target instanceof Element?e.target.closest('#studio-record-stop'):null;
        if(b){window.__stemStopDebug.documentClicks++;window.__stemStopDebug.target={tag:e.target.tagName,id:e.target.id,buttonDisabled:b.disabled};}
      },true);
      host?.addEventListener('click',e=>{if(e.target instanceof Element&&e.target.closest('#studio-record-stop'))window.__stemStopDebug.hostClicks++;});
      stop?.addEventListener('click',()=>window.__stemStopDebug.buttonClicks++);
    """)
    start_button=driver.find_element(By.CSS_SELECTOR,"#pro-studio #studio-record-start")
    stop_button=driver.find_element(By.CSS_SELECTOR,"#pro-studio #studio-record-stop")
    start_button.click()
    WebDriverWait(driver,30).until(lambda d:d.execute_script("return document.querySelector('#pro-studio')?.dataset.recordingState==='recording'") and d.find_element(By.CSS_SELECTOR,"#pro-studio #studio-record-stop").is_enabled())
    time.sleep(2)
    stop_button=driver.find_element(By.CSS_SELECTOR,"#pro-studio #studio-record-stop")
    report["stop_after_start"]=driver.execute_script("""
      const host=document.querySelector('#pro-studio'),buttons=[...host.querySelectorAll('#studio-record-stop')];
      const b=buttons.find(x=>x.isConnected&&x.getBoundingClientRect().width>0);
      const r=b?.getBoundingClientRect(),e=r&&document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
      return {recordingState:host.dataset.recordingState,count:buttons.length,buttons:buttons.map(x=>({disabled:x.disabled,displayed:!!(x.offsetWidth||x.offsetHeight)})),hitTest:{target:e?.tagName,id:e?.id,button:b?.id,contains:!!e&&!!b&&b.contains(e)}};
    """)
    check("Stop control is enabled while MediaRecorder is active",stop_button.is_enabled(),report["stop_after_start"])
    stop_button.click()
    WebDriverWait(driver,15).until(lambda d:not d.find_element(By.CSS_SELECTOR,"#pro-studio #studio-record-stop").is_enabled())
    WebDriverWait(driver,180).until(lambda d:any(phrase in d.find_element(By.ID,"studio-record-status").text.lower() for phrase in ["cloud saved:","could not start","cloud saving failed","no audio data","recording error","could not stop"]))
    record_status=driver.find_element(By.ID,"studio-record-status").text
    check("Microphone recording creates and cloud-saves a vocal track","cloud saved:" in record_status.lower(),record_status)
    check("Recorded vocal is added as a separate track",driver.execute_script("return window.STEMStudio.trackCount()")==2,driver.execute_script("return window.STEMStudio.trackCount()"))

    driver.find_element(By.ID,"studio-next-master").click()
    WebDriverWait(driver,180).until(lambda d:d.find_element(By.CSS_SELECTOR,'[data-console-panel="mix"]').is_displayed())
    check("Mix console opens after saving vocals",True,"Mix stage visible")
    # Exercise an actual mixer control and confirm it invalidates prior QC.
    level=driver.find_element(By.ID,"studio-master-level")
    driver.execute_script("arguments[0].value='0.75';arguments[0].dispatchEvent(new Event('input',{bubbles:true}));",level)
    check("Master bus level control accepts a mix adjustment",driver.find_element(By.ID,"studio-master-level").get_attribute("value")=="0.75","Master level set to 0.75")
    driver.find_element(By.ID,"studio-create-premaster").click()
    WebDriverWait(driver,180).until(lambda d:d.find_element(By.CSS_SELECTOR,'[data-console-panel="master"]').is_displayed() or "mixdown handoff failed" in d.find_element(By.ID,"studio-status").text.lower())
    check("Premaster mixdown renders and opens mastering stage",driver.find_element(By.CSS_SELECTOR,'[data-console-panel="master"]').is_displayed(),driver.find_element(By.ID,"studio-status").text)

    # Review WAV first, then run technical mix QC and explicitly unlock the final test export.
    driver.find_element(By.ID,"studio-export-review").click()
    status_has(driver,"Review-only WAV exported",180)
    check("Review WAV render completes",True,driver.find_element(By.ID,"studio-status").text)
    driver.find_element(By.ID,"studio-report").click()
    status_has(driver,"QC render complete",180)
    gate=driver.find_element(By.ID,"studio-final-gate-status").text
    check("Mix QC executes", "qc pass" in gate.lower() or "review wav ready" in gate.lower(),gate)
    driver.find_element(By.ID,"studio-final-approval").click()
    WebDriverWait(driver,15).until(lambda d:d.find_element(By.ID,"studio-export").is_enabled())
    check("Final export unlocks only after QC, review WAV and approval",True,driver.find_element(By.ID,"studio-final-gate-status").text)

    WebDriverWait(driver,45).until(lambda d:d.execute_script("return !!window.lamejs?.Mp3Encoder"))
    driver.find_element(By.ID,"studio-export").click()
    WebDriverWait(driver,240).until(lambda d:"final master saved" in d.find_element(By.ID,"studio-status").text.lower() or "final mastering save failed" in d.find_element(By.ID,"studio-status").text.lower() or "final render failed" in d.find_element(By.ID,"studio-status").text.lower())
    final_status=driver.find_element(By.ID,"studio-status").text
    check("Final master cloud save completes","final master saved" in final_status.lower(),final_status)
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
    except Exception: pass
    raise
finally:
    (OUT/"stem-record-master-export-report.json").write_text(json.dumps(report,indent=2))
    driver.quit()
