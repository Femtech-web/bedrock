package keystore

// Independent review (2026-12-02): leaf-reuse paths. Each Fn test reproduced
// a real way to make two different messages share one LM-OTS leaf against the
// keystore as it was at 3f2a8ce; keystore.go was then fixed and they pass.
// TestResidual_* pins what no software fix can close (docs/signer-state.md).

import (
	"bytes"
	"encoding/binary"
	"encoding/hex"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"sync"
	"testing"

	"github.com/femtech-web/bedrock/signer/internal/hbs"
)

// ledger records every signature that left the signer (or could have) and
// reports a leaf that carries two different digests.
type ledger struct {
	t    *testing.T
	pub  []byte
	mu   sync.Mutex
	seen map[uint32][]rvSig
}

type rvSig struct {
	digest [32]byte
	sig    []byte
}

func newLedger(t *testing.T, ks *Keystore) *ledger {
	t.Helper()
	pub, err := ks.PublicKey()
	if err != nil {
		t.Fatal(err)
	}
	return &ledger{t: t, pub: pub, seen: map[uint32][]rvSig{}}
}

func (l *ledger) release(q uint32, d [32]byte, sig []byte) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if !hbs.Verify(l.pub, d[:], sig) {
		l.t.Errorf("released signature at leaf %d does not verify", q)
	}
	if got := binary.BigEndian.Uint32(sig[0:4]); got != q {
		l.t.Errorf("signature header leaf %d, reported %d", got, q)
	}
	l.seen[q] = append(l.seen[q], rvSig{d, sig})
}

// reuses lists leaves that signed two different digests.
func (l *ledger) reuses() []string {
	l.mu.Lock()
	defer l.mu.Unlock()
	var out []string
	for q, sigs := range l.seen {
		for i := 1; i < len(sigs); i++ {
			if sigs[i].digest != sigs[0].digest {
				out = append(out, fmt.Sprintf("LEAF REUSE: leaf %d signed %x... and %x... (both verify under one public key)",
					q, sigs[0].digest[:4], sigs[i].digest[:4]))
				break
			}
		}
	}
	return out
}

func (l *ledger) assertNoReuse() {
	l.t.Helper()
	for _, r := range l.reuses() {
		l.t.Error(r)
	}
}

func (l *ledger) sign(ks *Keystore, label string, hw uint32) (uint32, error) {
	l.t.Helper()
	d := digest(label)
	sig, q, err := ks.Sign(d, hw, false)
	if err == nil {
		l.release(q, d, sig)
	}
	return q, err
}

func rvCreate(t *testing.T, cfg Config) string {
	t.Helper()
	dir := t.TempDir()
	if err := Create(dir, cfg); err != nil {
		t.Fatal(err)
	}
	return dir
}

func rvOpen(t *testing.T, dir string) *Keystore {
	t.Helper()
	ks, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	return ks
}

