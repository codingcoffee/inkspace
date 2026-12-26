package engine

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	inkspace "github.com/codingcoffee/inkspace/go"
)

func newEngine(t *testing.T, opts Options) *Engine {
	t.Helper()
	e, err := New(opts)
	if err != nil {
		t.Fatal(err)
	}
	return e
}

const diagram = `[
  {"op":"create","shape":{"id":"$api","type":"rect","text":"API"}},
  {"op":"create","shape":{"id":"$db","type":"ellipse","text":"Database"}},
  {"op":"connect","from":"$api","to":"$db","label":"reads"},
  {"op":"layout"}
]`

func TestApplyAndRead(t *testing.T) {
	e := newEngine(t, Options{})
	ctx := context.Background()
	opts := ApplyOptions{Agent: "Assistant"}
	opts.User = inkspace.User{ID: "u1", Name: "Ada"}
	edit, err := e.Apply(ctx, nil, []byte(diagram), opts)
	if err != nil {
		t.Fatal(err)
	}
	if !edit.Result.OK || len(edit.Result.Created) != 3 || edit.Result.IDs["$api"] == "" {
		t.Fatalf("result %+v", edit.Result)
	}
	if len(edit.Update) == 0 || edit.Presence == nil {
		t.Fatal("no update or presence")
	}
	var presence struct {
		User struct {
			Name    string
			IsAgent bool
		}
		Selection []string
	}
	json.Unmarshal(edit.Presence, &presence)
	if presence.User.Name != "Assistant" || !presence.User.IsAgent || len(presence.Selection) != 3 {
		t.Errorf("presence %s", edit.Presence)
	}

	updates := [][]byte{edit.Update}
	text, err := e.Read(ctx, updates, ReadOptions{})
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{`"API"`, `"Database"`, "reads", "Page 1"} {
		if !strings.Contains(text, want) {
			t.Errorf("text has no %s:\n%s", want, text)
		}
	}
	mermaid, err := e.Read(ctx, updates, ReadOptions{Format: "mermaid"})
	if err != nil || !strings.Contains(mermaid, `-->|"reads"|`) {
		t.Errorf("mermaid %q %v", mermaid, err)
	}
	asJSON, err := e.Read(ctx, updates, ReadOptions{Format: "json"})
	if err != nil || !json.Valid([]byte(asJSON)) || !strings.Contains(asJSON, "Database") {
		t.Errorf("json %q %v", asJSON, err)
	}
	only, _ := e.Read(ctx, updates, ReadOptions{IDs: []string{edit.Result.IDs["$db"]}})
	if strings.Contains(only, `"API"`) || !strings.Contains(only, "Database") {
		t.Errorf("ids filter:\n%s", only)
	}

	// The next edit builds on the first.
	next, err := e.Apply(ctx, updates, []byte(fmt.Sprintf(`[{"op":"update","id":%q,"text":"Postgres"}]`, edit.Result.IDs["$db"])), opts)
	if err != nil || !next.Result.OK {
		t.Fatalf("%+v %v", next.Result, err)
	}
	text, _ = e.Read(ctx, append(updates, next.Update), ReadOptions{})
	if !strings.Contains(text, "Postgres") || strings.Contains(text, `"Database"`) {
		t.Errorf("after update:\n%s", text)
	}
}

func TestInvalidOpsChangeNothing(t *testing.T) {
	e := newEngine(t, Options{})
	edit, err := e.Apply(context.Background(), nil, []byte(`[{"op":"create","shape":{"type":"rect"}},{"op":"delete","ids":["shape:nope"]}]`), ApplyOptions{})
	if err != nil {
		t.Fatal(err)
	}
	if edit.Result.OK || len(edit.Result.Errors) == 0 || edit.Update != nil || edit.Presence != nil {
		t.Fatalf("%+v", edit)
	}
	if _, err := e.Apply(context.Background(), nil, []byte(`[{"op":`), ApplyOptions{}); err == nil {
		t.Error("broken JSON accepted")
	}
	edit, _ = e.Apply(context.Background(), nil, []byte(`{"op":"create"}`), ApplyOptions{})
	if edit.Result.OK {
		t.Error("an object instead of an array was accepted")
	}
}

