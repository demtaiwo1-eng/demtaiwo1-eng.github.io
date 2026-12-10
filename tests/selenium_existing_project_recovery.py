# Read-only recovery must always target the current user-site Pages URL.
# Re-run against the production Pages + Supabase release after the upload-queue repair.
import hashlib
import json
import os
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import quote
from urllib.request import Request, urlopen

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
report = {"base": BASE, "mode": "read-only-existing-project-recovery", "checks": []}


def check(name, passed, detail=""):
    report["checks"].append({"name": name, "passed": bool(passed), "detail": detail})
    if not passed:
        raise AssertionError(f"{name}: {detail}")


def wait_for_signed_in(driver):
    WebDriverWait(driver, 60).until(
        lambda current: current.execute_script(
            "return document.getElementById('studio-login').hidden && !document.getElementById('studio-logout').hidden"
        )
    )


def list_options(driver):
    return driver.execute_script("""
      const select=document.getElementById('studio-master-session');
      return select ? Array.from(select.options)
        .filter(option=>option.value && !option.disabled)
        .map(option=>({id:option.value,label:option.textContent.trim()})) : [];
    """)


def stable_project_snapshot(project):
    """Compare all persisted project fields while excluding only expiring signed URLs."""
    volatile = {"signedurl", "signed_url", "downloadurl", "download_url",
                "signedurlexpiresat", "signed_url_expires_at"}
    if isinstance(project, dict):
        return {
            key: stable_project_snapshot(value)
            for key, value in sorted(project.items())
            if key.lower() not in volatile
        }
    if isinstance(project, list):
        return [stable_project_snapshot(value) for value in project]
    return project


