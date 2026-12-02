package keystore

// Independent review (2026-12-02): crash, failed-submission, exhaustion and
// creation paths. Fn tests failed against 3f2a8ce and pass after the fix.

import (
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"testing"
)

// releaseJournal treats every persisted record as released: a record that
// reached disk may have been printed before a crash, so it must never be
// re-signed with a different digest.
func (l *ledger) releaseJournal(ks *Keystore) {
	l.t.Helper()
	recs, err := ks.Journal()
	if err != nil {
		l.t.Fatalf("journal: %v", err)
	}
	for _, r := range recs {
		d, _ := hex.DecodeString(r.Digest)
		sig, _ := hex.DecodeString(r.Signature)
		var dd [32]byte
		copy(dd[:], d)
		l.mu.Lock()
		dup := false
		for _, s := range l.seen[r.Leaf] {
			if s.digest == dd && string(s.sig) == string(sig) {
				dup = true
			}
		}
		l.mu.Unlock()
		if !dup {
			l.release(r.Leaf, dd, sig)
		}
	}
}

func stateOnDisk(t *testing.T, dir string) stateFile {
	t.Helper()
	var st stateFile
	if err := readJSON(filepath.Join(dir, "state.json"), &st); err != nil {
		t.Fatal(err)
	}
	return st
}

// Crash at every stage, restart, follow the documented recovery
// (reclaim), then sign the crashed digest and a fresh one. Also checks the
// write-ahead order directly on disk at the moment of the crash.
func TestReview_CrashMatrixWithRestartNeverReissuesALeaf(t *testing.T) {
	for _, stage := range []Stage{AfterReserve, AfterSign, AfterPersist} {
		t.Run(fmt.Sprintf("stage-%d", stage), func(t *testing.T) {
			dir := rvCreate(t, testConfig)
			ks := rvOpen(t, dir)
			led := newLedger(t, ks)
			ks.crash = func(s Stage) error {
				if s != stage {
					return nil
				}
				if st := stateOnDisk(t, dir); st.Next != 1 {
					t.Errorf("at stage %d state.json next=%d; reservation not durable before the signature exists", s, st.Next)
				}
				_, err := os.Stat(filepath.Join(dir, "journal", "0000000000.json"))
				if (s == AfterPersist) != (err == nil) {
					t.Errorf("at stage %d record present=%v", s, err == nil)
				}
				return errors.New("crash")
			}
			if _, _, err := ks.Sign(digest("crashed"), 0, false); err == nil {
				t.Fatal("expected crash")
			}
			ks.Close() // process dies

			ks = rvOpen(t, dir)
			defer ks.Close()
			led.releaseJournal(ks) // whatever reached disk counts as released
			if _, err := ks.Reclaim(0); err != nil {
				t.Fatal(err)
			}
			led.sign(ks, "crashed", 0)
			led.sign(ks, "fresh", 0)
			led.releaseJournal(ks)
			led.assertNoReuse()
		})
	}
	// Crash between writing the temp file and rename, for state and for a record.
	t.Run("crash-before-rename", func(t *testing.T) {
		dir := rvCreate(t, testConfig)
		ks := rvOpen(t, dir)
		led := newLedger(t, ks)
		ks.InjectCrash(AfterPersist)
		ks.Sign(digest("x"), 0, false)
		ks.Close()
		// Undo the rename of the record: it exists only as a complete temp file.
		rec := filepath.Join(dir, "journal", "0000000000.json")
		if err := os.Rename(rec, rec+".tmp"); err != nil {
			t.Fatal(err)
		}
		// And a state temp file left behind by an interrupted later reservation.
		rvWrite(t, filepath.Join(dir, "state.json.tmp"), []byte(`{"next": 7, "floor": 0}`))

		ks = rvOpen(t, dir)
		defer ks.Close()
		led.releaseJournal(ks)
		if next, err := ks.Reclaim(0); err != nil || next != 1 {
			t.Fatalf("reclaim -> %d, %v; a complete temp record must still block its leaf", next, err)
		}
		led.sign(ks, "x", 0)
		led.sign(ks, "y", 0)
		led.assertNoReuse()
	})
}

// F8 (low; liveness, not reuse), fixed. Was: Journal() fails on any
// unreadable entry in journal/: a torn temp record from a crash mid-write, or
// a Finder .DS_Store. find() swallows that error, so a retry of an already
// signed digest burns a new leaf instead of returning the stored signature,
// and Reclaim refuses until someone deletes the file by hand.
func TestReview_TornJournalEntryBreaksIdempotentRetryAndReclaim(t *testing.T) {
	for _, junk := range []struct{ name, body string }{
		{"0000000001.json.tmp", `{"leaf": 1, "dig`},
		{".DS_Store", "\x00\x00\x00\x01Bud1"},
	} {
		t.Run(junk.name, func(t *testing.T) {
			dir := rvCreate(t, Config{Params: testConfig.Params, Outstanding: 4, ReservedTail: 0})
			ks := rvOpen(t, dir)
			defer ks.Close()
			led := newLedger(t, ks)
			led.sign(ks, "incident", 0) // leaf 0
			rvWrite(t, filepath.Join(dir, "journal", junk.name), []byte(junk.body))

			q, err := led.sign(ks, "incident", 0) // relayer retries the same digest
			if err != nil || q != 0 {
				t.Errorf("retry of a signed digest: leaf %d, %v; want the stored leaf 0", q, err)
			}
			if _, err := ks.Reclaim(0); err != nil {
				t.Errorf("reclaim blocked by %s: %v", junk.name, err)
			}
			led.assertNoReuse()
		})
	}
}

