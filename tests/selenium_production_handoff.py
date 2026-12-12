#!/usr/bin/env python3
"""Production Chromium test: Prepare Audio -> Continue -> nine-track Engineering Room handoff.

Six synthetic separated-stem WAV fixtures and three synthetic vocal WAV fixtures
exercise the published page controls and same-origin browser handoff. This is a
workflow fixture test, not a claim that a user's recordings were processed.
"""
import base64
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
OUT = Path("artifacts")
OUT.mkdir(exist_ok=True)
REPORT = {"base": BASE, "checks": [], "errors": [], "fixture_only": True}


def check(name, condition, detail=""):
    REPORT["checks"].append({"name": name, "passed": bool(condition), "detail": str(detail)})
    if not condition:
        raise AssertionError(f"{name}: {detail}")


def wav_bytes(freq):
    rate, duration = 22050, 1
    frames = bytearray()
    for i in range(rate * duration):
        sample = int(3500 * math.sin(2 * math.pi * freq * i / rate))
        frames.extend(struct.pack("<hh", sample, sample))
    stream = io.BytesIO()
    with wave.open(stream, "wb") as out:
        out.setnchannels(2)
        out.setsampwidth(2)
        out.setframerate(rate)
        out.writeframes(frames)
    return stream.getvalue()


def make_file(folder, name, freq):
    path = folder / name
    path.write_bytes(wav_bytes(freq))
    return path


def track_inventory(driver):
    return driver.execute_script("""
      return Array.from(document.querySelectorAll('.studio-track')).map(el => ({
        name: el.querySelector('.studio-track-top strong')?.textContent.trim() || '',
        category: el.querySelector('.studio-category')?.value || '',
        offset: el.querySelector('[data-p="offset"]')?.value ?? null
      }));
    """)


options = Options()
options.page_load_strategy = "eager"
options.add_argument("--headless=new")
options.add_argument("--no-sandbox")
options.add_argument("--disable-dev-shm-usage")
options.add_argument("--window-size=1440,1100")
options.set_capability("goog:loggingPrefs", {"browser": "ALL"})
driver = webdriver.Chrome(options=options)
driver.set_page_load_timeout(45)
wait = WebDriverWait(driver, 60)
tmp = Path(tempfile.mkdtemp(prefix="stem-handoff-"))