func TestCommentOps(t *testing.T) {
	e := newEngine(t, Options{})
	ctx := context.Background()
	ops := []byte(`[{"op":"comment","anchor":{"kind":"point","pageId":"page:main","x":1,"y":2},"body":"Looks good"}]`)
	edit, err := e.Apply(ctx, nil, ops, ApplyOptions{})
	if err != nil || edit.Result.OK || !strings.Contains(edit.Result.Errors[0].Message, "comment ops are not allowed") {
		t.Fatalf("comment ops not refused: %+v %v", edit.Result, err)
	}

	opts := ApplyOptions{Agent: "Assistant", AllowComments: true}
	opts.User = inkspace.User{ID: "u1", Name: "Ada"}
	edit, err = e.Apply(ctx, nil, ops, opts)
	if err != nil || !edit.Result.OK || len(edit.Result.Threads) != 1 {
		t.Fatalf("%+v %v", edit.Result, err)
	}
	text, _ := e.Read(ctx, [][]byte{edit.Update}, ReadOptions{})
	if !strings.Contains(text, "Assistant (via Ada)") || !strings.Contains(text, "Looks good") {
		t.Errorf("comment author:\n%s", text)
	}
	if text, _ := e.Read(ctx, [][]byte{edit.Update}, ReadOptions{NoComments: true}); strings.Contains(text, "Looks good") {
		t.Errorf("NoComments:\n%s", text)
	}
}

func TestReadWithAppThreads(t *testing.T) {
	e := newEngine(t, Options{})
	ctx := context.Background()
	edit, _ := e.Apply(ctx, nil, []byte(diagram), ApplyOptions{})
	threads := `[{"id":"thread:1","anchor":{"kind":"point","pageId":"page:main","x":0,"y":0},"resolved":false,"createdAt":1,
	  "messages":[{"id":"msg:1","authorId":"u2","authorName":"Bob","body":"Is this cached?","createdAt":1,"editedAt":null}]}]`
	text, err := e.Read(ctx, [][]byte{edit.Update}, ReadOptions{Threads: json.RawMessage(threads)})
	if err != nil || !strings.Contains(text, "Is this cached?") || !strings.Contains(text, "Bob") {
		t.Fatalf("threads not in the context: %v\n%s", err, text)
	}
}

func TestMermaid(t *testing.T) {
	e := newEngine(t, Options{})
	ctx := context.Background()
	x, y := 500.0, 100.0
	edit, err := e.ImportMermaid(ctx, nil, "flowchart LR\n  web[Web app] --> api(API)\n  api --> db[(Postgres)]", MermaidOptions{X: &x, Y: &y})
	if err != nil || !edit.Result.OK || len(edit.Result.Created) != 5 {
		t.Fatalf("%+v %v", edit.Result, err)
	}
	text, _ := e.Read(ctx, [][]byte{edit.Update}, ReadOptions{})
	if !strings.Contains(text, "Postgres") || !strings.Contains(text, "at (500,") || !strings.Contains(text, ",100)") {
		t.Errorf("imported:\n%s", text)
	}
	_, err = e.ImportMermaid(ctx, nil, "this is not mermaid", MermaidOptions{})
	var se *ScriptError
	if !errors.As(err, &se) || !strings.Contains(se.Message, "not a Mermaid flowchart") {
		t.Errorf("bad mermaid: %v", err)
	}
}

func TestErrors(t *testing.T) {
	e := newEngine(t, Options{MaxInput: 100})
	ctx := context.Background()
	var se *ScriptError
	if _, err := e.Read(ctx, nil, ReadOptions{Page: "No such page"}); !errors.As(err, &se) || !strings.Contains(se.Message, "page not found") {
		t.Errorf("unknown page: %v", err)
	}
	if _, err := e.Read(ctx, nil, ReadOptions{Format: "pdf"}); !errors.As(err, &se) {
		t.Errorf("unknown format: %v", err)
	}
	if _, err := e.Apply(ctx, nil, []byte(diagram), ApplyOptions{}); !errors.Is(err, ErrTooLarge) {
		t.Errorf("large input: %v", err)
	}
	if _, err := e.Read(ctx, [][]byte{{1, 2, 3}}, ReadOptions{}); err == nil {
		t.Error("a corrupt update was accepted")
	}
	canceled, cancel := context.WithCancel(ctx)
	cancel()
	if _, err := e.Read(canceled, nil, ReadOptions{}); !errors.Is(err, context.Canceled) {
		t.Errorf("canceled context: %v", err)
	}
}

