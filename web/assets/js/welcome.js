import { state, store } from "./state.js";

export function initialWelcomeSelection() {
  return new URLSearchParams(location.search).get("s") || store.get("copylive.lastStreamer", null);
}

export function leaveWelcome() {
  document.body.classList.remove("welcome-mode", "welcome-trade");
}

export function initWelcome(selectStreamer) {
  const welcome = document.getElementById("welcomeStage");
  const stories = document.getElementById("mobileStories");
  const stage = document.querySelector(".stage");
  const mobile = window.matchMedia("(max-width: 768px)");
  const place = () => {
    if (mobile.matches) stories.before(welcome);
    else stage.append(welcome);
  };
  place();
  mobile.addEventListener("change", place);
  welcome.addEventListener("click", (e) => {
    if (!e.target.closest("[data-watch-top]")) return;
    const live = state.streamers
      .filter((s) => s.live)
      .sort((a, b) => (Number(b.viewers) || 0) - (Number(a.viewers) || 0));
    const pick = live[0] || state.streamers[0];
    if (pick) selectStreamer(pick.id);
  });
}
