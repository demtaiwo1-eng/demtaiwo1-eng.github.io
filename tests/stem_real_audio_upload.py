#!/usr/bin/env python3
"""End-to-end STEM upload, vocal separation, download and Engineering Room import test.

Uses a public-domain vocal recording of “That Haunting Melody” (1911),
from the Internet Archive collection linked by Wikimedia Commons.
The test creates and then cleans up only its own STEM job.
"""
import json
import os
import re
import time
from pathlib import Path
from urllib.parse import quote
import wave

import requests
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.chrome.options import Options
from selenium.webdriver.support.ui import WebDriverWait

API = os.environ["STEM_API_BASE"].rstrip("/")
STORAGE = os.environ["STEM_STORAGE_URL"].rstrip("/")
PUBLIC_KEY = os.environ["STEM_SUPABASE_KEY"]
ORIGIN = "https://demtaiwo1-eng.github.io"
BASE = os.environ.get("STEM_BASE_URL", "https://demtaiwo1-eng.github.io/stem.github.io/").rstrip("/") + "/"
USERNAME = os.environ["STEM_TEST_USERNAME"]
PASSWORD = os.environ["STEM_TEST_PASSWORD"]
RELEASE = ""
SAMPLE_URL = "https://archive.org/download/AlJolson/AlJolson-ThatHauntingMelody.ogg"
EXPECTED = {
    "vocals", "drums", "bass", "guitar", "piano", "other",
    "lead_vocals", "backing_vocals", "vocals_dry", "vocals_reverb",
}
ARTIFACTS = Path("artifacts")
ARTIFACTS.mkdir(exist_ok=True)
session = requests.Session()
session.headers.update({"apikey": PUBLIC_KEY, "Origin": ORIGIN, "User-Agent": "STEM-vocal-upload-e2e/1.0"})
job_id = None
user_token = None
driver = None
report = {"release": RELEASE, "sample": SAMPLE_URL, "checks": [], "job_id": None}


def check(name, passed, detail=""):
    report["checks"].append({"name": name, "passed": bool(passed), "detail": str(detail)})
    print(("PASS" if passed else "FAIL") + " " + name + (": " + str(detail) if detail else ""))
    if not passed:
        raise RuntimeError(name + ": " + str(detail))


def api(method, path, **kwargs):
    headers = dict(kwargs.pop("headers", {}) or {})
    if user_token:
        headers["Authorization"] = "Bearer " + user_token
    response = session.request(method, API + path, headers=headers, timeout=90, **kwargs)
    return response


def wait_for_release():
    global RELEASE
    deadline = time.time() + 600
    separation_url = BASE + "separation.html"
    studio_url = BASE + "engineering-room.html"
    while time.time() < deadline:
        try:
            separation = requests.get(separation_url, timeout=30)
            studio = requests.get(studio_url, timeout=30)
            app_match = re.search(r'app\.js\?v=([0-9a-f]{12})', separation.text)
            studio_match = re.search(r'studio-engine\.js\?v=([0-9a-f]{12})', studio.text)
            if separation.ok and studio.ok and app_match and studio_match and app_match.group(1) == studio_match.group(1):
                RELEASE = app_match.group(1)
                app_script = requests.get(BASE + "app.js", params={"v": RELEASE}, timeout=30)
                studio_script = requests.get(BASE + "studio-engine.js", params={"v": RELEASE}, timeout=30)
                if (app_script.ok and studio_script.ok and
                    "api/jobs/upload-url" in app_script.text and
                    "storage/v1/object/upload/sign/" in app_script.text and
                    "lead_vocals" in studio_script.text and
                    "backing_vocals" in studio_script.text):
                    report["release"] = RELEASE
                    check("Published STEM frontend serves signed-upload and vocal-track code", True, RELEASE)
                    return
        except requests.RequestException:
            pass
        time.sleep(10)
    check("Published STEM frontend serves signed-upload and vocal-track code", False, "Timed out waiting for the deployed app assets.")


def download_sample():
    response = requests.get(SAMPLE_URL, timeout=60)
    response.raise_for_status()
    data = response.content
    check("Public-domain vocal test audio downloaded", len(data) > 100_000, f"{len(data)} bytes")
    if not data.startswith(b"OggS"):
        raise RuntimeError("Internet Archive sample was not an Ogg Vorbis file.")
    return data


