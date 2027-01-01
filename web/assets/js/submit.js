/**
 * "Submit a streamer" modal and D1 submission endpoint integration.
 */
import { C } from "./config.js";
import { $, esc, toast } from "./utils.js";

let subPlatform = "twitch";

export function makeWalletRow(chain, addr) {
  const row = document.createElement("div");
  row.className = "submit-wallet-row";
  row.innerHTML =
    '<div class="submit-chain-seg" role="radiogroup" aria-label="Chain">' +
    ["solana", "base", "bnb"]
      .map(
        (c) =>
          '<button type="button" class="seg-btn' +
          (c === chain ? " is-active" : "") +
          '" data-wchain="' +
          c +
          '" aria-pressed="' +
          (c === chain) +
          '">' +
          (c === "solana" ? "SOL" : c === "base" ? "BASE" : "BNB") +
          "</button>"
      )
      .join("") +
    "</div>" +
    '<input class="submit-input" type="text" data-waddr placeholder="Wallet address" value="' +
    esc(addr || "") +
    '" maxlength="80">' +
    '<button type="button" class="icon-btn" data-wdel aria-label="Remove wallet" title="Remove"><svg viewBox="0 0 16 16"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg></button>';
  row.addEventListener("click", (e) => {
    const cb = e.target.closest("[data-wchain]");
    if (cb) {
      row.querySelectorAll("[data-wchain]").forEach((x) => {
        x.classList.toggle("is-active", x === cb);
        x.setAttribute("aria-pressed", x === cb);
      });
      return;
    }
    if (e.target.closest("[data-wdel]")) {
      const list = $("subWallets");
      if (list.children.length > 1) row.remove();
      else row.querySelector("[data-waddr]").value = "";
    }
  });
  return row;
}
export function openSubmitModal() {
  const m = $("submitModal");
  if (!m) return;
  const status = $("subStatus");
  if (status) {
    status.hidden = true;
    status.className = "submit-status";
    status.textContent = "";
  }
  const wBox = $("subWallets");
  if (wBox && !wBox.children.length) wBox.appendChild(makeWalletRow("solana", ""));
  m.hidden = false;
  setTimeout(() => {
    $("subName")?.focus();
  }, 30);
}
if ($("openSubmitBtn")) $("openSubmitBtn").onclick = openSubmitModal;

/** Bind event handlers for the streamer submission modal. */
export function initSubmitModal() {
  if ($("subCancelBtn"))
    $("subCancelBtn").onclick = () => {
      $("submitModal").hidden = true;
    };
  if ($("subPlatformSeg")) {
    $("subPlatformSeg").addEventListener("click", (e) => {
      const b = e.target.closest("[data-plat]");
      if (!b) return;
      subPlatform = b.dataset.plat;
      $("subPlatformSeg")
        .querySelectorAll("[data-plat]")
        .forEach((x) => {
          x.classList.toggle("is-active", x === b);
          x.setAttribute("aria-pressed", x === b);
        });
      const ch = $("subChannel");
      if (ch) {
        const ph = {
          twitch: "https://twitch.tv/username",
          kick: "https://kick.com/username",
          spark: "https://tryspark.live/...",
          youtube: "https://youtube.com/@handle",
        };
        ch.placeholder = ph[subPlatform] || "https://...";
      }
    });
  }
  if ($("subAddWallet")) {
    $("subAddWallet").onclick = () => {
      const wBox = $("subWallets");
      if (wBox && wBox.children.length < 6) wBox.appendChild(makeWalletRow("solana", ""));
    };
  }
  if ($("submitStreamerForm")) {
    $("submitStreamerForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const status = $("subStatus");
      const btn = $("subSubmitBtn");
      const setSt = (msg, ok) => {
        status.hidden = false;
        status.className = "submit-status " + (ok ? "is-ok" : "is-err");
        status.textContent = msg;
      };
      const wallets = [...$("subWallets").querySelectorAll(".submit-wallet-row")]
        .map((row) => {
          const active = row.querySelector("[data-wchain].is-active");
          const addr = (row.querySelector("[data-waddr]")?.value || "").trim();
          return { chain: active ? active.dataset.wchain : "solana", address: addr };
        })
        .filter((w) => w.address);
      const payload = {
        name: ($("subName")?.value || "").trim(),
        platform: subPlatform,
        channel_url: ($("subChannel")?.value || "").trim(),
        x_handle: ($("subX")?.value || "").trim(),
        wallets,
        evidence_url: ($("subEvidence")?.value || "").trim(),
        website: ($("submitStreamerForm").querySelector('input[name="website"]')?.value || "").trim(),
      };
      if (payload.name.length < 2) {
        setSt("Please enter the streamer display name.", false);
        return;
      }
      if (!/^https?:\/\//i.test(payload.channel_url)) {
        setSt("Please enter a valid channel URL starting with https://.", false);
        return;
      }
      if (!payload.wallets.length) {
        setSt("Please add at least one public wallet address.", false);
        return;
      }
      btn.disabled = true;
      btn.textContent = "Submitting…";
      try {
        const r = await fetch((C.d1Api || "") + "/submissions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || !j.ok) throw new Error(j.error || "Could not submit right now.");
        setSt("Submission received. Our team will verify the wallet and add the streamer to the registry.", true);
        $("submitStreamerForm").reset();
        $("subWallets").innerHTML = "";
        $("subWallets").appendChild(makeWalletRow("solana", ""));
        toast("Streamer submitted for review", "success");
      } catch (err) {
        setSt(err.message || "Could not submit right now.", false);
      } finally {
        btn.disabled = false;
        btn.textContent = "Submit for review";
      }
    });
  }
}