try:
    driver.get(BASE + "separation.html")
    wait.until(lambda d: d.find_elements(By.ID, "festival-vocal-files"))
    check("Prepare Audio loads at the published project path",
          "separation.html" in driver.current_url, driver.current_url)

    stem_names = ["vocals", "drums", "bass", "guitar", "piano", "other"]
    stems = []
    for index, stem in enumerate(stem_names):
        raw = base64.b64encode(wav_bytes(180 + index * 55)).decode("ascii")
        stems.append({
            "stem": stem, "track": "Original", "fileName": stem + ".wav",
            "contentType": "audio/wav",
            "streamUrl": "data:audio/wav;base64," + raw
        })
    handoff_id = "selenium-production-handoff-" + str(int(time.time()))
    driver.execute_script("""
      localStorage.setItem('stemPendingSeparationHandoff', JSON.stringify({
        type: 'STEM_SEPARATION_RESULTS',
        jobId: arguments[0], apiBase: '', files: arguments[1],
        studioReport: null, createdAt: Date.now()
      }));
      document.getElementById('festival-vocal-files').dataset.stemsReady = 'true';
      document.dispatchEvent(new Event('stem:instrumentals-ready'));
    """, handoff_id, stems)

    vocal_paths = [
        make_file(tmp, "Lead Vocal.wav", 440),
        make_file(tmp, "Backup Vocal 1.wav", 550),
        make_file(tmp, "Backup Vocal 2.wav", 660),
    ]
    vocal_input = driver.find_element(By.ID, "festival-vocal-files")
    vocal_input.send_keys("\\n".join(str(path) for path in vocal_paths))
    continue_button = driver.find_element(By.ID, "send-to-engineering")
    wait.until(lambda d: d.execute_script(
        "return document.getElementById('festival-vocal-files').files.length === 3"
    ))
    wait.until(lambda d: continue_button.is_enabled())
    check("Three vocal files are selected together before Continue",
          driver.execute_script("return document.getElementById('festival-vocal-files').files.length") == 3)

    continue_button.click()
    wait.until(lambda d: "engineering-room.html" in d.current_url)
    wait.until(lambda d: d.execute_script(
        "return !!window.STEMStudio && window.STEMStudio.trackCount() === 9"
    ))
    wait.until(lambda d: d.execute_script(
        "const rows=window.STEMStudio.trackSummary(); return rows.length===9 && rows.every(row=>row.readyState>=1 && row.duration>0)"
    ))
    inventory = track_inventory(driver)
    summary = driver.execute_script("return window.STEMStudio.trackSummary()")
    expected = [
        "Original — vocals", "Original — drums", "Original — bass",
        "Original — guitar", "Original — piano", "Original — other",
        "Lead Vocal", "Backup Vocal 1", "Backup Vocal 2"
    ]
    check("Continue opens the published Engineering Room",
          "engineering-room.html" in driver.current_url, driver.current_url)
    check("All six separated source stems arrive unchanged",
          all(name in [item["name"] for item in inventory] for name in expected[:6]), inventory)
    check("All three vocal recordings arrive in their named lanes",
          all(name in [item["name"] for item in inventory] for name in expected[6:]), inventory)
    check("Exactly nine editable tracks share one session",
          len(inventory) == 9 and driver.execute_script("return window.STEMStudio.trackCount()") == 9,
          inventory)
    check("All nine audio files have loaded playable metadata",
          all(row["readyState"] >= 1 and row["duration"] > 0 for row in summary), summary)
    check("All nine source tracks start aligned at timeline zero",
          all(row["offset"] == 0 for row in summary), summary)
    check("Engineering Room suppresses duplicate upload controls",
          driver.execute_script("""
            const input = document.getElementById('studio-vocal-files');
            return !!input && (input.hidden || getComputedStyle(input).display === 'none');
          """), "the preparation uploads are carried forward")

    pending_before_refresh = driver.execute_async_script("""
      const done = arguments[0];
      const request = indexedDB.open('stem-audio-handoff', 2);
      request.onerror = () => done({error: String(request.error)});
      request.onsuccess = () => {
        const db = request.result;
        const get = db.transaction('uploads', 'readonly').objectStore('uploads').get('pending-vocals');
        get.onsuccess = () => {
          const value = get.result;
          done({jobId: value && value.jobId, count: value && value.files && value.files.length});
          db.close();
        };
        get.onerror = () => { done({error: String(get.error)}); db.close(); };
      };
    """)
    check("Three vocal Blobs remain safely staged until cloud save",
          pending_before_refresh.get("jobId") == handoff_id and pending_before_refresh.get("count") == 3,
          pending_before_refresh)

    driver.save_screenshot(str(OUT / "stem-nine-track-handoff.png"))
    driver.refresh()
    wait.until(lambda d: d.execute_script(
        "return !!window.STEMStudio && window.STEMStudio.trackCount() === 9"
    ))
    wait.until(lambda d: d.execute_script(
        "const rows=window.STEMStudio.trackSummary(); return rows.length===9 && rows.every(row=>row.readyState>=1 && row.duration>0)"
    ))
    restored = track_inventory(driver)
    restored_summary = driver.execute_script("return window.STEMStudio.trackSummary()")
    check("Hard refresh restores all nine source tracks",
          len(restored) == 9 and driver.execute_script("return window.STEMStudio.trackCount()") == 9,
          restored)
    check("Hard refresh restores all three vocal names",
          all(name in [item["name"] for item in restored] for name in expected[6:]), restored)
    check("Hard refresh restores playable audio metadata for all nine tracks",
          all(row["readyState"] >= 1 and row["duration"] > 0 for row in restored_summary),
          restored_summary)
    check("Hard refresh preserves alignment for all nine tracks",
          all(row["offset"] == 0 for row in restored_summary), restored_summary)
    check("Hard refresh does not duplicate any of the nine tracks",
          len([item["name"] for item in restored]) == len(set(item["name"] for item in restored)),
          restored)
    driver.save_screenshot(str(OUT / "stem-nine-track-refresh.png"))

    REPORT["status"] = "passed"
except Exception as exc:
    REPORT["status"] = "failed"
    REPORT["errors"].append(str(exc))
    try:
        driver.save_screenshot(str(OUT / "stem-nine-track-handoff-failure.png"))
        REPORT["browser_logs"] = driver.get_log("browser")[-40:]
    except Exception:
        pass
    raise
finally:
    (OUT / "stem-nine-track-handoff.json").write_text(
        json.dumps(REPORT, indent=2), encoding="utf-8"
    )
    driver.quit()
