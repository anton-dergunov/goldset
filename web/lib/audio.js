// goldset audio widget: one large play button for an item's recording, which plays it again on every
// tap, shows whether it is playing, and can start by itself when an item opens.
//
//   import { audioPlayer } from "/lib/audio.js";
//   const player = audioPlayer({ label: "Play" });
//   page.append(player.node);
//   t.onItem((id, item) => player.set(t.url(item.audio), { autoplay: true }));
//   t.navKeys({ " ": player.play });
//
// One <audio> element serves every item, so once the first tap has started it, iPad and iPhone let
// later items start without a tap. Use .m4a (AAC) or .wav: Safari does not play every Ogg file.
// goldset serves data files with Range, which Safari asks for before it plays.

import { el } from "./goldset.js";

const CSS = `
.gs-play { min-width: 150px; font-size: 20px; gap: 10px; }
.gs-play .gs-play-icon { display: inline-block; width: 1.2em; text-align: center; }
.gs-play kbd { color: inherit; border-color: currentColor; opacity: .8; }
.gs-play.playing { background: var(--accent-soft); border-color: var(--accent); color: var(--fg); }
.gs-play-row { display: flex; align-items: center; gap: 12px; }
.gs-play-count { font-size: 14px; }
`;
if (!document.getElementById("gs-audio-css")) {
  document.head.append(el("style", { id: "gs-audio-css" }, CSS));
}

/** A play button for one recording at a time. `set(src, {autoplay})` changes the recording;
 *  `play()` plays it from the start (again, if it is playing); `plays()` says how many times the
 *  current one was started, for a page that records it in its label. */
export function audioPlayer({ label = "Play", key = " " } = {}) {
  const audio = el("audio", { preload: "auto" });
  const icon = el("span", { class: "gs-play-icon" }, "▶");
  const button = el("button", { class: "gs-play primary", type: "button" }, icon, label, el("kbd", {}, key === " " ? "Space" : key));
  const count = el("span", { class: "gs-play-count muted" });
  let started = 0;

  const paint = () => {
    const playing = !audio.paused && !audio.ended;
    button.classList.toggle("playing", playing);
    icon.textContent = playing ? "◼" : "▶";
    count.textContent = started ? `played ${started}×` : "";
  };
  for (const name of ["play", "pause", "ended", "emptied"]) audio.addEventListener(name, paint);
  audio.addEventListener("error", () => { count.textContent = "could not play this recording"; });

  const play = () => {
    if (!audio.src) return;
    audio.currentTime = 0;
    started += 1;
    audio.play().catch(() => { started -= 1; paint(); });   // a blocked autoplay waits for a tap
    paint();
  };
  button.onclick = play;

  const set = (src, { autoplay = false } = {}) => {
    audio.pause();
    started = 0;
    if (src) audio.src = src; else audio.removeAttribute("src");
    paint();
    if (src && autoplay) play();
  };

  return { node: el("div", { class: "gs-play-row" }, button, count, audio), set, play, plays: () => started, audio };
}
