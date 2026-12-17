const { expect } = require("chai");
const { ethers } = require("hardhat");
const {
  deployFixture, registerAllAndStart, makeCommitment,
  WEB_FLAG, CRYPTO_FLAG, SALT_ALICE, SALT_BOB,
} = require("./helpers");

describe("4. Reveal (opening the answers)", function () {
  let pool, alice, bob, carol;

  beforeEach(async function () {
    ({ pool, alice, bob, carol } = await deployFixture());
    await registerAllAndStart(pool, [alice, bob, carol]);
    await pool.connect(alice).commitFlag(0, makeCommitment(WEB_FLAG, alice.address, SALT_ALICE));
    await pool.connect(bob).commitFlag(1, makeCommitment(CRYPTO_FLAG, bob.address, SALT_BOB));
  });

  it("cannot reveal before the owner starts the Reveal phase", async function () {
    await expect(
      pool.connect(alice).revealFlag(0, WEB_FLAG, SALT_ALICE)
    ).to.be.revertedWith("Wrong phase");
  });

  it("correct reveal gives the points", async function () {
    await pool.startReveal();
    await expect(pool.connect(alice).revealFlag(0, WEB_FLAG, SALT_ALICE))
      .to.emit(pool, "FlagRevealed")
      .withArgs(alice.address, 0, 300);
    expect(await pool.scores(alice.address)).to.equal(300);
  });

  it("FRONT-RUNNING BLOCKED: copying someone else's commitment does not work", async function () {
    // Carol copies Alice's sealed answer during the competition
    const alicesCommitment = await pool.commitments(alice.address, 0);
    await pool.connect(carol).commitFlag(0, alicesCommitment);

    await pool.startReveal();
    // Carol even learns the flag and salt, but her address is different
    await expect(
      pool.connect(carol).revealFlag(0, WEB_FLAG, SALT_ALICE)
    ).to.be.revertedWith("Commitment mismatch");
  });

  it("rejects the wrong salt", async function () {
    await pool.startReveal();
    await expect(
      pool.connect(alice).revealFlag(0, WEB_FLAG, ethers.id("wrong-salt"))
    ).to.be.revertedWith("Commitment mismatch");
  });

  it("rejects a wrong flag", async function () {
    const wrongFlag = "CTF{guess}";
    await pool.connect(carol).commitFlag(0, makeCommitment(wrongFlag, carol.address, SALT_ALICE));
    await pool.startReveal();
    await expect(
      pool.connect(carol).revealFlag(0, wrongFlag, SALT_ALICE)
    ).to.be.revertedWith("Wrong flag");
  });

  it("rejects revealing twice", async function () {
    await pool.startReveal();
    await pool.connect(alice).revealFlag(0, WEB_FLAG, SALT_ALICE);
    await expect(
      pool.connect(alice).revealFlag(0, WEB_FLAG, SALT_ALICE)
    ).to.be.revertedWith("Already revealed");
  });

  it("only the organizer can close answers before the deadline", async function () {
    await expect(pool.connect(alice).startReveal()).to.be.revertedWith("Only the organizer before the deadline");
  });
});