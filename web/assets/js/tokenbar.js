/**
 * Active token summary bar below the player and accessible hover/focus tooltips.
 */
import { C } from "./config.js";
import { state } from "./state.js";
import { $, esc, short, chainLabel } from "./utils.js";
import { fmtNum, usd, priceText, pctText, pnlClass, tokenText, tokenLabel, tokenUnknown } from "./format.js";
import { ldCacheGet, ldCacheSet } from "./api.js";
import { swOpen, swRememberToken, SW } from "./swap/index.js";

export const TI = { key: "", seq: 0, at: 0, data: null, error: false };
export function tiAge(ts) {
  if (!ts) return "—";
  const sec = Math.max(0, Date.now() / 1000 - Number(ts));
  if (sec < 3600) return Math.max(1, Math.floor(sec / 60)) + "m";
  if (sec < 86400) return Math.floor(sec / 3600) + "h";
  if (sec < 365 * 86400) return Math.floor(sec / 86400) + "d";
  return Math.floor(sec / (365 * 86400)) + "y";
}
export function tiSafe(u) {
  if (typeof u !== "string") return null;
  try {
    const x = new URL(u);
    return x.protocol === "https:" || x.protocol === "http:" ? x.href : null;
  } catch (e) {
    return null;
  }
}
const TI_BRAND_SVG = {
  basescan:
    '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 140 122" aria-hidden="true" focusable="false"><path d="M25.222 57.583C25.222 56.905 25.356 56.234 25.616 55.609C25.877 54.983 26.258 54.415 26.738 53.937C27.218 53.459 27.788 53.081 28.415 52.824C29.041 52.567 29.713 52.436 30.390 52.44L38.958 52.468C40.324 52.468 41.635 53.010 42.601 53.976C43.567 54.942 44.109 56.252 44.109 57.619V90.019C45.074 89.733 46.309 89.428 47.668 89.108C48.610 88.886 49.449 88.353 50.05 87.595C50.650 86.837 50.977 85.898 50.977 84.931V44.744C50.977 43.377 51.520 42.067 52.486 41.101C53.452 40.135 54.762 39.592 56.128 39.592H64.722C66.089 39.592 67.399 40.135 68.365 41.101C69.331 42.067 69.873 43.377 69.873 44.744V82.044C69.873 82.044 72.023 81.174 74.116 80.29C74.894 79.961 75.558 79.410 76.025 78.706C76.491 78.003 76.741 77.177 76.741 76.333V31.866C76.741 30.500 77.284 29.190 78.250 28.224C79.215 27.258 80.525 26.715 81.891 26.715H90.476C91.842 26.716 93.150 27.259 94.115 28.225C95.080 29.191 95.622 30.500 95.622 31.866V68.483C103.066 63.089 110.609 56.601 116.595 48.8C117.463 47.667 118.038 46.338 118.268 44.929C118.497 43.521 118.375 42.077 117.911 40.728C115.14 32.756 110.735 25.450 104.979 19.278C99.222 13.106 92.241 8.204 84.481 4.885C76.721 1.566 68.354 -0.096 59.915 0.004C51.476 0.104 43.150 1.965 35.472 5.467C27.793 8.970 20.930 14.037 15.322 20.344C9.714 26.651 5.484 34.059 2.904 42.095C0.323 50.130 -0.551 58.616 0.335 67.009C1.222 75.402 3.852 83.517 8.055 90.836C8.788 92.098 9.865 93.125 11.161 93.797C12.457 94.468 13.918 94.756 15.371 94.626C16.995 94.483 19.017 94.281 21.421 93.999C22.468 93.88 23.434 93.380 24.135 92.595C24.837 91.809 25.225 90.794 25.226 89.741V57.583" fill="white" /><path d="M25.04 109.544C34.089 116.127 44.783 120.079 55.938 120.961C67.094 121.844 78.276 119.623 88.248 114.545C98.220 109.467 106.593 101.729 112.44 92.187C118.287 82.646 121.381 71.673 121.379 60.483C121.379 59.083 121.314 57.705 121.221 56.331C99.058 89.386 58.136 104.839 25.04 109.544Z" fill="#0052FF" /></svg>',
  birdeye:
    '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 57 57" fill="none" aria-hidden="true" focusable="false"><path opacity="0.91" d="M36.734 22.795C34.974 21.747 34.227 19.127 34.99 17.338C35.597 15.935 37.792 10.925 37.792 10.925H30.194L13.268 44.485C13.268 44.485 18.017 41.310 25.024 44.362C27.220 45.318 29.524 46.212 32.125 46.058C38.244 45.703 43.133 41.017 43.678 34.974C44.176 29.640 41.125 25.416 36.734 22.795ZM38.742 34.589C38.400 38.042 35.581 40.817 32.109 41.156C27.407 41.618 23.498 37.749 23.950 33.078C24.292 29.625 27.111 26.850 30.583 26.511C35.285 26.048 39.209 29.933 38.742 34.589Z" fill="#e9edf2" /><path d="M34.926 34.128C34.771 35.769 33.441 37.100 31.785 37.270C29.556 37.487 27.714 35.645 27.931 33.416C28.086 31.776 29.417 30.445 31.073 30.275C33.301 30.058 35.143 31.900 34.926 34.128Z" fill="#e9edf2" /></svg>',
  bscscan:
    '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 140 122" aria-hidden="true" focusable="false"><path d="M25.222 57.583C25.222 56.905 25.356 56.234 25.616 55.609C25.877 54.983 26.258 54.415 26.738 53.937C27.218 53.459 27.788 53.081 28.415 52.824C29.041 52.567 29.713 52.436 30.390 52.44L38.958 52.468C40.324 52.468 41.635 53.010 42.601 53.976C43.567 54.942 44.109 56.252 44.109 57.619V90.019C45.074 89.733 46.309 89.428 47.668 89.108C48.610 88.886 49.449 88.353 50.05 87.595C50.650 86.837 50.977 85.898 50.977 84.931V44.744C50.977 43.377 51.520 42.067 52.486 41.101C53.452 40.135 54.762 39.592 56.128 39.592H64.722C66.089 39.592 67.399 40.135 68.365 41.101C69.331 42.067 69.873 43.377 69.873 44.744V82.044C69.873 82.044 72.023 81.174 74.116 80.29C74.894 79.961 75.558 79.410 76.025 78.706C76.491 78.003 76.741 77.177 76.741 76.333V31.866C76.741 30.500 77.284 29.190 78.250 28.224C79.215 27.258 80.525 26.715 81.891 26.715H90.476C91.842 26.716 93.150 27.259 94.115 28.225C95.080 29.191 95.622 30.500 95.622 31.866V68.483C103.066 63.089 110.609 56.601 116.595 48.8C117.463 47.667 118.038 46.338 118.268 44.929C118.497 43.521 118.375 42.077 117.911 40.728C115.14 32.756 110.735 25.450 104.979 19.278C99.222 13.106 92.241 8.204 84.481 4.885C76.721 1.566 68.354 -0.096 59.915 0.004C51.476 0.104 43.150 1.965 35.472 5.467C27.793 8.970 20.930 14.037 15.322 20.344C9.714 26.651 5.484 34.059 2.904 42.095C0.323 50.130 -0.551 58.616 0.335 67.009C1.222 75.402 3.852 83.517 8.055 90.836C8.788 92.098 9.865 93.125 11.161 93.797C12.457 94.468 13.918 94.756 15.371 94.626C16.995 94.483 19.017 94.281 21.421 93.999C22.468 93.88 23.434 93.380 24.135 92.595C24.837 91.809 25.225 90.794 25.226 89.741V57.583" fill="white" /><path d="M25.039 109.544C34.088 116.127 44.782 120.079 55.937 120.961C67.093 121.844 78.275 119.623 88.247 114.545C98.219 109.467 106.592 101.729 112.439 92.187C118.286 82.646 121.38 71.673 121.378 60.483C121.378 59.083 121.313 57.705 121.22 56.331C99.057 89.386 58.135 104.839 25.039 109.544Z" fill="#F0B90B" /></svg>',
  dexscreener:
    '<svg xmlns="http://www.w3.org/2000/svg" version="1.1" width="18" height="18" viewBox="0 0 96 96" aria-hidden="true" focusable="false"><path d="M0,0 L96,0 L96,96 L0,96 Z " fill="#09090B" transform="translate(0,0)" /><path d="M0,0 L10,0 L19,4 L27,10 L30,10 L33,8 L36,8 L35,13 L33,13 L31,17 L30,19 L33,19 L34,25 L35,41 L37,43 L38,54 L35,53 L35,51 L32,51 L35,60 L35,63 L30,61 L27,60 L25,69 L22,72 L19,67 L16,67 L9,78 L6,81 L2,80 L-6,71 L-8,65 L-12,67 L-14,71 L-17,68 L-20,63 L-20,60 L-24,61 L-26,65 L-31,67 L-29,63 L-27,54 L-30,54 L-30,50 L-28,50 L-25,26 L-24,21 L-19,23 L-18,24 L-17,31 L-15,24 L-19,22 L-27,13 L-27,9 L-23,10 L-22,13 L-19,12 L-14,6 L-7,2 Z " fill="#28282A" transform="translate(44,6)" /><path d="M0,0 L3,1 L5,4 L6,15 L14,19 L18,20 L17,25 L12,27 L17,32 L23,39 L27,50 L29,50 L32,43 L34,43 L36,37 L43,30 L45,29 L44,26 L39,23 L39,21 L47,18 L51,13 L52,5 L55,2 L58,25 L62,29 L62,33 L59,32 L59,30 L56,30 L59,39 L59,42 L54,40 L51,39 L49,48 L46,51 L43,46 L40,46 L33,57 L30,60 L26,59 L18,50 L16,44 L12,46 L10,50 L7,47 L4,42 L4,39 L0,40 L-2,44 L-7,46 L-5,42 L-3,33 L-6,33 L-6,29 L-4,29 L-1,5 Z " fill="#F2F2F2" transform="translate(20,27)" /><path d="M0,0 L10,0 L19,4 L26,12 L31,14 L28,20 L19,28 L13,30 L10,33 L2,33 L-3,34 L-10,28 L-15,23 L-23,15 L-19,14 L-18,10 L-11,4 Z " fill="#F7F7F7" transform="translate(44,6)" /><path d="M0,0 L5,0 L9,4 L9,13 L11,13 L9,18 L4,29 L0,28 L-4,18 L-8,15 L-5,6 Z " fill="#E8E8E8" transform="translate(46,41)" /><path d="M0,0 L1,0 L1,5 L-3,5 L-1,12 L1,12 L2,18 L-3,17 L-9,13 L-9,18 L-13,25 L-17,24 L-21,19 L-27,28 L-31,33 L-36,33 L-41,28 L-45,23 L-46,20 L-49,19 L-51,23 L-54,24 L-58,15 L-57,13 L-53,20 L-49,15 L-46,15 L-41,23 L-35,30 L-31,29 L-24,19 L-22,16 L-18,17 L-15,21 L-11,10 L-6,11 L-3,13 L-6,5 L-6,1 L-3,1 L0,4 Z " fill="#818182" transform="translate(82,56)" /><path d="M0,0 L4,1 L5,4 L8,5 L5,6 L12,13 L17,17 L17,19 L19,20 L16,20 L17,23 L22,25 L22,29 L18,29 L18,31 L22,31 L21,34 L21,32 L14,31 L8,27 L7,16 L7,13 L9,15 L10,22 L12,15 L8,13 L0,4 Z " fill="#424243" transform="translate(17,15)" /><path d="M0,0 L4,1 L5,3 L6,19 L8,21 L8,28 L4,24 L1,3 L0,4 L-2,14 L-7,19 L-14,20 L-11,23 L-7,26 L-8,29 L-16,36 L-19,42 L-20,38 L-14,30 L-9,28 L-12,25 L-15,23 L-15,19 L-7,16 L-4,13 L-3,4 Z " fill="#9A9A9B" transform="translate(73,28)" /><path d="M0,0 L1,3 L-5,6 L-6,9 L2,8 L4,4 L7,3 L6,8 L3,11 L-5,12 L-6,16 L-9,9 L-12,6 L-17,5 L-16,3 L-7,4 Z " fill="#1D1D1F" transform="translate(62,35)" /><path d="M0,0 L3,3 L6,7 L9,2 L12,2 L17,10 L23,17 L26,18 L26,20 L22,20 L17,15 L13,10 L12,7 L9,6 L7,10 L4,11 L0,2 Z " fill="#737375" transform="translate(24,69)" /><path d="M0,0 L1,3 L-4,8 L-11,9 L-8,12 L-4,15 L-5,18 L-13,25 L-16,31 L-17,27 L-11,19 L-6,17 L-9,14 L-12,12 L-12,8 L-4,5 Z " fill="#959596" transform="translate(70,39)" /><path d="M0,0 L4,1 L5,4 L8,5 L5,6 L12,13 L17,17 L16,19 L7,12 L0,4 Z " fill="#909091" transform="translate(17,15)" /><path d="M0,0 L5,2 L10,6 L14,3 L17,3 L16,8 L14,8 L12,12 L10,13 L11,10 L6,7 Z " fill="#3A3A3C" transform="translate(63,11)" /><path d="M0,0 L5,4 L9,13 L10,17 L12,17 L15,10 L16,10 L16,15 L12,21 L9,20 L4,9 L4,6 L2,6 Z " fill="#9C9C9C" transform="translate(37,60)" /><path d="M0,0 L3,0 L2,6 L0,8 L-8,8 L-7,4 Z " fill="#606061" transform="translate(64,36)" /><path d="M0,0 L5,0 L9,4 L9,10 L7,6 L5,2 L0,3 L-2,6 L-4,14 L-6,14 L-7,16 L-7,12 L-3,3 Z " fill="#989899" transform="translate(46,41)" /><path d="M0,0 L4,1 L6,4 L5,8 L1,3 L-5,12 L-10,17 L-9,13 L-2,3 Z " fill="#656566" transform="translate(60,72)" /><path d="M0,0 L1,0 L1,5 L-3,5 L-1,12 L1,12 L2,18 L-3,17 L-4,15 L-1,15 L-4,10 L-6,5 L-6,1 L-3,1 L0,4 Z " fill="#535354" transform="translate(82,56)" /><path d="M0,0 L3,0 L4,3 L8,4 L7,11 L3,11 Z " fill="#1A1A1C" transform="translate(43,66)" /><path d="M0,0 L2,0 L0,22 L-2,28 L-3,28 L-2,18 L-1,1 Z " fill="#5F5F60" transform="translate(18,28)" /><path d="M0,0 L3,3 L6,7 L9,2 L12,2 L12,4 L9,4 L8,9 L4,11 L0,2 Z " fill="#A0A0A1" transform="translate(24,69)" /><path d="M0,0 L17,0 L23,3 L21,4 L15,2 L5,2 L-4,4 Z " fill="#565657" transform="translate(39,5)" /><path d="M0,0 L4,1 L4,9 L2,7 L1,3 L0,4 L-1,12 L-3,11 L-3,4 Z " fill="#B5B5B6" transform="translate(73,28)" /><path d="M0,0 L2,0 L3,8 L1,6 L0,3 L-7,9 L-11,9 L-10,5 L-9,7 L-3,3 Z " fill="#555556" transform="translate(22,66)" /><path d="M0,0 L3,1 L3,3 L1,3 L0,15 L-1,23 L-2,23 L-2,10 Z " fill="#BEBEBE" transform="translate(20,27)" /><path d="M0,0 L4,1 L8,3 L8,6 L2,6 L0,4 Z " fill="#C0C0C0" transform="translate(30,37)" /><path d="M0,0 L7,5 L8,8 L6,8 L6,13 L4,12 L3,5 L-2,3 L-3,1 Z " fill="#1F1F21" transform="translate(22,25)" /><path d="M0,0 L3,1 L1,1 L0,8 L-2,15 L-5,15 L-4,11 Z " fill="#A6A6A7" transform="translate(71,66)" /><path d="M0,0 L1,2 L4,0 L7,0 L7,5 L3,9 L3,4 L0,4 Z " fill="#909091" transform="translate(14,56)" /><path d="M0,0 L10,1 L6,3 L0,3 L-5,4 L-7,1 Z " fill="#A7A7A8" transform="translate(46,36)" /><path d="M0,0 L0,3 L-6,10 L-9,14 L-8,9 L-4,3 Z " fill="#808082" transform="translate(62,56)" /><path d="M0,0 L3,0 L2,4 L0,6 L-5,6 Z " fill="#D4D4D5" transform="translate(64,36)" /><path d="M0,0 L5,1 L8,4 L8,6 L1,4 Z " fill="#1B1B1C" transform="translate(33,35)" /><path d="M0,0 L2,1 L-5,8 L-10,11 L-12,10 L-9,9 L-8,6 L-3,3 Z " fill="#ABABAC" transform="translate(71,24)" /><path d="M0,0 L2,4 L4,6 L2,6 L1,10 L-1,9 L0,7 L-2,7 L-1,3 Z " fill="#404041" transform="translate(57,47)" /><path d="M0,0 L1,4 L-2,7 L-10,7 L-10,6 L-3,4 L-2,1 Z " fill="#101012" transform="translate(68,38)" /><path d="M0,0 L3,0 L2,4 L-2,5 L-4,8 L-6,7 Z " fill="#505051" transform="translate(74,25)" /><path d="M0,0 L2,0 L1,5 L-3,8 L-2,5 L-5,3 Z " fill="#8C8C8D" transform="translate(76,16)" /><path d="M0,0 L3,2 L4,12 L5,15 L2,14 L1,3 Z " fill="#727274" transform="translate(23,28)" /><path d="M0,0 L4,1 L-2,5 L-7,4 L-3,3 L-1,3 Z " fill="#6C6C6D" transform="translate(57,35)" /><path d="M0,0 L0,3 L-5,9 L-7,9 L-5,5 Z M-8,9 Z " fill="#28282A" transform="translate(73,24)" /><path d="M0,0 L5,2 L8,5 L7,8 L0,1 Z " fill="#979798" transform="translate(63,11)" /><path d="M0,0 L1,2 L7,0 L3,4 L-1,4 Z " fill="#373739" transform="translate(12,71)" /><path d="M0,0 L3,3 L4,8 L1,8 L0,4 Z " fill="#555556" transform="translate(41,58)" /><path d="M0,0 L4,1 L5,6 L1,4 Z " fill="#1B1B1C" transform="translate(37,57)" /><path d="M0,0 L8,6 L7,8 L0,3 Z " fill="#9E9E9F" transform="translate(26,26)" /><path d="M0,0 L5,4 L5,10 L3,6 L0,2 Z " fill="#787879" transform="translate(50,41)" /></svg>',
  discord:
    '<svg xmlns="http://www.w3.org/2000/svg" fill="#e9edf2" role="img" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false"><path d="M20.317 4.369a19.791 19.791 0 00-4.885-1.515.0741.074 0 00-.0785.037c-.211.375-.4447.864-.6083 1.249-1.844-.2762-3.68-.2762-5.486 0-.1636-.3933-.4058-.8742-.6177-1.249a.077.077 0 00-.0785-.037 19.736 19.736 0 00-4.885 1.515.069.0699 0 00-.0321.027C.5334 9.045-.319 13.579.0992 18.057a.0824.082 0 00.031.0561c2.052 1.507 4.041 2.422 5.992 3.029a.0777.077 0 00.084-.0276c.4616-.6304.873-1.295 1.226-1.994a.076.076 0 00-.0416-.1057c-.6528-.2476-1.274-.5495-1.872-.8923a.077.077 0 01-.0076-.1277c.1258-.0943.251-.1923.371-.2914a.0743.074 0 01.077-.0105c3.927 1.793 8.18 1.793 12.061 0a.0739.073 0 01.078.0095c.1202.099.246.198.3728.292a.077.077 0 01-.0066.127 12.298 12.298 0 01-1.873.891.0766.076 0 00-.0407.106c.3604.698.771 1.362 1.225 1.993a.076.076 0 00.084.0286c1.961-.6067 3.949-1.521 6.002-3.029a.077.077 0 00.031-.0552c.5004-5.177-.8382-9.673-3.548-13.660a.061.061 0 00-.0312-.0286zM8.02 15.331c-1.182 0-2.156-1.085-2.156-2.419 0-1.333.9555-2.418 2.157-2.418 1.210 0 2.175 1.095 2.156 2.419 0 1.333-.9555 2.418-2.156 2.418zm7.974 0c-1.182 0-2.156-1.085-2.156-2.419 0-1.333.9554-2.418 2.156-2.418 1.210 0 2.175 1.095 2.156 2.419 0 1.333-.946 2.418-2.156 2.418Z" /></svg>',
  gmgn: '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 32 32" fill="none" aria-hidden="true" focusable="false"><path fill="#A3E050" d="M10 0h4v2h-4zM22 0h4v2h-4zM14 2h2v2h-2zM26 2h2v2h-2zM14 4h2v2h-2zM14 6h2v2h-2zM14 8h6v2h-6zM10 10h20v2h-20zM2 12h2v2h-2zM10 12h18v2h-18zM2 14h26v2h-26zM12 16h14v2h-14zM14 18h10v2h-10zM16 20h4v2h-4zM20 22h2v2h-2zM22 24h2v2h-2zM22 26h2v2h-2zM12 28h2v2h-2zM22 28h4v2h-4zM12 30h2v2h-2zM22 30h4v2h-4z" /><path fill="#457F2C" d="M14 0h2v2h-2zM26 0h2v2h-2zM10 2h2v2h-2zM18 2h2v2h-2zM22 2h2v2h-2zM30 2h2v2h-2zM10 4h2v2h-2zM18 4h2v2h-2zM22 4h2v2h-2zM30 4h2v2h-2zM10 6h2v2h-2zM18 6h2v2h-2zM18 6h2v2h-2zM22 6h2v2h-2zM30 6h2v2h-2zM2 8h4v2h-4zM10 8h2v2h-2zM30 8h2v2h-2zM2 10h2v2h-2zM6 10h2v2h-2zM32 10h2v2h-2zM2 12h2v2h-2zM32 12h2v2h-2zM2 14h2v2h-2zM32 14h2v2h-2zM2 16h2v2h-2zM32 16h2v2h-2zM2 18h6v2h-6zM30 18h2v2h-2zM8 20h4v2h-4zM28 20h2v2h-2zM12 22h2v2h-2zM26 22h2v2h-2zM10 24h2v2h-2zM26 24h2v2h-2zM10 26h2v2h-2zM26 26h2v2h-2zM8 28h2v2h-2zM28 28h2v2h-2zM8 30h2v2h-2zM28 30h2v2h-2z" /><path fill="#D5F86B" d="M10 2h4v2h-4zM22 2h4v2h-4zM2 10h4v2h-4zM4 12h6v2h-6z" /><path fill="white" d="M10 4h4v2h-4zM22 4h4v2h-4zM12 6h2v2h-2zM24 6h2v2h-2zM12 8h2v2h-2zM24 8h2v2h-2z" /><path fill="#5DA040" d="M26 4h2v2h-2zM26 6h2v2h-2zM20 8h2v2h-2zM26 8h2v2h-2zM8 10h2v2h-2zM28 12h2v2h-2zM28 14h2v2h-2zM2 16h4v2h-4zM26 16h4v2h-4zM8 18h6v2h-6zM24 18h4v2h-4zM12 20h4v2h-4zM20 20h4v2h-4zM26 20h2v2h-2zM14 22h2v2h-2zM22 22h2v2h-2zM12 24h2v2h-2zM24 24h2v2h-2zM12 26h2v2h-2zM24 26h2v2h-2zM10 28h2v2h-2zM26 28h2v2h-2zM10 30h2v2h-2zM26 30h2v2h-2z" /><path fill="black" d="M10 6h2v2h-2zM22 6h2v2h-2zM10 8h2v2h-2zM22 8h2v2h-2zM6 16h6v2h-6z" /><path fill="#DFC855" d="M16 22h4v2h-4zM14 24h8v2h-8zM14 26h8v2h-8zM14 28h8v2h-8zM14 30h8v2h-8z" /></svg>',
  solscan:
    '<svg xmlns="http://www.w3.org/2000/svg" version="1.1" width="18" height="18" viewBox="0 0 96 96" aria-hidden="true" focusable="false"><path d="M0,0 L24,0 L35,4 L46,12 L53,20 L57,26 L59,31 L60,37 L60,60 L59,66 L57,66 L55,74 L50,80 L46,79 L40,74 L39,71 L35,68 L36,64 L39,58 L41,45 L37,34 L32,26 L23,21 L19,20 L4,20 L-5,23 L-5,25 L-10,29 L-14,36 L-16,42 L-16,54 L-12,64 L-7,70 L-5,71 L-5,73 L1,75 L3,76 L20,76 L25,75 L30,79 L34,83 L34,85 L38,87 L38,90 L25,96 L1,96 L-8,93 L-17,88 L-30,76 L-35,65 L-36,60 L-36,36 L-35,30 L-33,30 L-32,24 L-29,19 L-27,19 L-25,15 L-16,7 L-5,1 Z " fill="#00E8B5" transform="translate(36,0)" /><path d="M0,0 L7,0 L16,4 L21,9 L23,14 L24,21 L21,31 L18,32 L16,36 L14,36 L14,38 L7,40 L-1,40 L-8,37 L-14,33 L-17,27 L-17,13 L-14,7 L-5,1 Z " fill="#C648E3" transform="translate(45,28)" /></svg>',
  telegram:
    '<svg xmlns="http://www.w3.org/2000/svg" fill="#e9edf2" role="img" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false"><path d="M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z" /></svg>',
  website:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#e9edf2" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" width="18" height="18" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="10" /><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20M2 12h20" /></svg>',
  x: '<svg xmlns="http://www.w3.org/2000/svg" fill="#e9edf2" role="img" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false"><path d="M14.234 10.162 22.977 0h-2.072l-7.591 8.824L7.251 0H.258l9.168 13.343L.258 24H2.33l8.016-9.318L16.749 24h6.993zm-2.837 3.299-.929-1.329L3.076 1.56h3.182l5.965 8.532.929 1.329 7.754 11.09h-3.182z" /></svg>',
};
function tiInstallStyles() {
  if (document.getElementById("tiShimmerStyle")) return;
  const style = document.createElement("style");
  style.id = "tiShimmerStyle";
  style.textContent = `
    #tokenBar .ti-shimmer {
      display: inline-block;
      vertical-align: middle;
      border-radius: 4px;
      background: linear-gradient(100deg, rgba(148, 163, 184, .10) 20%, rgba(148, 163, 184, .23) 45%, rgba(148, 163, 184, .10) 70%);
      background-size: 220% 100%;
      animation: tiShimmer 1.5s ease-in-out infinite;
    }
    #tokenBar .ti-shimmer-icon { width: 100%; height: 100%; border-radius: 50%; }
    #tokenBar .ti-name-loading { width: 100px; height: 14px; }
    @keyframes tiShimmer { from { background-position: 120% 0; } to { background-position: -120% 0; } }
    @media (prefers-reduced-motion: reduce) { #tokenBar .ti-shimmer { animation: none; } }
  `;
  document.head.appendChild(style);
}

