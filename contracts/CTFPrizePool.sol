// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title CTF Prize Pool
/// @notice One Capture-The-Flag competition whose prize money is held by this contract.
///         Players pay an ERC-20 entry fee, submit sealed answers (commit), open them
///         after answers close (reveal), and claim a share of the pool based on their score.
/// @dev Commit-reveal protects flags from front-running: a commitment is
///      keccak256(flag, player, salt), so it reveals nothing and cannot be reused by another player.
contract CTFPrizePool is ReentrancyGuard {
    using SafeERC20 for IERC20;

    /// @notice The stages of a competition. The organizer moves it forward, or
    ///         anyone can once the current stage's time is up.
    enum Phase { Registration, Active, Reveal, Ended, Cancelled }

    /// @notice A challenge stores only the hash of its flag, never the flag itself.
    struct Challenge {
        string name;
        bytes32 flagHash;
        uint256 points;
    }

    /// @notice The organizer of this competition.
    address public owner;
    /// @notice The ERC-20 token used for entry fees and prizes (CTFToken).
    IERC20 public token;
    /// @notice The fee each player pays to join, in token units (18 decimals).
    uint256 public entryFee;
    /// @notice The current phase of the competition.
    Phase public phase;

    /// @notice All challenges, numbered from 0.
    Challenge[] public challenges;

    /// @notice Whether an address has joined.
    mapping(address => bool) public isRegistered;
    /// @notice Every player who joined, in order.
    address[] public players;
    /// @notice Total entry fees collected.
    uint256 public prizePool;

    /// @notice Sealed answer of a player for a challenge: commitments[player][challengeId].
    mapping(address => mapping(uint256 => bytes32)) public commitments;
    /// @notice Whether a player has correctly revealed a challenge.
    mapping(address => mapping(uint256 => bool)) public solved;
    /// @notice Total points of each player.
    mapping(address => uint256) public scores;
    /// @notice Sum of all players' points.
    uint256 public totalScore;
    /// @notice Whether a player has already taken their prize or refund.
    mapping(address => bool) public hasClaimed;
    /// @notice Points of the players who already claimed (used to pay the rounding remainder).
    uint256 public claimedScore;
    /// @notice Tokens already paid out as prizes.
    uint256 public paidOut;

    /// @notice Last moment (unix time) a sealed answer is accepted.
    uint256 public commitDeadline;
    /// @notice How long players get to open their seals, in seconds.
    uint256 public revealDuration;
    /// @notice Last moment (unix time) a seal can be opened. Set when the reveal opens.
    uint256 public revealDeadline;
    /// @notice How many sealed answers were sent, and how many were opened correctly.
    uint256 public sealedCount;
    uint256 public openedCount;

    event ChallengeAdded(uint256 indexed challengeId, string name, uint256 points);
    event PlayerRegistered(address indexed player, uint256 fee);
    event PhaseChanged(Phase newPhase);
    event FlagCommitted(address indexed player, uint256 indexed challengeId);
    event FlagRevealed(address indexed player, uint256 indexed challengeId, uint256 points);
    event PrizeClaimed(address indexed player, uint256 amount);
    event Refunded(address indexed player, uint256 amount);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);

    modifier onlyOwner() {
        require(msg.sender == owner, "Not authorized");
        _;
    }

    modifier inPhase(Phase expected) {
        require(phase == expected, "Wrong phase");
        _;
    }

    /// @param tokenAddress The ERC-20 token used for fees and prizes.
    /// @param _entryFee The fee each player pays to join.
    constructor(address tokenAddress, uint256 _entryFee) {
        require(tokenAddress != address(0), "Invalid token");
        require(_entryFee > 0, "Entry fee must be greater than zero");
        owner = msg.sender;
        token = IERC20(tokenAddress);
        entryFee = _entryFee;
        phase = Phase.Registration;
    }

    /// @notice Adds a challenge. Only possible before the competition starts,
    ///         so nobody can change the rules mid-game.
    /// @param name The challenge name shown to players.
    /// @param flagHash keccak256 of the flag (the flag itself is never sent).
    /// @param points The points a correct answer earns.
    function addChallenge(string memory name, bytes32 flagHash, uint256 points)
        public onlyOwner inPhase(Phase.Registration)
    {
        require(bytes(name).length > 0, "Name required");
        require(flagHash != bytes32(0), "Flag hash required");
        require(points > 0, "Points must be greater than zero");
        challenges.push(Challenge(name, flagHash, points));
        emit ChallengeAdded(challenges.length - 1, name, points);
    }

    /// @notice Joins the competition and moves the entry fee into the pool.
    /// @dev The player must first call approve(pool, entryFee) on the token.
    ///      The organizer knows every flag, so they are not allowed to play.
    function register() public inPhase(Phase.Registration) nonReentrant {
        require(msg.sender != owner, "Organizer cannot play");
        require(!isRegistered[msg.sender], "Already registered");
        isRegistered[msg.sender] = true;
        players.push(msg.sender);
        prizePool += entryFee;
        token.safeTransferFrom(msg.sender, address(this), entryFee);
        emit PlayerRegistered(msg.sender, entryFee);
    }

    /// @notice Opens the competition: players can now submit sealed answers.
    /// @dev The deadlines are written on-chain, so the organizer cannot stretch or
    ///      freeze the game: once time is up, any player can move it forward.
    /// @param answerDuration Seconds players have to send sealed answers.
    /// @param _revealDuration Seconds players have to open their seals afterwards.
    function startCompetition(uint256 answerDuration, uint256 _revealDuration)
        public onlyOwner inPhase(Phase.Registration)
    {
        require(challenges.length > 0, "No challenges");
        require(players.length > 0, "No players");
        require(answerDuration > 0 && _revealDuration > 0, "Durations must be greater than zero");
        commitDeadline = block.timestamp + answerDuration;
        revealDuration = _revealDuration;
        phase = Phase.Active;
        emit PhaseChanged(phase);
    }

    /// @notice Submits a sealed answer for a challenge.
    /// @param challengeId The challenge number.
    /// @param commitment keccak256(abi.encodePacked(flag, playerAddress, salt)).
    function commitFlag(uint256 challengeId, bytes32 commitment)
        public inPhase(Phase.Active)
    {
        require(block.timestamp <= commitDeadline, "Answer time is over");
        require(isRegistered[msg.sender], "Not registered");
        require(challengeId < challenges.length, "Invalid challenge");
        require(commitment != bytes32(0), "Empty commitment");
        require(commitments[msg.sender][challengeId] == bytes32(0), "Already committed");
        commitments[msg.sender][challengeId] = commitment;
        sealedCount += 1;
        emit FlagCommitted(msg.sender, challengeId);
    }

    /// @notice Closes answers and opens the reveal phase.
    /// @dev The organizer may close early; after the deadline anyone may close it,
    ///      so the game can never get stuck waiting for the organizer.
    function startReveal() public inPhase(Phase.Active) {
        require(
            msg.sender == owner || block.timestamp > commitDeadline,
            "Only the organizer before the deadline"
        );
        revealDeadline = block.timestamp + revealDuration;
        phase = Phase.Reveal;
        emit PhaseChanged(phase);
    }

    /// @notice Opens a sealed answer. Points are given only if it matches the
    ///         player's own commitment AND the challenge's flag hash.
    /// @param challengeId The challenge number.
    /// @param flag The flag the player sealed.
    /// @param salt The secret random value used when sealing.
    function revealFlag(uint256 challengeId, string memory flag, bytes32 salt)
        public inPhase(Phase.Reveal)
    {
        require(block.timestamp <= revealDeadline, "Reveal time is over");
        require(challengeId < challenges.length, "Invalid challenge");
        bytes32 commitment = commitments[msg.sender][challengeId];
        require(commitment != bytes32(0), "No commitment");
        require(!solved[msg.sender][challengeId], "Already revealed");
        require(
            keccak256(abi.encodePacked(flag, msg.sender, salt)) == commitment,
            "Commitment mismatch"
        );
        require(
            keccak256(abi.encodePacked(flag)) == challenges[challengeId].flagHash,
            "Wrong flag"
        );
        solved[msg.sender][challengeId] = true;
        openedCount += 1;
        uint256 points = challenges[challengeId].points;
        scores[msg.sender] += points;
        totalScore += points;
        emit FlagRevealed(msg.sender, challengeId, points);
    }

    /// @notice Ends the competition. If nobody scored, it is cancelled instead,
    ///         so every player can get their fee back (no money gets stuck).
    ///         It can end early only when every sealed answer has already been opened
    ///         (nobody is left waiting). Otherwise nobody, not even the organizer, can end
    ///         it before the reveal deadline, so every player gets the full time.
    ///         After the deadline anyone may end it, so the prize can never get stuck.
    function endCompetition() public inPhase(Phase.Reveal) {
        require(
            block.timestamp > revealDeadline || openedCount == sealedCount,
            "Reveal time is not over yet"
        );
        if (totalScore == 0) {
            phase = Phase.Cancelled;
        } else {
            phase = Phase.Ended;
        }
        emit PhaseChanged(phase);
    }

    /// @notice Pays the caller's share: prizePool * score / totalScore.
    /// @dev Integer division can leave a few wei behind, so the last player to
    ///      claim receives whatever remains: the pool always ends at exactly zero.
    function claimPrize() public inPhase(Phase.Ended) nonReentrant {
        uint256 score = scores[msg.sender];
        require(score > 0, "No score");
        require(!hasClaimed[msg.sender], "Already claimed");

        hasClaimed[msg.sender] = true;
        claimedScore += score;
        uint256 amount;
        if (claimedScore == totalScore) {
            amount = prizePool - paidOut;               // last claimer: everything left
        } else {
            amount = (prizePool * score) / totalScore;
        }
        paidOut += amount;

        token.safeTransfer(msg.sender, amount);
        emit PrizeClaimed(msg.sender, amount);
    }

    /// @notice Cancels the competition so players can take their fees back.
    ///         Not possible once answers are being revealed.
    function cancelCompetition() public onlyOwner {
        require(
            phase == Phase.Registration || phase == Phase.Active,
            "Cannot cancel now"
        );
        phase = Phase.Cancelled;
        emit PhaseChanged(phase);
    }

    /// @notice Returns the caller's entry fee after a cancellation.
    function refund() public inPhase(Phase.Cancelled) nonReentrant {
        require(isRegistered[msg.sender], "Not registered");
        require(!hasClaimed[msg.sender], "Already refunded");
        hasClaimed[msg.sender] = true;
        token.safeTransfer(msg.sender, entryFee);
        emit Refunded(msg.sender, entryFee);
    }

    /// @notice Hands the competition to a new organizer.
    /// @dev Used by the factory: it creates the pool, then hands it to the organizer.
    function transferOwnership(address newOwner) public onlyOwner {
        require(newOwner != address(0), "Invalid owner");
        emit OwnershipTransferred(owner, newOwner);
        owner = newOwner;
    }

    /// @notice Number of challenges.
    function getChallengeCount() public view returns (uint256) {
        return challenges.length;
    }

    /// @notice Number of players.
    function getPlayerCount() public view returns (uint256) {
        return players.length;
    }
}
