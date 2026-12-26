package inkspace

import (
	"bufio"
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"sync"
)

// Storage keeps each board as an ordered list of Yjs updates. The server never
// decodes them: it appends what writers send and, when a writer connects, replaces
// the oldest updates with one snapshot of the whole board (see Compact).
//
// The server calls a Storage for one board at a time, in order, so an
// implementation only needs to be safe for concurrent use across different boards.
// Every method must be durable when it returns: the server tells the browser its
// edits are saved right after.
type Storage interface {
	// Load returns a board's updates, oldest first. A board that was never stored
	// has none, and that is not an error.
	Load(ctx context.Context, docID string) ([][]byte, error)
	// Append adds an update to the end of a board.
	Append(ctx context.Context, docID string, update []byte) error
	// Compact replaces the first n updates of a board with snapshot, keeping the
	// updates after them. snapshot contains everything those n updates did.
	Compact(ctx context.Context, docID string, n int, snapshot []byte) error
	// Delete removes a board. Deleting a board that doesn't exist is not an error.
	Delete(ctx context.Context, docID string) error
}

// MemoryStorage keeps boards in memory, for tests and demos. Everything is lost
// when the process exits.
func MemoryStorage() Storage { return &memoryStorage{boards: map[string][][]byte{}} }

type memoryStorage struct {
	mu     sync.Mutex
	boards map[string][][]byte
}

func (m *memoryStorage) Load(_ context.Context, docID string) ([][]byte, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	return append([][]byte(nil), m.boards[docID]...), nil
}

func (m *memoryStorage) Append(_ context.Context, docID string, update []byte) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.boards[docID] = append(m.boards[docID], update)
	return nil
}

func (m *memoryStorage) Compact(_ context.Context, docID string, n int, snapshot []byte) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	updates := m.boards[docID]
	if n < 0 || n > len(updates) {
		return fmt.Errorf("inkspace: compacting %d of %d updates", n, len(updates))
	}
	m.boards[docID] = append([][]byte{snapshot}, updates[n:]...)
	return nil
}

func (m *memoryStorage) Delete(_ context.Context, docID string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	delete(m.boards, docID)
	return nil
}

// fileName is the pattern a board id must match to be stored by FileStorage, so
// that ids can't name files outside its directory.
var fileName = regexp.MustCompile(`^[A-Za-z0-9_-]{1,128}$`)

// ErrInvalidDocID is returned for a board id that can't be used.
var ErrInvalidDocID = errors.New("inkspace: invalid board id")

// FileStorage keeps each board in dir as <docID>.log: a list of records, each a
// 4-byte big-endian length followed by the update. Board ids must match
// [A-Za-z0-9_-]{1,128}. The directory is created if needed.
func FileStorage(dir string) (Storage, error) {
	if err := os.MkdirAll(dir, 0o750); err != nil {
		return nil, err
	}
	return &fileStorage{dir: dir}, nil
}

type fileStorage struct{ dir string }

func (f *fileStorage) path(docID string) (string, error) {
	if !fileName.MatchString(docID) {
		return "", ErrInvalidDocID
	}
	return filepath.Join(f.dir, docID+".log"), nil
}

func (f *fileStorage) Load(_ context.Context, docID string) ([][]byte, error) {
	path, err := f.path(docID)
	if err != nil {
		return nil, err
	}
	data, err := os.ReadFile(path)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	updates, end := parseRecords(data)
	if end < len(data) {
		// A crash in the middle of an append left part of a record. Drop it, so the
		// next append starts on a record boundary.
		if err := os.Truncate(path, int64(end)); err != nil {
			return nil, err
		}
	}
	return updates, nil
}

func parseRecords(data []byte) (updates [][]byte, end int) {
	for end+4 <= len(data) {
		size := int(binary.BigEndian.Uint32(data[end:]))
		if size > len(data)-end-4 {
			break
		}
		updates = append(updates, data[end+4:end+4+size])
		end += 4 + size
	}
	return updates, end
}

func appendRecord(buf, update []byte) []byte {
	return append(binary.BigEndian.AppendUint32(buf, uint32(len(update))), update...)
}

func (f *fileStorage) Append(_ context.Context, docID string, update []byte) error {
	path, err := f.path(docID)
	if err != nil {
		return err
	}
	file, err := os.OpenFile(path, os.O_WRONLY|os.O_APPEND|os.O_CREATE, 0o640)
	if err != nil {
		return err
	}
	_, err = file.Write(appendRecord(nil, update))
	if err == nil {
		err = file.Sync()
	}
	return errors.Join(err, file.Close())
}

// Compact writes the new log beside the old one and renames it over, so a crash
// leaves one or the other.
func (f *fileStorage) Compact(ctx context.Context, docID string, n int, snapshot []byte) error {
	updates, err := f.Load(ctx, docID)
	if err != nil {
		return err
	}
	if n < 0 || n > len(updates) {
		return fmt.Errorf("inkspace: compacting %d of %d updates", n, len(updates))
	}
	path, _ := f.path(docID)
	tmp, err := os.CreateTemp(f.dir, docID+".*.tmp")
	if err != nil {
		return err
	}
	w := bufio.NewWriter(tmp)
	w.Write(appendRecord(nil, snapshot)) // write errors resurface in Flush
	for _, u := range updates[n:] {
		w.Write(appendRecord(nil, u))
	}
	err = errors.Join(w.Flush(), tmp.Chmod(0o640), tmp.Sync(), tmp.Close())
	if err == nil {
		err = os.Rename(tmp.Name(), path)
	}
	if err != nil {
		os.Remove(tmp.Name())
		return err
	}
	syncDir(f.dir) // make the rename itself durable
	return nil
}

func (f *fileStorage) Delete(_ context.Context, docID string) error {
	path, err := f.path(docID)
	if err != nil {
		return err
	}
	if err := os.Remove(path); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	syncDir(f.dir)
	return nil
}

func syncDir(dir string) {
	if d, err := os.Open(dir); err == nil {
		d.Sync()
		d.Close()
	}
}