function tiNumber(v) {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export function tiPaint() {
  tiInstallStyles();
  const t = state.current;
  if (!t) {
    const bar = $("tokenBar");
    bar.hidden = false;
    bar.classList.add("ti-initial");
    $("tokenIcon").innerHTML = '<span class="skel ld-fill"></span>';
    $("tokenName").innerHTML = '<span class="skel ti-skel-name"></span>';
    $("tokenSymbol").textContent = "";
    $("tokenChain").innerHTML = "";
    $("tokenChain").hidden = true;
    $("tokenMint").innerHTML = '<span class="skel ti-skel-ca"></span>';
    $("copyMint").hidden = true;
  } else {
    $("tokenBar").classList.remove("ti-initial");
    $("tokenChain").hidden = false;
    $("copyMint").hidden = t.mint === "native";
  }
  const d = TI.data,
    loading = !d && !TI.error;
  const info = d || {};
  if (t) {
    const symbol = tokenUnknown(t) && info.symbol ? "$" + info.symbol : tokenLabel(t) || "—";
    const name = info.name || t.tokenName || "";
    $("tokenName").textContent = name;
    $("tokenName").title = name;
    $("tokenName").hidden = !name || ("$" + name).toLowerCase() === symbol.toLowerCase();
    if (loading && !name) {
      $("tokenName").hidden = false;
      $("tokenName").innerHTML = '<span class="ti-shimmer ti-name-loading"></span>';
    }
    $("tokenSymbol").style.color = name && ("$" + name).toLowerCase() !== symbol.toLowerCase() ? "" : "var(--text)";
    $("tokenSymbol").textContent = symbol;
    $("tokenChain").innerHTML = '<i class="cdot c-' + esc(t.chain) + '"></i>' + esc(chainLabel(t.chain));
    $("tokenMint").textContent = t.mint === "native" ? "Native" : t.mint;
    $("tokenMint").title = t.mint;
    const icons = [...new Set([t.icon, info.image].map(tiSafe).filter(Boolean))];
    const initials = String(info.symbol || tokenText(t) || "?")
      .replace(/^\$/, "")
      .slice(0, 2);
    const iconLoading = loading && !icons.length;
    const iconKey = t.chain + ":" + t.mint + ":" + icons.join("|") + ":" + initials + ":" + iconLoading;
    if ($("tokenIcon").dataset.key !== iconKey) {
      const el = $("tokenIcon");
      el.dataset.key = iconKey;
      let index = 0;
      const showIcon = () => {
        if (el.dataset.key !== iconKey) return;
        if (index >= icons.length) {
          el.innerHTML = iconLoading ? '<span class="skel ti-shimmer ti-shimmer-icon"></span>' : esc(initials);
          return;
        }
        const img = document.createElement("img");
        img.alt = "";
        img.referrerPolicy = "no-referrer";
        img.onerror = () => {
          index++;
          showIcon();
        };
        img.src = icons[index];
        el.replaceChildren(img);
      };
      showIcon();
    }
  } else {
    $("tokenName").hidden = false;
    delete $("tokenIcon").dataset.key;
  }
  const stats = [
    ["Price", priceText(tiNumber(info.price)) || "—"],
    ["24h", pctText(tiNumber(info.change24h)), pnlClass(tiNumber(info.change24h))],
    [info.isFdv ? "FDV" : "Mkt cap", usd(tiNumber(info.marketCap))],
    ["Liquidity", usd(tiNumber(info.liquidity))],
    ["24h volume", usd(tiNumber(info.volume24h))],
  ];
  const holders = tiNumber(info.holders);
  stats.push([
    "Holders",
    holders == null
      ? "—"
      : holders.toLocaleString("en-US", {
          notation: holders >= 100000 ? "compact" : "standard",
          maximumFractionDigits: 1,
        }),
  ]);
  stats.push([
    "Age",
    tiAge(info.createdAt),
    "",
    info.createdAt ? new Date(info.createdAt * 1000).toLocaleString("en-US") : "",
  ]);
  $("tokenStats").style.setProperty("--ti-count", String(stats.length));
  $("tokenStats").setAttribute("aria-busy", loading ? "true" : "false");
  $("tokenStats").innerHTML = stats
    .map(
      ([label, value, cls, title]) =>
        '<div class="ti-stat"' +
        (title ? ' title="' + esc(title) + '"' : "") +
        '><span class="ti-label">' +
        label +
        '</span><span class="ti-value ' +
        (cls || "") +
        '">' +
        (loading ? '<span class="skel ti-shimmer ti-skel-value"></span>' : esc(value)) +
        "</span></div>"
    )
    .join("");
  const box = $("tokenLinks");
  if (loading || !t) {
    box.innerHTML = Array.from({ length: 4 }, () => '<span class="skel ti-link-skel"></span>').join("");
    return;
  }
  const mint = encodeURIComponent(t.mint);
  const dex = t.chain === "bnb" ? "bsc" : t.chain;
  const links = [];
  const add = (icon, label, url, group) => {
    const safe = tiSafe(url);
    if (safe) links.push({ icon, label, url: safe, group });
  };
  const social = info.links || {};
  add("x", "X", social.x, "social");
  add("website", "Website", social.website, "social");
  add("telegram", "Telegram", social.telegram, "social");
  add("discord", "Discord", social.discord, "social");
  if (t.mint !== "native") {
    add("dexscreener", "DexScreener", "https://dexscreener.com/" + dex + "/" + mint, "chart");
    add("gmgn", "GMGN", "https://gmgn.ai/" + (t.chain === "solana" ? "sol" : dex) + "/token/" + mint, "chart");
    if (t.chain === "solana") {
      add("birdeye", "Birdeye", "https://birdeye.so/token/" + mint + "?chain=solana", "chart");
      add("solscan", "Solscan", "https://solscan.io/token/" + mint, "chart");
    } else if (t.chain === "base") add("basescan", "BaseScan", "https://basescan.org/token/" + mint, "chart");
    else if (t.chain === "bnb") add("bscscan", "BscScan", "https://bscscan.com/token/" + mint, "chart");
  }
  box.innerHTML =
    links
      .map(
        (l, i) =>
          (i > 0 && l.group !== links[i - 1].group ? '<span class="ti-sep" aria-hidden="true"></span>' : "") +
          '<a class="ti-link" href="' +
          esc(l.url) +
          '" target="_blank" rel="noopener noreferrer" aria-label="' +
          esc(l.label) +
          '" data-ti-tip="' +
          esc(l.label) +
          '">' +
          (TI_BRAND_SVG[l.icon] || "") +
          "</a>"
      )
      .join("") +
    (TI.error
      ? '<button class="ti-retry" id="tiRetry" aria-label="Retry token information" data-ti-tip="Retry token information">Retry</button>'
      : "");
  if ($("tiRetry"))
    $("tiRetry").onclick = () => {
      TI.key = "";
      renderTokenBar();
    };
}
export function tiLoad(t, key) {
  const seq = ++TI.seq;
  TI.at = Date.now();
  const url = C.api + "?action=tokeninfo&chain=" + encodeURIComponent(t.chain) + "&token=" + encodeURIComponent(t.mint);
  const request = async (attempt = 0) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const r = await fetch(url, { cache: "no-store", signal: controller.signal });
      const j = await r.json();
      if (!r.ok || !j || typeof j !== "object" || Array.isArray(j) || j.error)
        throw new Error("Token information unavailable");
      return j;
    } catch (e) {
      if (attempt === 0 && seq === TI.seq && TI.key === key) {
        await new Promise((resolve) => setTimeout(resolve, 700));
        if (seq === TI.seq && TI.key === key) return request(1);
      }
      throw e;
    } finally {
      clearTimeout(timer);
    }
  };
  request()
    .then((j) => {
      try {
        ldCacheSet(url, j);
      } catch (e) {
        // Storage may be unavailable; still display the response.
      }
      if (seq !== TI.seq || TI.key !== key) return;
      if (TI.data) {
        const merged = { ...j };
        for (const field of [
          "name",
          "symbol",
          "image",
          "price",
          "change24h",
          "marketCap",
          "liquidity",
          "volume24h",
          "holders",
          "createdAt",
        ]) {
          if ((merged[field] == null || merged[field] === "") && TI.data[field] != null) {
            merged[field] = TI.data[field];
            if (field === "marketCap") merged.isFdv = TI.data.isFdv;
          }
        }
        merged.links = { ...(TI.data.links || {}), ...(j.links || {}) };
        TI.data = merged;
      } else TI.data = j;
      TI.error = false;
      tiPaint();
    })
    .catch(() => {
      if (seq !== TI.seq || TI.key !== key) return;
      if (!TI.data) TI.error = true;
      tiPaint();
    });
}

