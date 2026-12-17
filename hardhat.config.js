require("@nomicfoundation/hardhat-toolbox");

module.exports = {
  solidity: "0.8.20",
  // Gas report: shows the gas cost of every function when you run
  //   PowerShell:  $env:REPORT_GAS="true"; npx hardhat test
  gasReporter: {
    enabled: process.env.REPORT_GAS === "true",
    currency: "USD",
    offline: true,
  },
};
