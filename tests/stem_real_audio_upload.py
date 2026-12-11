#!/usr/bin/env python3
"""Browser-to-worker STEM upload, separation, download and Engineering Room E2E test.

This run is configured to verify the alternate Render-hosted frontend.
The Render validation uses its own concurrency group.

Uses the public-domain 1911 vocal recording "That Haunting Melody" from the
Internet Archive collection linked by Wikimedia Commons. The test creates
and cleans up only its own STEM job.
"""
import json
import os
import re
import subprocess
import time
import zipfile
from pathlib import Path
from urllib.parse import parse_qs, quote, urlparse
import wave

import requests
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.chrome.options import Options
from selenium.webdriver.support.ui import WebDriverWait

API = os.environ["STEM_API_BASE"].rstrip("/")
STORAGE = os.environ["STEM_STORAGE_URL"].rstrip("/")
PUBLIC_KEY = os.environ["STEM_SUPABASE_KEY"]
BASE = os.environ.get("STEM_BASE_URL", "https://demtaiwo1-eng.github.io/").rstrip("/") + "/"
BASE_URL = urlparse(BASE)
ORIGIN = BASE_URL.scheme + "://" + BASE_URL.netloc
USERNAME = os.environ["STEM_TEST_USERNAME"]
PASSWORD = os.environ["STEM_TEST_PASSWORD"]
EXISTING_JOB_ID = os.environ.get("STEM_TEST_EXISTING_JOB_ID", "").strip()
SAMPLE_URL = "https://archive.org/download/AlJolson/AlJolson-ThatHauntingMelody.ogg"
EXPECTED = {
    "vocals", "drums", "bass", "guitar", "piano", "other",
    "lead_vocals", "backing_vocals", "vocals_dry", "vocals_reverb",
}
ARTIFACTS = Path("artifacts")
ARTIFACTS.mkdir(exist_ok=True)
BROWSER_DOWNLOADS = ARTIFACTS / "browser-downloads"
BROWSER_DOWNLOADS.mkdir(exist_ok=True)
session = requests.Session()
session.headers.update({"apikey": PUBLIC_KEY, "Origin": ORIGIN, "User-Agent": "STEM-vocal-upload-e2e/1.0"})
job_id = None
user_token = None
driver = None
release = ""
report = {"release": "", "sample": SAMPLE_URL, "checks": [], "job_id": None}


def check(name, passed, detail=""):
    report["checks"].append({"name": name, "passed": bool(passed), "detail": str(detail)})
    print(("PASS" if passed else "FAIL") + " " + name + (": " + str(detail) if detail else ""))
    if not passed:
        raise RuntimeError(name + ": " + str(detail))


def api(method, path, **kwargs):
    headers = dict(kwargs.pop("headers", {}) or {})
    if user_token:
        headers["Authorization"] = "Bearer " + user_token
    return session.request(method, API + path, headers=headers, timeout=90, **kwargs)


def wait_for_release():
    global release
    deadline = time.time() + 600
    while time.time() < deadline:
        try:
            separation = requests.get(BASE + "separation.html", timeout=30)
            studio = requests.get(BASE + "engineering-room.html", timeout=30)
            app_match = re.search(r'app\.js\?v=([^\"&]+)', separation.text)
            studio_match = re.search(r'studio-engine\.js\?v=([^\"&]+)', studio.text)
            if separation.ok and studio.ok and app_match and studio_match:
                release = app_match.group(1)
                app_script = requests.get(BASE + "app.js", params={"v": release}, timeout=30)
                studio_script = requests.get(BASE + "studio-engine.js", params={"v": release}, timeout=30)
                if (app_script.ok and studio_script.ok and
                    "api/jobs/upload-url" in app_script.text and
                    "storage/v1/upload/resumable" in app_script.text and
                    "lead_vocals" in studio_script.text and
                    "backing_vocals" in studio_script.text):
                    report["release"] = release
                    check("Published STEM frontend serves signed-upload and vocal-track code", True, release)
                    return
        except requests.RequestException:
            pass
        time.sleep(10)
    check("Published STEM frontend serves signed-upload and vocal-track code", False, "Timed out waiting for deployed app assets.")