// Records a liveness wedge. The TypeScript tooling builds a new
// deadline, hence a new digest, on every attempt. Failed or never-mined
// submissions therefore each burn a leaf; reclaim and restart never hand a
// released leaf back. After `outstanding` failures the only way forward is to
// pass a high-water above the chain's, which the signer accepts unverified.
func TestReview_FailedSubmissionsNeverFreeReleasedLeaves(t *testing.T) {
	dir := rvCreate(t, testConfig) // outstanding 2
	ks := rvOpen(t, dir)
	led := newLedger(t, ks)
	led.sign(ks, "attempt-1 deadline T", 0) // tx dropped
	led.sign(ks, "attempt-2 deadline T+60", 0)
	if _, err := led.sign(ks, "attempt-3 deadline T+120", 0); !errors.Is(err, ErrOutstanding) {
		t.Fatalf("third attempt: %v, want ErrOutstanding", err)
	}
	if next, _ := ks.Reclaim(0); next != 2 {
		t.Fatalf("reclaim handed back a released leaf: next %d", next)
	}
	ks.Close()

	ks = rvOpen(t, dir)
	defer ks.Close()
	if _, err := led.sign(ks, "attempt-3 deadline T+120", 0); !errors.Is(err, ErrOutstanding) {
		t.Fatalf("after restart: %v, want ErrOutstanding", err)
	}
	if q, err := led.sign(ks, "attempt-1 deadline T", 0); err != nil || q != 0 {
		t.Fatalf("same digest must return the stored leaf 0: %d, %v", q, err)
	}
	// Escape hatch: claim the chain is at 2 (it is at 0). Safe for reuse, but
	// it defeats the window and Restore's assumption that hw is the chain's.
	q, err := led.sign(ks, "attempt-4", 2)
	t.Logf("with an inflated high-water of 2 the signer released leaf %d (%v)", q, err)
	led.assertNoReuse()
}

// The last leaf signs once; nothing after exhaustion (restart,
// reclaim, rotation flag, low high-water) yields another signature.
func TestReview_ExhaustionIsTerminal(t *testing.T) {
	dir := rvCreate(t, Config{Params: testConfig.Params, Outstanding: 1, ReservedTail: 2})
	ks := rvOpen(t, dir)
	led := newLedger(t, ks)
	for q := uint32(0); q < 30; q++ {
		if got, err := led.sign(ks, fmt.Sprintf("ordinary-%d", q), q); err != nil || got != q {
			t.Fatalf("leaf %d: got %d, %v", q, got, err)
		}
	}
	if _, err := led.sign(ks, "ordinary-30", 30); !errors.Is(err, ErrExhausted) {
		t.Fatalf("ordinary signature in reserved tail: %v", err)
	}
	for q := uint32(30); q < 32; q++ {
		d := digest(fmt.Sprintf("rotate-%d", q))
		sig, got, err := ks.Sign(d, q, true)
		if err != nil || got != q {
			t.Fatalf("rotation at %d: %d, %v", q, got, err)
		}
		led.release(got, d, sig)
	}
	ks.Close()

	ks = rvOpen(t, dir)
	defer ks.Close()
	if next, _ := ks.Reclaim(0); next != 32 {
		t.Fatalf("reclaim after exhaustion -> %d", next)
	}
	for _, hw := range []uint32{0, 31, 32} {
		for _, rot := range []bool{false, true} {
			if _, q, err := ks.Sign(digest(fmt.Sprintf("late-%d-%v", hw, rot)), hw, rot); err == nil {
				t.Errorf("signed leaf %d after exhaustion (hw %d, rotation %v)", q, hw, rot)
			}
		}
	}
	if _, err := ks.Restore(0); err == nil {
		t.Error("restore accepted while state exists")
	}
	led.assertNoReuse()
}

// F9 (low), fixed. Was: Create checks for key.json with Stat and then
// writes it with rename, outside the lock. Concurrent keygens on one directory
// can all succeed; every key but the last is silently overwritten, and an
// earlier caller may already have published its public key.
func TestReview_CreateIsNotExclusive(t *testing.T) {
	for round := 0; round < 50; round++ {
		dir := t.TempDir()
		var wg sync.WaitGroup
		var mu sync.Mutex
		ok := 0
		start := make(chan struct{})
		for w := 0; w < 8; w++ {
			wg.Add(1)
			go func() {
				defer wg.Done()
				<-start
				if Create(dir, testConfig) == nil {
					mu.Lock()
					ok++
					mu.Unlock()
				}
			}()
		}
		close(start)
		wg.Wait()
		if ok > 1 {
			t.Errorf("round %d: %d concurrent Create calls on one directory all succeeded", round, ok)
			return
		}
	}
	t.Log("Create stayed exclusive in 50 rounds")
}