def snapshot_digest(project):
    payload = json.dumps(stable_project_snapshot(project), sort_keys=True,
                         separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def get_project_details(driver, project_id):
    """Read the cloud project outside Selenium's short async-script timeout."""
    token = driver.execute_script("return sessionStorage.getItem('stemSeparationToken')")
    api_base = driver.execute_script("return window.STEM_API_BASE || ''")
    api_key = driver.execute_script("return window.STEM_SUPABASE_KEY || ''")
    if not token or not api_base:
        return {"ok": False, "error": "The signed-in browser session or STEM API base is missing."}
    url = api_base.rstrip("/") + "/api/studio/projects/" + quote(str(project_id), safe="")
    request = Request(url, headers={
        "apikey": api_key,
        "Authorization": "Bearer " + token,
        "Accept": "application/json",
    })
    try:
        with urlopen(request, timeout=120) as response:
            body = json.loads(response.read().decode("utf-8"))
            return {"ok": 200 <= response.status < 300, "status": response.status, "project": body}
    except HTTPError as error:
        try:
            body = json.loads(error.read().decode("utf-8"))
        except Exception:
            body = {"error": "HTTP " + str(error.code)}
        return {"ok": False, "status": error.code, "project": body}
    except (URLError, TimeoutError, OSError) as error:
        return {"ok": False, "error": str(error)}


def open_project(driver, project_id, expected_tracks):
    # Scope to the studio's inner four-stage workflow. The page also has an
    # outer "Make your song" step using the same data attribute.
    mix_step = driver.find_element(
        By.CSS_SELECTOR, '#pro-studio .studio-workflow-step[data-workflow-step="mix"]'
    )
    driver.execute_script("arguments[0].scrollIntoView({block:'center'});", mix_step)
    driver.execute_script("arguments[0].click();", mix_step)
    WebDriverWait(driver, 15).until(
        lambda current: current.find_element(
            By.CSS_SELECTOR, '#pro-studio [data-console-panel="mix"]'
        ).is_displayed()
    )
    driver.execute_script(
        "document.getElementById('studio-master-session').value=arguments[0]",
        project_id,
    )
    driver.execute_script("document.getElementById('studio-master-restore').click()")
    WebDriverWait(driver, 180).until(
        lambda current: "restored " in current.find_element(By.ID, "studio-status").text.lower()
        or "could not load project" in current.find_element(By.ID, "studio-status").text.lower()
        or "could not restore" in current.find_element(By.ID, "studio-status").text.lower()
    )
    status = driver.find_element(By.ID, "studio-status").text
    check("Existing cloud project restores", "restored " in status.lower(), status)
    count = driver.execute_script("return document.querySelectorAll('.studio-track').length")
    check("Restored track count matches saved library", count == expected_tracks,
          f"expected={expected_tracks}; restored={count}; status={status}")
    return status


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

    # Open the real Menu and its account disclosure before using the visible login form.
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
    username = WebDriverWait(driver, 60).until(
        lambda current: (element if element.is_displayed() else False)
        if (element := current.find_element(By.ID, "studio-login-user"))
        else False
    )
    password = driver.find_element(By.ID, "studio-login-pass")
    username.clear()
    username.send_keys(USERNAME)
    password.clear()
    password.send_keys(PASSWORD)
    login_button = driver.find_element(By.ID, "studio-login")
    login_button.click()
    wait_for_signed_in(driver)
    check("Dedicated STEM test account signs in", True,
          driver.find_element(By.ID, "studio-account-status").text)

    WebDriverWait(driver, 60).until(lambda current: len(list_options(current)) > 0)
    before = list_options(driver)
    check("Existing saved projects are listed", len(before) > 0,
          f"{len(before)} private project(s) available")

    # Dismiss the first-visit separation choice without starting a job or changing a project.
    skip_separation = driver.find_elements(By.ID, "studio-skip-separation")
    if skip_separation and skip_separation[0].is_displayed():
        driver.execute_script("arguments[0].scrollIntoView({block:'center'}); arguments[0].click();", skip_separation[0])
        WebDriverWait(driver, 10).until(
            EC.invisibility_of_element_located((By.ID, "studio-skip-separation"))
        )

    # Read-only selection: some library entries may be empty drafts. Find the
    # first project that actually has persisted audio rather than assuming the
    # newest row is restorable. No project is modified during this search.
    selected = None
    details = None
    empty_or_unreadable = []
    for candidate in before:
        candidate_details = get_project_details(driver, candidate["id"])
        if not candidate_details.get("ok"):
            empty_or_unreadable.append({
                "id": candidate["id"],
                "error": candidate_details.get("error") or candidate_details.get("status"),
            })
            continue
        candidate_project = candidate_details["project"]
        candidate_assets = candidate_project.get("assets") or []
        if candidate_assets:
            selected = candidate
            details = candidate_details
            break
        empty_or_unreadable.append({"id": candidate["id"], "assets": 0})

    check("At least one existing saved project contains restorable audio",
          selected is not None,
          f"checked={len(empty_or_unreadable) + (1 if selected else 0)}; "
          f"library_projects={len(before)}; skipped={empty_or_unreadable[:8]}")
    driver.execute_script(
        "document.getElementById('studio-master-session').value=arguments[0]",
        selected["id"],
    )
    check("Selected project details can be read", details.get("ok") is True,
          details.get("error") or f"HTTP {details.get('status')}")
    project = details["project"]
    expected_tracks = len(project.get("assets") or [])
    check("Selected project contains restorable audio", expected_tracks > 0,
          f"assets={expected_tracks}")
    original_name = project.get("name")
    original_id = project.get("id")

    open_project(driver, original_id, expected_tracks)
    driver.save_screenshot(str(OUT / "existing-project-restored.png"))

    # Refresh the page, re-authenticate if required, and restore the same
    # project again. No save action is invoked in either pass.
    driver.refresh()
    WebDriverWait(driver, 45).until(
        EC.presence_of_element_located((By.ID, "pro-studio"))
    )
    wait_for_signed_in(driver)
    WebDriverWait(driver, 60).until(lambda current: any(
        item["id"] == original_id for item in list_options(current)
    ))
    open_project(driver, original_id, expected_tracks)

    after = get_project_details(driver, original_id)
    check("Saved project remains readable after recovery", after.get("ok") is True,
          after.get("error") or f"HTTP {after.get('status')}")
    final_project = after["project"]
    check("Existing project name was not changed",
          final_project.get("name") == original_name,
          f"before={original_name!r}; after={final_project.get('name')!r}")
    check("Existing project asset count was not changed",
          len(final_project.get("assets") or []) == expected_tracks,
          f"before={expected_tracks}; after={len(final_project.get('assets') or [])}")
    check("Existing project metadata was not changed",
          final_project.get("metadata") == project.get("metadata"),
          "Metadata equality check")
    before_digest = snapshot_digest(project)
    after_digest = snapshot_digest(final_project)
    changed_keys = sorted(
        key for key in set(project) | set(final_project)
        if stable_project_snapshot({key: project.get(key)}) !=
           stable_project_snapshot({key: final_project.get(key)})
    )
    check("Full persisted cloud project snapshot is unchanged",
          before_digest == after_digest,
          f"before_sha256={before_digest}; after_sha256={after_digest}; changed_top_level_fields={changed_keys}")
    driver.save_screenshot(str(OUT / "existing-project-restored-after-refresh.png"))
    report["project"] = {"id": original_id, "name": original_name,
                         "asset_count": expected_tracks,
                         "before_snapshot_sha256": before_digest,
                         "after_snapshot_sha256": after_digest,
                         "changed_top_level_fields": changed_keys}
    report["browser_console_errors"] = [
        entry for entry in driver.get_log("browser") if entry.get("level") == "SEVERE"
    ]
    report["result"] = "passed"
except Exception as exc:
    report["result"] = "failed"
    report["failure"] = str(exc)
    try:
        driver.save_screenshot(str(OUT / "existing-project-recovery-failure.png"))
        report["page_status"] = driver.find_element(By.ID, "studio-status").text
        report["account_status"] = driver.find_element(By.ID, "studio-account-status").text
    except Exception:
        pass
    raise
finally:
    (OUT / "stem-existing-project-recovery-report.json").write_text(
        json.dumps(report, indent=2)
    )
    driver.quit()