def download_sample():
    response = requests.get(SAMPLE_URL, timeout=90, headers={"User-Agent": "STEM-vocal-upload-e2e/1.0"})
    response.raise_for_status()
    data = response.content
    check("Public-domain vocal test audio downloaded", len(data) > 100_000, f"{len(data)} bytes")
    if not data.startswith(b"OggS"):
        raise RuntimeError("Internet Archive sample was not an Ogg Vorbis file.")
    original = ARTIFACTS / "internet-archive-original.ogg"
    original.write_bytes(data)
    path = ARTIFACTS / "stem-real-vocal-source.wav"
    subprocess.run([
        "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
        "-i", str(original), "-t", "40", "-ac", "2", "-ar", "44100",
        "-c:a", "pcm_s16le", str(path)
    ], check=True)
    check("Real vocal WAV prepared to exercise multi-chunk upload", path.is_file() and path.stat().st_size > 6 * 1024 * 1024,
          f"{path.stat().st_size if path.exists() else 0} bytes, 40 seconds")
    return path


def dispatch_qa_worker_if_needed():
    """Use this test run's scoped Actions token only when the API lacks its optional dispatch secret."""
    status_response = api("GET", "/api/jobs/" + quote(job_id, safe=""))
    status_response.raise_for_status()
    status = status_response.json()
    if status.get("status") != "queued":
        return
    token = os.environ.get("GITHUB_TOKEN", "")
    if not token:
        print("No QA Actions token; the scheduled worker will pick up the queued job.")
        return
    response = requests.post(
        "https://api.github.com/repos/demtaiwo1-eng/Stem/actions/workflows/stem-free-cpu-worker.yml/dispatches",
        headers={
            "Accept": "application/vnd.github+json",
            "Authorization": "Bearer " + token,
            "X-GitHub-Api-Version": "2022-11-28",
            "Content-Type": "application/json",
        },
        json={"ref": "main"},
        timeout=60,
    )
    if response.status_code == 204:
        check("QA fallback dispatches the free CPU worker", True, "Workflow dispatch accepted")
    else:
        report["worker_dispatch_fallback"] = {
            "status": response.status_code,
            "detail": response.text[:250],
            "note": "The upload remains queued for the scheduled or manually started worker."
        }
        print("WARN: QA dispatch was not permitted; queued job will wait for the scheduled/manual worker:",
              response.status_code, response.text[:250])


def browser_upload(sample_path):
    global driver, user_token, job_id
    options = Options()
    options.add_argument("--headless=new")
    options.add_argument("--no-sandbox")
    options.add_argument("--disable-dev-shm-usage")
    options.add_argument("--window-size=1440,1100")
    options.add_experimental_option("prefs", {
        "download.default_directory": str(BROWSER_DOWNLOADS.resolve()),
        "download.prompt_for_download": False,
        "download.directory_upgrade": True,
        "safebrowsing.enabled": True,
    })
    driver = webdriver.Chrome(options=options)
    driver.execute_cdp_cmd("Page.setDownloadBehavior", {
        "behavior": "allow",
        "downloadPath": str(BROWSER_DOWNLOADS.resolve()),
    })
    wait = WebDriverWait(driver, 120)
    driver.get(BASE + "separation.html")

    file_input = wait.until(lambda current: current.find_element(By.ID, "audio-file"))
    file_input.send_keys(str(sample_path.resolve()))
    submit = wait.until(lambda current: current.find_element(By.ID, "submit-btn"))
    wait.until(lambda current: submit.is_enabled())
    submit.click()

    login_form = wait.until(lambda current: current.find_element(By.ID, "separation-login"))
    wait.until(lambda current: login_form.is_displayed())
    username = driver.find_element(By.ID, "separation-username")
    password = driver.find_element(By.ID, "separation-password")
    username.clear()
    username.send_keys(USERNAME)
    password.clear()
    password.send_keys(PASSWORD)
    driver.find_element(By.ID, "separation-login-button").click()

    wait.until(lambda current: current.execute_script(
        "return !!sessionStorage.getItem('stemSeparationToken')"
    ))
    user_token = driver.execute_script("return sessionStorage.getItem('stemSeparationToken')")
    check("STEM account signs in through the browser", bool(user_token), "Session token issued; credentials not logged")

    not_now = wait.until(lambda current: current.find_element(By.ID, "uploaded-separate-later"))
    wait.until(lambda current: not_now.is_displayed())
    check("Completed upload asks before starting separation", True, "User receives an explicit separation choice")
    not_now.click()
    start_later = wait.until(lambda current: current.find_element(By.ID, "start-separation-later"))
    wait.until(lambda current: start_later.is_displayed())
    check("Not now keeps the uploaded file available without queueing it",
          driver.find_element(By.ID, "job-state").text == "UPLOADED" and
          not driver.execute_script("return !!localStorage.getItem('stemActiveJob')"),
          "Upload remains private and unqueued until the user chooses Start separation.")
    start_later.click()
    wait.until(lambda current: current.execute_script("return !!localStorage.getItem('stemActiveJob')"))
    job_id = driver.execute_script("return localStorage.getItem('stemActiveJob')")
    report["job_id"] = job_id
    check("Browser uploads audio and creates a STEM job", bool(job_id), str(job_id))

    # If the production API's optional GITHUB_WORKFLOW_TOKEN is absent, this
    # isolated test uses its scoped GitHub Actions token to start one worker.
    dispatch_qa_worker_if_needed()


