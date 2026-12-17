// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @title CTF Token
/// @notice The ERC-20 token of the platform: players pay entry fees with it
///         and receive their prizes in it.
/// @dev Inherits the standard ERC-20 functions (totalSupply, balanceOf, transfer,
///      approve, transferFrom, allowance) from OpenZeppelin.
contract CTFToken is ERC20 {
    /// @notice The account that deployed the token and can mint new tokens.
    address public owner;

    /// @notice Tokens given by the faucet: 100 CTF (tokens have 18 decimals, like ETH).
    uint256 public constant FAUCET_AMOUNT = 100 * 10 ** 18;

    /// @notice Whether an address has already used the faucet.
    mapping(address => bool) public hasClaimedFaucet;

    /// @notice Emitted when someone receives tokens from the faucet.
    event FaucetUsed(address indexed user, uint256 amount);

    modifier onlyOwner() {
        require(msg.sender == owner, "Not authorized");
        _;
    }

    /// @notice Sets the token's name and symbol; the deployer becomes the owner.
    constructor() ERC20("CTF Token", "CTF") {
        owner = msg.sender;
    }

    /// @notice Creates new tokens (for example, to fund a sponsor prize).
    /// @param to The address that receives the tokens.
    /// @param amount The amount, in token units (18 decimals).
    function mint(address to, uint256 amount) public onlyOwner {
        require(to != address(0), "Invalid address");
        require(amount > 0, "Invalid amount");
        _mint(to, amount);
    }

    /// @notice Gives the caller 100 test tokens, once per address.
    /// @dev Checks-effects-interactions: the caller is marked as "claimed"
    ///      BEFORE the tokens are minted (the lesson from The DAO's reentrancy attack).
    function faucet() public {
        require(!hasClaimedFaucet[msg.sender], "Faucet already used");
        hasClaimedFaucet[msg.sender] = true;
        _mint(msg.sender, FAUCET_AMOUNT);
        emit FaucetUsed(msg.sender, FAUCET_AMOUNT);
    }
}
