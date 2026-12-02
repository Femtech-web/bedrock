# OpenZeppelin Contracts 5.6.1 (subset)

The 15 files that `utils/cryptography/signers/MultiSignerERC7913.sol` imports, copied unmodified from the npm package `@openzeppelin/contracts@5.6.1`. Baseline D (`src/baselines/MultiSignerBaseline.sol`) uses them. MIT licensed by OpenZeppelin; see the SPDX header in each file.

To check that nothing was changed, from this directory:

```sh
npm pack @openzeppelin/contracts@5.6.1 && tar xzf openzeppelin-contracts-5.6.1.tgz
(cd package && shasum -a 256 -c ../SHA256SUMS)
```