def browser_open_existing_job():
    global driver, user_token, job_id
    options = Options()
    options.add_argument("--headless=new")
    options.add_argument("--no-sandbox")
    options.add_argument("--disable-dev-shm-usage")
    options.add_argument("--window-size=1440,1100")
    driver = webdriver.Chrome(options=options)
    wait = WebDriverWait(driver, 120)
    driver.get(BASE + "separation.html")
    driver.execute_script("document.querySelector('.separation-account').hidden = false;")
    login_form = wait.until(lambda current: current.find_element(By.ID, "separation-login"))
    wait.until(lambda current: login_form.is_displayed())
    username = driver.find_element(By.ID, "separation-username")
    password = driver.find_element(By.ID, "separation-password")
    username.clear()
    username.send_keys(USERNAME)
    password.clear()
    password.send_keys(PASSWORD)
    driver.find_element(By.ID, "separation-login-button").click()
    wait.until(lambda current: current.execute_script(
        "return !!sessionStorage.getItem('stemSeparationToken')"
    ))
    user_token = driver.execute_script("return sessionStorage.getItem('stemSeparationToken')")
    check("STEM test account signs in to review the uploaded job", bool(user_token),
          "Session token issued; credentials not logged")
    selector = f'#separation-library [data-job-id="{job_id}"]'
    item = wait.until(lambda current: current.find_element(By.CSS_SELECTOR, selector))
    driver.execute_script("document.getElementById('resume-task')?.setAttribute('hidden', 'hidden');")
    driver.execute_script("arguments[0].click()", item)
    check("Previously uploaded browser job is present in the account library", True, job_id)


