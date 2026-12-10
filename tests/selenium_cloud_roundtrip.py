import json
import math
import os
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

BASE = os.environ.get(
    "STEM_BASE_URL",
    "https://demtaiwo1-eng.github.io/engineering-room.html",
)
USERNAME = os.environ["STEM_TEST_USERNAME"]
PASSWORD = os.environ["STEM_TEST_PASSWORD"]
OUT = Path("artifacts")
OUT.mkdir(exist_ok=True)
report = {"base": BASE, "checks": [], "errors": []}


def check(name, passed, detail=""):
    report["checks"].append({"name": name, "passed": bool(passed), "detail": detail})
    if not passed:
        raise AssertionError(f"{name}: {detail}")


def wait_status(driver, phrase, timeout=120):
    WebDriverWait(driver, timeout).until(
        lambda current: phrase.lower()
        in current.find_element(By.ID, "studio-status").text.lower()
    )


options = Options()
options.add_argument("--headless=new")
options.add_argument("--no-sandbox")
options.add_argument("--disable-dev-shm-usage")
options.add_argument("--window-size=1440,1100")
options.set_capability("goog:loggingPrefs", {"browser": "ALL"})
driver = webdriver.Chrome(options=options)

try:
    driver.get(BASE)
    WebDriverWait(driver, 45).until(
        EC.presence_of_element_located((By.ID, "engineering-room-mount"))
    )
    WebDriverWait(driver, 45).until(
        EC.presence_of_element_located((By.ID, "pro-studio"))
    )
    check("Engineering Room mounts", True, driver.current_url)

    # Dismiss the optional first-visit separation prompt before using the studio.
    gate_skip = driver.find_elements(By.ID, "studio-skip-separation")
    if gate_skip and gate_skip[0].is_displayed():
        driver.execute_script("arguments[0].click();", gate_skip[0])
    WebDriverWait(driver, 10).until(
        lambda current: len(current.find_elements(By.ID, "studio-skip-separation")) == 0
    )
    check("Separation choice can be dismissed", True, "continue to current workspace")

    # Remove animation timing from automated clicks while preserving real browser click events.
    # Smooth scroll can otherwise move the stepper between Selenium's successive stage clicks.
    driver.execute_script("""
      window.__STEM_TEST_MODE=true;
      const nativeScrollIntoView=Element.prototype.scrollIntoView;
      Element.prototype.scrollIntoView=function(options){
        if(options&&typeof options==='object')options={...options,behavior:'auto'};
        return nativeScrollIntoView.call(this,options);
      };
    """)

    # Verify that all four production stages can be opened independently.
    for stage in ("instruments", "vocals", "mix", "master"):
        stage_button = driver.find_element(By.CSS_SELECTOR, f'[data-workflow-step="{stage}"]')
        driver.execute_script("arguments[0].scrollIntoView({block:'center',behavior:'instant'})", stage_button)
        stage_button.click()
        WebDriverWait(driver, 10).until(
            lambda current, name=stage: current.find_element(
                By.CSS_SELECTOR, f'[data-console-panel="{name}"]'
            ).is_displayed()
        )
        check(f"{stage.title()} stage navigation works", True, stage)
    instruments_button = driver.find_element(By.CSS_SELECTOR, '[data-workflow-step="instruments"]')
    driver.execute_script("arguments[0].scrollIntoView({block:'center',behavior:'instant'})", instruments_button)
    instruments_button.click()

    # Account controls are intentionally nested inside the collapsed Menu.
    menu = driver.find_element(By.CSS_SELECTOR, ".studio-menu")
    if menu.get_attribute("open") is None:
        menu_summary = menu.find_element(By.TAG_NAME, "summary")
        driver.execute_script("arguments[0].scrollIntoView({block:'center',behavior:'instant'})", menu_summary)
        menu_summary.click()
    account_toggle = WebDriverWait(driver, 30).until(
        lambda current: (element if element.is_displayed() else False)
        if (element := current.find_element(By.CSS_SELECTOR, ".studio-account-toggle"))
        else False
    )
    if driver.find_element(By.ID, "studio-account-panel").get_attribute("hidden") is not None:
        driver.execute_script("arguments[0].scrollIntoView({block:'center',behavior:'instant'})", account_toggle)
        account_toggle.click()
    username = WebDriverWait(driver, 30).until(
        lambda current: (element if element.is_displayed() else False)
        if (element := current.find_element(By.ID, "studio-login-user"))
        else False
    )
    username.clear()
    username.send_keys(USERNAME)
    password = driver.find_element(By.ID, "studio-login-pass")
    password.clear()
    password.send_keys(PASSWORD)
    login_button = driver.find_element(By.ID, "studio-login")
    driver.execute_script("arguments[0].scrollIntoView({block:'center',behavior:'instant'})", login_button)
    login_button.click()
    WebDriverWait(driver, 60).until(
        lambda current: current.execute_script(
            "return document.getElementById('studio-login').hidden && !document.getElementById('studio-logout').hidden"
        )
    )
    account_status = driver.execute_script(
        "return document.getElementById('studio-account-status').textContent"
    )
    check(
        "Dedicated STEM test account signs in",
        "signed in as" in account_status.lower(),
        account_status,
    )

    # Generate a deterministic, two-second stereo WAV. It is a disposable test asset,
    # not an existing customer recording.
    wav_path = Path(tempfile.gettempdir()) / "stem-cloud-roundtrip-test.wav"
    sample_rate, duration = 44100, 2
    with wave.open(str(wav_path), "wb") as wav:
        wav.setnchannels(2)
        wav.setsampwidth(2)
        wav.setframerate(sample_rate)
        frames = bytearray()
        for index in range(sample_rate * duration):
            sample = int(5000 * math.sin(2 * math.pi * 440 * index / sample_rate))
            frames.extend(struct.pack("<hh", sample, sample))
        wav.writeframes(frames)

    project_name = "AUTOMATED CLOUD ROUNDTRIP " + str(int(time.time()))
    # Set the session label through the same input event handler. This field can
    # be below the fold on compact runners, so do not require keyboard interaction.
    driver.execute_script(
        "const field=document.getElementById('studio-name');"
        "field.value=arguments[0];"
        "field.dispatchEvent(new Event('input',{bubbles:true}));",
        project_name,
    )
    driver.find_element(By.ID, "studio-files").send_keys(str(wav_path))
    check(
        "Audio file selection reaches the browser input",
        driver.execute_script("return document.getElementById('studio-files').files.length") == 1,
        "selected file count = " + str(driver.execute_script("return document.getElementById('studio-files').files.length")),
    )
    driver.execute_script("document.getElementById('studio-add').click()")
    WebDriverWait(driver, 30).until(
        lambda current: current.execute_script(
            "return window.STEMStudio && window.STEMStudio.trackCount()"
        ) == 1
    )
    check(
        "Synthetic audio fixture imported",
        driver.execute_script("return window.STEMStudio.trackCount()") == 1,
        "STEMStudio.trackCount() = " + str(driver.execute_script("return window.STEMStudio.trackCount()")),
    )

    # Exercise the production mastering save control, not a test-only API.
    master_button = driver.find_element(By.CSS_SELECTOR, '[data-workflow-step="master"]')
    driver.execute_script("arguments[0].scrollIntoView({block:'center',behavior:'instant'})", master_button)
    master_button.click()
    WebDriverWait(driver, 15).until(
        lambda current: current.find_element(By.ID, "studio-master-save") is not None
    )
    driver.execute_script("document.getElementById('studio-master-save').click()")
    wait_status(driver, "Cloud project saved", 150)
    check(
        "Mastering save handler confirms cloud upload",
        "Cloud project saved:" in driver.find_element(By.ID, "studio-status").text,
        driver.find_element(By.ID, "studio-status").text,
    )

    def saved_option(current):
        # Read option values atomically in the page to avoid stale Selenium
        # WebElements while the async library refresh replaces the options.
        return current.execute_script(
            "const select=document.getElementById('studio-master-session');"
            "const option=select && Array.from(select.options).find(item=>item.textContent.includes(arguments[0]));"
            "return option ? option.value : null;",
            project_name,
        )

    WebDriverWait(driver, 45).until(lambda current: saved_option(current) is not None)
    project_id = saved_option(driver)
    check("Saved project appears in private library", bool(project_id), project_name)

    # Refresh forces a fresh app boot. The auth token is session-scoped and should
    # survive this same-tab refresh, allowing a real private-library restore.
    driver.refresh()
    WebDriverWait(driver, 45).until(
        EC.presence_of_element_located((By.ID, "pro-studio"))
    )
    check(
        "Separation prompt stays dismissed after refresh",
        len(driver.find_elements(By.ID, "studio-skip-separation")) == 0,
        "session choice persists",
    )
    WebDriverWait(driver, 60).until(
        lambda current: current.execute_script(
            "return document.getElementById('studio-login').hidden && !document.getElementById('studio-logout').hidden"
        )
    )
    # Capture the private library API response and picker state if the list does
    # not repopulate after the reload. This is limited to the dedicated test account.
    library_debug = driver.execute_async_script("""
        const done = arguments[0];
        const token = sessionStorage.getItem('stemSeparationToken');
        const base = String(window.STEM_SUPABASE_URL || '').replace(/\\/$/, '') + '/functions/v1/stem-api/api/studio/projects';
        fetch(base, {headers: {apikey: window.STEM_SUPABASE_KEY || '', Authorization: 'Bearer ' + token}})
          .then(async response => {
            const body = await response.json();
            done({status: response.status, error: body.error || null, projects: (body.projects || []).map(item => item.name)});
          })
          .catch(error => done({error: String(error)}));
    """)
    report["project_library_diagnostics"] = library_debug
    report["picker_options_after_refresh"] = driver.execute_script(
        "return Array.from(document.querySelectorAll('#studio-master-session option')).map(option => ({value:option.value,text:option.textContent}))"
    )
    WebDriverWait(driver, 60).until(lambda current: saved_option(current) is not None)
    check("Session remains authenticated after refresh", True, project_name)

    # The saved-project picker lives in the Mix console, not the Master console.
    driver.execute_script(
        "document.querySelector('[data-workflow-step=\\\"mix\\\"]').click()"
    )
    WebDriverWait(driver, 15).until(
        lambda current: current.find_element(
            By.CSS_SELECTOR, '[data-console-panel="mix"]'
        ).is_displayed()
    )
    driver.execute_script(
        "document.getElementById('studio-master-session').value=arguments[0]",
        project_id,
    )
    driver.execute_script("document.getElementById('studio-master-restore').click()")
    wait_status(driver, "Restored", 150)
    restored_status = driver.find_element(By.ID, "studio-status").text
    check(
        "Cloud project restores after fresh page load",
        "Restored" in restored_status and project_name in restored_status,
        restored_status,
    )
    restored_track_count = driver.execute_script("return window.STEMStudio.trackCount()")
    check("Restored audio track is present", restored_track_count == 1, "STEMStudio.trackCount() = " + str(restored_track_count))

    report["browser_console"] = [
        entry for entry in driver.get_log("browser") if entry.get("level") == "SEVERE"
    ]
    report["result"] = "passed"
except Exception as exc:
    report["result"] = "failed"
    report["failure"] = str(exc)
    try:
        driver.save_screenshot(str(OUT / "cloud-roundtrip-failure.png"))
        report["page_status"] = driver.find_element(By.ID, "studio-status").text
        report["account_status"] = driver.find_element(By.ID, "studio-account-status").text
    except Exception:
        pass
    raise
finally:
    (OUT / "stem-cloud-roundtrip-report.json").write_text(json.dumps(report, indent=2))
    driver.quit()
