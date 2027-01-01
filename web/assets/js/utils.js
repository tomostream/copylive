/**
 * DOM helpers, HTML escaping, chain badges, avatars, and toast notifications.
 */
import { C } from "./config.js";

/** Shorthand for document.getElementById. */
export const $ = (id) => document.getElementById(id);

/** Escape untrusted text for safe HTML interpolation. */
export const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]
  );

/** Truncate a wallet or token address to its prefix and suffix. */
export const short = (a, n = 4) => (a && a.length > n * 2 + 2 ? a.slice(0, n) + "..." + a.slice(-n) : a || "");

/** Resolve human-readable label for a chain key. */
export const chainLabel = (c) => (C.chains[c] ? C.chains[c].label : c);

/** Sleep helper for async polling loops. */
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const TOAST_ICONS = {
  success:
    '<svg viewBox="0 0 16 16"><path d="M3.5 8.5l3 3 6-6.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  error:
    '<svg viewBox="0 0 16 16"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  pending: '<span class="toast-spin"></span>',
  info: '<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M8 7.2v4M8 4.8v.6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
};

/** Display a dismissible toast notification. */
export function toast(msg, type, opts) {
  type = type || "info";
  let stack = $("toastStack");
  if (!stack) {
    stack = document.createElement("div");
    stack.id = "toastStack";
    stack.className = "toast-stack";
    stack.setAttribute("aria-live", "polite");
    document.body.appendChild(stack);
  }
  const t = document.createElement("div");
  t.className = "toast toast-" + type;
  t.innerHTML =
    '<span class="toast-ic">' +
    (TOAST_ICONS[type] || TOAST_ICONS.info) +
    '</span><span class="toast-msg"></span>' +
    (opts && opts.link
      ? '<a class="toast-link" target="_blank" rel="noopener" href="' + esc(opts.link) + '">View tx</a>'
      : "") +
    '<button class="toast-x" aria-label="Dismiss"><svg viewBox="0 0 16 16"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg></button>';
  t.querySelector(".toast-msg").textContent = msg;
  t.querySelector(".toast-x").onclick = () => t.remove();
  stack.appendChild(t);
  while (stack.children.length > 3) stack.firstElementChild.remove();
  const close = () => {
    t.classList.add("is-out");
    setTimeout(() => t.remove(), 180);
  };
  if (!(opts && opts.sticky)) setTimeout(close, (opts && opts.ms) || 2800);
  return {
    el: t,
    close,
    update(m, ty, o) {
      t.querySelector(".toast-msg").textContent = m;
      t.className = "toast toast-" + (ty || "info");
      t.querySelector(".toast-ic").innerHTML = TOAST_ICONS[ty] || TOAST_ICONS.info;
      if (o && o.link && !t.querySelector(".toast-link")) {
        const a = document.createElement("a");
        a.className = "toast-link";
        a.target = "_blank";
        a.rel = "noopener";
        a.href = o.link;
        a.textContent = "View tx";
        t.insertBefore(a, t.querySelector(".toast-x"));
      }
      if (!(o && o.sticky)) setTimeout(close, 3200);
    },
  };
}

/** Extract two-letter uppercase initials for fallback avatars. */
export function initials(name) {
  return esc(
    (name || "?")
      .replace(/[^A-Za-z0-9]/g, "")
      .slice(0, 2)
      .toUpperCase()
  );
}
export function avatarHtml(s) {
  return s.avatar
    ? '<img src="' + esc(s.avatar) + '" alt="" loading="lazy" referrerpolicy="no-referrer">'
    : initials(s.name);
}
export function displayChains(s) {
  const out = s.chains.filter((c) => c !== "ethereum");
  if (s.wallets.evm.length && s.chains.includes("ethereum")) {
    if (!out.includes("base")) out.push("base");
    if (!out.includes("bnb")) out.push("bnb");
  }
  return out;
}
export function chainBadges(chains) {
  return chains
    .filter((c) => C.chains[c])
    .map((c) => '<span class="cbadge"><i class="cdot c-' + c + '"></i>' + C.chains[c].short + "</span>")
    .join("");
}
export function platformName(p) {
  return p === "spark" ? "Spark" : p === "kick" ? "Kick" : p === "youtube" ? "YouTube" : "Twitch";
}
