import { DeployFunction } from "hardhat-deploy/types";
import { HardhatRuntimeEnvironment } from "hardhat/types";

const func: DeployFunction = async function (hre: HardhatRuntimeEnvironment) {
  const { deployer } = await hre.getNamedAccounts();
  const { deploy } = hre.deployments;
  const d = await deploy("LiqBid", { from: deployer, log: true });
  console.log(`LiqBid contract: ${d.address}`);
};
export default func;
func.id = "deploy_liqbid";
func.tags = ["LiqBid"];
