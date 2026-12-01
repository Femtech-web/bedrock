// Package keystore holds a stateful LMS private key on disk and guarantees,
// within the limits of a software signer, that no leaf signs two messages.
//
// Rules:
//   - One process at a time: an exclusive flock on the directory's lock file.
//   - Write-ahead reservation: the next leaf is advanced and fsynced before
//     the signature exists, so a crash burns the leaf instead of reusing it.
//   - Every signature is persisted before release; asking again for the same
//     digest returns the same bytes and consumes nothing.
//   - The chain's high-water mark (BedrockCore.recoveryNextLeaf) is an input:
//     the signer never goes below it, and never has more than Outstanding
//     signatures above it that have not landed.
//   - The last ReservedTail leaves only sign recovery-key rotations.
//   - Backups hold the seed only. Losing state requires Restore, which skips
//     past every leaf that could have been signed but not landed.
//
// A full rollback of the directory (state and journal together) cannot be
// detected from inside; that is the residual risk NIST SP 800-208 addresses
// by requiring hardware for stateful keys. See docs/threat-model.md.
package keystore

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"syscall"

	"github.com/femtech-web/bedrock/signer/internal/hbs"
)

var (
	ErrLocked      = errors.New("keystore is in use by another process")
	ErrNoState     = errors.New("leaf state missing: run restore with the chain's high-water mark")
	ErrExhausted   = errors.New("no ordinary leaves left: rotate the recovery key")
	ErrOutstanding = errors.New("too many signatures not yet landed on chain")
	ErrExists      = errors.New("keystore already exists")
)

// Stage names the points where tests inject a crash.
type Stage int

const (
	AfterReserve Stage = iota + 1
	AfterSign
	AfterPersist
)

type Config struct {
	Params       hbs.Params `json:"params"`
	Outstanding  uint32     `json:"outstanding"`
	ReservedTail uint32     `json:"reservedTail"`
}

type keyFile struct {
	Config
	ID   string `json:"id"`
	Seed string `json:"seed"`
}

// Floor is the restore point: leaves below it may have been released by an
// earlier incarnation, so the outstanding window is measured from
// max(chain high-water, Floor).
type stateFile struct {
	Next  uint32 `json:"next"`
	Floor uint32 `json:"floor"`
}

type record struct {
	Leaf      uint32 `json:"leaf"`
	Digest    string `json:"digest"`
	Signature string `json:"signature,omitempty"`
}

type Keystore struct {
	dir   string
	lock  *os.File
	key   keyFile
	id    [hbs.IDLen]byte
	seed  []byte
	h     uint32
	crash func(Stage) error
}

// Create generates a new key from the OS CSPRNG. It never derives from any
// other secret.
func Create(dir string, cfg Config) error {
	h, err := cfg.Params.Height()
	if err != nil {
		return err
	}
	if cfg.Outstanding == 0 || cfg.ReservedTail >= 1<<h {
		return errors.New("outstanding must be >= 1 and reservedTail < 2^h")
	}
	if err := os.MkdirAll(filepath.Join(dir, "journal"), 0o700); err != nil {
		return err
	}
	if _, err := os.Stat(filepath.Join(dir, "key.json")); err == nil {
		return ErrExists
	}
	id, seed := make([]byte, hbs.IDLen), make([]byte, hbs.SeedLen)
	if _, err := rand.Read(id); err != nil {
		return err
	}
	if _, err := rand.Read(seed); err != nil {
		return err
	}
	k := keyFile{Config: cfg, ID: hex.EncodeToString(id), Seed: hex.EncodeToString(seed)}
	if err := writeDurable(filepath.Join(dir, "key.json"), k); err != nil {
		return err
	}
	return writeDurable(filepath.Join(dir, "state.json"), stateFile{Next: 0})
}

// Open takes the directory's exclusive lock; Close releases it.
func Open(dir string) (*Keystore, error) {
	lock, err := os.OpenFile(filepath.Join(dir, "lock"), os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return nil, err
	}
	if err := syscall.Flock(int(lock.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		lock.Close()
		return nil, ErrLocked
	}
	ks := &Keystore{dir: dir, lock: lock, crash: func(Stage) error { return nil }}
	if err := readJSON(filepath.Join(dir, "key.json"), &ks.key); err != nil {
		ks.Close()
		return nil, err
	}
	id, err := hex.DecodeString(ks.key.ID)
	if err != nil || len(id) != hbs.IDLen {
		ks.Close()
		return nil, errors.New("corrupt key file")
	}
	copy(ks.id[:], id)
	if ks.seed, err = hex.DecodeString(ks.key.Seed); err != nil {
		ks.Close()
		return nil, err
	}
	if ks.h, err = ks.key.Params.Height(); err != nil {
		ks.Close()
		return nil, err
	}
	return ks, nil
}

func (ks *Keystore) Close() error {
	syscall.Flock(int(ks.lock.Fd()), syscall.LOCK_UN)
	return ks.lock.Close()
}

// InjectCrash makes the next Sign stop at the given stage; tests only.
func (ks *Keystore) InjectCrash(stage Stage) {
	ks.crash = func(s Stage) error {
		if s == stage {
			return fmt.Errorf("injected crash at stage %d", s)
		}
		return nil
	}
}

func (ks *Keystore) PublicKey() ([]byte, error) {
	return hbs.PublicKey(ks.key.Params, ks.id, ks.seed)
}

// Next is the leaf the next new signature would use, or ErrNoState.
func (ks *Keystore) Next() (uint32, error) {
	st, err := ks.state()
	return st.Next, err
}

func (ks *Keystore) state() (stateFile, error) {
	var st stateFile
	if err := readJSON(filepath.Join(ks.dir, "state.json"), &st); err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return st, ErrNoState
		}
		return st, err
	}
	return st, nil
}

