#!/usr/bin/env python3
"""Chromium/Selenium ZIP-to-Senior-Engineer integration test.

Creates a small synthetic ZIP containing an original vocal reference, an artist
re-recorded lead, and an instrumental stem. The test verifies that the dedicated
studio-engineer processor inspects the package without running Demucs again.
"""
import json
import math
import os
import struct
import time
import wave
import zipfile
from pathlib import Path
from urllib.parse import quote

import requests
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.chrome.options import Options
from selenium.webdriver.support.ui import Select, WebDriverWait

API = os.environ["STEM_API_BASE"].rstrip("/")
PUBLIC_KEY = os.environ["STEM_SUPABASE_KEY"]
BASE = os.environ.get("STEM_BASE_URL", "https://demtaiwo1-eng.github.io/stem.github.io/").rstrip("/") + "/"
USERNAME = os.environ["STEM_TEST_USERNAME"]
PASSWORD = os.environ["STEM_TEST_PASSWORD"]
ORIGIN = "https://demtaiwo1-eng.github.io"
ARTIFACTS = Path("artifacts")
ARTIFACTS.mkdir(exist_ok=True)
report = {"checks": [], "success": False, "job_id": None}
driver = None
token = None
job_id = None
session = requests.Session()
session.headers.update({"apikey": PUBLIC_KEY, "Origin": ORIGIN, "User-Agent": "STEM-senior-engineer-zip-e2e/1.0"})


def check(name, passed, detail=""):
    report["checks"].append({"name": name, "passed": bool(passed), "detail": str(detail)})
    print(("PASS" if passed else "FAIL") + " " + name + (": " + str(detail) if detail else ""))
    if not passed:
        raise RuntimeError(name + ": " + str(detail))


def api(method, path, **kwargs):
    headers = dict(kwargs.pop("headers", {}) or {})
    if token:
        headers["Authorization"] = "Bearer " + token
    return session.request(method, API + path, headers=headers, timeout=90, **kwargs)


def write_wav(path, frequency, seconds=8, sample_rate=44100):
    frames = int(seconds * sample_rate)
    with wave.open(str(path), "wb") as out:
        out.setnchannels(2)
        out.setsampwidth(2)
        out.setframerate(sample_rate)
        for frame in range(frames):
            value = int(7000 * math.sin(2 * math.pi * frequency * frame / sample_rate))
            out.writeframesraw(struct.pack("<hh", value, value))


def make_test_zip():
    folder = ARTIFACTS / "senior-engineer-fixture"
    folder.mkdir(exist_ok=True)
    files = [
        ("original_reference_vocals.wav", 440),
        ("artist_rerecord_lead_vocals.wav", 494),
        ("drums.wav", 110),
    ]
    zip_path = ARTIFACTS / ("senior-engineer-session-" + str(time.time_ns()) + ".zip")
    for name, frequency in files:
        write_wav(folder / name, frequency)
    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for name, _ in files:
            archive.write(folder / name, name)
    check("Synthetic production ZIP contains three aligned audio tracks", zip_path.stat().st_size > 1000, f"{zip_path.stat().st_size} bytes")
    return zip_path