def upload_and_process(audio_bytes):
    global job_id, user_token
    login = api("POST", "/api/auth/login", json={"username": USERNAME, "password": PASSWORD})
    login.raise_for_status()
    auth_data = login.json()
    user_token = auth_data.get("token")
    check("STEM test account authenticated", bool(user_token), "Session token issued; credentials not logged")

    filename = "stem-vocal-e2e-that-haunting-melody.ogg"
    content_type = "audio/ogg"
    reservation_response = api("POST", "/api/jobs/upload-url", json={
        "name": filename,
        "sizeBytes": len(audio_bytes),
        "contentType": content_type,
        "outputFormat": "wav",
        "sourceType": "audio",
    })
    reservation_response.raise_for_status()
    reservation = reservation_response.json()
    job_id = reservation.get("id")
    report["job_id"] = job_id
    upload = reservation.get("upload") or {}
    check("API returns signed private upload credentials",
          bool(job_id and reservation.get("key") and upload.get("token") and upload.get("accessToken")),
          "Job reservation and signed Storage token received")

    bucket = quote(str(upload["bucket"]), safe="")
    path = quote(str(upload["path"]), safe="/")
    token = quote(str(upload["token"]), safe="")
    signed_url = f"{STORAGE}/storage/v1/object/upload/sign/{bucket}/{path}?token={token}"
    storage_response = requests.put(signed_url, data=audio_bytes, headers={
        "apikey": PUBLIC_KEY,
        "Authorization": "Bearer " + upload["accessToken"],
        "Content-Type": content_type,
        "x-upsert": "false",
    }, timeout=180)
    check("Audio transferred to private Supabase Storage",
          storage_response.status_code in (200, 201),
          f"HTTP {storage_response.status_code}")

    queued = api("POST", "/api/jobs", json={
        "id": job_id,
        "key": reservation["key"],
        "name": filename,
        "sizeBytes": len(audio_bytes),
        "contentType": content_type,
        "outputFormat": "wav",
        "sourceType": "audio",
    })
    check("Uploaded audio accepted into the STEM processing queue",
          queued.status_code == 202, queued.text[:300])
    queue_data = queued.json()
    dispatch_state = queue_data.get("workerDispatch", {})
    print("API worker dispatch:", json.dumps(dispatch_state, sort_keys=True))
    if not dispatch_state.get("triggered"):
        # The production API may be configured for scheduled polling only.
        # The test workflow has a narrowly scoped actions:write token so this
        # isolated QA job can start one real main-branch CPU worker run.
        dispatch_token = os.environ.get("GITHUB_TOKEN", "")
        if dispatch_token:
            dispatch_response = requests.post(
                "https://api.github.com/repos/demtaiwo1-eng/Stem/actions/workflows/stem-free-cpu-worker.yml/dispatches",
                headers={
                    "Accept": "application/vnd.github+json",
                    "Authorization": "Bearer " + dispatch_token,
                    "X-GitHub-Api-Version": "2022-11-28",
                    "Content-Type": "application/json",
                },
                json={"ref": "main"},
                timeout=60,
            )
            check("QA fallback starts one main-branch CPU worker",
                  dispatch_response.status_code == 204,
                  f"HTTP {dispatch_response.status_code}: {dispatch_response.text[:250]}")
        else:
            print("No QA dispatch token; relying on the scheduled CPU worker.")

    deadline = time.time() + 30 * 60
    last_status = None
    while time.time() < deadline:
        status_response = api("GET", "/api/jobs/" + quote(job_id, safe=""))
        status_response.raise_for_status()
        status = status_response.json()
        last_status = status
        print("Processing:", status.get("status"), status.get("progress"), status.get("message", ""))
        if status.get("status") == "completed":
            check("Real audio job completed", True, status.get("message", ""))
            break
        if status.get("status") == "failed":
            raise RuntimeError("STEM worker failed: " + str(status.get("message")))
        time.sleep(15)
    else:
        raise TimeoutError("Real audio upload did not complete within 30 minutes: " + json.dumps(last_status))

    results_response = api("GET", "/api/jobs/" + quote(job_id, safe="") + "/results")
    results_response.raise_for_status()
    result_data = results_response.json()
    files = result_data.get("files") or []
    stems = {str(item.get("stem", "")).lower() for item in files}
    check("All original six stems and four specialist vocal layers exist",
          EXPECTED.issubset(stems),
          "missing=" + ", ".join(sorted(EXPECTED - stems)) + "; received=" + ", ".join(sorted(stems)))
    check("Every output has a private download URL",
          len(files) >= 10 and all(item.get("streamUrl") for item in files),
          f"{len(files)} downloadable result files")

    wav_paths = []
    for item in files:
        url = item["streamUrl"]
        response = requests.get(url, timeout=120)
        response.raise_for_status()
        target = ARTIFACTS / (str(item.get("stem", "stem")) + ".wav")
        target.write_bytes(response.content)
        check("Download " + str(item.get("stem")),
              len(response.content) > 44 and response.content[:4] == b"RIFF",
              f"{len(response.content)} bytes")
        wav_paths.append(target)

    durations = []
    for path in wav_paths:
        with wave.open(str(path), "rb") as audio:
            durations.append(audio.getnframes() / float(audio.getframerate()))
    spread = max(durations) - min(durations)
    check("All ten WAV stems remain duration-aligned", spread <= 0.06,
          f"duration range {min(durations):.3f}–{max(durations):.3f}s; spread {spread:.3f}s")
    return files


