// Flag strength checker: brute-forces a flag from its public keccak256 hash,
// the same "guess, hash, compare" loop as proof of work.
import { ethers } from "../node_modules/ethers/dist/ethers.min.js";

const $ = (id) => document.getElementById(id);
const LIVE_LIMIT = 3_000_000;   // only attack live when the search is small enough for a demo
let rate = 0;                   // measured guesses per second
let running = false;

// The characters an attacker would try, based on what the flag contains
function charsetFor(text) {
  let set = "";
  if (/[a-z]/.test(text)) set += "abcdefghijklmnopqrstuvwxyz";
  if (/[A-Z]/.test(text)) set += "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  if (/[0-9]/.test(text)) set += "0123456789";
  if (/[^a-zA-Z0-9]/.test(text)) set += "_-!@#$%^&*.";
  return set || "abcdefghijklmnopqrstuvwxyz";
}

const hashOf = (flag) => ethers.keccak256(ethers.toUtf8Bytes(flag));

function measureRate() {
  const t0 = performance.now();
  let n = 0;
  while (performance.now() - t0 < 300) { hashOf(`CTF{${n}}`); n++; }
  rate = Math.round(n / ((performance.now() - t0) / 1000));
  $("rate").textContent = rate.toLocaleString();
}

function humanTime(seconds) {
  if (!isFinite(seconds)) return "longer than the age of the universe";
  const units = [["years", 31557600], ["days", 86400], ["hours", 3600], ["minutes", 60], ["seconds", 1]];
  const age = 13.8e9 * 31557600;
  if (seconds > age) return `${(seconds / age).toExponential(1)} × the age of the universe`;
  for (const [name, size] of units) {
    if (seconds >= size) {
      const v = seconds / size;
      return `${v >= 1e6 ? v.toExponential(1) : Math.round(v).toLocaleString()} ${name}`;
    }
  }
  return "under a second";
}

function showEstimates(space) {
  const rows = [
    ["This browser", rate],
    ["A gaming GPU (≈ 1 billion/s)", 1e9],
    ["A large GPU farm (≈ 1 trillion/s)", 1e12],
  ];
  $("estimates").innerHTML = rows.map(([who, speed]) =>
    `<tr><td>${who}</td><td>${humanTime(space / speed)}</td></tr>`).join("");
}

async function attack(flag) {
  const m = flag.match(/^CTF\{(.*)\}$/);
  if (!m || !m[1]) { $("verdict").innerHTML = `<div class="revert-box">Use the form CTF{...}.</div>`; return; }
  const inner = m[1];
  const charset = charsetFor(inner);
  const length = inner.length;
  const space = charset.length ** length;
  const target = hashOf(flag);

  $("targetHash").textContent = target;
  $("charset").textContent = `${charset.length} kinds, ${length} long`;
  $("space").textContent = space < 1e15 ? space.toLocaleString() : space.toExponential(2);
  $("tried").textContent = "0";
  $("current").textContent = "–";
  showEstimates(space);

  if (space > LIVE_LIMIT) {
    $("verdict").innerHTML = `<div class="done-line">Too many possibilities to attack: this flag is safe.</div>
      <p class="muted" style="margin:0">Even this demo refuses to try: it would take ${humanTime(space / rate)} in this browser.</p>`;
    return;
  }

  // Try every combination, in small batches so the page stays responsive
  running = true;
  $("verdict").innerHTML = `<p class="status-line">Attacking…</p>`;
  const t0 = performance.now();
  const digits = new Array(length).fill(0);
  let tried = 0;
  const step = () => {
    for (let k = 0; k < 4000; k++) {
      const guess = `CTF{${digits.map((d) => charset[d]).join("")}}`;
      tried++;
      if (hashOf(guess) === target) {
        const secs = ((performance.now() - t0) / 1000).toFixed(2);
        $("tried").textContent = tried.toLocaleString();
        $("current").textContent = guess;
        $("verdict").innerHTML = `<div class="revert-box"><b>Cracked in ${secs} seconds:</b> ${guess}<br>
          <span class="muted">Anyone reading the challenge's hash on the blockchain could do this.</span></div>`;
        running = false;
        return;
      }
      // next combination (like counting in base = charset length)
      let i = length - 1;
      while (i >= 0 && ++digits[i] === charset.length) { digits[i] = 0; i--; }
      if (i < 0) {
        $("verdict").innerHTML = `<div class="done-line">Not found: the flag uses characters outside the guessed set.</div>`;
        running = false;
        return;
      }
    }
    $("tried").textContent = tried.toLocaleString();
    $("current").textContent = `CTF{${digits.map((d) => charset[d]).join("")}}`;
    setTimeout(step, 0);
  };
  step();
}

$("flagForm").addEventListener("submit", (e) => {
  e.preventDefault();
  if (!running) attack($("flag").value.trim());
});
$("strongBtn").addEventListener("click", () => {
  $("flag").value = `CTF{${ethers.hexlify(ethers.randomBytes(16)).slice(2)}}`;
});

measureRate();
