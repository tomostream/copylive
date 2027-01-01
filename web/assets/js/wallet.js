/**
 * Solana (Wallet Standard + injected) and EVM (EIP-6963 + injected) wallet connection.
 */
import { state, store } from "./state.js";
import { $, esc, short, toast, chainLabel } from "./utils.js";

export const EVM_CHAINS = {
  base: {
    chainId: "0x2105",
    chainName: "Base",
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: ["https://mainnet.base.org"],
    blockExplorerUrls: ["https://basescan.org"],
  },
  bnb: {
    chainId: "0x38",
    chainName: "BNB Smart Chain",
    nativeCurrency: { name: "BNB", symbol: "BNB", decimals: 18 },
    rpcUrls: ["https://bsc-dataseed.bnbchain.org"],
    blockExplorerUrls: ["https://bscscan.com"],
  },
};

/** Ensure the connected EVM wallet is switched to the requested chain. */
export async function ensureEvmChain(chain) {
  const w = state.wallets.evm;
  if (!w || !w.provider) return false;
  const want = EVM_CHAINS[chain];
  try {
    const cur = await w.provider.request({ method: "eth_chainId" });
    if (cur && cur.toLowerCase() === want.chainId) return true;
    await w.provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: want.chainId }] });
    toast("Switched wallet to " + chainLabel(chain), "success");
    return true;
  } catch (e) {
    if (e && (e.code === 4902 || (e.data && e.data.originalError && e.data.originalError.code === 4902))) {
      try {
        await w.provider.request({ method: "wallet_addEthereumChain", params: [want] });
        return true;
      } catch (e2) {}
    }
    toast("Could not switch wallet to " + chainLabel(chain), "error");
    return false;
  }
}

const eip6963 = [];
window.addEventListener("eip6963:announceProvider", (e) => {
  if (e.detail && !eip6963.some((d) => d.info.uuid === e.detail.info.uuid)) eip6963.push(e.detail);
});
try {
  window.dispatchEvent(new Event("eip6963:requestProvider"));
} catch (e) {}

const WALLET_DEFS = [
  { id: "phantom", name: "Phantom", kind: "solana", url: "https://phantom.com/download" },
  { id: "solflare", name: "Solflare", kind: "solana", url: "https://solflare.com/download" },
  { id: "backpack", name: "Backpack", kind: "solana", url: "https://backpack.app/download" },
  { id: "metamask", name: "MetaMask", kind: "evm", url: "https://metamask.io/download/" },
  { id: "coinbase", name: "Coinbase Wallet", kind: "evm", url: "https://www.coinbase.com/wallet/downloads" },
  { id: "rabby", name: "Rabby", kind: "evm", url: "https://rabby.io/" },
];
export function evmProviders() {
  const out = [];
  for (const d of eip6963)
    out.push({ name: d.info.name, rdns: d.info.rdns || "", icon: d.info.icon, provider: d.provider });
  const eth = window.ethereum;
  const list = eth && Array.isArray(eth.providers) ? eth.providers : eth ? [eth] : [];
  for (const p of list) {
    if (out.some((o) => o.provider === p)) continue;
    const name = p.isRabby
      ? "Rabby"
      : p.isCoinbaseWallet
        ? "Coinbase Wallet"
        : p.isMetaMask
          ? "MetaMask"
          : "Browser wallet";
    out.push({ name, rdns: "", provider: p });
  }
  return out;
}
export function walletProvider(id) {
  if (id === "phantom") return window.phantom?.solana || (window.solana?.isPhantom ? window.solana : null);
  if (id === "solflare") return window.solflare?.isSolflare ? window.solflare : null;
  if (id === "backpack") return window.backpack?.isBackpack ? window.backpack : window.backpack?.solana || null;
  const evm = evmProviders();
  if (id === "metamask")
    return (evm.find((o) => /metamask/i.test(o.rdns + o.name) && !/rabby/i.test(o.name)) || {}).provider || null;
  if (id === "coinbase")
    return (evm.find((o) => /coinbase/i.test(o.rdns + o.name) || o.provider.isCoinbaseWallet) || {}).provider || null;
  if (id === "rabby")
    return (evm.find((o) => /rabby/i.test(o.rdns + o.name) || o.provider.isRabby) || {}).provider || null;
  return null;
}
const WALLET_LOGOS = {
  phantom: "assets/wallets/phantom.svg?v=16",
  solflare: "assets/wallets/solflare.svg?v=16",
  backpack: "assets/wallets/backpack.png?v=16",
  metamask: "assets/wallets/metamask.svg?v=16",
  coinbase: "assets/wallets/coinbase.svg?v=16",
  rabby: "assets/wallets/rabby.png?v=16",
};
const standardWallets = [];
export function refreshWalletIcons() {
  if ($("walletModal") && !$("walletModal").hidden) openWalletModal();
  if (state.wallets.solana || state.wallets.evm) {
    renderWallet();
    document.dispatchEvent(new CustomEvent("copylive:wallet-icons"));
  }
}
export function registerStandardWallet(...ws) {
  for (const w of ws) if (w && !standardWallets.includes(w)) standardWallets.push(w);
  queueMicrotask(refreshWalletIcons);
  return () => {
    for (const w of ws) {
      const i = standardWallets.indexOf(w);
      if (i >= 0) standardWallets.splice(i, 1);
    }
    queueMicrotask(refreshWalletIcons);
  };
}
window.addEventListener("wallet-standard:register-wallet", (e) => {
  try {
    if (typeof e.detail === "function") e.detail({ register: registerStandardWallet });
  } catch (_) {}
});
try {
  window.dispatchEvent(
    new CustomEvent("wallet-standard:app-ready", { detail: Object.freeze({ register: registerStandardWallet }) })
  );
} catch (_) {}
window.addEventListener("eip6963:announceProvider", () => queueMicrotask(refreshWalletIcons));

