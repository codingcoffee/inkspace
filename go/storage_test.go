package inkspace

import (
	"context"
	"os"
	"path/filepath"
	"testing"
)

// testStorage checks the Storage contract.
func testStorage(t *testing.T, store Storage) {
	ctx := context.Background()
	check := func(id string, want ...string) {
		t.Helper()
		got, err := store.Load(ctx, id)
		if err != nil {
			t.Fatal(err)
		}
		var w [][]byte
		for _, s := range want {
			w = append(w, []byte(s))
		}
		if !equalUpdates(got, w) {
			t.Fatalf("%s: %q, want %q", id, got, w)
		}
	}
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}

	check("never-stored")
	for _, u := range []string{"a", "b", "c", "d"} {
		must(store.Append(ctx, "b1", []byte(u)))
	}
	must(store.Append(ctx, "b2", []byte("other")))
	check("b1", "a", "b", "c", "d")

	must(store.Compact(ctx, "b1", 3, []byte("abc")))
	check("b1", "abc", "d")
	must(store.Append(ctx, "b1", []byte("e")))
	check("b1", "abc", "d", "e")
	must(store.Compact(ctx, "b1", 3, []byte("abcde")))
	check("b1", "abcde")
	must(store.Compact(ctx, "b1", 1, []byte("again")))
	check("b1", "again")
	if err := store.Compact(ctx, "b1", 5, []byte("too many")); err == nil {
		t.Error("compacting more updates than stored should fail")
	}
	check("b1", "again")

	big := make([]byte, 1<<20)
	for i := range big {
		big[i] = byte(i)
	}
	must(store.Append(ctx, "b1", big))
	check("b1", "again", string(big))

	must(store.Delete(ctx, "b1"))
	check("b1")
	must(store.Delete(ctx, "b1")) // already gone
	check("b2", "other")
}

func TestMemoryStorage(t *testing.T) { testStorage(t, MemoryStorage()) }

func TestFileStorage(t *testing.T) {
	dir := t.TempDir()
	store, err := FileStorage(dir)
	if err != nil {
		t.Fatal(err)
	}
	testStorage(t, store)

	ctx := context.Background()
	for _, id := range []string{"../escape", "a/b", "", "a.b", string(make([]byte, 129))} {
		if err := store.Append(ctx, id, []byte("x")); err != ErrInvalidDocID {
			t.Errorf("id %q: %v", id, err)
		}
	}

	// A torn final record (a crash mid-append) is dropped on load.
	store.Append(ctx, "torn", []byte("whole"))
	path := filepath.Join(dir, "torn.log")
	f, _ := os.OpenFile(path, os.O_WRONLY|os.O_APPEND, 0)
	f.Write([]byte{0, 0, 0, 9, 'p', 'a'})
	f.Close()
	got, err := store.Load(ctx, "torn")
	if err != nil || !equalUpdates(got, [][]byte{[]byte("whole")}) {
		t.Fatalf("torn log: %q %v", got, err)
	}
	store.Append(ctx, "torn", []byte("next"))
	got, _ = store.Load(ctx, "torn")
	if !equalUpdates(got, [][]byte{[]byte("whole"), []byte("next")}) {
		t.Fatalf("append after a torn record: %q", got)
	}

	// The format is the one the other example servers use.
	data, _ := os.ReadFile(path)
	if want := "\x00\x00\x00\x05whole\x00\x00\x00\x04next"; string(data) != want {
		t.Errorf("file holds %q", data)
	}
	if entries, _ := os.ReadDir(dir); len(entries) != 2 { // b2.log, torn.log: no temp files left
		t.Errorf("files left in the directory: %v", entries)
	}
}

func TestSQLQueries(t *testing.T) {
	pg, _ := SQLStorage(nil, Postgres, "")
	if got := pg.q(`INSERT INTO {t} (doc_id, seq, data) VALUES (?, ?, ?)`); got != `INSERT INTO inkspace_updates (doc_id, seq, data) VALUES ($1, $2, $3)` {
		t.Error(got)
	}
	lite, _ := SQLStorage(nil, SQLite, "app.boards")
	if got := lite.q(`SELECT data FROM {t} WHERE doc_id = ?`); got != `SELECT data FROM app.boards WHERE doc_id = ?` {
		t.Error(got)
	}
	for _, bad := range []string{"x; DROP TABLE users", "a.b.c", "1abc", "a-b", `"quoted"`} {
		if _, err := SQLStorage(nil, Postgres, bad); err == nil {
			t.Errorf("table %q accepted", bad)
		}
	}
	if _, err := SQLStorage(nil, Dialect(9), ""); err == nil {
		t.Error("unknown dialect accepted")
	}
}