export function renderTokenBar() {
  const t = state.current;
  const bar = $("tokenBar");
  bar.hidden = false;
  if (!t) {
    if (TI.key !== "") {
      TI.key = "";
      TI.seq++;
      TI.data = null;
      TI.error = false;
    }
    if (!state.feedLoading && state.loaded) {
      bar.hidden = true;
      return;
    }
    tiPaint();
    return;
  }
  if (typeof SW !== "undefined" && $("tradePanel") && !SW.busy) {
    const changedToken =
      !SW.token || SW.token.chain !== t.chain || SW.token.mint.toLowerCase() !== String(t.mint).toLowerCase();
    if (changedToken && (!SW.token || !SW.explicitSelection || SW.room !== state.selected)) swOpen(t, "buy", false);
  }
  const key = t.chain + ":" + t.mint;
  if (typeof swRememberToken === "function") swRememberToken();
  if (TI.key !== key) {
    TI.key = key;
    TI.seq++;
    TI.error = false;
    const url =
      C.api + "?action=tokeninfo&chain=" + encodeURIComponent(t.chain) + "&token=" + encodeURIComponent(t.mint);
    let cached = null;
    try {
      cached = ldCacheGet(url, 60000);
    } catch (e) {}
    TI.data = t.mint === "native" ? { links: {} } : cached;
    tiPaint();
    if (t.mint !== "native") tiLoad(t, key);
  } else {
    tiPaint();
    if (t.mint !== "native" && Date.now() - TI.at > 60000) tiLoad(t, key);
  }
}

