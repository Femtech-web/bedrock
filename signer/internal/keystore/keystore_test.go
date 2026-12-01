package keystore

import (
	"crypto/sha256"
	"errors"
	"os"
	"path/filepath"
	"sync"
	"testing"

	"github.com/femtech-web/bedrock/signer/internal/hbs"
)

// H5/W4: 32 leaves keeps every test fast.
var testConfig = Config{Params: hbs.Params{LmsType: 5, OtsType: 3}, Outstanding: 2, ReservedTail: 2}

func newStore(t *testing.T, cfg Config) (string, *Keystore) {
	t.Helper()
	dir := t.TempDir()
	if err := Create(dir, cfg); err != nil {
		t.Fatal(err)
	}
	ks, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { ks.Close() })
	return dir, ks
}

func digest(s string) [32]byte { return sha256.Sum256([]byte(s)) }

func mustSign(t *testing.T, ks *Keystore, d [32]byte, hw uint32) ([]byte, uint32) {
	t.Helper()
	sig, q, err := ks.Sign(d, hw, false)
	if err != nil {
		t.Fatal(err)
	}
	pub, _ := ks.PublicKey()
	if !hbs.Verify(pub, d[:], sig) {
		t.Fatalf("signature at leaf %d does not verify", q)
	}
	return sig, q
}

func TestSequentialLeavesAdvance(t *testing.T) {
	_, ks := newStore(t, testConfig)
	for hw := uint32(0); hw < 5; hw++ {
		if _, q := mustSign(t, ks, digest(string(rune('a'+hw))), hw); q != hw {
			t.Fatalf("leaf %d, want %d", q, hw)
		}
	}
}

func TestSameDigestReturnsSameSignatureWithoutNewLeaf(t *testing.T) {
	_, ks := newStore(t, testConfig)
	a, qa := mustSign(t, ks, digest("incident"), 0)
	b, qb := mustSign(t, ks, digest("incident"), 0)
	if qa != qb || string(a) != string(b) {
		t.Fatal("re-request produced a different signature")
	}
	if next, _ := ks.Next(); next != 1 {
		t.Fatalf("next %d, want 1", next)
	}
}

func TestSecondInstanceIsRefused(t *testing.T) {
	dir, _ := newStore(t, testConfig)
	if _, err := Open(dir); !errors.Is(err, ErrLocked) {
		t.Fatalf("second open: %v, want ErrLocked", err)
	}
}

func TestConcurrentOpenersNeverShareALeaf(t *testing.T) {
	dir := t.TempDir()
	if err := Create(dir, Config{Params: testConfig.Params, Outstanding: 32, ReservedTail: 0}); err != nil {
		t.Fatal(err)
	}
	var mu sync.Mutex
	used := map[uint32]string{}
	var wg sync.WaitGroup
	for w := 0; w < 8; w++ {
		wg.Add(1)
		go func(w int) {
			defer wg.Done()
			for i := 0; i < 20; i++ {
				ks, err := Open(dir)
				if err != nil {
					continue // locked by another worker
				}
				d := digest(string(rune(w*100 + i)))
				_, q, err := ks.Sign(d, 0, false)
				ks.Close()
				if err != nil {
					continue
				}
				mu.Lock()
				if prev, ok := used[q]; ok && prev != string(d[:]) {
					t.Errorf("leaf %d signed two digests", q)
				}
				used[q] = string(d[:])
				mu.Unlock()
			}
		}(w)
	}
	wg.Wait()
	if len(used) == 0 {
		t.Fatal("no worker ever signed")
	}
}

func TestCrashAfterReserveBurnsLeaf(t *testing.T) {
	_, ks := newStore(t, testConfig)
	ks.InjectCrash(AfterReserve)
	if _, _, err := ks.Sign(digest("lost"), 0, false); err == nil {
		t.Fatal("expected injected crash")
	}
	ks.crash = func(Stage) error { return nil }
	if _, q := mustSign(t, ks, digest("next"), 0); q != 1 {
		t.Fatalf("leaf %d after crash, want 1 (leaf 0 burned)", q)
	}
}

func TestCrashAfterSignNeverReleasesAndNeverReuses(t *testing.T) {
	_, ks := newStore(t, testConfig)
	ks.InjectCrash(AfterSign)
	if _, _, err := ks.Sign(digest("a"), 0, false); err == nil {
		t.Fatal("expected injected crash")
	}
	ks.crash = func(Stage) error { return nil }
	recs, _ := ks.Journal()
	if len(recs) != 0 {
		t.Fatal("unpersisted signature must not be in the journal")
	}
	if _, q := mustSign(t, ks, digest("b"), 0); q != 1 {
		t.Fatalf("leaf %d, want 1", q)
	}
}

