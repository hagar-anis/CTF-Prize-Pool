// Shared setup used by all the test files.
const { ethers } = require("hardhat");

const ENTRY_FEE = ethers.parseEther("10"); // 10 CTF tokens
const WEB_FLAG = "CTF{web_is_fun}";
const CRYPTO_FLAG = "CTF{crypto_rocks}";
const SALT_ALICE = ethers.id("alice-secret");
const SALT_BOB = ethers.id("bob-secret");

// Builds a commitment exactly like the contract does:
// keccak256(abi.encodePacked(flag, playerAddress, salt))
function makeCommitment(flag, playerAddress, salt) {
  return ethers.solidityPackedKeccak256(
    ["string", "address", "bytes32"],
    [flag, playerAddress, salt]
  );
}

// The hash of a flag, stored when a challenge is added
function hashFlag(flag) {
  return ethers.keccak256(ethers.toUtf8Bytes(flag));
}

// Deploys fresh contracts, adds 2 challenges, and gives
// Alice, Bob and Carol 100 tokens each (already approved for the pool).
async function deployFixture() {
  const [owner, alice, bob, carol, outsider] = await ethers.getSigners();

  const token = await ethers.deployContract("CTFToken");
  const pool = await ethers.deployContract("CTFPrizePool", [
    await token.getAddress(),
    ENTRY_FEE,
  ]);
  const poolAddress = await pool.getAddress();

  await pool.addChallenge("Web 101", hashFlag(WEB_FLAG), 300);
  await pool.addChallenge("Crypto 101", hashFlag(CRYPTO_FLAG), 100);

  for (const player of [alice, bob, carol]) {
    await token.connect(player).faucet();
    await token.connect(player).approve(poolAddress, ENTRY_FEE);
  }

  return { token, pool, poolAddress, owner, alice, bob, carol, outsider };
}

// Registers Alice, Bob and Carol, then starts the competition.
async function registerAllAndStart(pool, players) {
  for (const player of players) {
    await pool.connect(player).register();
  }
  await pool.startCompetition(3600, 3600);
}

module.exports = {
  ENTRY_FEE, WEB_FLAG, CRYPTO_FLAG, SALT_ALICE, SALT_BOB,
  makeCommitment, hashFlag, deployFixture, registerAllAndStart,
};