def verify_engineering_room(job_id):
    global driver
    options = Options()
    options.add_argument("--headless=new")
    options.add_argument("--no-sandbox")
    options.add_argument("--disable-dev-shm-usage")
    options.add_argument("--window-size=1440,1100")
    driver = webdriver.Chrome(options=options)
    driver.get(BASE + "separation.html")
    driver.execute_script(
        "sessionStorage.setItem('stemSeparationToken', arguments[0]);"
        "sessionStorage.setItem('stemSeparationAccount', JSON.stringify({username: arguments[1]}));",
        user_token, USERNAME
    )
    driver.refresh()
    wait = WebDriverWait(driver, 90)
    selector = f'#separation-library [data-job-id="{job_id}"]'
    item = wait.until(lambda current: current.find_element(By.CSS_SELECTOR, selector))
    driver.execute_script("arguments[0].click()", item)
    wait.until(lambda current: current.find_element(By.ID, "job-state").text.strip().upper() == "COMPLETED")
    send = wait.until(lambda current: current.find_element(By.ID, "send-to-engineering"))
    wait.until(lambda current: send.is_displayed() and not send.get_attribute("hidden"))
    send.click()
    wait.until(lambda current: "Stems ready for Engineering Room" in current.find_element(By.ID, "send-to-engineering").text)

    # The handoff is saved in same-origin localStorage. Remove the auth token
    # before opening the studio so this test cannot autosave or alter a cloud project.
    driver.execute_script("sessionStorage.removeItem('stemSeparationToken');sessionStorage.removeItem('stemSeparationAccount');")
    driver.get(BASE + "engineering-room.html")
    wait.until(lambda current: current.execute_script(
        "return !!(window.STEMStudio && window.STEMStudio.trackCount() >= 10)"
    ))
    names = driver.execute_script(
        "return Array.from(document.querySelectorAll('.studio-track-top strong')).map(x => x.textContent.trim())"
    )
    roles = driver.execute_script(
        "return Array.from(document.querySelectorAll('.studio-track')).map(el => ({"
        "name:el.querySelector('.studio-track-top strong')?.textContent.trim(),"
        "role:el.querySelector('.studio-role')?.value,"
        "hasExport:!!el.querySelector('.studio-export-track'),"
        "hasMute:!!el.querySelector('.studio-mute'),"
        "hasSolo:!!el.querySelector('.studio-solo')"
        "}))"
    )
    for label in ("Lead Vocals", "Backing Vocals", "Dry Vocal Layer", "Vocal Reverb Residual"):
        check("Engineering Room imports " + label, any(label in name for name in names), str(names))
    expected_roles = {"Lead Vocals": "lead", "Backing Vocals": "backing",
                      "Dry Vocal Layer": "full", "Vocal Reverb Residual": "full"}
    for label, role in expected_roles.items():
        track = next((item for item in roles if label in item["name"]), None)
        check(label + " has its intended editable role", bool(track and track["role"] == role),
              str(track))
        check(label + " has mute, solo and export controls",
              bool(track and track["hasExport"] and track["hasMute"] and track["hasSolo"]),
              str(track))
    check("Engineering Room contains ten aligned tracks",
          len(names) >= 10, f"{len(names)} tracks: {names}")


def main():
    wait_for_release()
    audio_bytes = download_sample()
    files = upload_and_process(audio_bytes)
    verify_engineering_room(job_id)
    report["result_files"] = [{"stem":x.get("stem"),"fileName":x.get("fileName"),"sizeBytes":x.get("sizeBytes")} for x in files]
    report["success"] = True


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        report["success"] = False
        report["error"] = str(error)
        print("END-TO-END TEST FAILED:", error)
        if driver:
            try:
                driver.save_screenshot(str(ARTIFACTS / "stem-vocal-upload-failure.png"))
            except Exception:
                pass
        raise
    finally:
        if driver:
            driver.quit()
        if job_id and user_token:
            try:
                status = api("GET", "/api/jobs/" + quote(job_id, safe=""))
                if status.ok and status.json().get("status") in ("completed", "failed"):
                    cleaned = api("POST", "/api/jobs/" + quote(job_id, safe="") + "/cleanup")
                    report["cleanup"] = {"status": cleaned.status_code, "body": cleaned.text[:300]}
                    print("Test job cleanup:", cleaned.status_code, cleaned.text[:200])
                else:
                    report["cleanup"] = {"status": "deferred", "job_status": status.json().get("status") if status.ok else status.status_code}
                    print("Test job retained for worker recovery; job id:", job_id)
            except Exception as cleanup_error:
                report["cleanup"] = {"error": str(cleanup_error)}
        (ARTIFACTS / "stem-vocal-upload-report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