def wait_for_processing_and_download():
    deadline = time.time() + 40 * 60
    last_status = None
    while time.time() < deadline:
        response = api("GET", "/api/jobs/" + quote(job_id, safe=""))
        response.raise_for_status()
        status = response.json()
        last_status = status
        print("Processing:", status.get("status"), status.get("progress"), status.get("message", ""))
        if status.get("status") == "completed":
            check("Real audio job completed", True, status.get("message", ""))
            break
        if status.get("status") == "failed":
            raise RuntimeError("STEM worker failed: " + str(status.get("message")))
        time.sleep(15)
    else:
        raise TimeoutError("Real audio upload did not complete within 40 minutes: " + json.dumps(last_status))

    results_response = api("GET", "/api/jobs/" + quote(job_id, safe="") + "/results")
    results_response.raise_for_status()
    result_data = results_response.json()
    files = result_data.get("files") or []
    stems = {str(item.get("stem", "")).lower() for item in files}
    wait = WebDriverWait(driver, 180)
    download_links = wait.until(lambda current: [
        link for link in current.find_elements(By.CSS_SELECTOR, "#results-panel a.result-download")
        if link.is_displayed()
    ] if len(current.find_elements(By.CSS_SELECTOR, "#results-panel a.result-download")) >= 10 else False)
    check("Browser displays individual clickable stem download links", len(download_links) >= 10,
          str(len(download_links)) + " individual stem links")
    first_link = download_links[0]
    first_link.click()
    deadline = time.time() + 90
    downloaded = None
    while time.time() < deadline:
        candidates = [path for path in BROWSER_DOWNLOADS.iterdir()
                      if path.is_file() and not path.name.endswith(".crdownload")]
        if candidates:
            downloaded = max(candidates, key=lambda path: path.stat().st_mtime)
            break
        time.sleep(1)
    check("Clicking an individual stem download saves a local file",
          bool(downloaded and downloaded.exists()),
          str(downloaded.name if downloaded else "No browser download detected"))
    check("Downloaded stem is a valid WAV file",
          bool(downloaded and downloaded.stat().st_size > 44 and downloaded.read_bytes()[:4] == b"RIFF"),
          str(downloaded.stat().st_size if downloaded else 0) + " bytes")
    check("Individual stem download has a .wav extension",
          bool(downloaded and downloaded.suffix.lower() == ".wav"),
          str(downloaded.name if downloaded else "No downloaded filename"))
    pack_link = wait.until(lambda current: current.find_element(By.ID, "download-link")
                           if current.find_element(By.ID, "download-link").is_displayed() else False)
    pack_link.click()
    zip_deadline = time.time() + 300
    zip_download = None
    zip_status = ""
    while time.time() < zip_deadline:
        candidates = [path for path in BROWSER_DOWNLOADS.iterdir()
                      if path.is_file() and path.suffix.lower() == ".zip"
                      and not path.name.endswith(".crdownload")]
        if candidates:
            zip_download = max(candidates, key=lambda path: path.stat().st_mtime)
            break
        try:
            zip_status = driver.find_element(By.ID, "job-message").text
        except Exception:
            pass
        if zip_status.startswith("ZIP download failed:"):
            raise RuntimeError("Complete stem pack ZIP failed in the browser: " + zip_status)
        time.sleep(1)
    zip_ok = False
    zip_members = []
    if zip_download:
        try:
            with zipfile.ZipFile(zip_download) as archive:
                zip_members = archive.namelist()
                zip_ok = archive.testzip() is None
        except (OSError, zipfile.BadZipFile):
            zip_ok = False
    zip_stems = set()
    for name in zip_members:
        base = Path(name).stem.lower()
        for stem in EXPECTED:
            if base == stem or base.endswith("_" + stem):
                zip_stems.add(stem)
    check("Complete stem pack downloads as a valid ZIP",
          bool(zip_download and zip_ok),
          str(zip_download.name if zip_download else "No ZIP download detected"))
    check("Complete ZIP contains the six source stems and four vocal layers",
          EXPECTED.issubset(zip_stems),
          "missing=" + ", ".join(sorted(EXPECTED - zip_stems)) + "; members=" + str(len(zip_members)))
    check("All original six stems and four specialist vocal layers exist",
          EXPECTED.issubset(stems),
          "missing=" + ", ".join(sorted(EXPECTED - stems)) + "; received=" + ", ".join(sorted(stems)))
    check("Every output has a private download URL",
          len(files) >= 10 and all(item.get("streamUrl") for item in files),
          f"{len(files)} downloadable result files")

    wav_paths = []
    sample_widths = {}
    for item in files:
        response = requests.get(item["streamUrl"], timeout=120)
        response.raise_for_status()
        target = ARTIFACTS / (str(item.get("stem", "stem")) + ".wav")
        target.write_bytes(response.content)
        check("Download " + str(item.get("stem")),
              len(response.content) > 44 and response.content[:4] == b"RIFF",
              f"{len(response.content)} bytes")
        with wave.open(str(target), "rb") as audio:
            sample_widths[str(item.get("stem", "stem"))] = audio.getsampwidth()
        wav_paths.append(target)

    if all(path.stat().st_size < 47 * 1024 * 1024 for path in wav_paths):
        check("All ten short-source WAV exports preserve 24-bit PCM",
              all(width == 3 for width in sample_widths.values()), str(sample_widths))
    durations = []
    for path in wav_paths:
        with wave.open(str(path), "rb") as audio:
            durations.append(audio.getnframes() / float(audio.getframerate()))
    spread = max(durations) - min(durations)
    check("All ten WAV stems remain duration-aligned", spread <= 0.06,
          f"duration range {min(durations):.3f}–{max(durations):.3f}s; spread {spread:.3f}s")
    return files


def verify_engineering_room():
    wait = WebDriverWait(driver, 180)
    send = wait.until(lambda current: current.find_element(By.ID, "send-to-engineering"))
    wait.until(lambda current: send.is_displayed() and not send.get_attribute("hidden"))
    send.click()
    wait.until(lambda current: "Stems ready for Engineering Room" in current.find_element(By.ID, "send-to-engineering").text)

    # The handoff is durable in same-origin localStorage. Remove the auth token
    # before opening the studio so this QA test cannot autosave a cloud project.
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
        check(label + " has its intended editable role", bool(track and track["role"] == role), str(track))
        check(label + " has mute, solo and export controls",
              bool(track and track["hasExport"] and track["hasMute"] and track["hasSolo"]), str(track))
    check("Engineering Room contains ten aligned tracks", len(names) >= 10, f"{len(names)} tracks: {names}")


def main():
    wait_for_release()
    if EXISTING_JOB_ID:
        global job_id
        job_id = EXISTING_JOB_ID
        report["job_id"] = job_id
        browser_open_existing_job()
    else:
        sample_path = download_sample()
        browser_upload(sample_path)
    files = wait_for_processing_and_download()
    verify_engineering_room()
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
