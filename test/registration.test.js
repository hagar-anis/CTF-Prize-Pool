const { expect } = require("chai");
const { ethers } = require("hardhat");
const { deployFixture, hashFlag, ENTRY_FEE } = require("./helpers");

describe("2. Setup and registration", function () {
  let token, pool, poolAddress, owner, alice, bob;

  beforeEach(async function () {
    ({ token, pool, poolAddress, owner, alice, bob } = await deployFixture());
  });

  it("the organizer cannot play in their own competition", async function () {
    await expect(pool.connect(owner).register()).to.be.revertedWith("Organizer cannot play");
  });

  it("starts in the Registration phase with 2 challenges", async function () {
    expect(await pool.phase()).to.equal(0); // 0 = Registration
    expect(await pool.getChallengeCount()).to.equal(2);
  });

  it("only the owner can add challenges", async function () {
    await expect(
      pool.connect(alice).addChallenge("Hack", hashFlag("x"), 50)
    ).to.be.revertedWith("Not authorized");
  });

  it("registering moves the entry fee into the pool", async function () {
    await expect(pool.connect(alice).register())
      .to.emit(pool, "PlayerRegistered")
      .withArgs(alice.address, ENTRY_FEE);

    expect(await pool.prizePool()).to.equal(ENTRY_FEE);
    expect(await token.balanceOf(poolAddress)).to.equal(ENTRY_FEE);
    expect(await token.balanceOf(alice.address)).to.equal(ethers.parseEther("90"));
  });

  it("rejects registering twice", async function () {
    await pool.connect(alice).register();
    await expect(pool.connect(alice).register()).to.be.revertedWith("Already registered");
  });

  it("rejects registering without approving the tokens first", async function () {
    await token.connect(alice).approve(poolAddress, 0); // remove the permission
    await expect(pool.connect(alice).register()).to.be.reverted;
  });

  it("rejects registering after the competition started", async function () {
    await pool.connect(alice).register();
    await pool.startCompetition(3600, 3600);
    await expect(pool.connect(bob).register()).to.be.revertedWith("Wrong phase");
  });

  it("cannot start the competition with no players", async function () {
    await expect(pool.startCompetition(3600, 3600)).to.be.revertedWith("No players");
  });
});
