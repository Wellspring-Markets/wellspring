// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

// Local test fixture. Simulates a market, fee splitter and Chamber sink.
contract ExampleMarket {
    uint256 public fees;
    uint256 public chamberCredit;
    function hook() external view returns(address) { return address(this); }
    function poolManager() external view returns(address) { return address(this); }
    function recipientOf(bytes32) external view returns(address) { return address(this); }
    function poolKey(bytes32) external view returns(address,address,uint24,int24,address) {
        return (address(0),address(this),0,200,address(this));
    }
    function poolId() external view returns(bytes32) {
        return keccak256(abi.encode(address(0),address(this),uint24(0),int24(200),address(this)));
    }
    function accrue() external payable { fees += msg.value; }
    function distribute() external view returns(uint256) { return fees; }
    function owed(address) external view returns(uint256) { return fees; }
    function collect(address payable to,uint256 amount) external returns(uint256) {
        fees -= amount;
        (bool ok,) = to.call{value:amount}("");
        require(ok);
        return amount;
    }
    function isOpen() external pure returns(bool) { return true; }
    function deposit() external payable { chamberCredit += msg.value; }
}
