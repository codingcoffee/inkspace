//go:build bunsql

// Checks SQLStorage against real SQLite and Postgres through Bun's built-in
// clients, since this module has no SQL driver dependency:
//
//	go test -tags bunsql -run SQL .
//	INKSPACE_TEST_POSTGRES=postgres://user:pass@localhost/db go test -tags bunsql -run SQL .
//	INKSPACE_TEST_MYSQL=mysql://user:pass@localhost/db go test -tags bunsql -run SQL .

package inkspace

import (
	"bufio"
	"context"
	"database/sql"
	"database/sql/driver"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"os"
	"os/exec"
	"strings"
	"testing"
)

func init() { sql.Register("bunproxy", bunDriver{}) }

type bunDriver struct{}

// Open takes "dialect" or "dialect url".
func (bunDriver) Open(name string) (driver.Conn, error) {
	args := append([]string{"testdata/sqlproxy.ts"}, strings.Fields(name)...)
	cmd := exec.Command("bun", args...)
	cmd.Stderr = os.Stderr
	in, _ := cmd.StdinPipe()
	out, _ := cmd.StdoutPipe()
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	dec := json.NewDecoder(bufio.NewReader(out))
	dec.UseNumber()
	return &bunConn{cmd: cmd, in: in, enc: json.NewEncoder(in), dec: dec}, nil
}

type bunConn struct {
	cmd *exec.Cmd
	in  io.Closer
	enc *json.Encoder
	dec *json.Decoder
}

func (c *bunConn) call(query string, args []driver.Value) ([][]any, error) {
	enc := make([]any, len(args))
	for i, a := range args {
		if b, ok := a.([]byte); ok {
			enc[i] = map[string]string{"b64": base64.StdEncoding.EncodeToString(b)}
		} else {
			enc[i] = a
		}
	}
	if err := c.enc.Encode(map[string]any{"sql": query, "args": enc}); err != nil {
		return nil, err
	}
	var res struct {
		Rows  [][]any `json:"rows"`
		Error string  `json:"error"`
	}
	if err := c.dec.Decode(&res); err != nil {
		return nil, err
	}
	if res.Error != "" {
		return nil, errors.New(res.Error)
	}
	return res.Rows, nil
}

func (c *bunConn) Prepare(query string) (driver.Stmt, error) { return &bunStmt{c, query}, nil }
func (c *bunConn) Close() error                              { c.in.Close(); return c.cmd.Wait() }
func (c *bunConn) Begin() (driver.Tx, error) {
	_, err := c.call("BEGIN", nil)
	return bunTx{c}, err
}

type bunTx struct{ c *bunConn }

func (t bunTx) Commit() error   { _, err := t.c.call("COMMIT", nil); return err }
func (t bunTx) Rollback() error { _, err := t.c.call("ROLLBACK", nil); return err }

type bunStmt struct {
	c     *bunConn
	query string
}

func (s *bunStmt) Close() error  { return nil }
func (s *bunStmt) NumInput() int { return -1 }
func (s *bunStmt) Exec(args []driver.Value) (driver.Result, error) {
	_, err := s.c.call(s.query, args)
	return driver.RowsAffected(0), err
}
func (s *bunStmt) Query(args []driver.Value) (driver.Rows, error) {
	rows, err := s.c.call(s.query, args)
	return &bunRows{rows: rows}, err
}

type bunRows struct{ rows [][]any }

func (r *bunRows) Columns() []string {
	n := 1
	if len(r.rows) > 0 {
		n = len(r.rows[0])
	}
	return make([]string, n)
}
func (r *bunRows) Close() error { return nil }
func (r *bunRows) Next(dest []driver.Value) error {
	if len(r.rows) == 0 {
		return io.EOF
	}
	for i, v := range r.rows[0] {
		switch v := v.(type) {
		case json.Number:
			dest[i], _ = v.Int64()
		case map[string]any:
			dest[i], _ = base64.StdEncoding.DecodeString(v["b64"].(string))
		default:
			dest[i] = v
		}
	}
	r.rows = r.rows[1:]
	return nil
}

func testSQL(t *testing.T, dsn string, dialect Dialect) {
	db, err := sql.Open("bunproxy", dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	store, err := SQLStorage(db, dialect, "inkspace_test_updates")
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	if _, err := db.ExecContext(ctx, "DROP TABLE IF EXISTS inkspace_test_updates"); err != nil {
		t.Fatal(err)
	}
	for range 2 { // IF NOT EXISTS: twice is fine
		if err := store.CreateTable(ctx); err != nil {
			t.Fatal(err)
		}
	}
	testStorage(t, store)
	db.ExecContext(ctx, "DROP TABLE inkspace_test_updates")
}

func TestSQLStorageSQLite(t *testing.T) { testSQL(t, "sqlite", SQLite) }

func TestSQLStoragePostgres(t *testing.T) {
	url := os.Getenv("INKSPACE_TEST_POSTGRES")
	if url == "" {
		t.Skip("set INKSPACE_TEST_POSTGRES to a Postgres URL")
	}
	testSQL(t, "postgres "+url, Postgres)
}

func TestSQLStorageMySQL(t *testing.T) {
	url := os.Getenv("INKSPACE_TEST_MYSQL")
	if url == "" {
		t.Skip("set INKSPACE_TEST_MYSQL to a MySQL or MariaDB URL")
	}
	testSQL(t, "mysql "+url, MySQL)
}