func TestCrashAfterPersistReturnsCachedSignature(t *testing.T) {
	_, ks := newStore(t, testConfig)
	ks.InjectCrash(AfterPersist)
	if _, _, err := ks.Sign(digest("a"), 0, false); err == nil {
		t.Fatal("expected injected crash")
	}
	ks.crash = func(Stage) error { return nil }
	if _, q := mustSign(t, ks, digest("a"), 0); q != 0 {
		t.Fatalf("retry used leaf %d, want cached leaf 0", q)
	}
}

func TestOutstandingWindowAndReclaim(t *testing.T) {
	_, ks := newStore(t, testConfig)
	mustSign(t, ks, digest("a"), 0)
	mustSign(t, ks, digest("b"), 0)
	if _, _, err := ks.Sign(digest("c"), 0, false); !errors.Is(err, ErrOutstanding) {
		t.Fatalf("third unlanded signature: %v, want ErrOutstanding", err)
	}
	// Leaf 0 lands on chain: room for one more.
	mustSign(t, ks, digest("c"), 1)

	// Two crashes before persistence fill the window with burned leaves.
	_, ks2 := newStore(t, testConfig)
	for _, s := range []Stage{AfterReserve, AfterSign} {
		ks2.InjectCrash(s)
		ks2.Sign(digest(string(rune(s))), 0, false)
	}
	ks2.crash = func(Stage) error { return nil }
	if _, _, err := ks2.Sign(digest("x"), 0, false); !errors.Is(err, ErrOutstanding) {
		t.Fatalf("got %v, want ErrOutstanding", err)
	}
	if next, err := ks2.Reclaim(0); err != nil || next != 0 {
		t.Fatalf("reclaim -> %d, %v; want 0", next, err)
	}
	mustSign(t, ks2, digest("x"), 0)
	// A persisted leaf is never reclaimed.
	if next, _ := ks2.Reclaim(0); next != 1 {
		t.Fatalf("reclaim rewound below a persisted leaf: %d", next)
	}
}

func TestChainAheadSkipsForward(t *testing.T) {
	_, ks := newStore(t, testConfig)
	if _, q := mustSign(t, ks, digest("a"), 9); q != 9 {
		t.Fatalf("leaf %d, want 9", q)
	}
}

func TestReservedTailOnlyForRotation(t *testing.T) {
	_, ks := newStore(t, Config{Params: testConfig.Params, Outstanding: 1, ReservedTail: 2})
	if _, _, err := ks.Sign(digest("late"), 30, false); !errors.Is(err, ErrExhausted) {
		t.Fatalf("ordinary signature in reserved tail: %v", err)
	}
	if _, q, err := ks.Sign(digest("rotate"), 30, true); err != nil || q != 30 {
		t.Fatalf("rotation in tail: leaf %d, %v", q, err)
	}
	if _, _, err := ks.Sign(digest("rotate2"), 32, true); !errors.Is(err, ErrExhausted) {
		t.Fatalf("beyond last leaf: %v", err)
	}
}

func TestLostStateRequiresRestorePastWindow(t *testing.T) {
	dir, ks := newStore(t, testConfig)
	mustSign(t, ks, digest("a"), 0)
	mustSign(t, ks, digest("b"), 0)
	ks.Close()

	// Seed-only backup: state and journal are gone.
	os.Remove(filepath.Join(dir, "state.json"))
	os.RemoveAll(filepath.Join(dir, "journal"))
	os.MkdirAll(filepath.Join(dir, "journal"), 0o700)

	ks, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer ks.Close()
	if _, _, err := ks.Sign(digest("c"), 0, false); !errors.Is(err, ErrNoState) {
		t.Fatalf("signing without state: %v, want ErrNoState", err)
	}
	// Chain saw nothing land; leaves 0 and 1 may be in flight. Restore skips both.
	next, err := ks.Restore(0)
	if err != nil || next != 2 {
		t.Fatalf("restore -> %d, %v; want 2", next, err)
	}
	if _, q := mustSign(t, ks, digest("c"), 0); q != 2 {
		t.Fatalf("leaf %d after restore, want 2", q)
	}
}

func TestKeysComeFromFreshEntropy(t *testing.T) {
	_, a := newStore(t, testConfig)
	_, b := newStore(t, testConfig)
	if a.Fingerprint() == b.Fingerprint() {
		t.Fatal("two keys share a public key")
	}
}
