/**
 * Numeric, USD, relative-time, token label, and PnL metric formatters.
 */
import { esc, short } from "./utils.js";

export function fmtNum(n) {
  if (n == null || !isFinite(n)) return "";
  const a = Math.abs(n);
  if (a >= 1e9) return (n / 1e9).toFixed(2) + "B";
  if (a >= 1e6) return (n / 1e6).toFixed(2) + "M";
  if (a >= 1e3) return (n / 1e3).toFixed(1) + "K";
  if (a >= 1) return n.toLocaleString("en-US", { maximumFractionDigits: 2 });
  if (a === 0) return "0";
  return n.toLocaleString("en-US", { maximumFractionDigits: 4 });
}
export function fmtViewers(n) {
  return n == null ? "" : fmtNum(n);
}
export function ago(ts) {
  const s = Math.max(0, Math.floor(Date.now() / 1000 - ts));
  if (s < 60) return s + "s ago";
  if (s < 3600) return Math.floor(s / 60) + "m ago";
  if (s < 86400) return Math.floor(s / 3600) + "h ago";
  return Math.floor(s / 86400) + "d ago";
}

export function fmtUsd(n) {
  if (n == null || !isFinite(n)) return "—";
  const a = Math.abs(n);
  const sign = n > 0 ? "+" : n < 0 ? "-" : "";
  if (a >= 1e6) return sign + "$" + (a / 1e6).toFixed(2) + "M";
  if (a >= 1e3) return sign + "$" + (a / 1e3).toFixed(1) + "K";
  return sign + "$" + a.toFixed(2);
}
export function tokenUnknown(t) {
  if (!t) return true;
  const m = String(t.mint || ""),
    sym = t.symbol == null ? "" : String(t.symbol);
  return !!t.unknownSymbol || !sym || sym === "?" || (!!m && sym === m.slice(0, 4) + "..");
}
export function tokenText(t) {
  if (!tokenUnknown(t)) return String(t.symbol);
  const m = String((t && t.mint) || "");
  return m && m !== "native" ? short(m, 3).replace("...", "…") : "Unknown token";
}
export function tokenLabel(t) {
  return tokenUnknown(t) ? tokenText(t) : "$" + t.symbol;
}

export function usd(n) {
  if (n == null || !isFinite(n)) return "—";
  if (n === 0) return "$0";
  const a = Math.abs(n);
  if (a < 0.01) return "$" + a.toLocaleString("en-US", { maximumSignificantDigits: 2 });
  if (a < 1) return "$" + a.toFixed(2);
  return "$" + fmtNum(a);
}
export function priceText(n) {
  if (n == null || !isFinite(n)) return "—";
  if (n === 0) return "$0";
  if (n >= 1) return "$" + n.toLocaleString("en-US", { maximumFractionDigits: 2 });
  if (n >= 0.0001)
    return (
      "$" +
      Number(n.toPrecision(4))
        .toFixed(Math.min(8, Math.max(4, 3 - Math.floor(Math.log10(n)))))
        .replace(/0+$/, "")
    );
  const [m, e] = n.toExponential(2).split("e");
  const exp = -Number(e);
  const sub = String(exp - 1)
    .split("")
    .map((d) => "₀₁₂₃₄₅₆₇₈₉"[+d])
    .join("");
  return "$0.0" + sub + m.replace(".", "").replace(/0+$/, "");
}
export function pnlClass(n) {
  return n == null ? "pnl-na" : n > 0 ? "pnl-up" : n < 0 ? "pnl-down" : "";
}
export function metric(label, value, cls = "", title = "") {
  return (
    '<span class="metric"' +
    (title ? ' title="' + esc(title) + '"' : "") +
    '><span class="metric-l">' +
    label +
    '</span><span class="metric-v ' +
    cls +
    '">' +
    value +
    "</span></span>"
  );
}
export function pctText(n) {
  return n == null ? "—" : (n > 0 ? "+" : "") + Number(n).toLocaleString("en-US", { maximumFractionDigits: 1 }) + "%";
}
export function winText(w) {
  return w && w.winRate != null ? Math.round(w.winRate) + "%" : "—";
}

/** Format duration in seconds as h m or m s. */
export function fmtDur(d) {
  if (!d) return "";
  d = Math.round(d);
  const h = Math.floor(d / 3600),
    m = Math.floor((d % 3600) / 60),
    s = d % 60;
  return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(s).padStart(2, "0");
}
