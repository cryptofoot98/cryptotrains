// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ERC20Burnable} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Burnable.sol";
import {TrainNFT} from "./TrainNFT.sol";

/**
 * @title Depot - sells train crates for RAIL
 * @notice Two-step purchase so the buyer cannot choose their randomness:
 *           1. buyCrate()  pays and records the current block
 *           2. openCrate() after REVEAL_DELAY blocks, seeds from a block hash the buyer
 *              could not know when paying
 *         This is fine for a testnet/prototype. For mainnet, replace the seed with
 *         Chainlink VRF (or equivalent) so validators cannot withhold blocks to reroll.
 *
 *         Crate revenue split (matches packages/core config DEPOT):
 *           50% burned, 40% to the RewardVault (recycled to players), 10% treasury.
 */
contract Depot is AccessControl, ReentrancyGuard, Pausable {
    using SafeERC20 for IERC20;

    bytes32 public constant PRICE_ROLE = keccak256("PRICE_ROLE");

    uint256 public constant REVEAL_DELAY = 2;
    uint16 public constant BURN_BPS = 5000;
    uint16 public constant POOL_BPS = 4000;
    // treasury gets the remainder (1000 bps)

    /// Max change per price update, so a compromised price keeper cannot dump crates for free.
    uint16 public constant MAX_PRICE_STEP_BPS = 2000;
    uint256 public constant MIN_UPDATE_INTERVAL = 1 hours;

    // Cumulative rarity thresholds in basis points: 50/27/13/6/3/1 %
    uint16[6] public RARITY_CUMULATIVE = [5000, 7700, 9000, 9600, 9900, 10000];
    uint16[6] public RATING_MIN = [100, 140, 180, 220, 260, 300];
    uint16 public constant RATING_SPAN = 40;

    ERC20Burnable public immutable rail;
    TrainNFT public immutable trains;
    address public rewardVault;
    address public treasury;

    uint256 public cratePrice; // in RAIL wei
    uint256 public lastPriceUpdate;

    struct Order {
        address buyer;
        uint64 blockNumber;
        bool opened;
    }

    Order[] public orders;

    event CrateBought(uint256 indexed orderId, address indexed buyer, uint256 price);
    event CrateOpened(uint256 indexed orderId, uint256 indexed trainId, uint8 rarity);
    event OrderReanchored(uint256 indexed orderId, uint64 blockNumber);
    event PriceUpdated(uint256 price);

    error PriceTooHigh(uint256 price);
    error PriceStepTooLarge();
    error PriceUpdateTooSoon();
    error NotBuyer();
    error AlreadyOpened();
    error TooEarly();

    constructor(
        address admin,
        ERC20Burnable rail_,
        TrainNFT trains_,
        address rewardVault_,
        address treasury_,
        uint256 initialPrice
    ) {
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(PRICE_ROLE, admin);
        rail = rail_;
        trains = trains_;
        rewardVault = rewardVault_;
        treasury = treasury_;
        cratePrice = initialPrice;
        lastPriceUpdate = block.timestamp;
    }

    /// @param maxPrice slippage guard: revert if the price moved above what the buyer saw.
    function buyCrate(uint256 maxPrice) external nonReentrant whenNotPaused returns (uint256 orderId) {
        uint256 price = cratePrice;
        if (price > maxPrice) revert PriceTooHigh(price);

        IERC20(address(rail)).safeTransferFrom(msg.sender, address(this), price);
        uint256 toBurn = (price * BURN_BPS) / 10_000;
        uint256 toPool = (price * POOL_BPS) / 10_000;
        rail.burn(toBurn);
        IERC20(address(rail)).safeTransfer(rewardVault, toPool);
        IERC20(address(rail)).safeTransfer(treasury, price - toBurn - toPool);

        orderId = orders.length;
        orders.push(Order(msg.sender, uint64(block.number), false));
        emit CrateBought(orderId, msg.sender, price);
    }

    function openCrate(uint256 orderId) external nonReentrant returns (uint256 trainId) {
        Order storage o = orders[orderId];
        if (o.buyer != msg.sender) revert NotBuyer();
        if (o.opened) revert AlreadyOpened();
        uint256 revealBlock = o.blockNumber + REVEAL_DELAY;
        if (block.number <= revealBlock) revert TooEarly();

        bytes32 bh = blockhash(revealBlock);
        if (bh == bytes32(0)) {
            // Older than 256 blocks: re-anchor to a fresh future block instead of
            // falling back to a predictable seed.
            o.blockNumber = uint64(block.number);
            emit OrderReanchored(orderId, o.blockNumber);
            return 0;
        }
        o.opened = true;

        uint256 seed = uint256(keccak256(abi.encode(bh, orderId, msg.sender)));
        (uint8 rarity, uint8 family, uint16 rating, uint32 livery) = rollGenes(seed);
        trainId = trains.mint(msg.sender, rarity, family, rating, livery);
        emit CrateOpened(orderId, trainId, rarity);
    }

    /// @notice Pure gene roll from a seed (exposed for tests and off-chain verification).
    function rollGenes(uint256 seed) public view returns (uint8 rarity, uint8 family, uint16 rating, uint32 livery) {
        uint256 r = seed % 10_000;
        while (r >= RARITY_CUMULATIVE[rarity]) ++rarity;
        rating = RATING_MIN[rarity] + uint16((seed >> 32) % RATING_SPAN);
        family = uint8((seed >> 64) % 4);
        livery = uint32(seed >> 96);
    }

    /// @notice Keeper sets the crate price in RAIL from a TWAP so the crate costs ~$40.
    function setCratePrice(uint256 newPrice) external onlyRole(PRICE_ROLE) {
        if (block.timestamp < lastPriceUpdate + MIN_UPDATE_INTERVAL) revert PriceUpdateTooSoon();
        uint256 old = cratePrice;
        uint256 maxDelta = (old * MAX_PRICE_STEP_BPS) / 10_000;
        if (newPrice > old + maxDelta || newPrice + maxDelta < old) revert PriceStepTooLarge();
        cratePrice = newPrice;
        lastPriceUpdate = block.timestamp;
        emit PriceUpdated(newPrice);
    }

    function ordersCount() external view returns (uint256) {
        return orders.length;
    }

    function setRecipients(address rewardVault_, address treasury_) external onlyRole(DEFAULT_ADMIN_ROLE) {
        rewardVault = rewardVault_;
        treasury = treasury_;
    }

    function pause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _pause();
    }

    function unpause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _unpause();
    }
}
