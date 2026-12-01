// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ERC20Burnable} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Burnable.sol";

/**
 * @title RewardVault - pays out play rewards
 * @notice Gameplay runs off-chain on the game server. The server signs an EIP-712
 *         voucher with a player's *cumulative* lifetime earnings; the vault pays the
 *         difference from what was already claimed. Cumulative vouchers make replays
 *         harmless and let the server re-issue a voucher at any time.
 *
 *         Claim tax decays linearly from MAX_TAX_BPS to 0 over TAX_DECAY since the
 *         player's last claim. Half the tax is burned, half stays in the vault for
 *         future rewards (matches packages/core config CLAIM_TAX).
 *
 *         Defence in depth: a global DAILY CAP bounds total payouts per UTC day,
 *         so a leaked signer key cannot drain the vault in one go.
 */
contract RewardVault is AccessControl, ReentrancyGuard, Pausable, EIP712 {
    using SafeERC20 for IERC20;

    bytes32 public constant SINK_ROLE = keccak256("SINK_ROLE");
    bytes32 private constant CLAIM_TYPEHASH =
        keccak256("Claim(address player,uint256 cumulativeAmount,uint256 deadline)");

    uint16 public constant MAX_TAX_BPS = 3000;
    uint256 public constant TAX_DECAY = 15 days;

    ERC20Burnable public immutable rail;
    address public signer;
    uint256 public dailyCap;

    mapping(address => uint256) public claimed;
    mapping(address => uint256) public lastClaimAt;
    mapping(uint256 => uint256) public paidOnDay;

    event Registered(address indexed player);
    event Claimed(address indexed player, uint256 gross, uint256 net, uint256 burned, uint256 recycled);
    event SinkBurned(uint256 amount, string reason);
    event SignerChanged(address signer);
    event DailyCapChanged(uint256 cap);

    error Expired();
    error BadSignature();
    error NothingToClaim();
    error DailyCapExceeded(uint256 remaining);

    constructor(address admin, ERC20Burnable rail_, address signer_, uint256 dailyCap_)
        EIP712("CryptoTrains RewardVault", "1")
    {
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        rail = rail_;
        signer = signer_;
        dailyCap = dailyCap_;
    }

    /// @notice Starts the claim-tax clock. Called once when a wallet joins the game.
    function register() external {
        if (lastClaimAt[msg.sender] == 0) {
            lastClaimAt[msg.sender] = block.timestamp;
            emit Registered(msg.sender);
        }
    }

    function taxBps(address player) public view returns (uint256) {
        uint256 last = lastClaimAt[player];
        if (last == 0) return MAX_TAX_BPS;
        uint256 elapsed = block.timestamp - last;
        if (elapsed >= TAX_DECAY) return 0;
        return (MAX_TAX_BPS * (TAX_DECAY - elapsed)) / TAX_DECAY;
    }

    function claim(uint256 cumulativeAmount, uint256 deadline, bytes calldata signature)
        external
        nonReentrant
        whenNotPaused
    {
        if (block.timestamp > deadline) revert Expired();
        bytes32 digest =
            _hashTypedDataV4(keccak256(abi.encode(CLAIM_TYPEHASH, msg.sender, cumulativeAmount, deadline)));
        if (ECDSA.recover(digest, signature) != signer) revert BadSignature();

        uint256 already = claimed[msg.sender];
        if (cumulativeAmount <= already) revert NothingToClaim();
        uint256 gross = cumulativeAmount - already;

        uint256 day = block.timestamp / 1 days;
        uint256 paid = paidOnDay[day];
        if (paid + gross > dailyCap) revert DailyCapExceeded(dailyCap - paid);
        paidOnDay[day] = paid + gross;

        uint256 tax = (gross * taxBps(msg.sender)) / 10_000;
        uint256 burned = tax / 2;
        uint256 net = gross - tax;

        claimed[msg.sender] = cumulativeAmount;
        lastClaimAt[msg.sender] = block.timestamp;

        if (burned > 0) rail.burn(burned);
        IERC20(address(rail)).safeTransfer(msg.sender, net);
        emit Claimed(msg.sender, gross, net, burned, tax - burned);
    }

    /// @notice Burns the burn-share of in-game sinks (repairs, levelling) paid from unclaimed balances.
    function sinkBurn(uint256 amount, string calldata reason) external onlyRole(SINK_ROLE) {
        rail.burn(amount);
        emit SinkBurned(amount, reason);
    }

    function setSigner(address signer_) external onlyRole(DEFAULT_ADMIN_ROLE) {
        signer = signer_;
        emit SignerChanged(signer_);
    }

    function setDailyCap(uint256 cap) external onlyRole(DEFAULT_ADMIN_ROLE) {
        dailyCap = cap;
        emit DailyCapChanged(cap);
    }

    function pause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _pause();
    }

    function unpause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _unpause();
    }

    function domainSeparator() external view returns (bytes32) {
        return _domainSeparatorV4();
    }
}
