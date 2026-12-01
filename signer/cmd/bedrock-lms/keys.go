package main

import (
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"os"
	"strings"

	"github.com/femtech-web/bedrock/signer/internal/hbs"
	"github.com/femtech-web/bedrock/signer/internal/keystore"
)

// Output is JSON on stdout so the operator tooling can consume it; nothing
// secret is ever printed.
func emit(v any) error {
	return json.NewEncoder(os.Stdout).Encode(v)
}

func keyCommand(cmd string, args []string) error {
	fs := flag.NewFlagSet(cmd, flag.ExitOnError)
	dir := fs.String("dir", ".secrets/recovery", "keystore directory")
	lmsType := fs.Uint("lms", 6, "LMS type (6 = LMS_SHA256_M32_H10)")
	otsType := fs.Uint("ots", 3, "LM-OTS type (3 = LMOTS_SHA256_N32_W4)")
	outstanding := fs.Uint("outstanding", 2, "max signatures above the chain high-water mark")
	tail := fs.Uint("reserved-tail", 8, "leaves kept for recovery-key rotation")
	digestHex := fs.String("digest", "", "32-byte digest to sign (0x-prefixed hex)")
	highWater := fs.Uint("chain-high-water", 0, "BedrockCore.recoveryNextLeaf read from the chain")
	rotation := fs.Bool("rotation", false, "allow the reserved tail (recovery-key rotation only)")
	fs.Parse(args)

	if cmd == "keygen" {
		cfg := keystore.Config{
			Params:       hbs.Params{LmsType: uint32(*lmsType), OtsType: uint32(*otsType)},
			Outstanding:  uint32(*outstanding),
			ReservedTail: uint32(*tail),
		}
		if err := keystore.Create(*dir, cfg); err != nil {
			return err
		}
	}
	ks, err := keystore.Open(*dir)
	if err != nil {
		return err
	}
	defer ks.Close()

	switch cmd {
	case "keygen", "pubkey", "status":
		pub, err := ks.PublicKey()
		if err != nil {
			return err
		}
		next, nerr := ks.Next()
		out := map[string]any{
			"publicKey":   "0x" + hex.EncodeToString(pub),
			"fingerprint": ks.Fingerprint(),
			"config":      ks.Config(),
		}
		if nerr == nil {
			out["nextLeaf"] = next
		} else {
			out["state"] = nerr.Error()
		}
		return emit(out)
	case "sign":
		raw, err := hex.DecodeString(strings.TrimPrefix(*digestHex, "0x"))
		if err != nil || len(raw) != 32 {
			return errors.New("--digest must be 32 bytes of hex")
		}
		var d [32]byte
		copy(d[:], raw)
		sig, leaf, err := ks.Sign(d, uint32(*highWater), *rotation)
		if err != nil {
			return err
		}
		return emit(map[string]any{"leaf": leaf, "signature": "0x" + hex.EncodeToString(sig)})
	case "restore":
		next, err := ks.Restore(uint32(*highWater))
		if err != nil {
			return err
		}
		return emit(map[string]any{"nextLeaf": next})
	case "reclaim":
		next, err := ks.Reclaim(uint32(*highWater))
		if err != nil {
			return err
		}
		return emit(map[string]any{"nextLeaf": next})
	}
	return fmt.Errorf("unknown command %s", cmd)
}
