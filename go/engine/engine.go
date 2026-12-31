// Package engine reads inkspace boards and edits them on the server: agent
// operations, Mermaid diagrams, and board context for an AI assistant.
//
// It runs the inkspace model (the same code the browser uses, built into
// inkspace.js) in goja, a JavaScript engine written in Go, so boards don't need a
// Go port of Yjs. It is a separate module from github.com/codingcoffee/inkspace/go
// so that only apps that import it get its dependencies.
//
//	eng, _ := engine.New(engine.Options{})
//	boards := engine.Boards{Server: syncServer, Engine: eng}
//
//	text, _ := boards.Read(ctx, boardID, engine.ReadOptions{})
//	res, _ := boards.Apply(ctx, boardID, ops, engine.ApplyOptions{User: user, Agent: "Assistant"})
//
// The script only ever runs the bundled inkspace code: board data, ops and
// Mermaid source are passed in as data. It has no access to files, the network or
// anything else in your process, every call has a time limit, and each call starts
// from a fresh document.
package engine

import (
	"context"
	"crypto/rand"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"runtime"
	"time"

	inkspace "github.com/codingcoffee/inkspace/go"
	"github.com/dop251/goja"
)

//go:embed inkspace.js
var bundle string

// Options configure an Engine. The zero value is ready to use.
type Options struct {
	// Runtimes is how many calls may run at once, each in its own JavaScript
	// runtime (default: the number of CPUs, at most 4). Further calls wait.
	Runtimes int
	// Timeout stops a call that runs longer (default 10s). Large boards and big
	// Mermaid diagrams take milliseconds, so hitting it means something is wrong.
	Timeout time.Duration
	// MaxInput limits the size of the ops, Mermaid source or threads passed to a
	// call, in bytes (default 4 MiB).
	MaxInput int
}

// Engine runs the inkspace model. It is safe for concurrent use.
type Engine struct {
	opts    Options
	program *goja.Program
	slots   chan struct{} // one per runtime that may run at once
	idle    chan *vm      // runtimes ready for reuse
}

// ScriptError is an error reported by the inkspace model, such as an unknown page
// or Mermaid it can't parse. It is the caller's input that is wrong, not the server.
type ScriptError struct{ Message string }

func (e *ScriptError) Error() string { return "inkspace: " + e.Message }

// ErrTimeout is returned when a call runs longer than Options.Timeout.
var ErrTimeout = errors.New("inkspace engine: timed out")

// ErrTooLarge is returned when an input is larger than Options.MaxInput.
var ErrTooLarge = errors.New("inkspace engine: input too large")

// New compiles the bundled inkspace model. Runtimes are created as calls need them.
func New(opts Options) (*Engine, error) {
	if opts.Runtimes <= 0 {
		opts.Runtimes = min(runtime.NumCPU(), 4)
	}
	if opts.Timeout <= 0 {
		opts.Timeout = 10 * time.Second
	}
	if opts.MaxInput <= 0 {
		opts.MaxInput = 4 << 20
	}
	program, err := goja.Compile("inkspace.js", bundle, true)
	if err != nil {
		return nil, fmt.Errorf("inkspace engine: compiling the bundle: %w", err)
	}
	return &Engine{
		opts:    opts,
		program: program,
		slots:   make(chan struct{}, opts.Runtimes),
		idle:    make(chan *vm, opts.Runtimes),
	}, nil
}

type vm struct {
	rt                   *goja.Runtime
	read, apply, mermaid goja.Callable
}

// prelude gives the bundle what it needs from a browser: random bytes for ids.
// Nothing else is exposed.
const prelude = `globalThis.crypto = { getRandomValues(a) {
  new Uint8Array(a.buffer, a.byteOffset, a.byteLength).set(new Uint8Array(__inkspaceRandom(a.byteLength)))
  return a
} }`

func (e *Engine) newVM() (*vm, error) {
	rt := goja.New()
	rt.Set("__inkspaceRandom", func(n int) goja.ArrayBuffer {
		if n < 0 || n > 65536 {
			panic(rt.NewTypeError("getRandomValues: bad length"))
		}
		b := make([]byte, n)
		rand.Read(b)
		return rt.NewArrayBuffer(b)
	})
	if _, err := rt.RunString(prelude); err != nil {
		return nil, err
	}
	if _, err := rt.RunProgram(e.program); err != nil {
		return nil, fmt.Errorf("inkspace engine: loading the bundle: %w", err)
	}
	api := rt.Get("inkspaceEngine").ToObject(rt)
	v := &vm{rt: rt}
	for name, fn := range map[string]*goja.Callable{"read": &v.read, "apply": &v.apply, "mermaid": &v.mermaid} {
		f, ok := goja.AssertFunction(api.Get(name))
		if !ok {
			return nil, fmt.Errorf("inkspace engine: the bundle has no %s()", name)
		}
		*fn = f
	}
	return v, nil
}