/** Initialize floating tooltips for elements with [data-ti-tip]. */
let tiTip = null;

export function tiShowTip(e) {
  if (!tiTip) return;
  const el = e.target.closest && e.target.closest("[data-ti-tip]");
  if (!el) {
    tiTip.hidden = true;
    return;
  }
  tiTip.textContent = el.dataset.tiTip;
  tiTip.hidden = false;
  tiTip.classList.toggle("ti-tooltip-wrap", el.id === "stageStreamTitle");
  const r = el.getBoundingClientRect(),
    w = tiTip.offsetWidth,
    h = tiTip.offsetHeight;
  tiTip.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + "px";
  tiTip.style.top = (r.top - h - 8 >= 8 ? r.top - h - 8 : r.bottom + 8) + "px";
}

export function initTooltips() {
  tiTip = document.createElement("div");
  tiTip.className = "ti-tooltip";
  tiTip.setAttribute("role", "tooltip");
  tiTip.hidden = true;
  document.body.appendChild(tiTip);
  document.addEventListener("mouseover", tiShowTip);
  document.addEventListener("focusin", tiShowTip);
  document.addEventListener("focusout", () => {
    tiTip.hidden = true;
  });
  document.addEventListener(
    "scroll",
    () => {
      tiTip.hidden = true;
    },
    true
  );
}
