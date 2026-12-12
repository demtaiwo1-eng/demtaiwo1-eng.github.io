#!/usr/bin/env python3
"""Real Chromium test for three-vocal import, composite render, playback and cloud round-trip."""
import json
import math
import os
import re
import requests
import struct
import tempfile
import time
import wave
from pathlib import Path

from selenium import webdriver
from selenium.webdriver.chrome.options import Options
from selenium.webdriver.common.by import By
from selenium.webdriver.support import expected_conditions as EC
from selenium.webdriver.support.ui import WebDriverWait

BASE = os.environ.get("STEM_BASE_URL", "http://127.0.0.1:8765/engineering-room.html")
USERNAME = os.environ["STEM_TEST_USERNAME"]
PASSWORD = os.environ["STEM_TEST_PASSWORD"]
OUT = Path("artifacts")
OUT.mkdir(exist_ok=True)
report = {"base": BASE, "checks": [], "errors": []}
INSTRUMENTS = ["Drums.wav", "Bass.wav", "Guitar.wav", "Piano.wav", "Strings.wav", "Other.wav"]
VOCALS = ["Lead.wav", "Backup 1.wav", "Backup 2.wav"]
EXPECTED = INSTRUMENTS + ["Lead Vocal", "Backup Vocal 1", "Backup Vocal 2"]


def check(name, passed, detail=""):
    report["checks"].append({"name": name, "passed": bool(passed), "detail": str(detail)})
    if not passed:
        raise AssertionError(f"{name}: {detail}")


def wait_status(driver, phrase, timeout=180):
    WebDriverWait(driver, timeout).until(
        lambda d: phrase.lower() in d.find_element(By.ID, "studio-status").text.lower()
    )


def create_fixture(name, frequency):
    path = Path(tempfile.gettempdir()) / ("stem-three-vocal-" + str(os.getpid())) / name
    path.parent.mkdir(parents=True, exist_ok=True)
    rate, duration = 44100, 3
    with wave.open(str(path), "wb") as wav:
        wav.setnchannels(2)
        wav.setsampwidth(2)
        wav.setframerate(rate)
        frames = bytearray()
        for index in range(rate * duration):
            sample = int(5500 * math.sin(2 * math.pi * frequency * index / rate))
            frames.extend(struct.pack("<hh", sample, sample))
        wav.writeframes(frames)
    return path


def track_names(driver, selector):
    return driver.execute_script(
        "return Array.from(document.querySelectorAll(arguments[0]+' .studio-track-top strong')).map(x=>x.textContent.trim())",
        selector,
    )


def track_inventory(driver):
    return driver.execute_script("""
      return Array.from(document.querySelectorAll('.studio-track')).map(el => ({
        name: el.querySelector('.studio-track-top strong')?.textContent.trim(),
        category: el.querySelector('.studio-category')?.value,
        role: el.querySelector('.studio-role')?.value
      }));
    """)


def assert_aligned(driver, expected_count):
    rows = driver.execute_script("""
      return Array.from(document.querySelectorAll('#studio-timeline-lanes .studio-timeline-track-label small'))
        .map(node => node.textContent.trim());
    """)
    check("All tracks start at the common 0:00 alignment origin",
          len(rows) == expected_count and all("0.00 s" in row for row in rows), rows)


def verify_playback(driver, stage, expected_count=9):
    clock_before = driver.find_element(By.ID, "studio-clock").text
    driver.find_element(By.ID, "studio-play").click()
    WebDriverWait(driver, 15).until(
        lambda d: "session playback" in d.find_element(By.ID, "studio-status").text.lower()
    )
    check(f"{stage}: session playback starts with all tracks",
          f"{expected_count} track(s)" in driver.find_element(By.ID, "studio-status").text,
          driver.find_element(By.ID, "studio-status").text)
    WebDriverWait(driver, 8).until(
        lambda d: d.find_element(By.ID, "studio-clock").text != clock_before
    )
    check(f"{stage}: timeline playhead advances",
          driver.find_element(By.ID, "studio-clock").text != clock_before,
          driver.find_element(By.ID, "studio-clock").text)
    driver.find_element(By.ID, "studio-stop").click()
    WebDriverWait(driver, 8).until(
        lambda d: "stopped" in d.find_element(By.ID, "studio-status").text.lower()
    )