func TestTimeout(t *testing.T) {
	e := newEngine(t, Options{Timeout: time.Millisecond, Runtimes: 1})
	var ops strings.Builder
	ops.WriteString("[")
	for i := range 1500 {
		fmt.Fprintf(&ops, `{"op":"create","shape":{"id":"$n%d","type":"rect","text":"node %d"}},`, i, i)
	}
	ops.WriteString(`{"op":"layout","algorithm":"layered"}]`)
	_, err := e.Apply(context.Background(), nil, []byte(ops.String()), ApplyOptions{})
	if !errors.Is(err, ErrTimeout) {
		t.Fatalf("expected a timeout, got %v", err)
	}
	// The engine still works afterwards, with a fresh runtime.
	e.opts.Timeout = 10 * time.Second
	if _, err := e.Read(context.Background(), nil, ReadOptions{}); err != nil {
		t.Fatal(err)
	}
}

// A regular expression that runs long can't be interrupted, so the timeout doesn't
// cover it: the bundle's patterns must stay linear. These inputs took cubic or
// quadratic time before (minutes, or forever, at these sizes).
func TestHostileInputIsFast(t *testing.T) {
	const n = 256 << 10
	const t0 = 180_000 // shape text is capped at 200,000 characters
	text := func(s string) string { b, _ := json.Marshal(s); return string(b) }
	// The ops must be applied, or the slow code never runs.
	applied := func(edit Edit, err error) error {
		if err == nil && !edit.Result.OK {
			return fmt.Errorf("not applied: %+v", edit.Result.Errors)
		}
		return err
	}
	cases := []struct {
		name string
		run  func(e *Engine) error
	}{
		{"mermaid edge label of spaces", func(e *Engine) error {
			_, err := e.ImportMermaid(context.Background(), nil, "flowchart LR\nA -- "+strings.Repeat(" ", n)+"x", MermaidOptions{})
			var se *ScriptError
			if errors.As(err, &se) {
				return nil // refusing it is fine; hanging isn't
			}
			return err
		}},
		{"unclosed highlights", func(e *Engine) error {
			created, err := e.Apply(context.Background(), nil, []byte(`[{"op":"create","shape":{"id":"$t","type":"text","text":`+
				text(strings.Repeat("<mark>", t0/6))+`}}]`), ApplyOptions{})
			if err = applied(created, err); err != nil {
				return err
			}
			// 30,000 matches: refused, after finding them all.
			ops := fmt.Sprintf(`[{"op":"highlight","id":%q,"quotes":["mark"],"all":true}]`, created.Result.IDs["$t"])
			edit, err := e.Apply(context.Background(), [][]byte{created.Update}, []byte(ops), ApplyOptions{})
			if err == nil && (edit.Result.OK || !strings.Contains(fmt.Sprint(edit.Result.Errors), "at most 1000")) {
				return fmt.Errorf("expected the highlight limit, got %+v", edit.Result)
			}
			return err
		}},
		{"quote across whitespace", func(e *Engine) error {
			quote := strings.Repeat("a ", 2000) + "b"
			return applied(e.Apply(context.Background(), nil, []byte(`[{"op":"create","shape":{"id":"$t","type":"text","text":`+
				text(strings.Repeat("a  ", t0/3)+"b")+`}},{"op":"highlight","id":"$t","quotes":[`+text(quote)+`],"all":true}]`), ApplyOptions{}))
		}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			e := newEngine(t, Options{Runtimes: 1}) // a stuck call would hold the runtime
			start := time.Now()
			done := make(chan error, 1)
			go func() { done <- c.run(e) }()
			select {
			case err := <-done:
				if err != nil {
					t.Error(err)
				}
				t.Logf("%v", time.Since(start).Round(time.Millisecond))
			case <-time.After(5 * time.Second * slowdown):
				t.Errorf("still running after %v", 5*time.Second*slowdown)
			}
		})
	}
}

func TestConcurrentCalls(t *testing.T) {
	e := newEngine(t, Options{Runtimes: 2})
	var wg sync.WaitGroup
	errs := make(chan error, 20)
	for range 20 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			edit, err := e.Apply(context.Background(), nil, []byte(diagram), ApplyOptions{})
			if err == nil && !edit.Result.OK {
				err = fmt.Errorf("%+v", edit.Result)
			}
			errs <- err
		}()
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		if err != nil {
			t.Fatal(err)
		}
	}
}

