// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "./CTFPrizePool.sol";

/// @title CTF Factory
/// @notice Lets the organizer start new competitions from the website and keeps
///         the list of approved auditors.
/// @dev Every competition is a separate CTFPrizePool contract, so a new competition
///      can never touch the money of an old one (unclaimed prizes stay claimable).
contract CTFFactory {
    /// @notice The organizer, who can create competitions and add auditors.
    address public owner;
    /// @notice The ERC-20 token used by every competition.
    address public token;
    /// @notice Every competition ever created, oldest first.
    address[] public competitions;

    /// @notice Approved auditors, who verify that competitions are fair.
    /// @dev The organizer can ADD auditors but never remove them, so nobody can
    ///      silence the people who check the organizer. Auditors can step down themselves.
    mapping(address => bool) public isAuditor;

    event CompetitionCreated(uint256 indexed competitionId, address pool, uint256 entryFee);
    event AuditorUpdated(address indexed account, bool allowed);

    modifier onlyOwner() {
        require(msg.sender == owner, "Not authorized");
        _;
    }

    /// @param tokenAddress The ERC-20 token every competition will use.
    constructor(address tokenAddress) {
        require(tokenAddress != address(0), "Invalid token");
        owner = msg.sender;
        token = tokenAddress;
    }

    /// @notice Deploys a brand-new competition and hands it to the organizer.
    /// @param entryFee The fee players will pay to join.
    /// @return The address of the new CTFPrizePool contract.
    function createCompetition(uint256 entryFee) public onlyOwner returns (address) {
        // 1. Deploy a new prize pool contract (the factory is its first owner)
        CTFPrizePool pool = new CTFPrizePool(token, entryFee);
        // 2. Hand the new pool over to the organizer
        pool.transferOwnership(msg.sender);
        // 3. Remember it
        competitions.push(address(pool));
        emit CompetitionCreated(competitions.length - 1, address(pool), entryFee);
        return address(pool);
    }

    /// @notice Approves an auditor. The organizer cannot audit themselves.
    /// @param account The wallet to approve.
    function addAuditor(address account) public onlyOwner {
        require(account != address(0), "Invalid address");
        require(account != owner, "The organizer cannot be an auditor");
        require(!isAuditor[account], "Already an auditor");
        isAuditor[account] = true;
        emit AuditorUpdated(account, true);
    }

    /// @notice Lets an auditor step down. This is the only way to stop being an auditor.
    function resignAsAuditor() public {
        require(isAuditor[msg.sender], "Not an auditor");
        isAuditor[msg.sender] = false;
        emit AuditorUpdated(msg.sender, false);
    }

    /// @notice Number of competitions created.
    function getCompetitionCount() public view returns (uint256) {
        return competitions.length;
    }

    /// @notice The current (newest) competition.
    function latestCompetition() public view returns (address) {
        require(competitions.length > 0, "No competitions yet");
        return competitions[competitions.length - 1];
    }
}
