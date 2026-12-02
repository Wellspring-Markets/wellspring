// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
import "./GiftChamber.sol";

interface IPublisherSafe {
    function masterCopy() external view returns(address);
    function getThreshold() external view returns(uint256);
    function getOwners() external view returns(address[] memory);
    function getModulesPaginated(address start,uint256 size) external view returns(address[] memory,address);
    function getStorageAt(uint256 offset,uint256 length) external view returns(bytes memory);
}

/// Verifies the initial publisher custody policy before any Gift can be created.
contract GiftChamberFactoryV2 is GiftChamberFactory {
    // Published Safe v1.4.1 artifacts, also independently pinned in the release tool.
    bytes32 private constant PROXY = 0xd7d408ebcd99b2b70be43e20253d6d92a8ea8fab29bd3be7f55b10032331fb4c;
    bytes32 private constant SINGLETON = 0x1fe2df852ba3299d6534ef416eefa406e56ced995bca886ab7a553e6d0c5e1c4;
    address public immutable tradingKeeper;
    constructor(GiftVerifier authority,IPublisherSafe safe,address keeper)
        GiftChamberFactory(authority,address(safe)) {
        require(address(safe).codehash == PROXY && safe.masterCopy().codehash == SINGLETON, "publisher implementation");
        require(keeper != address(0) && address(safe) != keeper && safe.getThreshold() == 2, "publisher threshold");
        address[] memory owners = safe.getOwners();
        require(owners.length == 3, "publisher owners");
        for (uint256 i; i < owners.length; ++i) {
            require(owners[i] != keeper && owners[i] != authority.signer(), "publisher separation");
        }
        (address[] memory modules,address next) = safe.getModulesPaginated(address(1),1);
        require(modules.length == 0 && next == address(1), "publisher module");
        require(_emptySlot(safe,"guard_manager.guard.address") && _emptySlot(safe,"fallback_manager.handler.address"),
            "publisher extensions");
        tradingKeeper = keeper;
    }
    function _emptySlot(IPublisherSafe safe,string memory slot) private view returns(bool) {
        return abi.decode(safe.getStorageAt(uint256(keccak256(bytes(slot))),1),(bytes32)) == bytes32(0);
    }
}
