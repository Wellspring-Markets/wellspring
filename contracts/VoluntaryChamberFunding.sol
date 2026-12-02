// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

interface IChamber {
    function deposit() external payable;
    function isOpen() external view returns(bool);
}
abstract contract ChamberDedication {
    IChamber public chamber;
    uint16 public dedicationBps;
    uint256 private remainder;

    function _bind(IChamber series,uint16 rate) internal {
        require(address(chamber) == address(0) && address(series).code.length != 0 && rate > 0 && rate <= 10000);
        chamber = series;
        dedicationBps = rate;
    }
    function _route(uint256 available) internal returns(uint256) {
        if (available == 0 || address(chamber) == address(0) || !chamber.isOpen()) return available;
        uint256 numerator = available * dedicationBps + remainder;
        uint256 share = numerator / 10000;
        remainder = numerator % 10000;
        if (share != 0) chamber.deposit{value:share}();
        return available-share;
    }
}

contract VoluntaryChamberFunding is ChamberDedication {
    address public immutable registry = msg.sender;
    address public immutable creator;
    address public immutable budget;
    uint256 public creatorCredit;
    constructor(address owner,address source) { creator = owner; budget = source; }
    function bind(IChamber series,uint16 rate) external {
        require(msg.sender == registry);
        _bind(series,rate);
    }
    receive() external payable {
        require(msg.sender == budget,"creator budget only");
        creatorCredit += _route(msg.value);
    }
    function withdraw(address payable to) external {
        require(msg.sender == creator && to != address(0) && creatorCredit != 0);
        uint256 amount = creatorCredit;
        creatorCredit = 0;
        (bool ok,) = to.call{value:amount}("");
        require(ok);
    }
}
