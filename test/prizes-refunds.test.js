const { expect } = require("chai");
const { time } = require("@nomicfoundation/hardhat-network-helpers");
const { ethers } = require("hardhat");
const {
  deployFixture, registerAllAndStart, makeCommitment,
  WEB_FLAG, CRYPTO_FLAG, SALT_ALICE, SALT_BOB,
} = require("./helpers");

describe("5. Prizes", function () {
  let token, pool, poolAddress, alice, bob, carol;

  beforeEach(async function () {
    ({ token, pool, poolAddress, alice, bob, carol } = await deployFixture());
    await registerAllAndStart(pool, [alice, bob, carol]); // pool = 30 tokens
    await pool.connect(alice).commitFlag(0, makeCommitment(WEB_FLAG, alice.address, SALT_ALICE));
    await pool.connect(bob).commitFlag(1, makeCommitment(CRYPTO_FLAG, bob.address, SALT_BOB));
    await pool.startReveal();
    await pool.connect(alice).revealFlag(0, WEB_FLAG, SALT_ALICE);  // 300 points
    await pool.connect(bob).revealFlag(1, CRYPTO_FLAG, SALT_BOB);   // 100 points
    await time.increase(3601);   // wait for the reveal deadline
    await pool.endCompetition();
  });

  it("splits the pool by score (300 : 100)", async function () {
    // Alice: 30 * 300 / 400 = 22.5 tokens, Bob: 30 * 100 / 400 = 7.5 tokens
    await expect(pool.connect(alice).claimPrize())
      .to.emit(pool, "PrizeClaimed")
      .withArgs(alice.address, ethers.parseEther("22.5"));
    await pool.connect(bob).claimPrize();

    expect(await token.balanceOf(alice.address)).to.equal(ethers.parseEther("112.5")); // 90 + 22.5
    expect(await token.balanceOf(bob.address)).to.equal(ethers.parseEther("97.5"));    // 90 + 7.5
    expect(await token.balanceOf(poolAddress)).to.equal(0); // pool is empty
  });

  it("rejects claiming twice", async function () {
    await pool.connect(alice).claimPrize();
    await expect(pool.connect(alice).claimPrize()).to.be.revertedWith("Already claimed");
  });

  it("a player with zero points gets nothing", async function () {
    await expect(pool.connect(carol).claimPrize()).to.be.revertedWith("No score");
  });
});

describe("5b. Rounding remainder", function () {
  it("the pool always pays out completely, even when the split isn't exact", async function () {
    const { token, pool, poolAddress, alice, bob, carol } = await deployFixture();
    await registerAllAndStart(pool, [alice, bob, carol]);               // pool = 30 CTF
    const saltA = ethers.id("a"), saltB0 = ethers.id("b0"), saltB1 = ethers.id("b1");
    await pool.connect(alice).commitFlag(0, makeCommitment(WEB_FLAG, alice.address, saltA));
    await pool.connect(bob).commitFlag(0, makeCommitment(WEB_FLAG, bob.address, saltB0));
    await pool.connect(bob).commitFlag(1, makeCommitment(CRYPTO_FLAG, bob.address, saltB1));
    await pool.startReveal();
    await pool.connect(alice).revealFlag(0, WEB_FLAG, saltA);          // Alice: 300
    await pool.connect(bob).revealFlag(0, WEB_FLAG, saltB0);           // Bob: 300
    await pool.connect(bob).revealFlag(1, CRYPTO_FLAG, saltB1);        // Bob: 400 total
    await time.increase(3601);   // wait for the reveal deadline
    await pool.endCompetition();

    // 30 CTF * 300 / 700 is not a whole number of wei, so a remainder appears
    await pool.connect(alice).claimPrize();
    await pool.connect(bob).claimPrize();                              // last claimer gets the rest
    expect(await token.balanceOf(poolAddress)).to.equal(0);
    expect(await pool.paidOut()).to.equal(await pool.prizePool());
  });
});

describe("6. Cancel and refund", function () {
  let token, pool, alice, bob, carol;

  beforeEach(async function () {
    ({ token, pool, alice, bob, carol } = await deployFixture());
  });

  it("owner can cancel and players get their fee back", async function () {
    await pool.connect(alice).register();
    await pool.cancelCompetition();
    await pool.connect(alice).refund();
    expect(await token.balanceOf(alice.address)).to.equal(ethers.parseEther("100"));
  });

  it("rejects refunding twice", async function () {
    await pool.connect(alice).register();
    await pool.cancelCompetition();
    await pool.connect(alice).refund();
    await expect(pool.connect(alice).refund()).to.be.revertedWith("Already refunded");
  });

  it("if nobody scores, ending the competition cancels it (no stuck money)", async function () {
    await registerAllAndStart(pool, [alice, bob, carol]);
    await pool.startReveal();
    await time.increase(3601);   // wait for the reveal deadline
    await pool.endCompetition();
    expect(await pool.phase()).to.equal(4); // 4 = Cancelled
    await pool.connect(bob).refund();
    expect(await token.balanceOf(bob.address)).to.equal(ethers.parseEther("100"));
  });
});