// The script sees no Go or host APIs beyond random bytes.
func TestNoHostAccess(t *testing.T) {
	e := newEngine(t, Options{})
	err := e.run(context.Background(), func(v *vm) error {
		res, err := v.rt.RunString(`[typeof require, typeof process, typeof fetch, typeof XMLHttpRequest, typeof setTimeout, typeof Deno, typeof Bun].join(",")`)
		if err != nil {
			return err
		}
		if got := res.String(); got != "undefined,undefined,undefined,undefined,undefined,undefined,undefined" {
			return fmt.Errorf("host APIs visible: %s", got)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
}

func TestBoards(t *testing.T) {
	store := inkspace.MemoryStorage()
	var changes []string
	srv, err := inkspace.New(inkspace.Options{
		Storage:   store,
		Authorize: func(*http.Request, string) (inkspace.Access, error) { return inkspace.Access{CanWrite: true}, nil },
		OnChange:  func(id string, u inkspace.User) { changes = append(changes, id+":"+u.ID) },
		Logger:    slog.New(slog.NewTextHandler(io.Discard, nil)),
	})
	if err != nil {
		t.Fatal(err)
	}
	boards := Boards{Server: srv, Engine: newEngine(t, Options{})}
	ctx := context.Background()
	opts := ApplyOptions{Agent: "Assistant"}
	opts.User = inkspace.User{ID: "u1", Name: "Ada"}

	res, err := boards.Apply(ctx, "b1", []byte(diagram), opts)
	if err != nil || !res.OK {
		t.Fatalf("%+v %v", res, err)
	}
	res, err = boards.ImportMermaid(ctx, "b1", "flowchart TD\n  a[Queue] --> b[Worker]", MermaidOptions{ApplyOptions: opts})
	if err != nil || !res.OK {
		t.Fatalf("%+v %v", res, err)
	}
	text, err := boards.Read(ctx, "b1", ReadOptions{})
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"API", "Database", "Queue", "Worker"} {
		if !strings.Contains(text, want) {
			t.Errorf("no %s:\n%s", want, text)
		}
	}
	stored, _ := store.Load(ctx, "b1")
	if len(stored) != 2 {
		t.Errorf("stored %d updates", len(stored))
	}

	// Refused ops store nothing.
	res, err = boards.Apply(ctx, "b1", []byte(`[{"op":"delete","ids":["shape:nope"]}]`), opts)
	if err != nil || res.OK {
		t.Fatalf("%+v %v", res, err)
	}
	if stored, _ := store.Load(ctx, "b1"); len(stored) != 2 {
		t.Errorf("a refused batch was stored")
	}
	if fmt.Sprint(changes) != "[b1:u1 b1:u1]" {
		t.Errorf("OnChange %v", changes)
	}
}

// Edits made here must be what browsers make: the real @inkspace/core (under Bun)
// reads them, and its default page merges with the engine's without a duplicate.
func TestBrowserReadsEdits(t *testing.T) {
	bun, err := exec.LookPath("bun")
	if err != nil {
		t.Skip("bun not installed")
	}
	e := newEngine(t, Options{})
	edit, err := e.Apply(context.Background(), nil, []byte(diagram), ApplyOptions{})
	if err != nil || !edit.Result.OK {
		t.Fatalf("%+v %v", edit.Result, err)
	}
	file := filepath.Join(t.TempDir(), "update.bin")
	os.WriteFile(file, edit.Update, 0o600)
	// Run from packages/core, so yjs and the model resolve as they do for apps.
	cmd := exec.Command(bun, "-e", browserCheck, file)
	cmd.Dir = "../../packages/core"
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("%v\n%s", err, out)
	}
	if got := strings.TrimSpace(string(out)); !strings.Contains(got, `"pages":["page:main"]`) || !strings.Contains(got, `"API"`) || !strings.Contains(got, `"Database"`) {
		t.Errorf("the browser model read %s", got)
	}
}

// browserCheck reads an update with the real @inkspace/core model, after a default
// page made the way a browser makes it.
const browserCheck = `
import * as Y from 'yjs'
import { getDefaultPageUpdate, InkspaceStore } from './src/model'
const doc = new Y.Doc()
Y.applyUpdate(doc, getDefaultPageUpdate())
Y.applyUpdate(doc, new Uint8Array(await Bun.file(process.argv[1]).arrayBuffer()))
const store = new InkspaceStore(doc)
const labels = store.allShapes().map((s) => s.text).filter(Boolean).sort()
console.log(JSON.stringify({ pages: store.getPages().map((p) => p.id), labels }))
`