options = Options()
options.page_load_strategy = "eager"
options.add_argument("--headless=new")
options.add_argument("--no-sandbox")
options.add_argument("--disable-dev-shm-usage")
# This test runs on the official Pages origin. Keep Chromium's normal security policy
# enabled so the cloud API and private audio storage are tested with real production CORS.
options.add_argument("--autoplay-policy=no-user-gesture-required")
options.add_argument("--window-size=1500,1200")
options.set_capability("goog:loggingPrefs", {"browser": "ALL"})
# Attempt the dedicated cloud-test account once. If credentials are stale, continue the local browser checks
# and report cloud save/reopen as blocked rather than skipping the entire validation.
auth_token = None
auth_user = None
auth_error = None
try:
    config = Path("api-config.js").read_text(encoding="utf-8")
    api_base = re.search(r"window\.STEM_API_BASE\s*=\s*'([^']+)'", config).group(1)
    public_key = re.search(r"window\.STEM_SUPABASE_KEY\s*=\s*'([^']+)'", config).group(1)
    login = requests.post(
        api_base + "/api/auth/login",
        headers={"apikey": public_key, "Origin": "https://demtaiwo1-eng.github.io", "Accept": "application/json"},
        json={"username": USERNAME, "password": PASSWORD},
        timeout=45,
    )
    login_data = login.json()
    if not login.ok or not login_data.get("token") or not login_data.get("user"):
        auth_error = "HTTP " + str(login.status_code) + ": " + str(login_data.get("error") or "invalid session response")
    else:
        auth_token = login_data["token"]
        auth_user = login_data["user"]
        report["auth"] = {"status": login.status_code, "username": auth_user.get("username")}
except Exception as exc:
    auth_error = str(exc)
report["auth"] = report.get("auth") or {"status": "blocked", "detail": auth_error or "No test-account session"}


