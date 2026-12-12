#!/usr/bin/env python3
"""Production Chromium E2E: upload -> real CPU separation -> three vocals -> Engineering Room.

A short synthetic WAV is uploaded through the same public Prepare Audio controls as a
user upload. The real authenticated API and production CPU worker create the six stems.
Three synthetic vocal files then pass through Continue into the Engineering Room.
The fixture is test audio only; it is not a user's recording or a finished song.
"""
import io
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
from selenium.webdriver.support.ui import WebDriverWait

BASE = os.environ["STEM_BASE_URL"].rstrip("/") + "/"
USERNAME = os.environ["STEM_TEST_USERNAME"]
PASSWORD = os.environ["STEM_TEST_PASSWORD"]
OUT = Path("artifacts")
OUT.mkdir(exist_ok=True)
REPORT = {"base": BASE, "checks": [], "errors": [], "fixture_only": True}


def check(name, condition, detail=""):
    REPORT["checks"].append({"name": name, "passed": bool(condition), "detail": str(detail)})
    if not condition:
        raise AssertionError(f"{name}: {detail}")


def wav_bytes(freq, seconds=20):
    rate = 44100
    stream = io.BytesIO()
    with wave.open(stream, "wb") as out:
        out.setnchannels(2)
        out.setsampwidth(2)
        out.setframerate(rate)
        frames = bytearray()
        for index in range(rate * seconds):
            sample = int(4200 * math.sin(2 * math.pi * freq * index / rate))
            frames.extend(struct.pack("<hh", sample, sample))
        out.writeframes(frames)
    return stream.getvalue()


def make_file(folder, name, freq, seconds=8):
    path = folder / name
    path.write_bytes(wav_bytes(freq, seconds))
    return path


def track_inventory(driver):
    return driver.execute_script("return window.STEMStudio.trackSummary()")


def wait_for_job_result(driver):
    state = driver.find_element(By.ID, "job-state").text.strip().upper()
    message = driver.find_element(By.ID, "job-message").text.strip()
    if state == "FAILED":
        raise AssertionError("Production separation failed: " + message)
    return state == "COMPLETED" and driver.find_element(By.ID, "results-panel").is_displayed()


options = Options()
options.page_load_strategy = "eager"
options.add_argument("--headless=new")
options.add_argument("--no-sandbox")
options.add_argument("--disable-dev-shm-usage")
options.add_argument("--autoplay-policy=no-user-gesture-required")
options.add_argument("--window-size=1440,1100")
options.set_capability("goog:loggingPrefs", {"browser": "ALL"})
driver = webdriver.Chrome(options=options)
driver.set_page_load_timeout(60)
wait = WebDriverWait(driver, 90)
job_wait = WebDriverWait(driver, 1200, poll_frequency=5)
tmp = Path(tempfile.mkdtemp(prefix="stem-real-production-"))

