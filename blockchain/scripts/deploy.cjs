const fs = require('node:fs');
const path = require('node:path');
const { ethers, artifacts } = require('hardhat');

async function main() {
  const [deployer] = await ethers.getSigners();
  const registrar = process.env.KONTUR_REGISTRAR || deployer.address;
  if (!ethers.isAddress(registrar) || registrar === ethers.ZeroAddress) throw new Error('Invalid registrar address');
  const contract = await ethers.deployContract('DocumentRegistry', [registrar]);
  await contract.waitForDeployment();
  const receipt = await contract.deploymentTransaction().wait();
  const address = await contract.getAddress();
  const code = await ethers.provider.getCode(address);
  const genesis = await ethers.provider.getBlock(0);
  const artifact = await artifacts.readArtifact('DocumentRegistry');
  const deployment = { chainId: Number((await ethers.provider.getNetwork()).chainId), address, registrar: ethers.getAddress(registrar), rpcUrl: 'http://127.0.0.1:8545', genesisHash: genesis.hash, deploymentBlock: receipt.blockNumber, deploymentBlockHash: receipt.blockHash, deploymentTx: receipt.hash, runtimeCodeHash: ethers.keccak256(code), abi: artifact.abi };
  const data = path.resolve(__dirname, '../../data'); fs.mkdirSync(data, { recursive: true });
  const target = path.join(data, 'deployment.json'); const temporary = target + '.tmp';
  fs.writeFileSync(temporary, JSON.stringify(deployment, null, 2)); fs.renameSync(temporary, target);
  console.log(`DocumentRegistry deployed at ${address}; chain 31337; registrar ${registrar}`);
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