driver = webdriver.Chrome(options=options)
driver.set_page_load_timeout(30)
# The test does not need optional export/CDN libraries; block them so an external CDN stall cannot prevent app boot.
driver.execute_cdp_cmd("Network.enable", {})
driver.execute_cdp_cmd("Network.setBlockedURLs", {"urls": ["https://cdn.jsdelivr.net/*"]})
try:
    driver.get(BASE)
    WebDriverWait(driver, 45).until(EC.presence_of_element_located((By.ID, "engineering-room-mount")))
    WebDriverWait(driver, 45).until(EC.presence_of_element_located((By.ID, "pro-studio")))
    WebDriverWait(driver, 30).until(
        lambda d: d.execute_script("return !!window.STEMStudio && typeof window.STEMStudio.trackCount === 'function'")
    )
    check("Engineering Room loads from the pull-request build", True, driver.current_url)

    if auth_token and auth_user:
        # Authenticate through the actual Menu and account toggle.
        menu = WebDriverWait(driver, 60).until(
            lambda current: current.find_element(By.CSS_SELECTOR, ".studio-menu")
        )
        menu.find_element(By.TAG_NAME, "summary").click()
        account_toggle = WebDriverWait(driver, 60).until(
            lambda current: (element if element.is_displayed() else False)
            if (element := current.find_element(By.CSS_SELECTOR, ".studio-account-toggle"))
            else False
        )
        account_toggle.click()
        user = WebDriverWait(driver, 60).until(
            lambda current: (element if element.is_displayed() else False)
            if (element := current.find_element(By.ID, "studio-login-user"))
            else False
        )
        password = driver.find_element(By.ID, "studio-login-pass")
        user.clear()
        user.send_keys(USERNAME)
        password.clear()
        password.send_keys(PASSWORD)
        driver.find_element(By.ID, "studio-login").click()
        # The app reports successful authentication in the global studio status;
        # the account-status element is intentionally empty in this layout.
        WebDriverWait(driver, 90).until(
            lambda d: "signed in. your private cloud project library is ready."
            in d.find_element(By.ID, "studio-status").text.lower()
        )
        account = driver.find_element(By.ID, "studio-status").text
        check("Dedicated STEM test account signs in through the studio UI", True, account)
    else:
        report["checks"].append({"name":"Cloud test account authentication","passed":False,"detail":auth_error or "Test account credentials were rejected."})

    fixtures = []
    for index, name in enumerate(INSTRUMENTS + VOCALS):
        fixtures.append(create_fixture(name, 180 + index * 65))

    project_name = "AUTOMATED THREE VOCAL ROUNDTRIP " + str(int(time.time()))
    driver.execute_script(
        "const f=document.getElementById('studio-name');f.value=arguments[0];f.dispatchEvent(new Event('input',{bubbles:true}));",
        project_name,
    )

    # Import six instrumental source tracks first.
    driver.find_element(By.ID, "studio-files").send_keys("\n".join(str(p) for p in fixtures[:6]))
    driver.execute_script("document.getElementById('studio-add').click()")
    WebDriverWait(driver, 30).until(
        lambda d: d.execute_script("return window.STEMStudio.trackCount()") == 6
    )
    initial_instruments = track_names(driver, "#studio-track-list")
    check("Six original instrumental tracks are imported",
          sorted(initial_instruments) == sorted([Path(x).stem for x in INSTRUMENTS]), initial_instruments)

    # Add the three separately recorded performances using the guided vocal uploader.
    driver.execute_script("document.querySelector('[data-workflow-step=\\\"vocals\\\"]').click()")
    WebDriverWait(driver, 10).until(
        lambda d: d.find_element(By.CSS_SELECTOR, '[data-console-panel="vocals"]').is_displayed()
    )
    driver.find_element(By.ID, "studio-vocal-files").send_keys("\n".join(str(p) for p in fixtures[6:]))
    WebDriverWait(driver, 30).until(
        lambda d: d.execute_script("return window.STEMStudio.trackCount()") == 9
    )
    inventory = track_inventory(driver)
    vocals = [item for item in inventory if item["category"] == "vocals"]
    instruments_after = [item for item in inventory if item["category"] != "vocals"]
    check("Lead and both backup vocal lanes are assigned",
          sorted(item["name"] for item in vocals) == ["Backup Vocal 1", "Backup Vocal 2", "Lead Vocal"], vocals)
    vocal_roles = {item["name"]: item["role"] for item in vocals}
    check("Lead is tagged as lead and both backups are tagged as backing vocals",
          vocal_roles == {"Lead Vocal": "lead", "Backup Vocal 1": "backing", "Backup Vocal 2": "backing"}, vocal_roles)
    check("All six original instrument tracks remain untouched",
          sorted(item["name"] for item in instruments_after) == sorted([Path(x).stem for x in INSTRUMENTS]), instruments_after)
    check("Combined session contains exactly nine tracks",
          driver.execute_script("return window.STEMStudio.trackCount()") == 9,
          driver.find_element(By.ID, "studio-count").text)

    # Render a single aligned composite from all three uploaded vocal takes.
    # Resolve the visible instance explicitly: a hidden duplicate ID would make Selenium
    # select an inert node even though the user-facing control is present.
    choir_buttons = driver.find_elements(By.ID, "studio-build-choir")
    visible_choir_buttons = [button for button in choir_buttons if button.is_displayed() and button.is_enabled()]
    geometry = driver.execute_script("""
      const el=document.getElementById('studio-build-choir');
      if(!el)return {count:arguments[0],missing:true};
      const chain=[];let node=el;
      while(node&&chain.length<8){
        const s=getComputedStyle(node),r=node.getBoundingClientRect();
        chain.push({tag:node.tagName,id:node.id,cls:node.className,hidden:node.hidden,
          display:s.display,visibility:s.visibility,opacity:s.opacity,width:r.width,height:r.height,
          ariaHidden:node.getAttribute('aria-hidden')});
        node=node.parentElement;
      }
      const r=el.getBoundingClientRect(),s=getComputedStyle(el);
      return {count:arguments[0],chain,width:r.width,height:r.height,buttonDisabled:el.disabled,outer:el.outerHTML,
        workflowPanel:el.closest('[data-console-panel]')?.getAttribute('data-console-panel'),
        workflowPanelHidden:el.closest('[data-console-panel]')?.hidden};
    """, len(choir_buttons))
    check("Choir composite action is present and visibly interactive",
          len(visible_choir_buttons) == 1 and geometry.get("width",0) > 0 and geometry.get("height",0) > 0,
          geometry)
    # The vocal import schedules a private cloud save of all nine source files.
    # Do not race that asynchronous upload with the composite action: wait until
    # the app confirms the nine-track snapshot is committed before continuing.
    WebDriverWait(driver, 240).until(lambda d: (
        'Cloud project saved:' in d.find_element(By.ID, 'studio-status').text
        or 'Automatic cloud save did not complete' in d.find_element(By.ID, 'studio-status').text
    ))
    save_status = driver.find_element(By.ID, 'studio-status').text
    check("Nine source tracks finish their initial cloud save before composite rendering",
          'Cloud project saved:' in save_status, save_status)
    choir_button = visible_choir_buttons[0]
    driver.execute_script("arguments[0].scrollIntoView({block:'center',inline:'nearest'});", choir_button)
    WebDriverWait(driver, 10).until(lambda d: choir_button.is_displayed() and choir_button.is_enabled())
    choir_button.click()
    # Do not depend on a test-only global marker: the production contract is
    # that clicking the real visible control creates the composite track or
    # reports a renderer error. The following wait verifies that observable result.
    try:
        WebDriverWait(driver, 120).until(lambda d:
            d.execute_script("return window.STEMStudio.trackCount()") == 10
            or bool(d.execute_script("return window.__STEM_LAST_COMPOSITE_ERROR || null"))
        )
    except Exception as wait_error:
        report["composite_diagnostics"] = driver.execute_script("""
          const button=document.getElementById('studio-build-choir');
          return {
            clicked:window.__STEM_COMPOSITE_CLICKED||null,
            startedAt:window.__STEM_COMPOSITE_STARTED_AT||null,
            lastError:window.__STEM_LAST_COMPOSITE_ERROR||null,
            buttonText:button?.textContent||null,
            buttonDisabled:button?.disabled??null,
            buttonBusy:button?.getAttribute('aria-busy')||null,
            buttonRunning:button?.dataset.stemCompositeRunning||null,
            trackCount:window.STEMStudio?.trackCount?.()??null,
            status:document.getElementById('studio-status')?.textContent||null,
            visibleVocalTracks:Array.from(document.querySelectorAll('#studio-vocal-list .studio-track')).map(el=>el.querySelector('.studio-track-top strong')?.textContent||'')
          };
        """)
        raise AssertionError("Vocal composite did not finish within 120 seconds: " + json.dumps(report["composite_diagnostics"])) from wait_error
    composite_error = driver.execute_script("return window.__STEM_LAST_COMPOSITE_ERROR || null")
    if composite_error:
        report["composite_error"] = composite_error
        raise AssertionError("Vocal composite renderer threw: " + json.dumps(composite_error))
    composite = next((item for item in track_inventory(driver) if item["name"] == "STEM_choir_composite_24bit"), None)
    check("Three vocal takes render to one 24-bit WAV composite", composite is not None and composite["category"] == "vocals" and composite["role"] == "full", composite)
    check("Composite uses all three source vocals", "created from 3 vocal track(s)" in driver.find_element(By.ID, "studio-status").text, driver.find_element(By.ID, "studio-status").text)
    driver.execute_script("document.querySelector('.studio-timeline-fold').open=true;")
    assert_aligned(driver, 10)
    verify_playback(driver, "Before cloud save", 10)
    if not auth_token:
        report["local_result"] = "passed"
        report["cloud_roundtrip"] = {"status":"blocked","detail":auth_error or "Update STEM_TEST_USERNAME and STEM_TEST_PASSWORD in GitHub Actions secrets."}
        report["result"] = "partial"
        raise RuntimeError("Local vocal upload, preservation, alignment and playback checks completed. Cloud save/reopen is blocked because the GitHub Actions test account could not authenticate: " + str(auth_error or "missing valid credentials"))

    # Save through the production control, then verify the project appears in the private library.
    driver.execute_script("document.querySelector('[data-workflow-step=\\\"master\\\"]').click()")
    driver.execute_script("document.getElementById('studio-master-save').click()")
    wait_status(driver, "Cloud project saved", 240)
    saved_status = driver.find_element(By.ID, "studio-status").text
    check("Ten-track project including merged vocals committed to private cloud storage",
          "10 audio file(s)" in saved_status and project_name in saved_status, saved_status)

    def project_option(d):
        return d.execute_script("""
          const s=document.getElementById('studio-master-session');
          const o=s && Array.from(s.options).find(x=>x.textContent.includes(arguments[0]));
          return o ? o.value : null;
        """, project_name)

    WebDriverWait(driver, 90).until(lambda d: project_option(d) is not None)
    project_id = project_option(driver)
    check("Saved project is listed in the private project library", bool(project_id), project_name)

    # A hard refresh verifies that data is read back from the backend, not browser memory.
    driver.refresh()
    WebDriverWait(driver, 60).until(EC.presence_of_element_located((By.ID, "pro-studio")))
    WebDriverWait(driver, 60).until(
        lambda d: d.execute_script(
            "return document.getElementById('studio-login').hidden && !document.getElementById('studio-logout').hidden"
        )
    )
    WebDriverWait(driver, 90).until(lambda d: project_option(d) is not None)
    driver.execute_script("document.querySelector('[data-workflow-step=\\\"mix\\\"]').click()")
    driver.execute_script("document.getElementById('studio-master-session').value=arguments[0];", project_id)
    driver.execute_script("document.getElementById('studio-master-restore').click()")
    wait_status(driver, "Restored 10 audio track(s)", 240)
    restored_status = driver.find_element(By.ID, "studio-status").text
    check("Cloud project reopens with all ten audio assets",
          project_name in restored_status, restored_status)
    restored_inventory = track_inventory(driver)
    restored_vocals = [item for item in restored_inventory if item["category"] == "vocals"]
    restored_instruments = [item for item in restored_inventory if item["category"] != "vocals"]
    check("All six instrumental stems survive save and reopen",
          sorted(item["name"] for item in restored_instruments) == sorted([Path(x).stem for x in INSTRUMENTS]), restored_instruments)
    check("Three source vocals and merged composite survive save and reopen",
          sorted(item["name"] for item in restored_vocals) == ["Backup Vocal 1", "Backup Vocal 2", "Lead Vocal", "STEM_choir_composite_24bit"], restored_vocals)
    restored_roles = {item["name"]: item["role"] for item in restored_vocals}
    check("Original vocal roles and composite role survive cloud restore",
          restored_roles == {"Lead Vocal": "lead", "Backup Vocal 1": "backing", "Backup Vocal 2": "backing", "STEM_choir_composite_24bit": "full"}, restored_roles)
    check("Restored session contains six instruments, three vocals and composite",
          driver.execute_script("return window.STEMStudio.trackCount()") == 10,
          driver.find_element(By.ID, "studio-count").text)

    driver.execute_script("document.querySelector('.studio-timeline-fold').open=true;")
    assert_aligned(driver, 10)
    verify_playback(driver, "After cloud restore", 10)

    report["project_name"] = project_name
    report["project_id"] = project_id
    report["browser_console_errors"] = [
        entry for entry in driver.get_log("browser") if entry.get("level") == "SEVERE"
    ]
    report["result"] = "passed"
except Exception as exc:
    report["result"] = "failed"
    report["failure"] = str(exc)
    try:
        driver.save_screenshot(str(OUT / "three-vocal-roundtrip-failure.png"))
        report["page_status"] = driver.find_element(By.ID, "studio-status").text
        report["account_status"] = driver.find_element(By.ID, "studio-account-status").text
        report["composite_error"] = driver.execute_script("return window.__STEM_LAST_COMPOSITE_ERROR || null")
        report["browser_console_errors"] = [entry for entry in driver.get_log("browser") if entry.get("level") == "SEVERE"]
        report["track_inventory"] = track_inventory(driver)
    except Exception:
        pass
    raise
finally:
    (OUT / "three-vocal-roundtrip-report.json").write_text(json.dumps(report, indent=2))
    driver.quit()