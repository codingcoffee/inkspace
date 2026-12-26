package inkspace

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"regexp"
	"strconv"
	"strings"
)

// Dialect selects the SQL flavour of SQLStorage.
type Dialect int

const (
	Postgres Dialect = iota // placeholders $1, $2; BYTEA
	SQLite                  // placeholders ?; BLOB
	MySQL                   // placeholders ?; LONGBLOB (MariaDB too)
)

// DefaultTable is the table SQLStorage uses unless told otherwise.
const DefaultTable = "inkspace_updates"

// tableName allows a table, optionally schema-qualified. It is checked because the
// name is written into the SQL; values always travel as parameters.
var tableName = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]{0,62}(\.[A-Za-z_][A-Za-z0-9_]{0,62})?$`)

// SQLStorage stores boards in one table of your existing database, with whichever
// database/sql driver you already use:
//
//	CREATE TABLE inkspace_updates (
//	  doc_id  VARCHAR(255) NOT NULL,
//	  seq     BIGINT       NOT NULL,
//	  data    BYTEA        NOT NULL,  -- BLOB on SQLite, LONGBLOB on MySQL
//	  PRIMARY KEY (doc_id, seq)
//	)
//
// Call CreateTable once at startup (or create the table in your own migrations).
// Pass table "" for DefaultTable.
func SQLStorage(db *sql.DB, dialect Dialect, table string) (*SQL, error) {
	if table == "" {
		table = DefaultTable
	}
	if !tableName.MatchString(table) {
		return nil, fmt.Errorf("inkspace: invalid table name %q", table)
	}
	if dialect < Postgres || dialect > MySQL {
		return nil, fmt.Errorf("inkspace: unknown SQL dialect %d", dialect)
	}
	return &SQL{db: db, dialect: dialect, table: table}, nil
}

// SQL is the Storage returned by SQLStorage.
type SQL struct {
	db      *sql.DB
	dialect Dialect
	table   string
}

// q writes the query for the dialect: "?" placeholders become $1, $2 on Postgres,
// and {t} becomes the table name.
func (s *SQL) q(query string) string {
	query = strings.ReplaceAll(query, "{t}", s.table)
	if s.dialect != Postgres {
		return query
	}
	var b strings.Builder
	n := 0
	for _, r := range query {
		if r == '?' {
			n++
			b.WriteString("$" + strconv.Itoa(n))
		} else {
			b.WriteRune(r)
		}
	}
	return b.String()
}

// CreateTable creates the table and its index if they don't exist.
func (s *SQL) CreateTable(ctx context.Context) error {
	blob := map[Dialect]string{Postgres: "BYTEA", SQLite: "BLOB", MySQL: "LONGBLOB"}[s.dialect]
	_, err := s.db.ExecContext(ctx, s.q(`CREATE TABLE IF NOT EXISTS {t} (
  doc_id VARCHAR(255) NOT NULL,
  seq BIGINT NOT NULL,
  data `+blob+` NOT NULL,
  PRIMARY KEY (doc_id, seq)
)`))
	return err
}

func (s *SQL) Load(ctx context.Context, docID string) ([][]byte, error) {
	rows, err := s.db.QueryContext(ctx, s.q(`SELECT data FROM {t} WHERE doc_id = ? ORDER BY seq`), docID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var updates [][]byte
	for rows.Next() {
		var data []byte
		if err := rows.Scan(&data); err != nil {
			return nil, err
		}
		updates = append(updates, data)
	}
	return updates, rows.Err()
}

func (s *SQL) Append(ctx context.Context, docID string, update []byte) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		var last int64
		err := tx.QueryRowContext(ctx, s.q(`SELECT COALESCE(MAX(seq), 0) FROM {t} WHERE doc_id = ?`), docID).Scan(&last)
		if err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, s.q(`INSERT INTO {t} (doc_id, seq, data) VALUES (?, ?, ?)`), docID, last+1, update)
		return err
	})
}

// Compact deletes the first n rows and stores the snapshot under the sequence
// number of the last of them, so it sorts before the rows that are kept.
func (s *SQL) Compact(ctx context.Context, docID string, n int, snapshot []byte) error {
	if n <= 0 {
		return fmt.Errorf("inkspace: compacting %d updates", n)
	}
	return s.tx(ctx, func(tx *sql.Tx) error {
		var through int64
		err := tx.QueryRowContext(ctx, s.q(`SELECT seq FROM {t} WHERE doc_id = ? ORDER BY seq LIMIT 1 OFFSET ?`), docID, n-1).Scan(&through)
		if errors.Is(err, sql.ErrNoRows) {
			return fmt.Errorf("inkspace: compacting %d updates of a board that has fewer", n)
		}
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, s.q(`DELETE FROM {t} WHERE doc_id = ? AND seq <= ?`), docID, through); err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, s.q(`INSERT INTO {t} (doc_id, seq, data) VALUES (?, ?, ?)`), docID, through, snapshot)
		return err
	})
}

func (s *SQL) Delete(ctx context.Context, docID string) error {
	_, err := s.db.ExecContext(ctx, s.q(`DELETE FROM {t} WHERE doc_id = ?`), docID)
	return err
}

func (s *SQL) tx(ctx context.Context, fn func(*sql.Tx) error) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	if err := fn(tx); err != nil {
		tx.Rollback()
		return err
	}
	return tx.Commit()
}
