package engine

import (
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/dop251/goja"
	"github.com/dop251/goja/ast"
	"github.com/dop251/goja/parser"
)

// goja runs every regular expression on a backtracking engine (regexp2), and a
// match in progress can't be interrupted, so Options.Timeout doesn't cover it.
// This runs each regular expression in the bundle against long runs of the
// characters that make patterns backtrack, ending in one that forces a failure.
// A pattern that takes super-linear time on any of them fails the test.
func TestRegexpsAreLinear(t *testing.T) {
	prog, err := parser.ParseFile(nil, "inkspace.js", bundle, 0)
	if err != nil {
		t.Fatal(err)
	}
	var patterns []*ast.RegExpLiteral
	collectRegexps(reflect.ValueOf(prog), map[uintptr]bool{}, &patterns)
	if len(patterns) < 20 {
		t.Fatalf("found only %d regular expressions; is the walk broken?", len(patterns))
	}

	tokens := []string{" ", "a", "-", "=", ".", "<", ">", "#", "|", "%", "\n", "\t", "x", "1", "[", "]", ":", "*",
		"<mark>", "</mark>", "%%\n", "a ", "- ", "> ", "a.", "-.", "--", "\u00e9"}
	const reps = 2000
	var inputs []string
	for _, prefix := range append([]string{""}, tokens...) {
		for _, body := range tokens {
			inputs = append(inputs, prefix+strings.Repeat(body, reps)+"!")
		}
	}

	rt := goja.New()
	run, err := rt.RunString(`(function (source, flags, inputs) {
		const re = new RegExp(source, flags.replace(/[gy]/g, ''))
		const times = []
		for (const s of inputs) {
			const t = Date.now()
			re.exec(s)
			times.push(Date.now() - t)
		}
		return times
	})`)
	if err != nil {
		t.Fatal(err)
	}
	fn, _ := goja.AssertFunction(run)

	const limit = 50 * time.Millisecond * slowdown // linear patterns take well under 1ms here
	for _, p := range patterns {
		done := make(chan []int64, 1)
		go func() {
			v, err := fn(goja.Undefined(), rt.ToValue(p.Pattern), rt.ToValue(p.Flags), rt.ToValue(inputs))
			if err != nil {
				t.Errorf("/%s/%s: %v", p.Pattern, p.Flags, err)
				done <- nil
				return
			}
			var times []int64
			_ = rt.ExportTo(v, &times)
			done <- times
		}()
		select {
		case times := <-done:
			for i, ms := range times {
				if time.Duration(ms)*time.Millisecond > limit {
					in := inputs[i]
					t.Errorf("/%s/%s took %dms on %q…: rewrite it so it can't backtrack", p.Pattern, p.Flags, ms, in[:min(len(in), 40)])
					break
				}
			}
		case <-time.After(30 * time.Second):
			t.Fatalf("/%s/%s is still running after 30s: rewrite it so it can't backtrack", p.Pattern, p.Flags)
		}
	}
}

func collectRegexps(v reflect.Value, seen map[uintptr]bool, out *[]*ast.RegExpLiteral) {
	switch v.Kind() {
	case reflect.Pointer:
		if v.IsNil() || seen[v.Pointer()] {
			return
		}
		seen[v.Pointer()] = true
		if r, ok := v.Interface().(*ast.RegExpLiteral); ok {
			*out = append(*out, r)
		}
		collectRegexps(v.Elem(), seen, out)
	case reflect.Interface:
		if !v.IsNil() {
			collectRegexps(v.Elem(), seen, out)
		}
	case reflect.Struct:
		for i := range v.NumField() {
			if v.Type().Field(i).IsExported() {
				collectRegexps(v.Field(i), seen, out)
			}
		}
	case reflect.Slice:
		for i := range v.Len() {
			collectRegexps(v.Index(i), seen, out)
		}
	}
}
