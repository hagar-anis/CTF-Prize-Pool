const { expect } = require("chai");
const { ethers } = require("hardhat");

describe("7. Factory (new competitions)", function () {
  let token, factory, owner, alice;
  const FEE = ethers.parseEther("10");

  beforeEach(async function () {
    [owner, alice] = await ethers.getSigners();
    token = await ethers.deployContract("CTFToken");
    factory = await ethers.deployContract("CTFFactory", [await token.getAddress()]);
  });

  it("the organizer can create a competition and becomes its owner", async function () {
    await expect(factory.createCompetition(FEE)).to.emit(factory, "CompetitionCreated");
    const pool = await ethers.getContractAt("CTFPrizePool", await factory.latestCompetition());
    expect(await pool.owner()).to.equal(owner.address);
    expect(await pool.entryFee()).to.equal(FEE);
    expect(await pool.phase()).to.equal(0); // Registration
  });

  it("each new competition is a separate contract", async function () {
    await factory.createCompetition(FEE);
    await factory.createCompetition(ethers.parseEther("5"));
    expect(await factory.getCompetitionCount()).to.equal(2);
    expect(await factory.competitions(0)).to.not.equal(await factory.competitions(1));
  });

  it("only the organizer can create competitions", async function () {
    await expect(factory.connect(alice).createCompetition(FEE)).to.be.revertedWith("Not authorized");
  });

  it("the organizer can add an auditor", async function () {
    await expect(factory.addAuditor(alice.address))
      .to.emit(factory, "AuditorUpdated").withArgs(alice.address, true);
    expect(await factory.isAuditor(alice.address)).to.equal(true);
  });

  it("only the organizer can add auditors", async function () {
    await expect(factory.connect(alice).addAuditor(alice.address)).to.be.revertedWith("Not authorized");
  });

  it("the organizer cannot audit their own competition", async function () {
    await expect(factory.addAuditor(owner.address)).to.be.revertedWith("The organizer cannot be an auditor");
  });

  it("the organizer cannot remove an auditor", async function () {
    await factory.addAuditor(alice.address);
    // The only way out is resignAsAuditor(), and it only works for the auditor themselves
    await expect(factory.resignAsAuditor()).to.be.revertedWith("Not an auditor");
    expect(await factory.isAuditor(alice.address)).to.equal(true);
  });

  it("an auditor can step down by themselves", async function () {
    await factory.addAuditor(alice.address);
    await expect(factory.connect(alice).resignAsAuditor())
      .to.emit(factory, "AuditorUpdated").withArgs(alice.address, false);
    expect(await factory.isAuditor(alice.address)).to.equal(false);
  });

  it("only the owner can transfer a pool's ownership", async function () {
    await factory.createCompetition(FEE);
    const pool = await ethers.getContractAt("CTFPrizePool", await factory.latestCompetition());
    await expect(pool.connect(alice).transferOwnership(alice.address)).to.be.revertedWith("Not authorized");
  });
});