// Restore rebuilds lost state from the chain: every leaf below
// chainHighWater + Outstanding may have been used, so signing resumes there.
// Losing state a second time before anything lands needs a fresh skip of
// the same size on top; the operator must land a signature after restoring.
func (ks *Keystore) Restore(chainHighWater uint32) (uint32, error) {
	if _, err := ks.Next(); err == nil {
		return 0, errors.New("state present; restore only replaces lost state")
	}
	next := chainHighWater + ks.key.Outstanding
	return next, writeDurable(filepath.Join(ks.dir, "state.json"), stateFile{Next: next, Floor: next})
}

// Reclaim rewinds past leaves that were reserved but never persisted, after
// a crash filled the outstanding window. Signatures are released only after
// they are persisted, so an unpersisted leaf was never revealed and signing
// it once more leaks nothing. Persisted leaves are never rewound.
func (ks *Keystore) Reclaim(chainHighWater uint32) (uint32, error) {
	st, err := ks.state()
	if err != nil {
		return 0, err
	}
	next := st.Next
	floor := max(chainHighWater, st.Floor)
	recs, err := ks.Journal()
	if err != nil {
		return 0, err
	}
	for _, r := range recs {
		floor = max(floor, r.Leaf+1)
	}
	if floor >= next {
		return next, nil
	}
	return floor, writeDurable(filepath.Join(ks.dir, "state.json"), stateFile{Next: floor, Floor: st.Floor})
}

// Sign returns an LMS signature over digest. chainHighWater is the contract's
// recoveryNextLeaf; rotation permits the reserved tail.
func (ks *Keystore) Sign(digest [32]byte, chainHighWater uint32, rotation bool) (sig []byte, leaf uint32, err error) {
	digestHex := hex.EncodeToString(digest[:])
	if rec, ok := ks.find(digestHex); ok && rec.Signature != "" && rec.Leaf >= chainHighWater {
		sig, err := hex.DecodeString(rec.Signature)
		return sig, rec.Leaf, err
	}
	st, err := ks.state()
	if err != nil {
		return nil, 0, err
	}
	q := max(st.Next, chainHighWater)
	if q+1 > max(chainHighWater, st.Floor)+ks.key.Outstanding {
		return nil, 0, ErrOutstanding
	}
	limit := uint32(1)<<ks.h - ks.key.ReservedTail
	if rotation {
		limit = uint32(1) << ks.h
	}
	if q >= limit {
		return nil, 0, ErrExhausted
	}

	if err := writeDurable(filepath.Join(ks.dir, "state.json"), stateFile{Next: q + 1, Floor: st.Floor}); err != nil {
		return nil, 0, err
	}
	if err := ks.crash(AfterReserve); err != nil {
		return nil, 0, err
	}
	sig, err = hbs.SignAt(ks.key.Params, ks.id, ks.seed, q, digest[:])
	if err != nil {
		return nil, 0, err
	}
	if err := ks.crash(AfterSign); err != nil {
		return nil, 0, err
	}
	rec := record{Leaf: q, Digest: digestHex, Signature: hex.EncodeToString(sig)}
	if err := writeDurable(ks.recordPath(q), rec); err != nil {
		return nil, 0, err
	}
	if err := ks.crash(AfterPersist); err != nil {
		return nil, 0, err
	}
	return sig, q, nil
}

// Journal lists every persisted signature, ordered by leaf.
func (ks *Keystore) Journal() ([]record, error) {
	entries, err := os.ReadDir(filepath.Join(ks.dir, "journal"))
	if err != nil {
		return nil, err
	}
	out := make([]record, 0, len(entries))
	for _, e := range entries {
		var r record
		if err := readJSON(filepath.Join(ks.dir, "journal", e.Name()), &r); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, nil
}

func (ks *Keystore) find(digestHex string) (record, bool) {
	recs, err := ks.Journal()
	if err != nil {
		return record{}, false
	}
	for i := len(recs) - 1; i >= 0; i-- {
		if recs[i].Digest == digestHex {
			return recs[i], true
		}
	}
	return record{}, false
}

func (ks *Keystore) recordPath(q uint32) string {
	return filepath.Join(ks.dir, "journal", fmt.Sprintf("%010d.json", q))
}

// Fingerprint identifies the key without revealing it.
func (ks *Keystore) Fingerprint() string {
	pub, err := ks.PublicKey()
	if err != nil {
		return ""
	}
	sum := sha256.Sum256(pub)
	return hex.EncodeToString(sum[:8])
}

func (ks *Keystore) Config() Config { return ks.key.Config }

func readJSON(path string, v any) error {
	data, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	return json.Unmarshal(data, v)
}

// writeDurable replaces path atomically: temp file, fsync, rename, fsync dir.
func writeDurable(path string, v any) error {
	data, err := json.MarshalIndent(v, "", " ")
	if err != nil {
		return err
	}
	tmp := path + ".tmp"
	f, err := os.OpenFile(tmp, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	if _, err := f.Write(append(data, '\n')); err != nil {
		f.Close()
		return err
	}
	if err := f.Sync(); err != nil {
		f.Close()
		return err
	}
	if err := f.Close(); err != nil {
		return err
	}
	if err := os.Rename(tmp, path); err != nil {
		return err
	}
	d, err := os.Open(filepath.Dir(path))
	if err != nil {
		return err
	}
	defer d.Close()
	return d.Sync()
}