// run calls fn with a runtime, under the time limit, and turns script errors,
// interrupts and panics into Go errors.
func (e *Engine) run(ctx context.Context, fn func(*vm) error) (err error) {
	// select picks at random when both cases are ready, so check this first.
	if err := ctx.Err(); err != nil {
		return err
	}
	select {
	case e.slots <- struct{}{}:
	case <-ctx.Done():
		return ctx.Err()
	}
	defer func() { <-e.slots }()

	var v *vm
	select {
	case v = <-e.idle:
	default:
		if v, err = e.newVM(); err != nil {
			return err
		}
	}
	reuse := true
	timer := time.AfterFunc(e.opts.Timeout, func() { v.rt.Interrupt(ErrTimeout) })
	stop := context.AfterFunc(ctx, func() { v.rt.Interrupt(ctx.Err()) })
	defer func() {
		// A false return means the interrupt has fired or is about to, from another
		// goroutine, possibly after ClearInterrupt: don't hand that runtime out again.
		if !timer.Stop() || !stop() {
			reuse = false
		}
		if r := recover(); r != nil {
			err, reuse = fmt.Errorf("inkspace engine: %v", r), false
		}
		if reuse {
			v.rt.ClearInterrupt() // in case the timer fired just as the call ended
			e.idle <- v
		}
	}()

	err = fn(v)
	var interrupted *goja.InterruptedError
	var exception *goja.Exception
	switch {
	case errors.As(err, &interrupted):
		reuse = false // don't trust a runtime stopped mid-call
		if cause, ok := interrupted.Value().(error); ok {
			return cause
		}
		return ErrTimeout
	case errors.As(err, &exception):
		msg := exception.Value().String()
		if o, ok := exception.Value().(*goja.Object); ok {
			if m := o.Get("message"); m != nil && !goja.IsUndefined(m) {
				msg = m.String()
			}
		}
		return &ScriptError{Message: msg}
	}
	return err
}

func (e *Engine) buffers(rt *goja.Runtime, updates [][]byte) goja.Value {
	vals := make([]any, len(updates))
	for i, u := range updates {
		vals[i] = rt.NewArrayBuffer(u)
	}
	return rt.NewArray(vals...)
}

// ReadOptions choose what Read returns.
type ReadOptions struct {
	// Format is "text" (default: a compact description for an AI model), "json",
	// "markdown" (the page's doc cards and text) or "mermaid".
	Format string `json:"format,omitempty"`
	// Page is a page id or name (default: the first page).
	Page string `json:"page,omitempty"`
	// IDs limits the result to these shapes (and arrows between them), with their
	// full text.
	IDs []string `json:"ids,omitempty"`
	// Threads are comment threads to include, as CommentThread JSON objects, when
	// your app stores comments itself. Nil includes the board's own comments.
	Threads json.RawMessage `json:"threads,omitempty"`
	// NoComments leaves comments out.
	NoComments bool `json:"noComments,omitempty"`
}

// Read describes a board, given its Yjs updates.
func (e *Engine) Read(ctx context.Context, updates [][]byte, opts ReadOptions) (string, error) {
	if len(opts.Threads) > e.opts.MaxInput {
		return "", ErrTooLarge
	}
	options, err := json.Marshal(opts)
	if err != nil {
		return "", err
	}
	var out string
	err = e.run(ctx, func(v *vm) error {
		res, err := v.read(goja.Undefined(), e.buffers(v.rt, updates), v.rt.ToValue(string(options)))
		if err == nil {
			out = res.String()
		}
		return err
	})
	return out, err
}

// Result says what an edit did. Validation problems are reported in Errors, with
// OK false, and change nothing.
type Result struct {
	OK bool `json:"ok"`
	// IDs maps the temporary ids in the ops ("$api") to the shape ids created.
	IDs     map[string]string `json:"ids"`
	Created []string          `json:"created"`
	Updated []string          `json:"updated"`
	Deleted []string          `json:"deleted"`
	Threads []string          `json:"threads"`
	Errors  []OpError         `json:"errors"`
}

// OpError is a problem with one op: its index in the batch, the field, and why.
type OpError struct {
	Op      int    `json:"op"`
	Path    string `json:"path"`
	Message string `json:"message"`
}

// Edit is an edit worked out by Apply or ImportMermaid but not yet stored.
type Edit struct {
	Result Result
	// Update is the change as a Yjs update, or nil if nothing changed.
	Update []byte
	// Presence places the agent's cursor at what it touched, as presence JSON for
	// Server.Announce, or nil.
	Presence json.RawMessage
}

