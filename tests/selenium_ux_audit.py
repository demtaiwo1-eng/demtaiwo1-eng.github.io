import json
import os
import time
from pathlib import Path

from selenium import webdriver
from selenium.webdriver.chrome.options import Options
from selenium.webdriver.common.by import By
from selenium.webdriver.support.ui import WebDriverWait
from selenium.webdriver.support import expected_conditions as EC

BASE = os.environ.get("STEM_BASE_URL", "https://demtaiwo1-eng.github.io/stem.github.io/")
OUT = Path("artifacts")
OUT.mkdir(exist_ok=True)

options = Options()
options.add_argument("--headless=new")
options.add_argument("--no-sandbox")
options.add_argument("--disable-dev-shm-usage")
options.add_argument("--window-size=1440,1100")
options.set_capability("goog:loggingPrefs", {"browser": "ALL"})
driver = webdriver.Chrome(options=options)
report = {"base": BASE, "checks": [], "console_errors": []}

def check(name, condition, detail=""):
    report["checks"].append({"name": name, "passed": bool(condition), "detail": detail})
    if not condition:
        raise AssertionError(f"{name}: {detail}")

try:
    driver.get(BASE)
    WebDriverWait(driver, 20).until(lambda d: "separation.html" in d.current_url)
    WebDriverWait(driver, 20).until(EC.presence_of_element_located((By.ID, "upload-form")))
    check("home redirects to separation", "separation.html" in driver.current_url, driver.current_url)
    check("sign-in form visible", driver.find_element(By.ID, "separation-login").is_displayed())
    check("shared username prefilled", driver.find_element(By.ID, "separation-username").get_attribute("value") == "Abcdefghij")
    check("resume panel hidden before sign-in", not driver.find_element(By.ID, "resume-task").is_displayed())
    check("upload disabled until account and service ready", driver.find_element(By.ID, "submit-btn").get_attribute("disabled") is not None)
    check("audio upload control present", driver.find_element(By.ID, "audio-file").get_attribute("type") == "file")
    check("processing status visible", driver.find_element(By.ID, "server-status").is_displayed())
    driver.save_screenshot(str(OUT / "separation-desktop.png"))

    driver.set_window_size(390, 844)
    time.sleep(1)
    body_width = driver.execute_script("return document.body.scrollWidth")
    viewport_width = driver.execute_script("return window.innerWidth")
    check("separation mobile has no horizontal overflow", body_width <= viewport_width + 2, f"body={body_width}, viewport={viewport_width}")
    driver.save_screenshot(str(OUT / "separation-mobile.png"))

    # A refresh must return to a usable separation screen without exposing private jobs while signed out.
    driver.set_window_size(1440, 1100)
    driver.refresh()
    WebDriverWait(driver, 20).until(EC.presence_of_element_located((By.ID, "upload-form")))
    check("separation survives browser refresh", "separation.html" in driver.current_url and driver.find_element(By.ID, "upload-form").is_displayed())
    check("private resume list remains gated after refresh", not driver.find_element(By.ID, "resume-task").is_displayed())

    driver.set_window_size(1440, 1100)
    driver.get(BASE.rstrip("/") + "/engineering-room.html")
    WebDriverWait(driver, 25).until(EC.presence_of_element_located((By.ID, "engineering-room-mount")))
    WebDriverWait(driver, 25).until(lambda d: d.find_elements(By.CSS_SELECTOR, "#engineering-room-mount .pro-studio"))
    check("Engineering Room app mounts", bool(driver.find_elements(By.CSS_SELECTOR, "#engineering-room-mount .pro-studio")))
    check("four-step production guide present", len(driver.find_elements(By.CSS_SELECTOR, ".studio-workflow-step")) == 4)
    check("plain-language guide present", driver.find_element(By.ID, "studio-guide").is_displayed())
    check("shared account sign-in available", driver.find_element(By.ID, "studio-login").is_displayed())
    check("music import control available", bool(driver.find_elements(By.ID, "studio-files")))
    driver.save_screenshot(str(OUT / "engineering-room-desktop.png"))

    # Reload the app shell and reopen it through a fresh navigation, checking that initialization is repeatable.
    driver.refresh()
    WebDriverWait(driver, 25).until(lambda d: d.find_elements(By.CSS_SELECTOR, "#engineering-room-mount .pro-studio"))
    check("Engineering Room survives browser refresh", bool(driver.find_elements(By.CSS_SELECTOR, "#engineering-room-mount .pro-studio")))
    check("studio sign-in remains available after refresh", driver.find_element(By.ID, "studio-login").is_displayed())
    driver.get(BASE)
    WebDriverWait(driver, 20).until(lambda d: "separation.html" in d.current_url)
    driver.get(BASE.rstrip("/") + "/engineering-room.html")
    WebDriverWait(driver, 25).until(lambda d: d.find_elements(By.CSS_SELECTOR, "#engineering-room-mount .pro-studio"))
    check("Engineering Room reopens after leaving the app", bool(driver.find_elements(By.CSS_SELECTOR, "#engineering-room-mount .pro-studio")))

    driver.set_window_size(390, 844)
    time.sleep(1)
    body_width = driver.execute_script("return document.body.scrollWidth")
    viewport_width = driver.execute_script("return window.innerWidth")
    check("Engineering Room mobile has no horizontal overflow", body_width <= viewport_width + 2, f"body={body_width}, viewport={viewport_width}")
    driver.save_screenshot(str(OUT / "engineering-room-mobile.png"))

    for entry in driver.get_log("browser"):
        if entry.get("level") == "SEVERE":
            report["console_errors"].append(entry)
    # Third-party CDN failures can be transient; report them separately rather than masking layout assertions.
    report["result"] = "passed"
finally:
    (OUT / "selenium-report.json").write_text(json.dumps(report, indent=2))
    driver.quit()
