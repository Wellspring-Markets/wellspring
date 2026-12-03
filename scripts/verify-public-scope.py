"""Check the five public launch pins and the scope of tracked release files."""
import hashlib
import json
from pathlib import Path
import subprocess

root = Path(__file__).resolve().parents[1]
release = json.loads((root / "ops/elysium-mainnet.json").read_bytes())
pins = release["previousFactories"] + [release]
factories = "".join(pin["factory"].lower() for pin in pins)
if len(pins) != 5 or hashlib.sha256(factories.encode()).hexdigest() != "a4c413ecceeb90c29aa74a4927d776e0065b5464b937601d84bf5f75124c09df":
    raise SystemExit("Unexpected launch factory list")
for pin in pins:
    if set(pin) & {"keeper", "treasury", "publisher", "deployer", "vault", "admin"}:
        raise SystemExit("Private roles in launch manifest")
files = subprocess.check_output(["git", "ls-files", "-z"], cwd=root).decode().split("\0")
historical = {
    "deployed/v1-v2/Wellspring.sol",
    "deployed/v1-v2/WellspringV2.sol",
    "deployed/v3-v4/WeeklyStaking.sol",
    "deployed/v3-v4/Wellspring.sol",
    "deployed/v3-v4/WellspringV2.sol",
    "deployed/v3-v4/WellspringV3.sol",
    "deployed/v3-v4/WellspringV4.sol",
    "deployed/v5/WellspringV2.sol",
    "deployed/v5/WellspringV4.sol",
    "deployed/v5/WellspringV5.sol",
}
if not historical.issubset(files):
    raise SystemExit("Missing historical contract source")
for name in filter(None, files):
    path = Path(name)
    if (name.startswith(("evidence/releases/", "out/", "website/dist/"))
            or (path.suffix == ".sol" and path.name.startswith("Wellspring") and name not in historical)
            or path.suffix == ".bin" or path.name.startswith(".env")):
        raise SystemExit("Unexpected file in public release")
print(json.dumps({"publicScopeVerified": True, "launchFactoryCount": len(pins)}))
