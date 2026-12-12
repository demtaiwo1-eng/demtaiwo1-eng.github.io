import json
import os
import time
from pathlib import Path

from selenium import webdriver
from selenium.webdriver.chrome.options import Options
from selenium.webdriver.common.by import By
from selenium.webdriver.support.ui import WebDriverWait
from selenium.webdriver.support import expected_conditions as EC

BASE = os.environ.get("STEM_BASE_URL", "https://demtaiwo1-eng.github.io/").rstrip("/") + "/"
OUT = Path("artifacts")
OUT.mkdir(exist_ok=True)

options = Options()
options.add_argument("--headless=new")
options.add_argument("--no-sandbox")
options.add_argument("--disable-dev-shm-usage")
options.add_argument("--window-size=1440,1100")
options.set_capability("goog:loggingPrefs", {"browser": "ALL"})
driver = webdriver.Chrome(options=options)
wait = WebDriverWait(driver, 30)
report = {"base": BASE, "checks": [], "console_errors": []}


def check(name, condition, detail=""):
    report["checks"].append({"name": name, "passed": bool(condition), "detail": detail})
    if not condition:
        raise AssertionError(f"{name}: {detail}")


try:
    # The canonical home must be a fresh landing page, not an automatic redirect
    # into a signed-in or separation workflow.
    driver.get(BASE)
    wait.until(EC.presence_of_element_located((By.CSS_SELECTOR, "main a[href='separation.html']")))
    check("fresh landing page is served", "demtaiwo1-eng.github.io" in driver.current_url and "separation.html" not in driver.current_url, driver.current_url)
    icon_link = driver.find_element(By.CSS_SELECTOR, 'link[rel="icon"]')
    check("STEM favicon is explicitly linked", icon_link.get_attribute("href").endswith("/favicon.svg"), icon_link.get_attribute("href"))
    start_action = driver.find_element(By.CSS_SELECTOR, "main a[href='separation.html']")
    check("production starts with instrumental upload", start_action.is_displayed() and "Upload instrumentals" in start_action.text, start_action.text)
    landing_text = driver.find_element(By.TAG_NAME, "main").text
    check("three production stages are shown in order", all(label in landing_text for label in ["Upload & separate instrumentals", "Upload all 3 vocals together", "Engineer, master & export"]), landing_text)
    driver.save_screenshot(str(OUT / "stem-landing-desktop.png"))

    driver.get(BASE + "engineering-room.html")
    wait.until(EC.presence_of_element_located((By.CSS_SELECTOR, "#engineering-room-mount .pro-studio")))
    host = driver.find_element(By.CSS_SELECTOR, "#engineering-room-mount .pro-studio")
    check("Engineering Room mounts", host.is_displayed())
    check("four-step production guide is present", len(driver.find_elements(By.CSS_SELECTOR, ".studio-workflow-step")) == 4)
    check("plain-language guide is present", driver.find_element(By.ID, "studio-guide").is_displayed())
    check("no blocking pre-start separation dialog", len(driver.find_elements(By.CSS_SELECTOR, ".studio-separation-card")) == 0)

    # Account controls must live in the hamburger-style Menu, not the page header.
    menu = wait.until(EC.presence_of_element_located((By.CSS_SELECTOR, ".studio-menu")))
    check("Menu is collapsed by default", menu.get_attribute("open") is None)
    account = wait.until(EC.presence_of_element_located((By.CSS_SELECTOR, ".studio-menu .studio-account-fold")))
    account_panel = driver.find_element(By.ID, "studio-account-panel")
    account_toggle = account.find_element(By.CSS_SELECTOR, ".studio-account-toggle")
    check("cloud account panel is collapsed until requested", not account_panel.is_displayed())
    check("cloud account is nested inside Menu", account.find_element(By.ID, "studio-login").get_attribute("type") == "button")
    check("username is not prefilled", driver.find_element(By.ID, "studio-login-user").get_attribute("value") == "")
    menu_summary = menu.find_element(By.TAG_NAME, "summary")
    driver.execute_script("arguments[0].scrollIntoView({block:'center'});", menu_summary)
    menu_summary.click()
    wait.until(lambda current: current.find_element(By.CSS_SELECTOR, ".studio-menu").get_attribute("open") is not None)
    wait.until(lambda current: account_toggle.is_displayed())
    driver.execute_script("arguments[0].scrollIntoView({block:'center'});", account_toggle)
    account_toggle.click()
    wait.until(lambda current: current.find_element(By.ID, "studio-account-panel").is_displayed())
    check("account panel opens from its Menu toggle", account_toggle.get_attribute("aria-expanded") == "true")
    wait.until(lambda current: current.find_element(By.CSS_SELECTOR, ".studio-menu #studio-login").is_displayed())
    check("sign-in is nested inside Menu", driver.find_element(By.CSS_SELECTOR, ".studio-menu #studio-login").is_displayed())
    check("username field is visible when account opens", driver.find_element(By.ID, "studio-login-user").is_displayed())
    check("password field is visible when account opens", driver.find_element(By.ID, "studio-login-pass").is_displayed())
    check("password is not prefilled", driver.find_element(By.ID, "studio-login-pass").get_attribute("value") == "")
    for selector in ["#studio-vocal-library", "#studio-master-session"]:
        picker = driver.find_element(By.CSS_SELECTOR, selector)
        options = picker.find_elements(By.TAG_NAME, "option")
        check("private library is gated before sign-in (" + selector + ")", len(options) == 1 and options[0].get_attribute("disabled") is not None)
    driver.save_screenshot(str(OUT / "stem-engineering-room-desktop.png"))

    # Refresh must create a clean studio shell; no private project is auto-restored.
    driver.refresh()
    wait.until(EC.presence_of_element_located((By.CSS_SELECTOR, "#engineering-room-mount .pro-studio")))
    check("Engineering Room survives refresh", bool(driver.find_elements(By.CSS_SELECTOR, "#engineering-room-mount .pro-studio")))

    driver.get(BASE + "separation.html")
    wait.until(EC.presence_of_element_located((By.ID, "upload-form")))
    check("audio upload form is available", driver.find_element(By.ID, "audio-file").get_attribute("type") == "file")
    check("three-vocal gate is present after separation", driver.find_element(By.ID, "festival-vocal-files").get_attribute("multiple") is not None)
    check("Engineering Room handoff requires three vocals", driver.find_element(By.ID, "send-to-engineering").get_attribute("disabled") is not None)
    check("separation navigation cannot bypass the vocal upload", driver.find_elements(By.CSS_SELECTOR, ".stem-flow-nav a[href='engineering-room.html?continue=1']") == [])
    check("Engineering Room handoff is gated by the vocal step", driver.find_element(By.CSS_SELECTOR, ".stem-flow-nav a.flow-step:last-of-type").get_attribute("href").endswith("#festival-vocal-upload"))
    check("upload form has a supported audio/ZIP accept filter", "application/zip" in driver.find_element(By.ID, "audio-file").get_attribute("accept"))
    check("private resume panel is hidden when signed out", not driver.find_element(By.ID, "resume-task").is_displayed())
    check("STEM sign-in is visible on the Prepare Audio page", driver.find_element(By.CSS_SELECTOR, ".separation-account").is_displayed())
    check("Prepare Audio username is not prefilled", driver.find_element(By.ID, "separation-username").get_attribute("value") == "")
    driver.execute_script("localStorage.setItem('stemActiveJob', '11111111-1111-4111-8111-111111111111')")
    driver.refresh()
    wait.until(EC.presence_of_element_located((By.ID, "upload-form")))
    check("signed-out refresh does not restore a private previous job", not driver.find_element(By.ID, "job").is_displayed())
    driver.execute_script("localStorage.removeItem('stemActiveJob')")
    # Exercise the actual four-file picker and role mapping, then the separation-ready gate.
    import tempfile
    fixture_dir = Path(tempfile.mkdtemp(prefix="stem-four-file-picker-"))
    fixture_paths = []
    for filename in ["Song.wav", "Lead.wav", "Backup1.wav", "Backup2.wav"]:
        path = fixture_dir / filename
        path.write_bytes(b"RIFF" + bytes(256))
        fixture_paths.append(path)
    form = driver.find_element(By.ID, "upload-form")
    vocal_panel = driver.find_element(By.ID, "festival-vocal-upload")
    upload_button = driver.find_element(By.ID, "submit-btn")
    check("vocal upload panel is positioned after the main song upload",
          driver.execute_script("return !!(arguments[0].compareDocumentPosition(arguments[1]) & Node.DOCUMENT_POSITION_FOLLOWING)", form, vocal_panel))
    actions = driver.find_element(By.CSS_SELECTOR, "#upload-form .stem-upload-actions")
    upload_action = driver.find_element(By.ID, "submit-btn")
    continue_action = driver.find_element(By.ID, "send-to-engineering")
    check("both workflow buttons share one action row below the four-file upload area",
          driver.execute_script("""
            const panel=document.getElementById('festival-vocal-upload');
            const row=document.querySelector('#upload-form .stem-upload-actions');
            return !!panel && !!row && panel.parentElement===row.parentElement &&
              !!(panel.compareDocumentPosition(row)&Node.DOCUMENT_POSITION_FOLLOWING) &&
              row.contains(document.getElementById('submit-btn')) &&
              row.contains(document.getElementById('send-to-engineering'));
          """), "Expected upload and Continue buttons together immediately after the combined upload area")
    check("upload button and Continue button are visible in the shared action row",
          upload_action.is_displayed() and continue_action.is_displayed() and actions.is_displayed())
    driver.find_element(By.ID, "stem-session-files").send_keys("\n".join(str(path) for path in fixture_paths))
    wait.until(lambda d: d.execute_script("return document.getElementById('stem-map-song').options.length === 5"))
    mapped = driver.execute_script("""
      return {
        sourceCount:document.getElementById('audio-file').files.length,
        sourceName:document.getElementById('audio-file').files[0]?.name,
        vocalCount:document.getElementById('festival-vocal-files').files.length,
        vocalNames:Array.from(document.getElementById('festival-vocal-files').files).map(f=>f.name),
        assignments:['stem-map-song','stem-map-lead','stem-map-backup-one','stem-map-backup-two'].map(id=>document.getElementById(id).value)
      };
    """)
    check("four selected files map to one song and three separate vocals",
          mapped["sourceCount"] == 1 and mapped["sourceName"] == "Song.wav" and mapped["vocalCount"] == 3 and mapped["vocalNames"] == ["Lead.wav","Backup1.wav","Backup2.wav"] and len(set(mapped["assignments"])) == 4,
          mapped)
    # Wait for the real production health request to resolve; do not mistake
    # an in-flight cold-start request for a definitive readiness failure.
    try:
        wait.until(lambda d: "Checking the secure processing service" not in d.find_element(By.ID, "server-status").text)
    except Exception:
        pass
    readiness = driver.execute_script("""
      return {
        disabled:document.getElementById('submit-btn').disabled,
        serviceStatus:document.getElementById('server-status').innerText,
        servicePill:document.getElementById('service-pill').innerText,
        sourceFiles:document.getElementById('audio-file').files.length,
        vocalFiles:document.getElementById('festival-vocal-files').files.length,
        pendingUpload:sessionStorage.getItem('stemPendingUpload'),
        selectedFiles:document.getElementById('stem-session-files').files.length
      };
    """)
    check("song upload control is ready after four-file assignment",
          upload_button.is_enabled() and driver.find_element(By.ID,"audio-file").get_attribute("type") == "file", readiness)
    continue_button = driver.find_element(By.ID, "send-to-engineering")
    check("Continue remains locked until instrumental separation is ready",
          not continue_button.is_enabled() and continue_button.get_attribute("disabled") is not None)
    driver.execute_script("""
      localStorage.setItem('stemPendingSeparationHandoff', JSON.stringify({
        type:'STEM_SEPARATION_RESULTS', jobId:'selenium-vocal-handoff-check', createdAt:Date.now(),
        files:[
          {stem:'vocals',track:'Original',streamUrl:'https://example.com/vocals.wav',fileName:'vocals.wav'},
          {stem:'drums',track:'Original',streamUrl:'https://example.com/drums.wav',fileName:'drums.wav'},
          {stem:'bass',track:'Original',streamUrl:'https://example.com/bass.wav',fileName:'bass.wav'},
          {stem:'guitar',track:'Original',streamUrl:'https://example.com/guitar.wav',fileName:'guitar.wav'},
          {stem:'piano',track:'Original',streamUrl:'https://example.com/piano.wav',fileName:'piano.wav'},
          {stem:'other',track:'Original',streamUrl:'https://example.com/other.wav',fileName:'other.wav'}
        ]
      }));
      document.getElementById('results-panel').hidden=false;
      document.dispatchEvent(new Event('stem:instrumentals-ready'));
    """)
    wait.until(lambda d: d.find_element(By.ID, "send-to-engineering").is_enabled())
    check("Continue unlocks after instrumental-ready event and all three vocals are assigned",
          continue_button.is_enabled(), driver.find_element(By.ID,"festival-vocal-status").text)
    continue_button.click()
    wait.until(lambda d: "engineering-room.html" in d.current_url)
    wait.until(lambda d: all(label in [row["name"] for row in d.execute_script("return window.STEMStudio.trackSummary()")] for label in ["Lead Vocal","Backup Vocal 1","Backup Vocal 2"]))
    inventory = driver.execute_script("return window.STEMStudio.trackSummary()")
    names = [row["name"] for row in inventory]
    check("all three vocal files transfer into Engineering Room", all(label in names for label in ["Lead Vocal","Backup Vocal 1","Backup Vocal 2"]), names)
    check("all six original separated stems remain in the same session", all(name in names for name in ["Original — vocals","Original — drums","Original — bass","Original — guitar","Original — piano","Original — other"]), names)
    check("six original stems plus three vocal files arrive as nine source tracks", len(inventory) == 9 and driver.execute_script("return window.STEMStudio.trackCount()") == 9, inventory)
    check("handoff opens directly at the mixing stage", driver.execute_script("return document.querySelector('[data-workflow-step=\\\"mix\\\"]').classList.contains('is-current')"), driver.find_element(By.ID,"studio-guide").text)
    driver.get(BASE + "separation.html")
    wait.until(EC.presence_of_element_located((By.ID, "upload-form")))
    driver.save_screenshot(str(OUT / "stem-separation-desktop.png"))

    # Exercise the real upload click against production without creating a job:
    # an intentionally invalid session must be rejected by the live API, and the
    # UI must leave its uploading state recoverably. No audio is sent to storage.
    driver.execute_script("""
      sessionStorage.setItem('stemSeparationToken', 'selenium-invalid-auth-token');
      sessionStorage.setItem('stemSeparationAccount', JSON.stringify({username:'selenium-invalid-user'}));
      localStorage.removeItem('stemActiveJob');
      sessionStorage.removeItem('stemPendingUpload');
    """)
    driver.refresh()
    wait.until(EC.presence_of_element_located((By.ID, "upload-form")))
    wait.until(lambda d: "Checking" not in d.find_element(By.ID, "server-status").text)
    driver.find_element(By.ID, "stem-session-files").send_keys("\n".join(str(path) for path in fixture_paths))
    wait.until(lambda d: d.find_element(By.ID, "submit-btn").is_enabled())
    upload_button = driver.find_element(By.ID, "submit-btn")
    check("production upload button is clickable after four-file assignment",
          upload_button.is_displayed() and upload_button.is_enabled(),
          driver.find_element(By.ID, "festival-vocal-status").text)
    upload_button.click()
    driver.save_screenshot(str(OUT / "stem-upload-click-start.png"))
    click_state = driver.execute_script("""
      return {
        disabled:document.getElementById('submit-btn').disabled,
        processing:document.getElementById('submit-btn').classList.contains('is-processing'),
        label:document.getElementById('submit-btn').innerText,
        stage:document.getElementById('upload-stage').innerText,
        progressVisible:!document.getElementById('upload-progress').hidden
      };
    """)
    # The test intentionally uses an invalid token. The secure API may reject it
    # before an upload begins, so accept the expected sign-in/authentication gate
    # and verify that the button recovers instead of remaining busy or disabled.
    wait.until(lambda d: d.find_element(By.ID, "job-state").text == "ERROR")
    click_state = driver.execute_script("""
      return {
        disabled:document.getElementById('submit-btn').disabled,
        processing:document.getElementById('submit-btn').classList.contains('is-processing'),
        label:document.getElementById('submit-btn').innerText,
        stage:document.getElementById('upload-stage').innerText,
        progressVisible:!document.getElementById('upload-progress').hidden
      };
    """)
    check("real upload click receives the expected invalid-session response and recovers",
          not click_state["processing"] and not click_state["disabled"] and
          any(word in click_state["stage"].lower() for word in ["unauthorized", "invalid", "token", "sign in", "authentication", "session"]),
          click_state)
    driver.save_screenshot(str(OUT / "stem-upload-click-result.png"))
    upload_result = driver.execute_script("""
      return {
        state:document.getElementById('job-state').innerText,
        stage:document.getElementById('upload-stage').innerText,
        disabled:document.getElementById('submit-btn').disabled,
        processing:document.getElementById('submit-btn').classList.contains('is-processing'),
        buttonLabel:document.getElementById('submit-btn').innerText
      };
    """)
    check("invalid production session is rejected without leaving a stuck busy button",
          upload_result["state"] == "ERROR" and not upload_result["processing"] and not upload_result["disabled"],
          upload_result)
    check("upload failure explains the server rejection and allows retry",
          any(word in upload_result["stage"].lower() for word in ["unauthorized", "invalid", "token", "sign in", "authentication", "session"]),
          upload_result)
    driver.execute_script("""
      sessionStorage.removeItem('stemSeparationToken');
      sessionStorage.removeItem('stemSeparationAccount');
      sessionStorage.removeItem('stemPendingUpload');
    """)

    # Mobile checks on both main application surfaces.
    for page, label in [("engineering-room.html", "Engineering Room"), ("separation.html", "Prepare Audio")]:
        driver.set_window_size(390, 844)
        driver.get(BASE + page)
        if page == "engineering-room.html":
            wait.until(EC.presence_of_element_located((By.CSS_SELECTOR, "#engineering-room-mount .pro-studio")))
        else:
            wait.until(EC.presence_of_element_located((By.ID, "upload-form")))
        time.sleep(0.5)
        nav_metrics = driver.execute_script("""
          const nav=document.querySelector('.stem-flow-nav');
          const links=[...(nav?.querySelectorAll('.flow-step')||[])].map(node=>{
            const r=node.getBoundingClientRect();
            return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height};
          });
          const navRect=nav?.getBoundingClientRect();
          return {visible:!!nav&&getComputedStyle(nav).display!=='none',width:navRect?.width||0,links};
        """)
        nav_readable = nav_metrics["visible"] and len(nav_metrics["links"]) == 3 and all(item["width"] >= 70 and item["height"] >= 30 for item in nav_metrics["links"]) and all(nav_metrics["links"][i]["right"] <= nav_metrics["links"][i+1]["left"] + 2 for i in range(2))
        check(label + " mobile workflow navigation remains readable", nav_readable, nav_metrics)
        body_width = driver.execute_script("return document.body.scrollWidth")
        viewport_width = driver.execute_script("return window.innerWidth")
        check(label + " mobile has no horizontal overflow", body_width <= viewport_width + 2, f"body={body_width}, viewport={viewport_width}")
        driver.save_screenshot(str(OUT / ("stem-" + ("studio" if page.startswith("engineering") else "prepare") + "-mobile.png")))

    for entry in driver.get_log("browser"):
        if entry.get("level") == "SEVERE":
            report["console_errors"].append(entry)
    favicon_errors = [entry for entry in report["console_errors"] if "favicon.ico" in entry.get("message", "")]
    check("no missing default favicon request", not favicon_errors, str(favicon_errors[:2]))
    report["result"] = "passed"
finally:
    (OUT / "selenium-ux-report.json").write_text(json.dumps(report, indent=2))
    driver.quit()