export function walletIcon(id, icon, provider) {
  let reported = "";
  if (provider || (WALLET_LOGOS[id] && walletProvider(id))) {
    const p = provider || walletProvider(id);
    const evm = eip6963.find((d) => d.provider === p);
    if (evm && evm.info && evm.info.icon) reported = evm.info.icon;
    if (!reported) {
      const def = WALLET_DEFS.find((d) => d.id === id);
      const standard = standardWallets.find((w) => {
        const n = String(w.name || "").toLowerCase();
        return n === id || (def && n === def.name.toLowerCase()) || (id === "solflare" && n === "solflare");
      });
      if (standard && standard.icon) reported = standard.icon;
    }
    if (!reported && p && typeof p.icon === "string") reported = p.icon;
  }
  if (!reported && icon) reported = icon;
  const safe =
    typeof reported === "string" && /^(data:image\/(?:png|svg\+xml|webp|jpeg|gif);|https:\/\/)/i.test(reported)
      ? reported
      : "";
  const fallback = WALLET_LOGOS[id] || "";
  const src = safe || fallback;
  if (src)
    return (
      '<img class="w-ic w-logo w-ic-' +
      esc(id) +
      '" src="' +
      esc(src) +
      '" data-wallet-fallback="' +
      esc(fallback) +
      '" alt="" width="28" height="28">'
    );
  return '<span class="w-ic w-ic-browser" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="M16 10h5v5h-5z"/></svg></span>';
}
document.addEventListener(
  "error",
  (e) => {
    const img = e.target;
    if (!(img instanceof HTMLImageElement) || !img.classList.contains("w-logo")) return;
    const fallback = img.dataset.walletFallback;
    if (fallback && img.getAttribute("src") !== fallback) img.src = fallback;
  },
  true
);

