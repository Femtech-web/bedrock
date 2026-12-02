// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC7913SignatureVerifier} from "../../src/interfaces/IERC7913SignatureVerifier.sol";
import {LMSVerifier} from "../../src/verify/LMSVerifier.sol";
import {VerifyStatus} from "../../src/verify/VerifyStatus.sol";
import {ReviewHarness} from "./ReviewHarness.sol";
import {ReviewVectors as V} from "./ReviewVectors.sol";

/// Independent cryptographic review of Bedrock's RFC 8554 verifier.
/// Expectations come from RFC 8554 (Sections 3-6, Algorithms 4b/6a, HSS 6.3)
/// and from fresh lms-go verdicts embedded in ReviewVectors.sol.
contract CryptoReviewTest is Test {
    ReviewHarness internal h;
    LMSVerifier internal adapter;

    bytes4 internal constant MAGIC = IERC7913SignatureVerifier.verify.selector;
    bytes4 internal constant REJECT = 0xffffffff;

    function setUp() public {
        h = new ReviewHarness();
        adapter = new LMSVerifier();
    }

    // ------------------------------------------------------------------
    // Helpers
    // ------------------------------------------------------------------

    function _p(uint256 ot) internal pure returns (uint256) {
        if (ot == 1) return 265;
        if (ot == 2) return 133;
        if (ot == 3) return 67;
        if (ot == 4) return 34;
        revert("ots");
    }

    function _h(uint256 lt) internal pure returns (uint256) {
        return (lt - 4) * 5;
    }

    function _st(bytes memory k, bytes memory m, bytes memory s) internal view returns (VerifyStatus) {
        return h.lms(k, m, s);
    }

    function _is(VerifyStatus got, VerifyStatus want, string memory label) internal pure {
        assertEq(uint8(got), uint8(want), label);
    }

    function _setU32(bytes memory b, uint256 off, uint32 v) internal pure {
        for (uint256 j = 0; j < 4; ++j) {
            b[off + j] = bytes1(uint8(v >> (24 - 8 * j)));
        }
    }

    function _u32(bytes memory b, uint256 off) internal pure returns (uint32 v) {
        for (uint256 j = 0; j < 4; ++j) {
            v = (v << 8) | uint8(b[off + j]);
        }
    }

    function _slice(bytes memory b, uint256 from, uint256 to) internal pure returns (bytes memory out) {
        out = new bytes(to - from);
        for (uint256 i = from; i < to; ++i) {
            out[i - from] = b[i];
        }
    }

    function _resize(bytes memory b, uint256 n) internal pure returns (bytes memory out) {
        out = new bytes(n);
        for (uint256 i = 0; i < n && i < b.length; ++i) {
            out[i] = b[i];
        }
    }

    function _fmp() internal pure returns (uint256 p) {
        assembly {
            p := mload(0x40)
        }
    }

    function _setFmp(uint256 p) internal pure {
        assembly {
            mstore(0x40, p)
        }
    }

    function _word(bytes memory d, uint256 pos) internal pure returns (uint256 v) {
        assembly {
            v := mload(add(add(d, 32), pos))
        }
    }

    function _setWord(bytes memory d, uint256 pos, uint256 v) internal pure {
        assembly {
            mstore(add(add(d, 32), pos), v)
        }
    }

    /// Mirror of the generator's mutation kinds (see ReviewVectors.sol header).
    function _apply(uint8 kind, uint32 a, uint32 b, bytes memory pub, bytes memory m, bytes memory s)
        internal
        pure
        returns (bytes memory, bytes memory, bytes memory)
    {
        pub = bytes.concat(pub);
        m = bytes.concat(m);
        s = bytes.concat(s);
        if (kind == 1) {
            _setU32(s, a, b);
        } else if (kind == 2) {
            _setU32(pub, a, b);
        } else if (kind == 3) {
            s[a] = s[a] ^ bytes1(uint8(b));
        } else if (kind == 4) {
            pub[a] = pub[a] ^ bytes1(uint8(b));
        } else if (kind == 5) {
            m[a] = m[a] ^ bytes1(uint8(b));
        } else if (kind == 6) {
            s = _resize(s, a);
        } else if (kind == 7) {
            bytes memory tail = new bytes(a);
            for (uint256 i = 0; i < a; ++i) {
                tail[i] = 0xab;
            }
            s = bytes.concat(s, tail);
        } else if (kind == 8) {
            pub = _resize(pub, a);
        } else if (kind == 9) {
            m = _resize(m, a);
        } else if (kind == 10) {
            for (uint256 i = 0; i < 32; ++i) {
                (s[a + i], s[b + i]) = (s[b + i], s[a + i]);
            }
        } else {
            require(kind == 0, "kind");
        }
        return (pub, m, s);
    }

    /// Applies mutation j of vector i and requires Bedrock's verdict to equal
    /// lms-go's. Returns whether Bedrock accepted.
    function _mutationAgrees(uint256 i, V.Vec memory v, bytes memory muts, uint256 j)
        internal
        view
        returns (bool bedrock)
    {
        uint8 kind = uint8(muts[j]);
        uint32 a = _u32(muts, j + 1);
        uint32 b = _u32(muts, j + 5);
        (bytes memory k, bytes memory m, bytes memory s) = _apply(kind, a, b, v.pub, v.message, v.sig);
        bedrock = h.lms(k, m, s) == VerifyStatus.Valid;
        if (bedrock != (muts[j + 9] != 0)) {
            revert(
                string.concat(
                    "verdict differs from lms-go: vector ",
                    vm.toString(i),
                    " kind ",
                    vm.toString(kind),
                    " a ",
                    vm.toString(a),
                    " b ",
                    vm.toString(b)
                )
            );
        }
    }

    /// Applies every lms-go-judged mutation of the matrix vectors selected by
    /// (ots type, LMS type range) and requires Bedrock's verdict to equal lms-go's.
    function _differential(uint256 ot, uint256 ltMin, uint256 ltMax)
        internal
        view
        returns (uint256 vectors, uint256 checked, uint256 accepted)
    {
        for (uint256 i = 0; i < V.MATRIX_LENGTH; ++i) {
            uint256 mark = _fmp();
            V.Vec memory v = V.matrix(i);
            if (v.otsType == ot && v.lmsType >= ltMin && v.lmsType <= ltMax) {
                ++vectors;
                bytes memory muts = v.mutations;
                uint256 inner = _fmp();
                for (uint256 j = 0; j < muts.length; j += 10) {
                    if (_mutationAgrees(i, v, muts, j)) ++accepted;
                    ++checked;
                    _setFmp(inner);
                }
            }
            _setFmp(mark);
        }
    }

    function _checkDifferential(uint256 ot, uint256 ltMin, uint256 ltMax) internal {
        (uint256 vectors, uint256 checked, uint256 accepted) = _differential(ot, ltMin, ltMax);
        assertGt(vectors, 0);
        // Exactly the unmutated triple of each vector is accepted, by both.
        assertEq(accepted, vectors, "accepted count");
        emit log_named_uint("lms-go verdicts matched", checked);
    }

    // ------------------------------------------------------------------
    // 1. Supported parameter sets (RFC 8554 Tables 1 and 2)
    // ------------------------------------------------------------------

    /// All 20 SHA-256/M32 x SHA-256/N32 pairs verify, each height at its last
    /// leaf q = 2^h - 1 (H25 included), q = 0 and alternating-bit leaves,
    /// with message lengths 0, 1, 31, 32, 33, 63, 64, 65 and 1000.
    function test_matrix_allTwentySupportedPairsVerify_lastLeafEveryHeight() public view {
        uint256 pairs;
        uint256 lastLeafHeights;
        uint256 adapterChecked;
        for (uint256 i = 0; i < V.MATRIX_LENGTH; ++i) {
            uint256 mark = _fmp();
            V.Vec memory v = V.matrix(i);
            uint256 hgt = _h(v.lmsType);
            _is(_st(v.pub, v.message, v.sig), VerifyStatus.Valid, string.concat("matrix ", vm.toString(i)));
            pairs |= 1 << ((v.lmsType - 5) * 4 + v.otsType - 1);
            if (v.q == (1 << hgt) - 1) lastLeafHeights |= 1 << (v.lmsType - 5);
            assertEq(v.sig.length, 44 + 32 * _p(v.otsType) + 32 * hgt, "RFC signature length");
            if (v.message.length == 32) {
                assertEq(adapter.verify(v.pub, bytes32(v.message), v.sig), MAGIC);
                ++adapterChecked;
            }
            _setFmp(mark);
        }
        assertEq(pairs, (1 << 20) - 1, "every LMS x LM-OTS pair");
        assertEq(lastLeafHeights, 0x1f, "last leaf of H5, H10, H15, H20, H25");
        assertGt(adapterChecked, 0);
    }

    // ------------------------------------------------------------------
    // 2. Differential against lms-go (9,245 structured mutations)
    // ------------------------------------------------------------------

    function test_differential_lmsgo_W1() public {
        _checkDifferential(1, 5, 9);
    }

    function test_differential_lmsgo_W2() public {
        _checkDifferential(2, 5, 9);
    }

    function test_differential_lmsgo_W4() public {
        _checkDifferential(3, 5, 9);
    }

    function test_differential_lmsgo_W8_H5toH10() public {
        _checkDifferential(4, 5, 6);
    }

    function test_differential_lmsgo_W8_H15() public {
        _checkDifferential(4, 7, 7);
    }

    function test_differential_lmsgo_W8_H20toH25() public {
        _checkDifferential(4, 8, 9);
    }

    // ------------------------------------------------------------------
    // 3. Typecodes (RFC 8554 Section 3.2 / 4.1 / 5.1; SP 800-208 additions)
    // ------------------------------------------------------------------

    /// The key and the signature carry the same candidate typecode, so a type
    /// mismatch cannot be what rejects it: anything outside 5..9 / 1..4 must
    /// be refused as unsupported (SHA-256/192 0x0A-0x0E / 0x05-0x08, SHAKE
    /// 0x0F-0x18 / 0x09-0x10, zero, high-bit and all-ones values included).
    function test_typecodeSweep_onlyTwentyPairsAreSupported() public view {
        V.Vec memory v = V.matrix(2); // H5 / W4, q = 0
        uint256 lmsOff = 40 + 32 * 67;
        uint32[6] memory high = [uint32(0x105), 0x10005, 0x1000005, 0x80000005, 0xfffffff5, 0xffffffff];
        for (uint256 t = 0; t < 0x20 + high.length; ++t) {
            uint32 code = t < 0x20 ? uint32(t) : high[t - 0x20];
            bytes memory k = bytes.concat(v.pub);
            bytes memory s = bytes.concat(v.sig);
            _setU32(k, 0, code);
            _setU32(s, lmsOff, code);
            VerifyStatus st = _st(k, v.message, s);
            if (code == 5) _is(st, VerifyStatus.Valid, "own LMS type");
            else if (code >= 6 && code <= 9) _is(st, VerifyStatus.SignatureLength, "other height, same bytes");
            else _is(st, VerifyStatus.UnsupportedLmsType, string.concat("LMS typecode ", vm.toString(code)));

            k = bytes.concat(v.pub);
            s = bytes.concat(v.sig);
            _setU32(k, 4, code);
            _setU32(s, 4, code);
            st = _st(k, v.message, s);
            if (code == 3) _is(st, VerifyStatus.Valid, "own LM-OTS type");
            else if (code >= 1 && code <= 4) assertTrue(st != VerifyStatus.Valid, "other width, same bytes");
            else _is(st, VerifyStatus.UnsupportedOtsType, string.concat("LM-OTS typecode ", vm.toString(code)));
        }
    }

    /// RFC 8554 binds typecodes only through lengths and the root. A key and
    /// signature relabelled consistently (H10 -> H5 with the path cut, H5 ->
    /// H10 with the path padded, W4 -> W8 with y cut) are well-formed for
    /// their new type and must still fail at the root.
    function test_typeRelabelWithConsistentLengthsFailsAtRoot() public view {
        V.Vec memory v10 = V.matrix(8); // H10 / W4, q = 0
        uint256 lmsOff = 40 + 32 * 67;
        bytes memory k = bytes.concat(v10.pub);
        _setU32(k, 0, 5);
        bytes memory s = _slice(v10.sig, 0, lmsOff + 4 + 32 * 5);
        _setU32(s, lmsOff, 5);
        _is(_st(k, v10.message, s), VerifyStatus.RootMismatch, "H10 read as H5");

        V.Vec memory v5 = V.matrix(2); // H5 / W4, q = 0
        k = bytes.concat(v5.pub);
        _setU32(k, 0, 6);
        s = bytes.concat(v5.sig, new bytes(32 * 5));
        _setU32(s, lmsOff, 6);
        _is(_st(k, v5.message, s), VerifyStatus.RootMismatch, "H5 read as H10");

        k = bytes.concat(v5.pub);
        _setU32(k, 4, 4);
        s = bytes.concat(_slice(v5.sig, 0, 40 + 32 * 34), _slice(v5.sig, lmsOff, v5.sig.length));
        _setU32(s, 4, 4);
        _is(_st(k, v5.message, s), VerifyStatus.RootMismatch, "W4 read as W8");
    }

    /// lms-go accepts these SHA-256/192 (M24/N24) signatures; Bedrock does not
    /// support those sets and must refuse them explicitly, never as valid.
    function test_sha256_192_setsValidInLmsGoAreRejectedExplicitly() public view {
        for (uint256 c = 0; c < 2; ++c) {
            (bytes memory pub, bytes memory m, bytes memory s) =
                c == 0 ? V.unsupportedM24H5N24W4() : V.unsupportedM24H5N24W8();
            assertEq(pub.length, 48, "M24 key is 24 + m bytes");
            _is(_st(pub, m, s), VerifyStatus.PublicKeyLength, "48-byte M24 key");
            bytes memory padded = bytes.concat(pub, new bytes(8));
            _is(_st(padded, m, s), VerifyStatus.UnsupportedLmsType, "M24 type padded to 56 bytes");
            _setU32(padded, 0, 5);
            _is(_st(padded, m, s), VerifyStatus.UnsupportedOtsType, "N24 OTS under an M32 type");
            if (m.length == 32) assertEq(adapter.verify(pub, bytes32(m), s), REJECT);
        }
    }

    // ------------------------------------------------------------------
    // 4. Leaf index (RFC 8554 Algorithm 6a step 2j: q < 2^h)
    // ------------------------------------------------------------------

    function test_leafIndexBoundary_everyHeight() public view {
        for (uint256 i = 0; i < V.MATRIX_LENGTH; ++i) {
            uint256 mark = _fmp();
            V.Vec memory v = V.matrix(i);
            uint256 hgt = _h(v.lmsType);
            if (v.q == (1 << hgt) - 1) {
                uint32[4] memory bad =
                    [uint32(1 << hgt), uint32((1 << hgt) + v.q), uint32(v.q | (1 << 31)), type(uint32).max];
                for (uint256 j = 0; j < bad.length; ++j) {
                    bytes memory s = bytes.concat(v.sig);
                    _setU32(s, 0, bad[j]);
                    _is(_st(v.pub, v.message, s), VerifyStatus.LeafOutOfRange, string.concat("q ", vm.toString(bad[j])));
                }
            }
            _setFmp(mark);
        }
    }

    // ------------------------------------------------------------------
    // 5. Authentication path and identifier (RFC 8554 Section 5.4.2, 6a step 3-4)
    // ------------------------------------------------------------------

    function test_authPath_siblingOrderAndForeignPaths() public view {
        bytes memory keyA = V.realAPub();
        bytes memory m = V.realMessage();
        bytes memory a0 = V.realA0();
        bytes memory a1 = V.realA1();
        uint256 pathOff = 40 + 32 * 67 + 4;
        _is(_st(keyA, m, a0), VerifyStatus.Valid, "A0");
        _is(_st(keyA, m, a1), VerifyStatus.Valid, "A1");
        _is(_st(keyA, m, V.realA2()), VerifyStatus.Valid, "A2");
        _is(_st(keyA, m, V.realA31()), VerifyStatus.Valid, "A31");
        // Siblings share every ancestor but the first.
        assertEq(keccak256(_slice(a0, pathOff + 32, a0.length)), keccak256(_slice(a1, pathOff + 32, a1.length)));

        // Leaf 0's OTS with leaf 1's path.
        bytes memory s = bytes.concat(_slice(a0, 0, pathOff), _slice(a1, pathOff, a1.length));
        _is(_st(keyA, m, s), VerifyStatus.RootMismatch, "path of another leaf");
        // Leaf 1's OTS and path, relabelled as leaf 0.
        s = bytes.concat(a1);
        _setU32(s, 0, 0);
        _is(_st(keyA, m, s), VerifyStatus.RootMismatch, "leaf index relabelled");
        // Leaf 0's OTS carried into leaf 1's index and path.
        s = bytes.concat(_slice(a1, 0, 4), _slice(a0, 4, pathOff), _slice(a1, pathOff, a1.length));
        _is(_st(keyA, m, s), VerifyStatus.RootMismatch, "OTS moved to another leaf");
        // Path in reverse order.
        s = _slice(a0, 0, pathOff);
        for (uint256 i = 5; i > 0; --i) {
            s = bytes.concat(s, _slice(a0, pathOff + 32 * (i - 1), pathOff + 32 * i));
        }
        _is(_st(keyA, m, s), VerifyStatus.RootMismatch, "reversed path");

        // Tree B shares I with tree A but has its own seed.
        bytes memory keyB = V.realBPub();
        bytes memory b0 = V.realB0();
        _is(_st(keyB, m, b0), VerifyStatus.Valid, "B0 under B");
        _is(_st(keyA, m, b0), VerifyStatus.RootMismatch, "B0 under A (same I)");
        s = bytes.concat(_slice(a0, 0, pathOff), _slice(b0, pathOff, b0.length));
        _is(_st(keyA, m, s), VerifyStatus.RootMismatch, "path from another tree with the same I");
    }

    function test_identifierBinding() public view {
        bytes memory keyA = V.realAPub();
        bytes memory keyC = V.realCPub();
        bytes memory m = V.realMessage();
        bytes memory c0 = V.realC0();
        _is(_st(keyC, m, c0), VerifyStatus.Valid, "C0 under C");
        _is(_st(keyA, m, c0), VerifyStatus.RootMismatch, "same seed, other I");
        // Key A with C's identifier, and key C's root under A's identifier.
        bytes memory k = bytes.concat(_slice(keyA, 0, 8), _slice(keyC, 8, 24), _slice(keyA, 24, 56));
        _is(_st(k, m, V.realA0()), VerifyStatus.RootMismatch, "A0 with I swapped");
        k = bytes.concat(_slice(keyA, 0, 24), _slice(keyC, 24, 56));
        _is(_st(k, m, c0), VerifyStatus.RootMismatch, "C0 under C's root with A's I");
    }

    // ------------------------------------------------------------------
    // 6. Message binding and the ERC-7913 adapter
    // ------------------------------------------------------------------

    /// The adapter's message is exactly the 32 raw hash bytes: no prehash,
    /// no length prefix, no padding.
    function test_adapter_signsTheRawHash_noPrehashNoPrefix() public view {
        bytes memory keyA = V.realAPub();
        bytes32 hash = V.adapterHash();
        bytes memory s3 = V.realA3OverHash();
        bytes memory s4 = V.realA4OverSha256Hash();
        assertEq(adapter.verify(keyA, hash, s3), MAGIC);
        assertEq(adapter.verify(keyA, sha256(abi.encodePacked(hash)), s3), REJECT);
        assertEq(adapter.verify(keyA, hash, s4), REJECT);
        assertEq(adapter.verify(keyA, sha256(abi.encodePacked(hash)), s4), MAGIC);
        _is(_st(keyA, abi.encode(hash), s3), VerifyStatus.Valid, "abi.encode(bytes32) is the same 32 bytes");
        _is(_st(keyA, bytes.concat(hash, hex"00"), s3), VerifyStatus.RootMismatch, "33-byte message");
        _is(_st(keyA, abi.encode(abi.encodePacked(hash)), s3), VerifyStatus.RootMismatch, "length-prefixed");
        _is(_st(keyA, _slice(abi.encodePacked(hash), 0, 31), s3), VerifyStatus.RootMismatch, "31-byte message");
    }

    /// ERC-7913: the magic value only on full validity; otherwise the exact
    /// zero-padded word 0xffffffff, never a revert, for every rejection rule.
    function test_adapter_returnWordIsExactForEveryLmsStatus() public view {
        bytes memory k = V.realAPub();
        bytes32 hash = V.adapterHash();
        bytes memory s = V.realA3OverHash();
        uint256 lmsOff = 40 + 32 * 67;

        _word7913(k, hash, s, VerifyStatus.Valid);
        _word7913("", hash, s, VerifyStatus.PublicKeyLength);
        _word7913(_slice(k, 0, 55), hash, s, VerifyStatus.PublicKeyLength);
        _word7913(bytes.concat(hex"00000001", k), hash, s, VerifyStatus.PublicKeyLength);
        bytes memory bad = bytes.concat(k);
        _setU32(bad, 0, 0x0a);
        _word7913(bad, hash, s, VerifyStatus.UnsupportedLmsType);
        bad = bytes.concat(k);
        _setU32(bad, 4, 0x09);
        _word7913(bad, hash, s, VerifyStatus.UnsupportedOtsType);
        _word7913(k, hash, "", VerifyStatus.SignatureLength);
        _word7913(k, hash, _slice(s, 0, lmsOff + 3), VerifyStatus.SignatureLength);
        _word7913(k, hash, bytes.concat(s, new bytes(100_000)), VerifyStatus.SignatureLength);
        bad = bytes.concat(s);
        _setU32(bad, 4, 4);
        _word7913(k, hash, bad, VerifyStatus.OtsTypeMismatch);
        bad = bytes.concat(s);
        _setU32(bad, lmsOff, 6);
        _word7913(k, hash, bad, VerifyStatus.LmsTypeMismatch);
        bad = bytes.concat(s);
        _setU32(bad, 0, 32);
        _word7913(k, hash, bad, VerifyStatus.LeafOutOfRange);
        _word7913(k, ~hash, s, VerifyStatus.RootMismatch);

        // Malformed ABI (key offset past calldata): the call reverts, which no
        // ERC-7913 caller can read as the magic value.
        bytes memory data = abi.encodeCall(adapter.verify, (k, hash, s));
        _setWord(data, 4, 1 << 40);
        (bool ok,) = address(adapter).staticcall(data);
        assertFalse(ok);
    }

    function _word7913(bytes memory k, bytes32 hash, bytes memory s, VerifyStatus want) internal view {
        (bool ok, bytes memory ret) = address(adapter).staticcall(abi.encodeCall(adapter.verify, (k, hash, s)));
        assertTrue(ok, "adapter reverted");
        assertEq(ret.length, 32);
        bytes32 expected = want == VerifyStatus.Valid ? bytes32(MAGIC) : bytes32(REJECT);
        assertEq(bytes32(ret), expected);
        _is(adapter.check(k, hash, s), want, "status");
    }

    // ------------------------------------------------------------------
    // 7. Memory and calldata safety of the assembly
    // ------------------------------------------------------------------

    /// The slice length is the bound: bytes that sit in calldata right after a
    /// shortened signature or key must not be read (RFC 6a step 2j "exactly").
    function test_noReadPastCalldataSlices() public view {
        bytes memory keyA = V.realAPub();
        bytes memory m = V.realMessage();
        bytes memory a0 = V.realA0();

        bytes memory data = abi.encodeCall(h.lms, (keyA, m, a0));
        uint256 sigLenPos = 4 + _word(data, 4 + 64);
        _setWord(data, sigLenPos, a0.length - 32);
        _is(_callStatus(data), VerifyStatus.SignatureLength, "last path node hidden past the slice");
        _setWord(data, sigLenPos, a0.length - 1);
        _is(_callStatus(data), VerifyStatus.SignatureLength, "last byte hidden past the slice");

        data = abi.encodeCall(h.lms, (keyA, m, a0));
        _setWord(data, 4 + _word(data, 4), 55);
        _is(_callStatus(data), VerifyStatus.PublicKeyLength, "last key byte hidden past the slice");

        // Message shortened by one byte whose value stays in calldata.
        data = abi.encodeCall(h.lms, (keyA, m, a0));
        _setWord(data, 4 + _word(data, 4 + 32), 31);
        _is(_callStatus(data), VerifyStatus.RootMismatch, "message is exactly its slice");

        (bytes memory hk, bytes memory hm, bytes memory hs) = _hss3();
        data = abi.encodeCall(h.hss, (hk, hm, hs));
        _setWord(data, 4 + _word(data, 4 + 64), hs.length - 32);
        _is(_callStatus(data), VerifyStatus.SignatureLength, "HSS last path node hidden past the slice");
    }

    function _case(V.Vec memory v, bytes memory sig) internal pure returns (ReviewHarness.Case memory) {
        return ReviewHarness.Case(v.pub, v.message, sig);
    }

    function _callStatus(bytes memory data) internal view returns (VerifyStatus) {
        (bool ok, bytes memory ret) = address(h).staticcall(data);
        assertTrue(ok, "harness reverted");
        return abi.decode(ret, (VerifyStatus));
    }

    /// Scratch memory past the free pointer is pre-filled with 0xff, and a W1
    /// (largest scratch) and a W8 verification share one frame: results must
    /// not depend on stale scratch, and caller memory must be untouched.
    function test_memory_dirtyScratchAndBackToBackVerifications() public view {
        V.Vec memory w1 = V.matrix(24); // H25 / W1, last leaf
        V.Vec memory w8 = V.matrix(29); // H25 / W8, last leaf
        V.Vec memory w4 = V.matrix(8); // H10 / W4
        (VerifyStatus a, VerifyStatus b, bool intact, bool fmp) = h.memoryProbe(_case(w1, w1.sig), _case(w8, w8.sig));
        _is(a, VerifyStatus.Valid, "W1 first");
        _is(b, VerifyStatus.Valid, "W8 after W1");
        assertTrue(intact && fmp, "caller memory");

        bytes memory broken = bytes.concat(w1.sig);
        broken[100] ^= 0x01;
        (a, b, intact, fmp) = h.memoryProbe(_case(w1, broken), _case(w4, w4.sig));
        _is(a, VerifyStatus.RootMismatch, "broken W1");
        _is(b, VerifyStatus.Valid, "valid W4 after a rejection");
        assertTrue(intact && fmp, "caller memory");

        (a, b, intact, fmp) = h.memoryProbe(_case(w4, w4.sig), _case(w4, w4.sig));
        _is(a, VerifyStatus.Valid, "repeat 1");
        _is(b, VerifyStatus.Valid, "repeat 2");
    }

    /// Non-zero bytes after the message in memory must not enter Q = H(...||message).
    function test_memory_dirtyBytesAfterMessageIgnored() public view {
        uint256 seen;
        for (uint256 i = 0; i < V.MATRIX_LENGTH; ++i) {
            uint256 mark = _fmp();
            V.Vec memory v = V.matrix(i);
            if (v.otsType == 3 || v.otsType == 4) {
                _is(h.dirtyTail(v.pub, v.message, v.sig), VerifyStatus.Valid, string.concat("matrix ", vm.toString(i)));
                seen |= 1 << (v.message.length % 256);
            }
            _setFmp(mark);
        }
        assertTrue(seen & 1 != 0, "empty message covered");
    }

    // ------------------------------------------------------------------
    // 8. HSS (RFC 8554 Section 6)
    // ------------------------------------------------------------------

    function _hss3() internal pure returns (bytes memory key, bytes memory message, bytes memory sig) {
        key = bytes.concat(bytes4(uint32(3)), V.hss3Pub0());
        message = V.hss3Message();
        sig = bytes.concat(bytes4(uint32(2)), V.hss3Sig0(), V.hss3Pub1(), V.hss3Sig1(), V.hss3Pub2(), V.hss3Sig2());
    }

    function _hss8Blocks(uint256 levels) internal pure returns (bytes memory sig) {
        bytes[8] memory sigs = [
            V.hss8Sig0(),
            V.hss8Sig1(),
            V.hss8Sig2(),
            V.hss8Sig3(),
            V.hss8Sig4(),
            V.hss8Sig5(),
            V.hss8Sig6(),
            V.hss8Sig7()
        ];
        bytes[8] memory pubs = [
            V.hss8Pub0(),
            V.hss8Pub1(),
            V.hss8Pub2(),
            V.hss8Pub3(),
            V.hss8Pub4(),
            V.hss8Pub5(),
            V.hss8Pub6(),
            V.hss8Pub7()
        ];
        sig = bytes.concat(bytes4(uint32(levels - 1)));
        for (uint256 i = 0; i + 1 < levels; ++i) {
            sig = bytes.concat(sig, sigs[i], pubs[i + 1]);
        }
        sig = bytes.concat(sig, sigs[levels - 1]);
    }

    /// Three levels with different parameter sets per level (H10/W4, H5/W8,
    /// H5/W2), each level a real lms-go key.
    function test_hss_freshMixedThreeLevels_validAndBound() public view {
        (bytes memory key, bytes memory m, bytes memory sig) = _hss3();
        _is(h.hss(key, m, sig), VerifyStatus.Valid, "fresh 3-level HSS");

        bytes memory mm = bytes.concat(m);
        mm[0] ^= 0x01;
        _is(h.hss(key, mm, sig), VerifyStatus.RootMismatch, "other message");

        bytes memory k2 = bytes.concat(key);
        _setU32(k2, 0, 2);
        _is(h.hss(k2, m, sig), VerifyStatus.LevelMismatch, "L = 2 with Nspk = 2");
        bytes memory s = bytes.concat(sig);
        _setU32(s, 0, 1);
        _is(h.hss(key, m, s), VerifyStatus.LevelMismatch, "Nspk = 1 with L = 3");
        _setU32(s, 0, 3);
        _is(h.hss(key, m, s), VerifyStatus.LevelMismatch, "Nspk = 3 with L = 3");

        // Child key substitution: level 0 signed pub1, not pub2.
        s = bytes.concat(bytes4(uint32(2)), V.hss3Sig0(), V.hss3Pub2(), V.hss3Sig1(), V.hss3Pub2(), V.hss3Sig2());
        _is(h.hss(key, m, s), VerifyStatus.RootMismatch, "substituted child key");
        // Levels 1 and 2 swapped.
        s = bytes.concat(bytes4(uint32(2)), V.hss3Sig0(), V.hss3Pub2(), V.hss3Sig2(), V.hss3Pub1(), V.hss3Sig1());
        assertTrue(h.hss(key, m, s) != VerifyStatus.Valid, "swapped levels");
        // A byte inserted between a signature and its child key.
        s = bytes.concat(
            bytes4(uint32(2)), V.hss3Sig0(), hex"00", V.hss3Pub1(), V.hss3Sig1(), V.hss3Pub2(), V.hss3Sig2()
        );
        assertTrue(h.hss(key, m, s) != VerifyStatus.Valid, "inserted byte");
        _is(h.hss(key, m, bytes.concat(sig, hex"00")), VerifyStatus.SignatureLength, "trailing byte");
        _is(h.hss(key, m, _slice(sig, 0, sig.length - 1)), VerifyStatus.SignatureLength, "truncated");
        // Intermediate LMS signatures the parser cannot size.
        _is(h.hss(key, m, bytes.concat(bytes4(uint32(2)), hex"00000000000000")), VerifyStatus.SignatureLength, "<8");
        s = bytes.concat(sig);
        _setU32(s, 8, 0x0c);
        _is(h.hss(key, m, s), VerifyStatus.SignatureLength, "unsupported intermediate OTS type");
        // The final signature from another HSS key.
        s = bytes.concat(bytes4(uint32(2)), V.hss3Sig0(), V.hss3Pub1(), V.hss3Sig1(), V.hss3Pub2(), V.hss8Sig7());
        assertTrue(h.hss(key, m, s) != VerifyStatus.Valid, "foreign final signature");
        // Wrong HSS key lengths.
        _is(h.hss(_slice(key, 0, 59), m, sig), VerifyStatus.PublicKeyLength, "59-byte HSS key");
        _is(h.hss(bytes.concat(key, hex"00"), m, sig), VerifyStatus.PublicKeyLength, "61-byte HSS key");
    }

    /// RFC 8554 Section 6: 1 <= L <= 8. Eight levels verify; nine and zero are
    /// refused; dropping the last level does not yield a shorter valid chain.
    function test_hss_eightLevelsIsTheMaximum() public {
        bytes memory key = bytes.concat(bytes4(uint32(8)), V.hss8Pub0());
        bytes memory m = V.hss8Message();
        bytes memory sig = _hss8Blocks(8);
        uint256 g = gasleft();
        _is(h.hss(key, m, sig), VerifyStatus.Valid, "8 levels");
        emit log_named_uint("gas, 8-level HSS (H5/W4 per level)", g - gasleft());

        bytes memory k = bytes.concat(key);
        _setU32(k, 0, 9);
        bytes memory s9 = bytes.concat(sig);
        _setU32(s9, 0, 8);
        _is(h.hss(k, m, s9), VerifyStatus.UnsupportedLevels, "L = 9");
        _setU32(k, 0, 0);
        _is(h.hss(k, m, sig), VerifyStatus.UnsupportedLevels, "L = 0");

        _setU32(k, 0, 7);
        _is(h.hss(k, m, _hss8Blocks(7)), VerifyStatus.RootMismatch, "7-level prefix");
    }

    // ------------------------------------------------------------------
    // 9. Fuzz: multi-point corruption across all supported sets
    // ------------------------------------------------------------------

    /// Any change to a valid (key, message, signature) is rejected, never
    /// reverts, and the adapter never answers the magic value.
    function testFuzz_multiPointCorruptionNeverAccepted(uint256 vi, uint256 seed, uint8 edits, int16 grow) public view {
        V.Vec memory v = V.matrix(vi % V.MATRIX_LENGTH);
        bytes memory k = bytes.concat(v.pub);
        bytes memory m = bytes.concat(v.message);
        bytes memory s = bytes.concat(v.sig);
        int256 d = int256(grow) % 97;
        if (d != 0) s = _resize(s, uint256(int256(s.length) + d));
        uint256 n = uint256(edits) % 9;
        for (uint256 e = 0; e < n; ++e) {
            uint256 r = uint256(keccak256(abi.encode(seed, e)));
            uint256 target = r % 8;
            uint8 val = uint8(r >> 8);
            if (target == 0 && k.length > 0) k[(r >> 16) % k.length] = bytes1(val);
            else if (target == 1 && m.length > 0) m[(r >> 16) % m.length] = bytes1(val);
            else if (s.length > 0) s[(r >> 16) % s.length] = bytes1(val);
        }
        vm.assume(
            keccak256(k) != keccak256(v.pub) || keccak256(m) != keccak256(v.message) || keccak256(s) != keccak256(v.sig)
        );
        assertTrue(_st(k, m, s) != VerifyStatus.Valid, "corrupted triple accepted");
        if (m.length == 32) assertEq(adapter.verify(k, bytes32(m), s), REJECT);
    }

    function testFuzz_hssCorruptionNeverAccepted(uint256 seed, uint8 edits) public view {
        (bytes memory key, bytes memory m, bytes memory sig) = _hss3();
        bytes memory s = bytes.concat(sig);
        uint256 n = 1 + uint256(edits) % 6;
        for (uint256 e = 0; e < n; ++e) {
            uint256 r = uint256(keccak256(abi.encode(seed, e)));
            s[(r >> 16) % s.length] = bytes1(uint8(r));
        }
        vm.assume(keccak256(s) != keccak256(sig));
        assertTrue(h.hss(key, m, s) != VerifyStatus.Valid, "corrupted HSS accepted");
    }
}
