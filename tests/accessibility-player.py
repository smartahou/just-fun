#!/usr/bin/env python3
"""Keyboard navigation in the immersive player and in-page PiP, synthetic media only."""
import pathlib
import subprocess
import tempfile

from playwright.sync_api import expect, sync_playwright
from isolated import BUILD, launch, stop


def check(page):
    errors = []
    page.on("pageerror", lambda err: errors.append(str(err)))
    page.wait_for_function("currentRenderedItems.length === 3 && !document.body.classList.contains('jfBooting')")
    page.evaluate("() => { document.querySelector('#search').focus(); openFeed(currentRenderedItems[1].key); }")
    page.wait_for_function("getCurrentFeedVideo()?.currentTime > 0")
    page.keyboard.press("Space")
    page.wait_for_function("getCurrentFeedVideo().paused")
    page.evaluate("getCurrentFeedVideo().currentTime=7")
    page.wait_for_function("!getCurrentFeedVideo().seeking")
    overlay = page.locator("#feedOverlay")
    play = overlay.get_by_role("button", name="播放", exact=True)
    seek = overlay.get_by_role("slider", name="视频播放进度")

    expect(overlay).to_have_role("dialog")
    expect(overlay).to_be_focused()
    page.keyboard.press("Tab")
    expect(page.locator("#feedClose")).to_be_focused()
    page.keyboard.press("Shift+Tab")
    assert overlay.evaluate("node => node.contains(document.activeElement)")
    expect(play).to_have_count(1)
    expect(seek).to_have_count(1)
    expect(seek).to_have_attribute("aria-valuetext", "0:07，共 0:24")
    play.press("Tab")
    expect(seek).to_be_focused()
    for key, seconds in [("ArrowRight", 12), ("ArrowLeft", 7), ("Home", 0), ("ArrowUp", 5)]:
        page.keyboard.press(key)
        page.wait_for_function("n => Math.abs(getCurrentFeedVideo().currentTime-n) < .1", arg=seconds)
        expect(seek).to_have_attribute("aria-valuetext", f"0:{seconds:02d}，共 0:24")
    volume = overlay.get_by_role("slider", name="视频音量")
    volume.press("End")
    volume.press("ArrowLeft")
    expect(volume).to_have_attribute("aria-valuetext", "95%")
    assert page.evaluate("Math.abs(getCurrentFeedVideo().currentTime-5) < .1")
    rate = overlay.locator(".feedItem:not([inert]) .jfTimelineRate")
    rate.press("Enter")
    page.keyboard.press("End")
    page.keyboard.press("Escape")
    expect(rate).to_be_focused()
    expect(rate).to_have_accessible_name("视频播放倍速，当前 2 倍")
    print("PASS one active timeline, spoken time/volume/rate, real keyboard seeking and nested Escape")

    page.keyboard.press("ArrowDown")
    page.wait_for_function("currentFeedKey === currentRenderedItems[2].key")
    expect(overlay.locator(".feedItem:not([inert]) .jfTimelinePlay")).to_be_focused()
    page.keyboard.press("l")
    expect(overlay.locator(".feedFilmTile.current")).to_be_focused()
    page.keyboard.press("ArrowUp")
    expect(overlay.locator(".feedFilmTile").nth(1)).to_be_focused()
    assert page.evaluate("currentFeedKey === currentRenderedItems[2].key")
    page.keyboard.press("Escape")
    expect(page.locator("#feedRailToggle")).to_be_focused()
    page.keyboard.press("r")
    rating = page.locator("#studioRatingDock .feedRating")
    expect(rating).to_be_focused()
    page.keyboard.press("ArrowUp")
    expect(rating).to_have_attribute("aria-valuenow", "0.5")
    assert page.evaluate("currentFeedKey === currentRenderedItems[2].key")
    page.keyboard.press("Escape")
    expect(page.locator("#feedRatingToggle")).to_be_focused()
    page.keyboard.press("t")
    expect(page.locator("#feedBookmark")).to_be_focused()
    page.keyboard.press("Escape")
    expect(page.locator("#feedToolsToggle")).to_be_focused()
    overlay.evaluate("node => node.classList.add('chromeIdle')")
    expect(page.locator("#feedToolsToggle")).to_have_css("opacity", "1")
    page.keyboard.press("Enter")
    page.locator("#feedFilter").press("Enter")
    expect(overlay.locator(".jfFilterPanel [aria-pressed=true]")).to_be_focused()
    page.keyboard.press("Escape")
    expect(page.locator("#feedToolsToggle")).to_be_focused()
    page.keyboard.press("Enter")
    page.locator("#feedMulti").press("Enter")
    mini = page.locator("#multiDock .miniPlayer")
    expect(mini.locator(".miniToolsToggle")).to_be_focused()
    page.keyboard.press("Enter")
    expect(mini.locator(".miniSetA")).to_be_focused()
    page.keyboard.press("Escape")
    expect(mini.locator(".miniToolsToggle")).to_be_focused()
    page.keyboard.press("Escape")
    expect(mini).to_have_count(0)
    expect(page.locator("#feedMulti")).to_be_focused()
    page.keyboard.press("Escape")
    expect(page.locator("#feedToolsToggle")).to_be_focused()
    seek.press("Escape")
    expect(overlay).to_be_hidden()
    expect(page.locator("#search")).to_be_focused()
    print("PASS next player follows focus, panel shortcuts and idle focus stay visible, Escape from slider")

    # In-page fallback, not an OS-level PiP implementation.
    page.evaluate("""() => {
        Object.defineProperty(window, 'documentPictureInPicture', {value: undefined, configurable: true});
        document.querySelector('#search').focus();
        openFeed(currentRenderedItems[0].key);
    }""")
    page.wait_for_function("getCurrentFeedVideo()?.readyState >= 2")
    page.locator("#feedToolsToggle").press("Enter")
    page.locator("#feedPip").press("Enter")
    pip = page.locator("#jfPipPlayer")
    expect(pip).to_be_focused()
    expect(pip.locator(".jfPipControls")).to_be_visible()
    expect(pip.get_by_role("button", name="播放方式 · 顺序")).to_be_visible()
    page.keyboard.press("ArrowRight")
    page.wait_for_function("jfPipSession.index===1 && jfPipSession.video.readyState>=2")
    assert pip.locator("video").get_attribute("aria-label") in pip.get_attribute("aria-label")
    pip.get_by_role("slider", name="播放倍速").press("Home")
    assert page.evaluate("jfPipSession.video.playbackRate === 0.0625 && jfPipSession.index === 1")
    page.keyboard.press("Escape")
    expect(pip).to_have_count(0)
    expect(page.locator("#search")).to_be_focused()
    assert not errors, errors
    print("PASS keyboard PiP activation, navigation, independent speed and Escape")


def main():
    with tempfile.TemporaryDirectory(prefix="jf-architecture-test-player-a11y-") as tmp:
        root = pathlib.Path(tmp)
        lib = root / "media"
        lib.mkdir()
        for i, color in enumerate(("navy", "green", "orange")):
            subprocess.run(["ffmpeg", "-nostdin", "-loglevel", "error", "-f", "lavfi", "-i",
                            f"color=c={color}:size=160x90:rate=5:duration=24", "-an", "-c:v", "libvpx",
                            "-deadline", "realtime", str(lib / f"video-{i}.webm")], check=True, timeout=20)
        proc, port, log = launch(BUILD, lib, root / "home")
        try:
            with sync_playwright() as pw:
                browser = pw.chromium.launch(executable_path="/usr/bin/chromium", headless=True,
                                             args=["--no-sandbox", "--autoplay-policy=no-user-gesture-required"])
                page = browser.new_page(viewport={"width": 1280, "height": 800})
                page.goto(f"http://127.0.0.1:{port}/", wait_until="domcontentloaded")
                check(page)
                browser.close()
        finally:
            stop(proc, log)


if __name__ == "__main__":
    main()
