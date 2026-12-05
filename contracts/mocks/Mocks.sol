// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

// Test-only mocks. Not for deployment.

contract MockToken {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    uint8 public constant decimals = 6;
    string public constant symbol = "mUSDC";
    function mint(address to, uint256 a) external { balanceOf[to] += a; }
    function approve(address s, uint256 a) external returns (bool) { allowance[msg.sender][s] = a; return true; }
    function transfer(address to, uint256 a) external returns (bool) { balanceOf[msg.sender] -= a; balanceOf[to] += a; return true; }
    function transferFrom(address f, address to, uint256 a) external returns (bool) {
        allowance[f][msg.sender] -= a; balanceOf[f] -= a; balanceOf[to] += a; return true;
    }
}

/// USDT-style token: transfer functions return nothing.
contract NoReturnToken {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    function mint(address to, uint256 a) external { balanceOf[to] += a; }
    function approve(address s, uint256 a) external { allowance[msg.sender][s] = a; }
    function transfer(address to, uint256 a) external { balanceOf[msg.sender] -= a; balanceOf[to] += a; }
    function transferFrom(address f, address to, uint256 a) external {
        allowance[f][msg.sender] -= a; balanceOf[f] -= a; balanceOf[to] += a;
    }
}

/// Minimal Chainlink-proxy-like feed (single phase).
contract MockFeed {
    struct R { int256 answer; uint256 updatedAt; }
    mapping(uint80 => R) public rounds;
    uint80 public latestId;
    function decimals() external pure returns (uint8) { return 8; }
    function description() external pure returns (string memory) { return "ETH / USD"; }
    function set(uint80 id, int256 a, uint256 t) external { rounds[id] = R(a, t); if (id > latestId) latestId = id; }
    function getRoundData(uint80 id) public view returns (uint80, int256, uint256, uint256, uint80) {
        R memory r = rounds[id];
        require(r.updatedAt != 0, "No data present");
        return (id, r.answer, r.updatedAt, r.updatedAt, id);
    }
    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80) {
        return getRoundData(latestId);
    }
}