func rvRead(t *testing.T, path string) []byte {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func rvWrite(t *testing.T, path string, b []byte) {
	t.Helper()
	if err := os.WriteFile(path, b, 0o600); err != nil {
		t.Fatal(err)
	}
}

func rvWipeState(t *testing.T, dir string, journalToo bool) {
	t.Helper()
	if err := os.Remove(filepath.Join(dir, "state.json")); err != nil {
		t.Fatal(err)
	}
	if journalToo {
		os.RemoveAll(filepath.Join(dir, "journal"))
		if err := os.MkdirAll(filepath.Join(dir, "journal"), 0o700); err != nil {
			t.Fatal(err)
		}
	}
}

// F1, fixed. Was: A *Keystore has no mutex. flock only stops a second
// Open; goroutines sharing one handle all read the same `next` and sign the
// same leaf. Any in-process server built on this package reuses leaves.
func TestReview_SharedKeystoreConcurrentSignReusesLeaf(t *testing.T) {
	for round := 0; round < 30; round++ {
		dir := rvCreate(t, Config{Params: testConfig.Params, Outstanding: 32, ReservedTail: 0})
		ks := rvOpen(t, dir)
		led := newLedger(t, ks)
		start := make(chan struct{})
		var wg sync.WaitGroup
		for w := 0; w < 8; w++ {
			wg.Add(1)
			go func(w int) {
				defer wg.Done()
				<-start
				d := digest(fmt.Sprintf("round%d-worker%d", round, w))
				if sig, q, err := ks.Sign(d, 0, false); err == nil {
					led.release(q, d, sig)
				}
			}(w)
		}
		close(start)
		wg.Wait()
		ks.Close()
		if r := led.reuses(); len(r) > 0 {
			t.Errorf("round %d: %d goroutines shared one *Keystore: %s", round, 8, r[0])
			return
		}
	}
	t.Log("no reuse observed in 30 rounds")
}

// F2, fixed. Was: Sign trusts state.json and never cross-checks the
// journal it already reads. Rolling back state.json alone (single-file restore,
// sync-tool revert, snapshot of one file) re-issues a released, unlanded leaf,
// and the second record overwrites the first one's journal entry.
func TestReview_StaleStateFileWithIntactJournalReusesLeaf(t *testing.T) {
	dir := rvCreate(t, testConfig)
	stale := rvRead(t, filepath.Join(dir, "state.json")) // next = 0

	ks := rvOpen(t, dir)
	led := newLedger(t, ks)
	if q, err := led.sign(ks, "incident-A", 0); err != nil || q != 0 {
		t.Fatalf("first signature: leaf %d, %v", q, err)
	}
	ks.Close() // signature for leaf 0 is with the relayer; chain high-water still 0

	rvWrite(t, filepath.Join(dir, "state.json"), stale) // only state.json rolls back

	ks = rvOpen(t, dir)
	defer ks.Close()
	q, err := led.sign(ks, "incident-B", 0)
	t.Logf("after state-only rollback: leaf %d, err %v", q, err)
	led.assertNoReuse()

	first := digest("incident-A")
	if recs, _ := ks.Journal(); len(recs) == 1 && recs[0].Digest != hex.EncodeToString(first[:]) {
		t.Errorf("journal record for leaf 0 was overwritten: evidence of the first signature is gone")
	}
}

// F3, fixed. Was: Reclaim treats "no journal file" as "never released".
// If the journal loses a record (restored from an older copy, deleted, not on
// the same volume) while state.json survives, the documented reclaim step
// rewinds into a released leaf.
func TestReview_ReclaimAfterJournalLossReusesReleasedLeaf(t *testing.T) {
	dir := rvCreate(t, testConfig) // outstanding 2
	ks := rvOpen(t, dir)
	led := newLedger(t, ks)
	if q, err := led.sign(ks, "released", 0); err != nil || q != 0 {
		t.Fatalf("leaf %d, %v", q, err)
	}
	ks.InjectCrash(AfterSign) // a genuine crash burns leaf 1 and fills the window
	ks.Sign(digest("crashed"), 0, false)
	ks.Close()

	// Journal record for the released leaf 0 is lost; state.json is intact.
	if err := os.Remove(filepath.Join(dir, "journal", "0000000000.json")); err != nil {
		t.Fatal(err)
	}

	ks = rvOpen(t, dir)
	defer ks.Close()
	if _, err := led.sign(ks, "blocked", 0); err != ErrOutstanding {
		t.Fatalf("expected the window to be full, got %v", err)
	}
	next, err := ks.Reclaim(0) // operator follows docs: window full after a crash -> reclaim
	t.Logf("reclaim -> next %d, %v", next, err)
	q, err := led.sign(ks, "after-reclaim", 0)
	t.Logf("after reclaim: leaf %d, err %v", q, err)
	led.assertNoReuse()
}

// F4, fixed. Was: Restore ignores a surviving journal. After one earlier
// restore (floor above the chain mark) the signer may release leaves up to
// floor+outstanding-1; losing state.json again and restoring from the same
// chain mark rewinds below leaves the journal still proves were released.
func TestReview_RestoreIgnoresSurvivingJournal(t *testing.T) {
	dir := rvCreate(t, testConfig) // outstanding 2
	ks := rvOpen(t, dir)
	led := newLedger(t, ks)
	led.sign(ks, "a", 0) // leaf 0
	led.sign(ks, "b", 0) // leaf 1
	ks.Close()

	rvWipeState(t, dir, false) // state.json lost, journal intact
	ks = rvOpen(t, dir)
	if next, err := ks.Restore(0); err != nil || next < 2 {
		t.Fatalf("first restore -> %d, %v", next, err)
	}
	led.sign(ks, "c", 0) // leaf 2
	led.sign(ks, "d", 0) // leaf 3: 4 leaves now released above a chain mark of 0
	ks.Close()

	rvWipeState(t, dir, false) // state.json lost again; journal shows leaves 0..3
	ks = rvOpen(t, dir)
	defer ks.Close()
	next, err := ks.Restore(0)
	t.Logf("second restore -> next %d, %v (journal holds leaves 0..3)", next, err)
	if next < 4 {
		t.Errorf("restore resumed at %d although the journal proves leaves up to 3 were released", next)
	}
	q, err := led.sign(ks, "e", 0)
	t.Logf("after second restore: leaf %d, err %v", q, err)
	led.assertNoReuse()
}

// F5, fixed. Was: state.json and journal records are not bound to the
// key (no I / fingerprint inside them). Restoring a seed backup (key.json) into
// a directory that already holds another key's state is accepted silently:
// no ErrNoState, no restore, and the restored key re-signs its own used leaves.
func TestReview_StateNotBoundToKeyIdentity(t *testing.T) {
	dirA := rvCreate(t, testConfig)
	ksA := rvOpen(t, dirA)
	led := newLedger(t, ksA)
	led.sign(ksA, "A-0", 0) // leaf 0 of key A, released, not landed
	led.sign(ksA, "A-1", 0) // leaf 1 of key A
	ksA.Close()

	dirB := rvCreate(t, testConfig) // another key, fresh state (next 0)
	rvWrite(t, filepath.Join(dirB, "key.json"), rvRead(t, filepath.Join(dirA, "key.json")))

	ksB, err := Open(dirB)
	if err != nil {
		t.Logf("Open refused foreign state: %v", err)
		return
	}
	defer ksB.Close()
	if !bytes.Equal(mustPub(t, ksB), led.pub) {
		t.Fatal("setup: key.json copy did not take")
	}
	q, err := led.sign(ksB, "A-again", 0)
	t.Logf("key A signing over key B's state: leaf %d, err %v", q, err)
	led.assertNoReuse()
}

func mustPub(t *testing.T, ks *Keystore) []byte {
	t.Helper()
	p, err := ks.PublicKey()
	if err != nil {
		t.Fatal(err)
	}
	return p
}

// F6, residual. A rollback of everything the signer can see (the whole
// directory, or state and journal together via a seed-only backup restored
// twice before anything lands) re-issues released leaves. No software fix
// exists without monotonic state outside the directory; docs/signer-state.md
// states the operating rules. This test pins that the residual is real.
func TestResidual_RollbackOfEverythingReusesLeaves(t *testing.T) {
	t.Run("full-directory-rollback", func(t *testing.T) {
		dir := rvCreate(t, testConfig)
		snap := t.TempDir()
		copyTree(t, dir, snap) // backup of the whole directory (Time Machine, cp -a, VM snapshot)

		ks := rvOpen(t, dir)
		led := newLedger(t, ks)
		led.sign(ks, "before-rollback", 0) // leaf 0 released, not landed
		ks.Close()

		os.RemoveAll(dir)
		copyTree(t, snap, dir)
		ks = rvOpen(t, dir)
		defer ks.Close()
		led.sign(ks, "after-rollback", 0)
		if len(led.reuses()) == 0 {
			t.Error("expected the documented residual to reproduce; update docs/signer-state.md if it no longer does")
		}
	})
	t.Run("second-state-loss-before-landing", func(t *testing.T) {
		dir := rvCreate(t, testConfig)
		ks := rvOpen(t, dir)
		led := newLedger(t, ks)
		led.sign(ks, "a", 0)
		led.sign(ks, "b", 0)
		ks.Close()
		for i, labels := range [][2]string{{"c", "d"}, {"e", "f"}} {
			rvWipeState(t, dir, true) // seed-only backup: state and journal gone
			ks = rvOpen(t, dir)
			next, err := ks.Restore(0) // chain still at 0: nothing landed
			if err != nil {
				t.Fatal(err)
			}
			q1, _ := led.sign(ks, labels[0], 0)
			q2, _ := led.sign(ks, labels[1], 0)
			t.Logf("restore %d -> next %d; released leaves %d, %d with chain mark 0 (window claims %d)",
				i+1, next, q1, q2, testConfig.Outstanding)
			ks.Close()
		}
		if len(led.reuses()) == 0 {
			t.Error("expected the documented residual to reproduce; update docs/signer-state.md if it no longer does")
		}
	})
}

func copyTree(t *testing.T, src, dst string) {
	t.Helper()
	err := filepath.Walk(src, func(p string, info os.FileInfo, err error) error {
		if err != nil {
			return err
		}
		rel, _ := filepath.Rel(src, p)
		target := filepath.Join(dst, rel)
		if info.IsDir() {
			return os.MkdirAll(target, 0o700)
		}
		if info.Name() == "lock" {
			return nil
		}
		b, err := os.ReadFile(p)
		if err != nil {
			return err
		}
		return os.WriteFile(target, b, 0o600)
	})
	if err != nil {
		t.Fatal(err)
	}
}

// F7 (low), fixed. Was: Restore adds without bounds: a high-water near
// 2^32 (CLI typo; the chain never reports one) wraps the floor to a small
// number below leaves already released.
func TestReview_RestoreHighWaterOverflowWraps(t *testing.T) {
	dir := rvCreate(t, testConfig) // outstanding 2
	ks := rvOpen(t, dir)
	led := newLedger(t, ks)
	led.sign(ks, "a", 0) // leaf 0 released
	ks.Close()
	rvWipeState(t, dir, true)

	ks = rvOpen(t, dir)
	defer ks.Close()
	next, err := ks.Restore(math.MaxUint32 - 1)
	t.Logf("Restore(MaxUint32-1) -> next %d, %v", next, err)
	if err == nil && next < math.MaxUint32-1 {
		t.Errorf("restore floor wrapped to %d", next)
	}
	led.sign(ks, "b", 0)
	led.assertNoReuse()
}

// Keystores written before state and records carried the key's I (the live
// deployments' keystores) still open, sign and resume past their journal.
func TestLegacyKeystoreWithoutKeyBindingStillSigns(t *testing.T) {
	dir := rvCreate(t, testConfig)
	ks := rvOpen(t, dir)
	led := newLedger(t, ks)
	led.sign(ks, "a", 0)
	ks.Close()
	rvWrite(t, filepath.Join(dir, "state.json"), []byte(`{"next": 1, "floor": 0}`))
	rec := filepath.Join(dir, "journal", "0000000000.json")
	var r record
	if err := readJSON(rec, &r); err != nil {
		t.Fatal(err)
	}
	r.Key = ""
	if err := writeDurable(rec, r); err != nil {
		t.Fatal(err)
	}
	ks = rvOpen(t, dir)
	defer ks.Close()
	if q, err := led.sign(ks, "b", 0); err != nil || q != 1 {
		t.Fatalf("legacy keystore: leaf %d, %v", q, err)
	}
	led.assertNoReuse()
}