export async function connectWallet(id, name, provider, kind) {
  const pending = toast("Confirm in " + name, "pending", { sticky: true });
  try {
    let addr;
    if (kind === "solana") {
      const r = await provider.connect();
      addr = (r?.publicKey || provider.publicKey).toString();
    } else {
      const acc = await provider.request({ method: "eth_requestAccounts" });
      addr = acc[0];
    }
    state.wallets[kind] = { kind, id, name, address: addr, provider };
    state.wallet = state.wallets[kind];
    store.set("copylive.wallets", {
      solana: state.wallets.solana ? { id, name } : savedWallets().solana,
      evm: state.wallets.evm ? { id, name } : savedWallets().evm,
      [kind]: { id, name },
    });
    $("walletModal").hidden = true;
    renderWallet();
    pending.update(name + " connected", "success");
    document.dispatchEvent(new CustomEvent("copylive:wallet"));
  } catch (e) {
    pending.update("Connection to " + name + " cancelled", "error");
  }
}
export function savedWallets() {
  return store.get("copylive.wallets", {}) || {};
}
export function openWalletModal(prefer) {
  const box = $("walletOptions");
  const rows = [];
  const groups = [
    ["solana", "Solana"],
    ["evm", "Base and BNB Chain"],
  ];
  if (prefer === "evm") groups.reverse();
  for (const [kind, label] of groups) {
    rows.push(
      '<div class="w-group">' +
        (kind === "solana"
          ? '<i class="cdot c-solana"></i>'
          : '<i class="cdot c-base"></i><i class="cdot c-bnb"></i>') +
        "<span>" +
        label +
        "</span></div>"
    );
    for (const d of WALLET_DEFS.filter((x) => x.kind === kind)) {
      const p = walletProvider(d.id);
      const cur = state.wallets[kind];
      const connected = cur && cur.id === d.id;
      rows.push(
        p
          ? '<button class="w-opt" data-id="' +
              d.id +
              '">' +
              walletIcon(d.id) +
              "<span>" +
              d.name +
              "</span><small>" +
              (connected ? "Connected" : "Detected") +
              "</small></button>"
          : '<a class="w-opt is-missing" href="' +
              d.url +
              '" target="_blank" rel="noopener">' +
              walletIcon(d.id) +
              "<span>" +
              d.name +
              "</span><small>Install</small></a>"
      );
    }
    if (kind === "evm") {
      const known = /metamask|coinbase|rabby/i;
      evmProviders()
        .filter((o) => !known.test(o.rdns + " " + o.name))
        .forEach((o, i) => {
          rows.push(
            '<button class="w-opt" data-other="' +
              i +
              '">' +
              walletIcon("browser", o.icon) +
              "<span>" +
              esc(o.name) +
              "</span><small>Detected</small></button>"
          );
        });
    }
  }
  box.innerHTML = rows.join("");
  box.querySelectorAll(".w-opt[data-id]").forEach(
    (b) =>
      (b.onclick = () => {
        const d = WALLET_DEFS.find((x) => x.id === b.dataset.id);
        connectWallet(d.id, d.name, walletProvider(d.id), d.kind);
      })
  );
  const others = evmProviders().filter((o) => !/metamask|coinbase|rabby/i.test(o.rdns + " " + o.name));
  box.querySelectorAll(".w-opt[data-other]").forEach(
    (b) =>
      (b.onclick = () => {
        const o = others[+b.dataset.other];
        connectWallet("injected", o.name, o.provider, "evm");
      })
  );
  $("walletModal").hidden = false;
}
export function disconnectWallet(kind) {
  const w = state.wallets[kind];
  if (!w) return;
  try {
    if (kind === "solana") w.provider?.disconnect?.();
  } catch (e) {}
  state.wallets[kind] = null;
  state.wallet = state.wallets.solana || state.wallets.evm;
  const sv = savedWallets();
  delete sv[kind];
  store.set("copylive.wallets", sv);
  renderWallet();
  toast(w.name + " disconnected", "info");
  document.dispatchEvent(new CustomEvent("copylive:wallet"));
}
export function renderWallet() {
  const sol = state.wallets.solana,
    evm = state.wallets.evm;
  const any = sol || evm;
  $("connectBtn").hidden = !!any;
  $("walletChip").hidden = !any;
  if (!any) return;
  const chip = $("walletChip");
  let html = "";
  if (sol)
    html +=
      '<span class="chip-part">' +
      walletIcon(sol.id, null, sol.provider || null) +
      '<span class="chip-addr">' +
      esc(short(sol.address)) +
      "</span></span>";
  if (evm)
    html +=
      '<span class="chip-part">' +
      walletIcon(evm.id, null, evm.provider || null) +
      '<span class="chip-addr">' +
      esc(short(evm.address)) +
      "</span></span>";
  chip.innerHTML = html;
  chip.title = "Open profile";
}

/** Navigate to the viewer profile view. */
export function openProfile() {
  location.hash = "#/profile";
}

/** Auto-reconnect previously connected wallets on page load if already authorized. */
export function initWalletDiscovery() {
  // silent reconnect for previously connected wallets
  setTimeout(async () => {
    const sv = savedWallets();
    for (const kind of ["solana", "evm"]) {
      if (!sv[kind] || state.wallets[kind]) continue;
      const id = sv[kind].id;
      let p = id === "injected" ? (evmProviders()[0] || {}).provider : walletProvider(id);
      if (!p) continue;
      try {
        let addr;
        if (kind === "solana") {
          const r = await p.connect({ onlyIfTrusted: true });
          addr = (r?.publicKey || p.publicKey)?.toString();
        } else {
          const acc = await p.request({ method: "eth_accounts" });
          addr = acc && acc[0];
        }
        if (addr) {
          state.wallets[kind] = { kind, id, name: sv[kind].name, address: addr, provider: p };
          state.wallet = state.wallets.solana || state.wallets.evm;
          renderWallet();
          document.dispatchEvent(new CustomEvent("copylive:wallet"));
        }
      } catch (e) {}
    }
  }, 800);
}
