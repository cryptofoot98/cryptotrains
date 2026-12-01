// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC20Burnable} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Burnable.sol";
import {ERC20Permit} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Permit.sol";

/**
 * @title RAIL - the CryptoTrains token
 * @notice Fixed supply. The whole supply is minted once at deployment to the allocation
 *         wallets (reward vault, treasury, vesting contracts, liquidity) and can never be
 *         minted again. Burns are the only supply change after deployment.
 */
contract RailToken is ERC20, ERC20Burnable, ERC20Permit {
    uint256 public constant MAX_SUPPLY = 1_000_000_000 ether;

    error LengthMismatch();
    error WrongTotal(uint256 total);

    constructor(address[] memory recipients, uint256[] memory amounts)
        ERC20("CryptoTrains Rail", "RAIL")
        ERC20Permit("CryptoTrains Rail")
    {
        if (recipients.length != amounts.length) revert LengthMismatch();
        uint256 total;
        for (uint256 i; i < recipients.length; ++i) {
            _mint(recipients[i], amounts[i]);
            total += amounts[i];
        }
        if (total != MAX_SUPPLY) revert WrongTotal(total);
    }
}
