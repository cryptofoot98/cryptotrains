// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {ERC2981} from "@openzeppelin/contracts/token/common/ERC2981.sol";
import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";

/**
 * @title TrainNFT - CryptoTrains locomotives
 * @notice Immutable "genes" (rarity, family, base rating, livery) are written once at mint.
 *         Level and lifetime mileage are mirrored on-chain by the game server so buyers
 *         on secondary markets can verify what they are buying.
 *         Royalties (ERC-2981) on secondary sales go to the treasury.
 */
contract TrainNFT is ERC721, ERC2981, AccessControl {
    bytes32 public constant MINTER_ROLE = keccak256("MINTER_ROLE");
    bytes32 public constant GAME_ROLE = keccak256("GAME_ROLE");

    /// Rarity: 0 Common, 1 Uncommon, 2 Rare, 3 Epic, 4 Legendary, 5 Mythic
    /// Family: 0 Steam, 1 Diesel, 2 Electric, 3 Maglev
    struct Genes {
        uint8 rarity;
        uint8 family;
        uint16 baseRating;
        uint32 livery;
        uint64 mintedAt;
    }

    struct Progress {
        uint8 level;
        uint32 mileage;
        uint32 refurbishments;
    }

    mapping(uint256 => Genes) private _genes;
    mapping(uint256 => Progress) private _progress;
    uint256 public totalMinted;
    string private _base;

    event TrainMinted(address indexed to, uint256 indexed id, Genes genes);
    event ProgressUpdated(uint256 indexed id, uint8 level, uint32 mileage, uint32 refurbishments);

    error InvalidGenes();
    error InvalidLevel();

    constructor(address admin, address royaltyReceiver, string memory baseURI) ERC721("CryptoTrains", "TRAIN") {
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _setDefaultRoyalty(royaltyReceiver, 500); // 5%
        _base = baseURI;
    }

    function mint(address to, uint8 rarity, uint8 family, uint16 baseRating, uint32 livery)
        external
        onlyRole(MINTER_ROLE)
        returns (uint256 id)
    {
        if (rarity > 5 || family > 3 || baseRating == 0) revert InvalidGenes();
        id = ++totalMinted;
        Genes memory g = Genes(rarity, family, baseRating, livery, uint64(block.timestamp));
        _genes[id] = g;
        _progress[id] = Progress(1, 0, 0);
        _safeMint(to, id);
        emit TrainMinted(to, id, g);
    }

    /// @notice Game server mirrors level/mileage after levelling, runs and refurbishments.
    function setProgress(uint256 id, uint8 level, uint32 mileage, uint32 refurbishments) external onlyRole(GAME_ROLE) {
        _requireOwned(id);
        if (level == 0 || level > 10) revert InvalidLevel();
        _progress[id] = Progress(level, mileage, refurbishments);
        emit ProgressUpdated(id, level, mileage, refurbishments);
    }

    function genes(uint256 id) external view returns (Genes memory) {
        _requireOwned(id);
        return _genes[id];
    }

    function progress(uint256 id) external view returns (Progress memory) {
        _requireOwned(id);
        return _progress[id];
    }

    function setBaseURI(string calldata baseURI) external onlyRole(DEFAULT_ADMIN_ROLE) {
        _base = baseURI;
    }

    function setRoyalty(address receiver, uint96 bps) external onlyRole(DEFAULT_ADMIN_ROLE) {
        _setDefaultRoyalty(receiver, bps);
    }

    function _baseURI() internal view override returns (string memory) {
        return _base;
    }

    function supportsInterface(bytes4 interfaceId)
        public
        view
        override(ERC721, ERC2981, AccessControl)
        returns (bool)
    {
        return super.supportsInterface(interfaceId);
    }
}
