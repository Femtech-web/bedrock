"""Re-plant the three defects named in docs/guarantees.md and check the Foundry
suite catches each one. Sources are always restored, even on failure.

    python3 -I scripts/validation/mutants.py      (or: make mutants)
"""

import json
import shutil
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
EVM = ROOT / "contracts" / "evm"
OUT = ROOT / "docs" / "results" / "mutants.json"
# Tests that write results; a mutated run must not leave its numbers behind.
WRITTEN = [ROOT / "docs" / "results" / "baselines.json", ROOT / "docs" / "results" / "g1-lms-gas.json"]

MUTANTS = [
    {
        "name": "recovery root not charged",
        "file": "src/core/BedrockCore.sol",
        "find": "            _recoveryUsage.charge(_activePolicy, amount);\n",
        "replace": "",
    },
    {
        "name": "withdrawal paid to the caller",
        "file": "src/examples/BedrockVault.sol",
        "find": "        _send(w.owner, w.amount);\n",
        "replace": "        _send(msg.sender, w.amount);\n",
    },
    {
        "name": "voided obligations stay binding",
        "file": "src/core/BedrockCore.sol",
        "find": "        return readyAt <= epochEndedAt[stampedEpoch];\n",
        "replace": "        return true;\n",
    },
]


def forge_test():
    run = subprocess.run(["forge", "test", "--json"], cwd=EVM, capture_output=True, text=True)
    start = run.stdout.find("{")
    if start < 0:
        return run.returncode or 1, ["(build failed)"], run.stderr[-400:]
    suites = json.loads(run.stdout[start:])
    statuses = {
        name.split("(")[0]: result["status"]
        for suite in suites.values()
        for name, result in suite["test_results"].items()
    }
    failed = sorted(n for n, s in statuses.items() if s != "Success")
    summary = f"{len(statuses) - len(failed)} tests passed, {len(failed)} failed"
    return run.returncode, failed, summary


def main():
    code, failed, summary = forge_test()
    if code != 0:
        sys.exit(f"baseline suite does not pass ({summary}); fix that first")
    print(f"baseline: {summary}")

    results = []
    for m in MUTANTS:
        path = EVM / m["file"]
        original = path.read_text()
        if original.count(m["find"]) != 1:
            sys.exit(f"{m['name']}: target line not found exactly once in {m['file']}")
        saved = {p: p.read_bytes() for p in WRITTEN}
        try:
            path.write_text(original.replace(m["find"], m["replace"]))
            code, failed, summary = forge_test()
        finally:
            path.write_text(original)
            for p, data in saved.items():
                p.write_bytes(data)
            shutil.rmtree(EVM / "cache" / "invariant" / "failures", ignore_errors=True)
        caught = code != 0 and bool(failed)
        results.append({"mutant": m["name"], "file": m["file"], "caught": caught, "failingTests": failed, "suite": summary})
        print(f"{'CAUGHT' if caught else 'MISSED'}  {m['name']}: {len(failed)} failing tests ({', '.join(failed[:4])}{'…' if len(failed) > 4 else ''})")

    # The last run compiled a mutant; leave artifacts that match the real source.
    subprocess.run(["forge", "build"], cwd=EVM, capture_output=True, check=True)

    OUT.write_text(json.dumps({
        "ranAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "method": "each defect applied alone to the source, full forge test suite run, source restored",
        "mutants": results,
        "allCaught": all(r["caught"] for r in results),
    }, indent=2) + "\n")
    if not all(r["caught"] for r in results):
        sys.exit(1)


if __name__ == "__main__":
    main()
