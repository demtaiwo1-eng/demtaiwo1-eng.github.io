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
from selenium.webdriver.support import expected_conditions as EC

BASE = os.environ.get("STEM_BASE_URL", "https://demtaiwo1-eng.github.io/stem.github.io/engineering-room.html")
USERNAME = os.environ["STEM_TEST_USERNAME"]
PASSWORD = os.environ["STEM_TEST_PASSWORD"]
OUT = Path("artifacts")
OUT.mkdir(exist_ok=True)
report = {"base": BASE, "checks": [], "errors": []}

def check(name, ok, detail=""):
    report["checks"].append({"name": name, "passed": bool(ok), "detail": detail})
    if not ok:
        raise AssertionError(f"{name}: {detail}")

def wait_status(driver, phrase, timeout=90):
    WebDriverWait(driver, timeout).until(
        lambda d: phrase.lower() in d.find_element(By.ID, "studio-status").text.lower()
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
    WebDriverWait(driver, 35).until(EC.presence_of_element_located((By.ID, "engineering-room-mount")))
    WebDriverWait(driver, 35).until(lambda d: d.find_elements(By.CSS_SELECTOR, "#engineering-room-mount .pro-studio"))
    check("Engineering Room mounts", True, driver.current_url)

    driver.find_element(By.ID, "studio-login-user").clear()
    driver.find_element(By.ID, "studio-login-user").send_keys(USERNAME)
    driver.find_element(By.ID, "studio-login-pass").send_keys(PASSWORD)
    driver.find_element(By.ID, "studio-login").click()
    WebDriverWait(driver, 45).until(lambda d: d.find_element(By.ID, "studio-logout").is_displayed())
    check("Dedicated STEM test account signs in", True, driver.find_element(By.ID, "studio-account-status").text)

    # Generate a short, deterministic WAV fixture; no existing customer project is touched.
    wav_path = Path(tempfile.gettempdir()) / "stem-cloud-roundtrip-test.wav"
    rate, seconds = 44100, 2
    with wave.open(str(wav_path), "wb") as wav:
        wav.setnchannels(2)
        wav.setsampwidth(2)
        wav.setframerate(rate)
        frames = bytearray()
        for n in range(rate * seconds):
            sample = int(5000 * math.sin(2 * math.pi * 440 * n / rate))
            frames.extend(struct.pack("<hh", sample, sample))
        wav.writeframes(frames)

    driver.find_element(By.ID, "studio-name").clear()
    driver.find_element(By.ID, "studio-name").send_keys("AUTOMATED CLOUD ROUNDTRIP " + str(int(time.time())))
    driver.find_element(By.ID, "studio-files").send_keys(str(wav_path))
    driver.find_element(By.ID, "studio-add").click()
    WebDriverWait(driver, 20).until(lambda d: "1 track" in d.find_element(By.ID, "studio-count").text.lower())
    check("Synthetic audio fixture imported", True, driver.find_element(By.ID, "studio-count").text)

    # This is the same save handler used by the mastering panel.
    driver.execute_script("document.getElementById('studio-master-save').click()")
    wait_status(driver, "Cloud project saved", 120)
    check("Mastering save handler confirms cloud upload", True, driver.find_element(By.ID, "studio-status").text)
    WebDriverWait(driver, 30).until(lambda d: len(d.find_elements(By.CSS_SELECTOR, "#studio-master-session option:not([disabled])")) > 0)
    project_select = driver.find_element(By.ID, "studio-master-session")
    project_id = project_select.find_elements(By.TAG_NAME, "option")[-1].get_attribute("value")
    check("Saved project appears in private library", bool(project_id), project_select.text)

    # Force a fresh application initialization, then reopen the saved project from the cloud list.
    driver.refresh()
    WebDriverWait(driver, 35).until(lambda d: d.find_elements(By.CSS_SELECTOR, "#engineering-room-mount .pro-studio"))
    WebDriverWait(driver, 45).until(lambda d: len(d.find_elements(By.CSS_SELECTOR, "#studio-master-session option:not([disabled])")) > 0)
    project_select = driver.find_element(By.ID, "studio-master-session")
    options_found = project_select.find_elements(By.TAG_NAME, "option")
    matching = [o for o in options_found if o.get_attribute("value") == project_id]
    check("Saved project remains listed after refresh", bool(matching), project_id)
    project_select.select_by_value(project_id)
    driver.find_element(By.ID, "studio-master-restore").click()
    wait_status(driver, "Project restored", 120)
    check("Cloud project restores after fresh page load", True, driver.find_element(By.ID, "studio-status").text)
    check("Restored audio track is present", "1 track" in driver.find_element(By.ID, "studio-count").text.lower(), driver.find_element(By.ID, "studio-count").text)

    for entry in driver.get_log("browser"):
        if entry.get("level") == "SEVERE":
            report["errors"].append(entry)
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
