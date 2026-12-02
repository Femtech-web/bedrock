#!/usr/bin/env python3
"""Re-read every live claim from diana, read-only.

- Every transaction recorded in docs/results/ and deployments/diana/: it exists,
  succeeded, and used the recorded gas in the recorded block.
- Every transaction the docs link to is one of those, and any gas figure beside
  it in a README table matches the chain.
- The public challenge: A and B are empty, C holds what the README says, C is in
  Recovery mode, and a primary signature is refused there right now.
- The balance change of each challenge transaction, read at its block.

Sends nothing. Writes docs/results/verify-live.json. Needs curl and Foundry's `cast`.
"""
import glob
import json
import os
import re
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
RPC = os.environ.get("QORE_EVM_RPC", "https://evm-testnet.qore.host")
OUT = ROOT / "docs" / "results" / "verify-live.json"
QOR = 10**18
DOCS = ["README.md", "challenge/README.md", *sorted(glob.glob("docs/*.md", root_dir=ROOT))]


def rpc(method, params):
    # curl rather than urllib: it uses the system's certificates on every platform.
    body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params})
    out = subprocess.run(
        ["curl", "-sS", "--max-time", "30", "-H", "Content-Type: application/json", "-d", body, RPC],
        capture_output=True, text=True, check=True,
    ).stdout
    return json.loads(out)


def cast(*args):
    return subprocess.run(["cast", *args], capture_output=True, text=True, check=True).stdout.strip()


def balance(address, block="latest"):
    return int(rpc("eth_getBalance", [address, block if block == "latest" else hex(block)])["result"], 16)


def recorded_transactions():
    found = {}

    def walk(o, src):
        if isinstance(o, dict):
            h = o.get("hash")
            if isinstance(h, str) and re.fullmatch(r"0x[0-9a-fA-F]{64}", h):
                found.setdefault(h.lower(), {"source": src, **{k: o.get(k) for k in ("label", "gasUsed", "block")}})
            for v in o.values():
                walk(v, src)
        elif isinstance(o, list):
            for v in o:
                walk(v, src)

    for f in sorted(glob.glob("docs/results/**/*.json", root_dir=ROOT, recursive=True)) + sorted(
        glob.glob("deployments/diana/*.json", root_dir=ROOT)
    ):
        if f.endswith("verify-live.json"):
            continue
        walk(json.loads((ROOT / f).read_text()), f)
    return found


def main():
    checks = []

    def check(name, ok, detail):
        checks.append({"check": name, "pass": bool(ok), "detail": detail})
        print(f"{'PASS' if ok else 'FAIL'}  {name}: {detail}")

    recorded = recorded_transactions()
    receipts = {}
    for h, rec in recorded.items():
        r = rpc("eth_getTransactionReceipt", [h])["result"]
        receipts[h] = r
        if r is None:
            check(f"tx {h[:10]}…", False, f"not found on chain ({rec['source']})")
            continue
        gas, block = int(r["gasUsed"], 16), int(r["blockNumber"], 16)
        ok = r["status"] == "0x1" and str(gas) == str(rec["gasUsed"]) and (rec["block"] is None or str(block) == str(rec["block"]))
        check(f"tx {h[:10]}…", ok, f"{rec['label']}: status {r['status']}, gas {gas} (recorded {rec['gasUsed']}), block {block}")

    for doc in DOCS:
        for line in (ROOT / doc).read_text().splitlines():
            for h in re.findall(r"/tx/(0x[0-9a-fA-F]{64})", line):
                h = h.lower()
                r = receipts.get(h) or rpc("eth_getTransactionReceipt", [h])["result"]
                cells = [c.strip() for c in line.strip().strip("|").split("|")] if line.startswith("|") else []
                stated = re.fullmatch(r"[\d,]+", cells[-1]) and int(cells[-1].replace(",", "")) if cells else None
                gas = int(r["gasUsed"], 16) if r else None
                ok = h in recorded and r is not None and r["status"] == "0x1" and (not stated or stated == gas)
                check(f"{doc} cites {h[:10]}…", ok, f"recorded: {h in recorded}, gas {gas}" + (f", stated {stated}" if stated else ""))

    deployed = {}
    for h, rec in recorded.items():
        r = receipts.get(h)
        if r and r.get("contractAddress"):
            deployed.setdefault(r["contractAddress"].lower(), int(r["gasUsed"], 16))
    for doc in DOCS:
        for line in (ROOT / doc).read_text().splitlines():
            for a in re.findall(r"/address/(0x[0-9a-fA-F]{40})", line):
                code = rpc("eth_getCode", [a, "latest"])["result"]
                stated = re.search(r"([\d,]+) to deploy", line)
                gas = deployed.get(a.lower())
                ok = len(code) > 2 and (not stated or int(stated.group(1).replace(",", "")) == gas)
                check(f"{doc} links {a[:10]}…", ok, f"code {len(code) // 2 - 1} bytes, deploy gas {gas}" + (f", stated {stated.group(1)}" if stated else ""))

    ch = json.loads((ROOT / "deployments/diana/challenge.json").read_text())
    readme = (ROOT / "README.md").read_text()
    c_holds = re.search(r"C still holds ([\d.]+) QOR", readme)
    expected = {"A": 0, "B": 0, "C": round(float(c_holds.group(1)) * QOR) if c_holds else None}
    for k in "ABC":
        got = balance(ch[k])
        check(f"challenge {k} balance", got == expected[k], f"{got / QOR} QOR (README: {expected[k] / QOR if expected[k] is not None else 'n/a'})")

    c = ch["C"]
    mode = int(cast("call", c, "mode()(uint8)", "--rpc-url", RPC))
    epoch = int(cast("call", c, "epoch()(uint64)", "--rpc-url", RPC).split()[0])
    check("challenge C mode", mode == 1 and epoch == 1, f"mode {mode} (1 = Recovery), epoch {epoch}")
    primary_key = json.loads((ROOT / "challenge/keys.json").read_text())["C_primary"]["publicKey"]
    data = cast(
        "calldata",
        "payout(address,uint256,(uint64,bytes,bytes,bytes,bytes))",
        "0x000000000000000000000000000000000000dEaD",
        "1",
        f"(18446744073709551615,{primary_key},0x01,0x,0x)",
    )
    res = rpc("eth_call", [{"to": c, "data": data}, "latest"])
    revert = (res.get("error") or {}).get("data", "")
    want = cast("sig", "PrimaryUnavailable()")
    check("challenge C refuses a primary signature now", revert.startswith(want), f"revert {revert[:10] or res.get('error')} (PrimaryUnavailable = {want})")

    for h, rec in recorded.items():
        if rec["source"] != "docs/results/challenge-live.json":
            continue
        r = receipts[h]
        block = int(r["blockNumber"], 16)
        before, after = balance(r["to"], block - 1), balance(r["to"], block)
        check(f"balance change {h[:10]}…", True, f"{r['to']} {before / QOR} → {after / QOR} QOR at block {block} ({rec['label']})")

    OUT.write_text(json.dumps({
        "checkedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "rpc": RPC,
        "latestBlock": int(rpc("eth_blockNumber", [])["result"], 16),
        "passed": sum(c["pass"] for c in checks),
        "failed": sum(not c["pass"] for c in checks),
        "checks": checks,
    }, indent=2) + "\n")
    print(f"{sum(c['pass'] for c in checks)} passed, {sum(not c['pass'] for c in checks)} failed")
    return 1 if any(not c["pass"] for c in checks) else 0


if __name__ == "__main__":
    sys.exit(main())
