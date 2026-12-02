// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IERC721Receiver} from "@openzeppelin/contracts/token/ERC721/IERC721Receiver.sol";

interface IEditionPayout {
    function claim() external;
    function claimTo(address payable recipient) external;
    function redeem(uint256 id,uint256 minimum) external;
    function redeemTo(uint256 id,uint256 minimum,address payable recipient) external;
}

/// Test wallet accepts ERC-721s and intentionally has no native receive function.
contract EditionPayoutWallet is IERC721Receiver {
    address private immutable owner = msg.sender;

    modifier onlyOwner() {
        require(msg.sender == owner, "wallet owner only");
        _;
    }

    function onERC721Received(address,address,uint256,bytes calldata) external pure returns (bytes4) {
        return IERC721Receiver.onERC721Received.selector;
    }

    function claim(IEditionPayout series) external onlyOwner { series.claim(); }

    function claimTo(IEditionPayout series,address payable recipient) external onlyOwner {
        series.claimTo(recipient);
    }

    function redeem(IEditionPayout series,uint256 id,uint256 minimum) external onlyOwner {
        series.redeem(id,minimum);
    }

    function redeemTo(IEditionPayout series,uint256 id,uint256 minimum,address payable recipient) external onlyOwner {
        series.redeemTo(id,minimum,recipient);
    }
}