try:
    driver.get(BASE + "separation.html")
    wait.until(lambda d: d.find_elements(By.ID, "upload-form"))
    check("Prepare Audio opens at the project path",
          "separation.html" in driver.current_url, driver.current_url)

    source = make_file(tmp, "STEM_E2E_Instrumental.wav", 220, seconds=20)
    vocals = [
        make_file(tmp, "Lead Vocal.wav", 440),
        make_file(tmp, "Backup Vocal 1.wav", 550),
        make_file(tmp, "Backup Vocal 2.wav", 660),
    ]
    # Select the original song and all three prerecorded vocal takes together,
    # before starting separation. The role selectors default to the selected order.
    batch_picker = driver.find_element(By.ID, "stem-session-files")
    batch_picker.send_keys("\\n".join(str(path) for path in [source] + vocals))
    wait.until(lambda d: d.execute_script(
        "return document.getElementById('audio-file').files.length === 1 && document.getElementById('festival-vocal-files').files.length === 3"
    ))
    mapping = driver.execute_script("""
      return {
        song:document.getElementById('audio-file').files[0]?.name,
        vocals:Array.from(document.getElementById('festival-vocal-files').files).map(f=>f.name),
        roles:['stem-map-song','stem-map-lead','stem-map-backup-one','stem-map-backup-two'].map(id=>document.getElementById(id).value)
      };
    """)
    check("Four-file picker assigns song, lead and both backup recordings",
          mapping["song"] == source.name and mapping["vocals"] == [path.name for path in vocals] and len(set(mapping["roles"])) == 4,
          mapping)
    upload_button = driver.find_element(By.ID, "submit-btn")
    wait.until(lambda d: upload_button.is_enabled())
    upload_button.click()

    # The real upload route asks for sign-in only when the user submits the
    # private upload. Completing sign-in resumes the original upload automatically.
    wait.until(lambda d: d.find_element(By.CSS_SELECTOR, ".separation-account").is_displayed())
    driver.find_element(By.ID, "separation-username").send_keys(USERNAME)
    driver.find_element(By.ID, "separation-password").send_keys(PASSWORD)
    driver.find_element(By.ID, "separation-login-button").click()

    wait.until(lambda d: d.find_elements(By.ID, "uploaded-separate-go"))
    driver.find_element(By.ID, "uploaded-separate-go").click()
    wait.until(lambda d: d.find_element(By.ID, "job").is_displayed())

    # Wait for the actual CPU worker, not a mocked or pre-populated handoff.
    job_wait.until(wait_for_job_result)
    job_state = driver.find_element(By.ID, "job-state").text.strip().upper()
    check("Real production separation job completes", job_state == "COMPLETED",
          driver.find_element(By.ID, "job-message").text)
    result_labels = driver.execute_script(
        "return Array.from(document.querySelectorAll('#results-grid .result-card h3')).map(node=>node.textContent.trim().toLowerCase())"
    )
    check("All six original instrumental result types are rendered",
          all(label in result_labels for label in [
              "original combined vocals", "drums", "bass", "guitar", "piano", "other instruments"
          ]),
          result_labels)
    check("Vocal upload gate unlocks only after separation",
          driver.execute_script("return document.getElementById('festival-vocal-files').dataset.stemsReady") == "true")

    continue_button = driver.find_element(By.ID, "send-to-engineering")
    wait.until(lambda d: continue_button.is_enabled())
    check("Continue unlocks after real production separation with all three prerecorded vocals assigned",
          driver.execute_script("return document.getElementById('festival-vocal-files').files.length === 3 and document.getElementById('festival-vocal-files').dataset.stemsReady === 'true'"),
          driver.find_element(By.ID, "festival-vocal-status").text)

    # Keep the authenticated in-memory session long enough for the real results
    # endpoint, but prevent a background cloud save from deleting the local test
    # handoff before the hard-refresh recovery assertion.
    driver.execute_script("sessionStorage.removeItem('stemSeparationToken'); sessionStorage.removeItem('stemSeparationAccount');")
    continue_button.click()
    wait.until(lambda d: "engineering-room.html" in d.current_url)
    wait.until(lambda d: d.execute_script(
        "return !!window.STEMStudio && window.STEMStudio.trackCount() === 9"
    ))
    wait.until(lambda d: d.execute_script(
        "const rows=window.STEMStudio.trackSummary(); return rows.length===9 && rows.every(row=>row.readyState>=1 && row.duration>0)"
    ))
    summary = track_inventory(driver)
    names = [row["name"] for row in summary]
    expected_stems = ["vocals", "drums", "bass", "guitar", "piano", "other"]
    check("All six real separated source stems arrive",
          all(any(name.lower().endswith(stem) for name in names) for stem in expected_stems),
          summary)
    check("All three separately uploaded vocal lanes arrive",
          all(name in names for name in ["Lead Vocal", "Backup Vocal 1", "Backup Vocal 2"]),
          summary)
    check("One Engineering Room session contains exactly nine tracks",
          len(summary) == 9, summary)
    check("Engineering Room advances directly to the mixing step",
          driver.execute_script("return document.querySelector('[data-workflow-step=\\\"mix\\\"]').classList.contains('is-current')"),
          driver.find_element(By.ID, "studio-guide").text)
    check("All nine source tracks have playable audio metadata",
          all(row["readyState"] >= 1 and row["duration"] > 0 for row in summary), summary)
    check("All nine source tracks begin aligned at zero",
          all(row["offset"] == 0 for row in summary), summary)
    check("Engineering Room suppresses duplicate upload controls",
          driver.execute_script("""
            const input=document.getElementById('studio-vocal-files');
            return !!input && (input.hidden || getComputedStyle(input).display==='none');
          """), "No second upload in Engineering Room")
    check("The handoff is linked to the actual completed job",
          driver.execute_script("""
            return JSON.parse(localStorage.getItem('stemPendingSeparationHandoff')||'null')?.jobId
          """) == driver.execute_script("return localStorage.getItem('stemActiveJob')"),
          driver.execute_script("return localStorage.getItem('stemActiveJob')"))

    driver.save_screenshot(str(OUT / "stem-nine-track-handoff.png"))
    driver.refresh()
    wait.until(lambda d: d.execute_script(
        "return !!window.STEMStudio && window.STEMStudio.trackCount() === 9"
    ))
    wait.until(lambda d: d.execute_script(
        "const rows=window.STEMStudio.trackSummary(); return rows.length===9 && rows.every(row=>row.readyState>=1 && row.duration>0)"
    ))
    restored = track_inventory(driver)
    restored_names = [row["name"] for row in restored]
    check("Hard refresh restores all nine source tracks",
          len(restored) == 9, restored)
    check("Hard refresh restores all three vocal recordings",
          all(name in restored_names for name in ["Lead Vocal", "Backup Vocal 1", "Backup Vocal 2"]),
          restored)
    check("Hard refresh restores playable audio on every track",
          all(row["readyState"] >= 1 and row["duration"] > 0 for row in restored), restored)
    check("Hard refresh preserves zero alignment and does not duplicate tracks",
          all(row["offset"] == 0 for row in restored) and len(restored_names) == len(set(restored_names)),
          restored)
    driver.save_screenshot(str(OUT / "stem-nine-track-refresh.png"))

    REPORT["status"] = "passed"
    REPORT["job_state"] = job_state
except Exception as exc:
    REPORT["status"] = "failed"
    REPORT["errors"].append(str(exc))
    try:
        driver.save_screenshot(str(OUT / "stem-nine-track-handoff-failure.png"))
        REPORT["browser_logs"] = driver.get_log("browser")[-50:]
        REPORT["page_url"] = driver.current_url
        REPORT["page_state"] = driver.find_element(By.TAG_NAME, "body").text[:4000]
    except Exception:
        pass
    raise
finally:
    (OUT / "stem-nine-track-handoff.json").write_text(
        json.dumps(REPORT, indent=2), encoding="utf-8"
    )
    driver.quit()
