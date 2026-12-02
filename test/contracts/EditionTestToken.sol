// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
contract EditionTestToken is ERC20 {
    constructor() ERC20("IRIS","IRIS") { _mint(msg.sender,1_000_000_000 ether); }
    function issue(address to,uint256 amount) external { _mint(to,amount); }
}
