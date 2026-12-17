// Plays a full competition on the deployed contracts and prints
// how every transaction changes the contract's state.
// (Uses the free test accounts of the local Hardhat node.)
//
// Run:  npx hardhat run scripts/interact.js --network localhost
const { ethers, network } = require("hardhat");
const fs = require("fs");
const path = require("path");

const PHASES = ["Registration", "Active", "Reveal", "Ended", "Cancelled"];
const fmt = (wei) => ethers.formatEther(wei);

async function main() {
  const file = path.join(__dirname, "..", "deployments", `${network.name}.json`);
  const addresses = JSON.parse(fs.readFileSync(file, "utf8"));

  const [owner, alice, bob] = await ethers.getSigners();
  const token = await ethers.getContractAt("CTFToken", addresses.CTFToken);
  // Always play the newest competition created by the factory
  const factory = await ethers.getContractAt("CTFFactory", addresses.CTFFactory);
  const poolAddress = await factory.latestCompetition();
  const pool = await ethers.getContractAt("CTFPrizePool", poolAddress);

  async function showState(title) {
    console.log(`\n=== ${title} ===`);
    console.log(`Phase:        ${PHASES[Number(await pool.phase())]}`);
    console.log(`Prize pool:   ${fmt(await pool.prizePool())} CTF collected, ${fmt(await token.balanceOf(poolAddress))} CTF still in the contract`);
    console.log(`Alice:        ${fmt(await token.balanceOf(alice.address))} CTF, score ${await pool.scores(alice.address)}`);
    console.log(`Bob:          ${fmt(await token.balanceOf(bob.address))} CTF, score ${await pool.scores(bob.address)}`);
    console.log("");
  }

  // Sends a transaction and prints its receipt (status, gas, events)
  async function send(label, txPromise) {
    try {
      const tx = await txPromise;
      const receipt = await tx.wait();
      const events = receipt.logs
        .map((log) => {
          for (const c of [pool, token]) {
            try { return c.interface.parseLog(log).name; } catch {}
          }
          return null;
        })
        .filter(Boolean);
      console.log(`✔ ${label} | block ${receipt.blockNumber} | gas ${receipt.gasUsed} | events: ${events.join(", ") || "-"}`);
    } catch (err) {
      const text = err.reason || err.shortMessage || err.message;
      const match = text.match(/reason string '([^']+)'/);
      const reason = match ? match[1] : text;
      console.log(`✘ ${label} | REVERTED: ${reason}`);
    }
  }

  await showState("Start");

  // --- Registration phase ---
  const fee = await pool.entryFee();
  for (const [name, player] of [["Alice", alice], ["Bob", bob]]) {
    if (!(await token.hasClaimedFaucet(player.address))) {
      await send(`${name} uses the faucet`, token.connect(player).faucet());
    }
    await send(`${name} approves the pool`, token.connect(player).approve(poolAddress, fee));
    await send(`${name} registers`, pool.connect(player).register());
  }
  await showState("After registration");
  // 30 minutes to send sealed answers, 20 seconds to open them (short, so this demo is quick)
  const REVEAL_SECONDS = 20;
  await send("Owner starts the competition", pool.connect(owner).startCompetition(30 * 60, REVEAL_SECONDS));

  // --- Active phase: sealed answers ---
  const saltAlice = ethers.hexlify(ethers.randomBytes(32));
  const saltBob = ethers.hexlify(ethers.randomBytes(32));
  const commit = (flag, addr, salt) =>
    ethers.solidityPackedKeccak256(["string", "address", "bytes32"], [flag, addr, salt]);

  await send("Alice commits challenge 0", pool.connect(alice).commitFlag(0, commit("CTF{c00kies_are_tasty}", alice.address, saltAlice)));
  await send("Bob commits challenge 2", pool.connect(bob).commitFlag(2, commit("CTF{wireshark_sees_all}", bob.address, saltBob)));
  await send("Bob commits a WRONG flag on challenge 1", pool.connect(bob).commitFlag(1, commit("CTF{guess}", bob.address, saltBob)));
  await send("Owner opens the Reveal phase", pool.connect(owner).startReveal());

  // --- Reveal phase ---
  await send("Alice reveals challenge 0", pool.connect(alice).revealFlag(0, "CTF{c00kies_are_tasty}", saltAlice));
  await send("Bob reveals challenge 2", pool.connect(bob).revealFlag(2, "CTF{wireshark_sees_all}", saltBob));
  await send("Bob reveals the WRONG flag on challenge 1", pool.connect(bob).revealFlag(1, "CTF{guess}", saltBob));
  await showState("After reveal");

  // --- Ended phase: prizes ---
  await send("Owner tries to end the competition EARLY", pool.connect(owner).endCompetition());
  console.log(`\nWaiting ${REVEAL_SECONDS} seconds for the reveal deadline...`);
  await new Promise((r) => setTimeout(r, (REVEAL_SECONDS + 3) * 1000));
  await send("Owner ends the competition after the deadline", pool.connect(owner).endCompetition());
  await send("Alice claims her prize", pool.connect(alice).claimPrize());
  await send("Bob claims his prize", pool.connect(bob).claimPrize());
  await send("Alice tries to claim AGAIN", pool.connect(alice).claimPrize());
  await showState("Final state");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
