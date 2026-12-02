// Command bedrock-lms is Bedrock's hash-root tool: RFC 8554 conformance checks,
// differential vectors for the Solidity verifier, and the stateful signer.
package main

import (
	"flag"
	"fmt"
	"os"
)

func main() {
	if len(os.Args) < 2 {
		usage()
	}
	fs := flag.NewFlagSet(os.Args[1], flag.ExitOnError)
	var err error
	switch os.Args[1] {
	case "rfc-check":
		vectors := fs.String("vectors", "fixtures/rfc8554/vectors.json", "extracted RFC 8554 vectors")
		fs.Parse(os.Args[2:])
		err = rfcCheck(*vectors)
	case "diff-vectors":
		out := fs.String("out", "fixtures/lmsgo/vectors.json", "output file")
		fs.Parse(os.Args[2:])
		err = diffVectors(*out)
	case "tall-vectors":
		out := fs.String("out", "fixtures/lmsgo/tall.json", "output file")
		fs.Parse(os.Args[2:])
		err = tallVectors(*out)
	case "gas-vectors":
		out := fs.String("out", "fixtures/lmsgo/gas.json", "output file")
		count := fs.Int("count", 32, "signatures per parameter set")
		fs.Parse(os.Args[2:])
		err = gasVectors(*out, *count)
	case "keygen", "pubkey", "status", "sign", "restore", "reclaim":
		err = keyCommand(os.Args[1], os.Args[2:])
	default:
		usage()
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "error:", err)
		os.Exit(1)
	}
}

func usage() {
	fmt.Fprintln(os.Stderr, "usage: bedrock-lms <keygen|pubkey|status|sign|restore|reclaim|rfc-check|diff-vectors|tall-vectors|gas-vectors> [flags]")
	os.Exit(2)
}