// ApplyOptions describe who is editing.
type ApplyOptions struct {
	// User is the person the agent works for. Comments it writes (if allowed) are
	// shown as "Agent (via Name)".
	User inkspace.User `json:"-"`
	// Agent names the agent, e.g. "Assistant" (default "assistant"). Created shapes
	// record it in meta.source.agent, and its cursor shows this name.
	Agent string `json:"agent,omitempty"`
	// Page is a page id or name for ops that don't name one (default: the first page).
	Page string `json:"page,omitempty"`
	// AllowComments lets the ops add comments, replies and resolve threads. Leave it
	// off when your app stores comments itself: such ops are then refused.
	AllowComments bool `json:"allowComments,omitempty"`
	// DenyOps refuses these ops, e.g. []string{"createPage"}: a batch that uses one
	// fails with an error naming it, so an assistant can correct itself. OpsSchema and
	// OpsGuide leave them out. ImportMermaid is refused if "create" or "connect" is
	// denied. An unknown name is an error (see OpNames).
	DenyOps []string `json:"denyOps,omitempty"`
}

type editOptions struct {
	ApplyOptions
	User *struct {
		ID   string `json:"id"`
		Name string `json:"name"`
	} `json:"user,omitempty"`
	X *float64 `json:"x,omitempty"`
	Y *float64 `json:"y,omitempty"`
}

func (o ApplyOptions) encode(x, y *float64) ([]byte, error) {
	eo := editOptions{ApplyOptions: o, X: x, Y: y}
	if o.User.ID != "" {
		eo.User = &struct {
			ID   string `json:"id"`
			Name string `json:"name"`
		}{o.User.ID, o.User.Name}
	}
	return json.Marshal(eo)
}

// Apply works out the edit a batch of ops makes to a board, given its Yjs updates.
// ops is a JSON array of inkspace operations: see OpsSchema and OpsGuide.
func (e *Engine) Apply(ctx context.Context, updates [][]byte, ops []byte, opts ApplyOptions) (Edit, error) {
	if len(ops) > e.opts.MaxInput {
		return Edit{}, ErrTooLarge
	}
	if !json.Valid(ops) {
		return Edit{}, &ScriptError{Message: "ops are not valid JSON"}
	}
	if err := opts.check(); err != nil {
		return Edit{}, err
	}
	options, err := opts.encode(nil, nil)
	if err != nil {
		return Edit{}, err
	}
	return e.edit(ctx, func(v *vm) (goja.Value, error) {
		return v.apply(goja.Undefined(), e.buffers(v.rt, updates), v.rt.ToValue(string(ops)), v.rt.ToValue(string(options)))
	})
}

// MermaidOptions place an imported diagram.
type MermaidOptions struct {
	ApplyOptions
	// X and Y put the diagram's top-left corner here (default: beside what is on
	// the page already).
	X, Y *float64
}

// ImportMermaid works out the edit that adds a Mermaid flowchart to a board as
// shapes, arrows and frames.
func (e *Engine) ImportMermaid(ctx context.Context, updates [][]byte, source string, opts MermaidOptions) (Edit, error) {
	if len(source) > e.opts.MaxInput {
		return Edit{}, ErrTooLarge
	}
	if err := opts.ApplyOptions.check(); err != nil {
		return Edit{}, err
	}
	options, err := opts.ApplyOptions.encode(opts.X, opts.Y)
	if err != nil {
		return Edit{}, err
	}
	return e.edit(ctx, func(v *vm) (goja.Value, error) {
		return v.mermaid(goja.Undefined(), e.buffers(v.rt, updates), v.rt.ToValue(source), v.rt.ToValue(string(options)))
	})
}

func (e *Engine) edit(ctx context.Context, call func(*vm) (goja.Value, error)) (Edit, error) {
	var out Edit
	err := e.run(ctx, func(v *vm) error {
		res, err := call(v)
		if err != nil {
			return err
		}
		o := res.ToObject(v.rt)
		if err := json.Unmarshal([]byte(o.Get("result").String()), &out.Result); err != nil {
			return err
		}
		if p := o.Get("presence").String(); p != "" {
			out.Presence = json.RawMessage(p)
		}
		if u := o.Get("update"); u != nil && !goja.IsNull(u) && !goja.IsUndefined(u) {
			buf, ok := u.Export().(goja.ArrayBuffer)
			if !ok {
				return errors.New("inkspace engine: the bundle returned no update bytes")
			}
			out.Update = append([]byte(nil), buf.Bytes()...)
		}
		return nil
	})
	if !out.Result.OK {
		out.Update, out.Presence = nil, nil
	}
	return out, err
}
