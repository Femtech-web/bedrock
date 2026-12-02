# Bedrock — application-level cryptographic continuity for QoreChain.
# `make verify` runs every offline check; `make help` lists the rest.

EVM := contracts/evm
BIN := .bin/bedrock-lms
RFC := third_party/rfc8554.txt
CHROME ?= /Applications/Google Chrome.app/Contents/MacOS/Google Chrome


.PHONY: audit-bundle help verify verify-live web sdk sdk-live sdk-fresh sdk-registry build test test-evm test-signer signer tools rfc-check vectors mutants gas fmt live-probe live-deploy live-drill accounts featured clean

help:
	@echo "make verify        offline: RFC vectors via lms-go, Foundry suite, signer tests, tool typecheck, SDK on a local chain"
	@echo "make sdk           SDK: ABI matches the build, typecheck, full prepare/sign/submit cycle on anvil with the Go signer"
	@echo "make sdk-live      SDK read-only checks against diana (drill vault, its receipts, challenge vault C)"
	@echo "make sdk-fresh     pack the SDK, install it into an empty project, use the library, CLI and Solidity sources"
	@echo "make sdk-registry  the same checks on the published package, installed from npm"
	@echo "make test-evm      Foundry tests (vectors, properties, core rules, scenarios, invariants, baselines)"
	@echo "make test-signer   Go keystore tests with the race detector"
	@echo "make mutants       re-plant the three documented defects; each must fail the suite -> docs/results/mutants.json"
	@echo "make vectors       re-extract RFC 8554 vectors (hash-pinned) and regenerate lms-go corpora"
	@echo "make gas           LMS gas per parameter set -> docs/results/g1-lms-gas.json"
	@echo "make accounts      show testnet roles, balances, PQC keys and windows"
	@echo "make verify-live   read-only: re-read every recorded transaction, cited gas figure and challenge balance from diana"
	@echo "make live-probe    read-only: check diana executes every opcode Bedrock's bytecode uses"
	@echo "make live-deploy   deploy to diana and measure G1/G2 live (needs funded, registered owner + window)"
	@echo "make live-drill    run the G3 incident drill on diana"
	@echo "make audit-bundle  regenerate the flattened sources for the QCAI review"
	@echo "make featured      render docs/assets/featured.png from featured.html (headless Chrome)"
	@echo "make web           check web/data matches docs/results, typecheck and build the static site into web/out"

verify: rfc-check test-evm test-signer tools sdk
	@echo "verify: all offline checks passed"

build: signer
	cd $(EVM) && forge build

signer:
	cd signer && go build -o ../$(BIN) ./cmd/bedrock-lms

test: test-evm test-signer

test-evm:
	cd $(EVM) && forge test

test-signer:
	cd signer && go vet ./... && go test -race -count=1 ./...

tools:
	cd tools && pnpm install --frozen-lockfile && pnpm -s typecheck

rfc-check: signer
	$(BIN) rfc-check --vectors fixtures/rfc8554/vectors.json

vectors: signer
	python3 -I scripts/validation/rfc8554_vectors.py --rfc $(RFC) --out fixtures/rfc8554/vectors.json
	$(BIN) rfc-check --vectors fixtures/rfc8554/vectors.json
	$(BIN) diff-vectors --out fixtures/lmsgo/vectors.json
	$(BIN) tall-vectors --out fixtures/lmsgo/tall.json
	$(BIN) gas-vectors --out fixtures/lmsgo/gas.json
	cd signer && go run ./cmd/review-vectors ../$(EVM)/test/review/ReviewVectors.sol

mutants:
	python3 -I scripts/validation/mutants.py

verify-live:
	cd $(EVM) && forge build
	cd tools && pnpm install --frozen-lockfile
	python3 -I scripts/validation/verify-live.py
	cd tools && pnpm -s manifest check

sdk:
	cd $(EVM) && forge build
	cd sdk && pnpm install --frozen-lockfile
	cd sdk && pnpm -s check-abi && pnpm -s typecheck && pnpm -s test

sdk-live: sdk
	cd sdk && pnpm -s test:live

sdk-fresh: sdk
	sdk/scripts/fresh-project.sh

sdk-registry:
	sdk/scripts/fresh-project.sh --registry

web:
	cd web && pnpm install --frozen-lockfile
	cd web && pnpm -s check-data && pnpm -s typecheck && pnpm -s build

gas:
	cd $(EVM) && forge test --match-contract LMSGasTest -vv

fmt:
	cd $(EVM) && forge fmt
	cd signer && gofmt -w .

accounts:
	cd tools && pnpm -s accounts list

live-probe: build
	cd tools && pnpm -s probe

live-deploy: live-probe
	cd tools && pnpm -s contracts:deploy

live-drill:
	cd tools && pnpm -s drill

audit-bundle:
	cd $(EVM) && for c in src/examples/BedrockVault.sol src/examples/BedrockDirectory.sol src/verify/LMSVerifier.sol src/verify/MLDSAVerifier.sol; do \
		forge flatten $$c -o ../../docs/audit/flattened/$$(basename $$c .sol).flat.sol; done
	cd $(EVM) && printf '%s\n' '// SPDX-License-Identifier: MIT' 'pragma solidity 0.8.28;' \
		'import "../src/examples/BedrockVault.sol";' 'import "../src/examples/BedrockDirectory.sol";' \
		'import "../src/verify/LMSVerifier.sol";' 'import "../src/verify/MLDSAVerifier.sol";' 'import "../src/verify/HSS.sol";' > cache/QcaiInput.sol && \
		forge flatten cache/QcaiInput.sol -o ../../docs/audit/qcai-input.sol && rm cache/QcaiInput.sol

featured:
	"$(CHROME)" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=1 --window-size=1600,900 \
		--screenshot="$(CURDIR)/docs/assets/featured.png" "file://$(CURDIR)/docs/assets/featured.html" 2>/dev/null

clean:
	cd $(EVM) && forge clean
	rm -rf .bin
