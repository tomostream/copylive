export function initHomeBackground() {
  const welcome = document.getElementById("welcomeStage");
  if (!welcome) return;
  const bg = document.createElement("div");
  bg.className = "home-background";
  bg.setAttribute("aria-hidden", "true");
  const video = document.createElement("video");
  video.className = "home-background-video";
  video.muted = true;
  video.defaultMuted = true;
  video.loop = true;
  video.playsInline = true;
  video.preload = "none";
  video.poster = "assets/media/home-live.jpg?v=50";
  video.setAttribute("muted", "");
  video.setAttribute("playsinline", "");
  video.setAttribute("disablepictureinpicture", "");
  video.tabIndex = -1;
  const shade = document.createElement("div");
  shade.className = "home-background-shade";
  bg.append(video, shade);
  welcome.prepend(bg);

  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  const connection = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  let visible = false;
  let loaded = false;
  let pageReady = document.readyState === "complete";

  function sync() {
    const slow = connection && (connection.saveData || ["slow-2g", "2g", "3g"].includes(connection.effectiveType));
    const allowed = !reduced.matches && !slow;
    const play =
      pageReady && visible && allowed && !document.hidden && document.body.classList.contains("welcome-mode");
    if (!play) {
      video.pause();
      if (!allowed) video.classList.remove("is-playing");
      return;
    }
    if (!loaded) {
      loaded = true;
      const useWebm =
        !video.canPlayType('video/mp4; codecs="avc1.42E01E"') && video.canPlayType('video/webm; codecs="vp9"');
      video.src = "assets/media/home-live." + (useWebm ? "webm" : "mp4") + "?v=50";
      video.preload = "auto";
    }
    const p = video.play();
    if (p && p.catch) p.catch(() => {});
  }

  video.addEventListener("playing", () => video.classList.add("is-playing"));
  video.addEventListener("error", () => video.classList.remove("is-playing"));
  if ("IntersectionObserver" in window) {
    new IntersectionObserver((entries) => {
      visible = entries[0].isIntersecting;
      sync();
    }).observe(welcome);
  } else visible = true;

  const ready = () => {
    pageReady = true;
    sync();
  };
  if (!pageReady) window.addEventListener("load", ready, { once: true });
  document.addEventListener("visibilitychange", sync);
  reduced.addEventListener("change", sync);
  connection?.addEventListener?.("change", sync);
  new MutationObserver(sync).observe(document.body, { attributes: true, attributeFilter: ["class"] });
}
