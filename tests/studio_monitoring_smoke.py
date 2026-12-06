#!/usr/bin/env python3
"""Local Chromium smoke test for ZIP import and the vocal recording monitor."""
import math
import os
import struct
import tempfile
import time
import wave
import zipfile
from pathlib import Path

from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.chrome.options import Options
from selenium.webdriver.support.ui import Select, WebDriverWait

BASE = os.environ.get("STEM_BASE_URL", "http://127.0.0.1:8765/").rstrip("/") + "/"


def write_wav(path, frequency, seconds=2, sample_rate=44100):
    frames = int(seconds * sample_rate)
    with wave.open(str(path), "wb") as out:
        out.setnchannels(2)
        out.setsampwidth(2)
        out.setframerate(sample_rate)
        for frame in range(frames):
            value = int(5000 * math.sin(2 * math.pi * frequency * frame / sample_rate))
            out.writeframesraw(struct.pack("<hh", value, value))


def main():
    with tempfile.TemporaryDirectory(prefix="stem-monitor-smoke-") as folder:
        root = Path(folder)
        write_wav(root / "Drums.wav", 110)
        write_wav(root / "Backing_Harmony.wav", 440)
        package = root / "test-stems.zip"
        with zipfile.ZipFile(package, "w", zipfile.ZIP_DEFLATED) as archive:
            archive.write(root / "Drums.wav", "Drums.wav")
            archive.write(root / "Backing_Harmony.wav", "Backing_Harmony.wav")

        options = Options()
        options.add_argument("--headless=new")
        options.add_argument("--no-sandbox")
        options.add_argument("--disable-dev-shm-usage")
        options.add_argument("--window-size=1440,1100")
        options.add_argument("--autoplay-policy=no-user-gesture-required")
        driver = webdriver.Chrome(options=options)
        try:
            wait = WebDriverWait(driver, 90)
            driver.get(BASE + "engineering-room.html")
            wait.until(lambda current: current.find_element(By.ID, "studio-zip"))
            wait.until(lambda current: current.execute_script("return !!window.JSZip && !!window.STEMStudio"))
            driver.execute_script("""
                const C = window.AudioContext || window.webkitAudioContext;
                Object.defineProperty(C.prototype, 'setSinkId', {
                    configurable: true,
                    value: async function(deviceId) { window.__stemSinkId = deviceId; }
                });
                Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
                    configurable: true,
                    value: async () => new MediaStream()
                });
                Object.defineProperty(navigator.mediaDevices, 'enumerateDevices', {
                    configurable: true,
                    value: async () => [
                        {kind:'audioinput', deviceId:'mic-test', label:'Test microphone', groupId:'stem-test'},
                        {kind:'audiooutput', deviceId:'headphones-test', label:'Test headphones', groupId:'stem-test'}
                    ]
                });
            """)
            profile_values = [option.get_attribute("value") for option in driver.find_elements(By.CSS_SELECTOR, "#studio-engineer-production-type option")]
            assert {"music", "advertisement", "jingle", "voiceover", "podcast"}.issubset(set(profile_values)), profile_values
            driver.find_element(By.CSS_SELECTOR, '.studio-workflow-step[data-workflow-step="vocals"]').click()
            wait.until(lambda current: current.find_element(By.ID, "studio-record-output-device").is_displayed())
            assert driver.find_element(By.ID, "studio-record-sync").is_selected()
            assert driver.execute_script("return typeof window.STEMStudio.setAudioOutputDevice === 'function'")
            driver.find_element(By.ID, "studio-mic-refresh").click()
            wait.until(lambda current: any(option.get_attribute("value") == "headphones-test" for option in current.find_elements(By.CSS_SELECTOR, "#studio-record-output-device option")))
            Select(driver.find_element(By.ID, "studio-record-output-device")).select_by_value("headphones-test")
            wait.until(lambda current: current.execute_script("return window.__stemSinkId === 'headphones-test'"))
            print("PASS Selected headphone output is routed through AudioContext.setSinkId().")
            upload = driver.find_element(By.ID, "studio-zip")
            upload.send_keys(str(package))
            wait.until(lambda current: current.execute_script("return window.STEMStudio.trackCount() === 2"))
            assert driver.execute_script("return window.STEMStudio.trackCount() === 2")
            assert len(driver.find_elements(By.CSS_SELECTOR, ".studio-track")) >= 2
            assert "Imported 2 audio tracks" in driver.find_element(By.ID, "studio-status").text
            print("PASS ZIP extraction imports two aligned tracks into the Engineering Room.")
            print("PASS Headphone output selection and timeline-synchronised vocal recording controls are present.")
        finally:
            driver.quit()


if __name__ == "__main__":
    main()