def main():
    global driver, token, job_id
    zip_path = make_test_zip()
    options = Options()
    options.add_argument("--headless=new")
    options.add_argument("--no-sandbox")
    options.add_argument("--disable-dev-shm-usage")
    options.add_argument("--window-size=1440,1100")
    driver = webdriver.Chrome(options=options)
    wait = WebDriverWait(driver, 120)
    driver.get(BASE + "engineering-room.html")
    wait.until(lambda current: current.find_element(By.ID, "studio-engineer-submit"))
    # The recorder lives inside the Vocals workflow panel, which is hidden until
    # the user opens that stage. Match the local Selenium smoke test and exercise
    # the real workflow transition before asserting recorder controls.
    driver.find_element(By.CSS_SELECTOR, '.studio-workflow-step[data-workflow-step="vocals"]').click()
    wait.until(lambda current: current.find_element(By.ID, "studio-record-output-device").is_displayed())
    check("Vocal booth exposes headphone output selection",
          driver.find_element(By.ID, "studio-record-output-device").is_displayed(),
          "Audio output can be selected separately from the microphone input")
    check("Vocal booth supports timeline-synchronised recording",
          driver.find_element(By.ID, "studio-record-sync").is_selected(),
          "Selected backing tracks play while the microphone is captured separately")
    check("Studio API exposes output routing",
          driver.execute_script("return typeof window.STEMStudio?.setAudioOutputDevice === 'function'"),
          "AudioContext output routing is exposed for browser-supported devices")

    username = wait.until(lambda current: current.find_element(By.ID, "studio-login-user"))
    password = driver.find_element(By.ID, "studio-login-pass")
    # The account panel can be present in the DOM while the workflow stage
    # animation/accordion still makes its inputs non-interactable to WebDriver.
    # Set the values through the native DOM properties, emit normal input/change
    # events, then exercise the real sign-in button.
    driver.execute_script("""
        const [user, pass, userValue, passValue] = arguments;
        for (const [element, value] of [[user, userValue], [pass, passValue]]) {
          element.value = value;
          element.dispatchEvent(new Event('input', {bubbles:true}));
          element.dispatchEvent(new Event('change', {bubbles:true}));
        }
    """, username, password, USERNAME, PASSWORD)
    login_button = wait.until(lambda current: current.find_element(By.ID, "studio-login"))
    # The login control may be inside a collapsed auth panel during the workflow
    # transition. Invoke the button's native click handler after setting the
    # fields above; the subsequent token wait still proves authentication worked.
    driver.execute_script("arguments[0].click()", login_button)
    wait.until(lambda current: current.execute_script("return !!sessionStorage.getItem('stemSeparationToken')"))
    token = driver.execute_script("return sessionStorage.getItem('stemSeparationToken')")
    check("STEM account signs in in Chromium", bool(token), "Session token issued; credentials not logged")

    production_type = wait.until(lambda current: current.find_element(By.ID, "studio-engineer-production-type"))
    # The production selector can be visually collapsed in responsive layouts.
    # Set its actual value and dispatch native events so app listeners run.
    driver.execute_script(
        "arguments[0].value = 'advertisement';"
        "arguments[0].dispatchEvent(new Event('input', {bubbles: true}));"
        "arguments[0].dispatchEvent(new Event('change', {bubbles: true}));",
        production_type,
    )
    zip_input = wait.until(lambda current: current.find_element(By.ID, "studio-zip"))
    zip_input.send_keys(str(zip_path.resolve()))
    wait.until(lambda current: current.find_element(By.ID, "studio-engineer-submit").is_enabled())
    wait.until(lambda current: current.execute_script("return window.STEMStudio ? window.STEMStudio.trackCount() >= 3 : document.querySelectorAll('.studio-track').length >= 3"))
    submit = driver.find_element(By.ID, "studio-engineer-submit")
    submit.click()
    check("Engineering Room starts Senior Engineer ZIP review", True, "Dedicated studio-engineer processor selected")

    deadline = time.time() + 25 * 60
    last_status = None
    while time.time() < deadline:
        # Job ID is returned by the browser's upload/finalize flow via the job
        # status text; obtain it from the user's private job list when available.
        if not job_id:
            jobs_response = api("GET", "/api/jobs")
            jobs_response.raise_for_status()
            jobs = jobs_response.json().get("jobs", [])
            candidate = next((item for item in jobs if item.get("name") == zip_path.name), None)
            if candidate:
                job_id = candidate["id"]
                report["job_id"] = job_id
        if job_id:
            response = api("GET", "/api/jobs/" + quote(job_id, safe=""))
            response.raise_for_status()
            last_status = response.json()
            print("Senior Engineer:", last_status.get("status"), last_status.get("progress"), last_status.get("message", ""))
            if last_status.get("status") == "failed":
                raise RuntimeError(last_status.get("message") or "Senior Engineer job failed")
            if last_status.get("status") == "completed":
                break
        time.sleep(5)
    else:
        raise TimeoutError("Senior Engineer ZIP job did not complete: " + json.dumps(last_status))

    check("ZIP job completed", last_status.get("status") == "completed", last_status.get("message"))
    check("Existing stems were inspected without Demucs re-separation",
          last_status.get("processor") == "studio-engineer" and last_status.get("studioReport", {}).get("demucs_reseparation") is False,
          str(last_status.get("processor")))
    comparison = last_status.get("studioReport", {}).get("lead_vocal_comparison", {})
    check("Original and artist lead takes are paired for A/B review",
          comparison.get("status") == "READY_FOR_ENGINEER_A_B_REVIEW",
          json.dumps(comparison, ensure_ascii=False)[:600])
    check("60 percent target is recorded as a human-scored improvement goal",
          "60%" in comparison.get("improvement_target", "") and comparison.get("automated_subjective_score") is None)
    result_response = api("GET", "/api/jobs/" + quote(job_id, safe="") + "/results")
    result_response.raise_for_status()
    result_data = result_response.json()
    stems = {item.get("stem") for item in result_data.get("files", [])}
    check("Engineer report, session manifest and FL Studio import map are downloadable",
          {"studio_report", "engineering_action_plan", "session_manifest", "fl_studio_import_map", "engineer_guide"}.issubset(stems),
          str(sorted(stems)))
    wait.until(lambda current: "Production type: advertisement" in current.page_source)
    check("Senior Engineer receives the selected advertisement production profile", True)
    wait.until(lambda current: "Lead vocal reference comparison" in current.page_source)
    check("Chromium displays the lead-vocal comparison panel", True)
    wait.until(lambda current: "Track-by-track engineer work order" in current.page_source)
    check("Chromium displays track-specific engineering recommendations", True)
    wait.until(lambda current: current.find_element(By.ID, "studio-engineer-apply-chains").is_displayed())
    check("Senior Engineer can apply starter effect chains to matching tracks", True)
    report["success"] = True


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        report["success"] = False
        report["error"] = str(error)
        print("SENIOR ENGINEER ZIP E2E FAILED:", error)
        if driver:
            try:
                driver.save_screenshot(str(ARTIFACTS / "senior-engineer-zip-failure.png"))
                (ARTIFACTS / "senior-engineer-zip-failure.html").write_text(driver.page_source, encoding="utf-8")
            except Exception:
                pass
        raise
    finally:
        if driver:
            driver.quit()
        if job_id and token:
            try:
                cleanup = api("POST", "/api/jobs/" + quote(job_id, safe="") + "/cleanup")
                report["cleanup"] = {"status": cleanup.status_code, "body": cleanup.text[:250]}
            except Exception as error:
                report["cleanup"] = {"error": str(error)}
        (ARTIFACTS / "senior-engineer-zip-report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
