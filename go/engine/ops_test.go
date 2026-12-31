package engine

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"
)

func schemaOps(t *testing.T, raw json.RawMessage) []string {
	t.Helper()
	var s struct {
		Type  string
		Items struct {
			AnyOf []struct {
				Properties struct {
					Op    struct{ Const string }
					Quote json.RawMessage
				}
			}
		}
	}
	if err := json.Unmarshal(raw, &s); err != nil || s.Type != "array" {
		t.Fatalf("schema %s: %v", raw, err)
	}
	var names []string
	for _, o := range s.Items.AnyOf {
		if o.Properties.Op.Const == "mark" && o.Properties.Quote != nil {
			t.Error("mark offers quote targets, which the engine can't place")
		}
		names = append(names, o.Properties.Op.Const)
	}
	return names
}

func TestOpsSchemaAndGuide(t *testing.T) {
	all := OpNames()
	for _, op := range []string{"create", "appendText", "highlight", "mark", "comment", "createPage"} {
		if !strings.Contains(strings.Join(all, " "), op) {
			t.Errorf("OpNames is missing %s", op)
		}
	}
	got := strings.Join(schemaOps(t, OpsSchema(ApplyOptions{})), " ")
	if strings.Contains(got, "comment") || !strings.Contains(got, "createPage") || !strings.Contains(got, "appendText") {
		t.Errorf("default schema has %s", got)
	}
	got = strings.Join(schemaOps(t, OpsSchema(ApplyOptions{AllowComments: true, DenyOps: []string{"createPage"}})), " ")
	if !strings.Contains(got, "comment") || strings.Contains(got, "createPage") {
		t.Errorf("schema with comments, without pages, has %s", got)
	}

	guide := OpsGuide(ApplyOptions{DenyOps: []string{"createPage"}})
	for _, want := range []string{"- `appendText`", "Highlighting:", `"occurrence"`, "use highlight to mark words"} {
		if !strings.Contains(guide, want) {
			t.Errorf("guide lacks %q", want)
		}
	}
	for _, unwanted := range []string{"- `createPage`", "- `comment`", "Comments:", "shape + quote"} {
		if strings.Contains(guide, unwanted) {
			t.Errorf("guide has %q", unwanted)
		}
	}
	if !strings.Contains(OpsGuide(ApplyOptions{AllowComments: true}), "Comments:") {
		t.Error("guide with comments allowed doesn't explain them")
	}
}

func TestDenyOps(t *testing.T) {
	e := newEngine(t, Options{})
	ctx := context.Background()
	edit, err := e.Apply(ctx, nil, []byte(`[{"op":"create","shape":{"type":"rect"}},{"op":"createPage","name":"Two"}]`), ApplyOptions{DenyOps: []string{"createPage"}})
	if err != nil {
		t.Fatal(err)
	}
	if edit.Result.OK || len(edit.Result.Errors) != 1 || edit.Result.Errors[0].Op != 1 || !strings.Contains(edit.Result.Errors[0].Message, "createPage") || edit.Update != nil {
		t.Errorf("denied op: %+v", edit)
	}
	if _, err := e.Apply(ctx, nil, []byte(`[]`), ApplyOptions{DenyOps: []string{"createPages"}}); err == nil || !strings.Contains(err.Error(), `unknown op "createPages"`) {
		t.Errorf("unknown name in DenyOps: %v", err)
	}
	var se *ScriptError
	_, err = e.ImportMermaid(ctx, nil, "flowchart LR\n  a --> b", MermaidOptions{ApplyOptions: ApplyOptions{DenyOps: []string{"create"}}})
	if !errors.As(err, &se) || !strings.Contains(se.Message, "create op is turned off") {
		t.Errorf("Mermaid with create denied: %v", err)
	}
}

// apply runs ops on the board and returns the board's updates with the edit added.
func apply(t *testing.T, e *Engine, board [][]byte, ops string) ([][]byte, Result) {
	t.Helper()
	edit, err := e.Apply(context.Background(), board, []byte(ops), ApplyOptions{})
	if err != nil {
		t.Fatal(err)
	}
	if edit.Update != nil {
		board = append(board, edit.Update)
	}
	return board, edit.Result
}

func TestAppendTextHighlightAndMark(t *testing.T) {
	e := newEngine(t, Options{})
	board, res := apply(t, e, nil, `[{"op":"create","shape":{"id":"$d","type":"doc","x":0,"y":0,"w":400,"h":300,"text":"# Plan\n\nShip it."}}]`)
	doc := res.IDs["$d"]
	board, res = apply(t, e, board, fmt.Sprintf(`[{"op":"appendText","id":%q,"text":"\n\nShip it again."}]`, doc))
	if !res.OK {
		t.Fatalf("appendText: %+v", res.Errors)
	}

	// "Ship it" now appears twice: the engine asks which one.
	_, res = apply(t, e, board, fmt.Sprintf(`[{"op":"highlight","id":%q,"quotes":["Ship it"]}]`, doc))
	if res.OK || !strings.Contains(res.Errors[0].Message, "appears 2 times") {
		t.Errorf("ambiguous quote: %+v", res)
	}
	board, res = apply(t, e, board, fmt.Sprintf(`[{"op":"highlight","id":%q,"quotes":[{"quote":"Ship it","context":"Ship it again"}]}]`, doc))
	if !res.OK {
		t.Fatalf("quote with context: %+v", res.Errors)
	}
	text, err := e.Read(context.Background(), board, ReadOptions{IDs: []string{doc}})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(text, "Ship it.\n\n<mark>Ship it</mark> again.") {
		t.Errorf("board text:\n%s", text)
	}

	_, res = apply(t, e, board, `[{"op":"mark","box":{"x":10,"y":40,"w":200,"h":20}}]`)
	if res.OK || res.Errors[0].Path != "/box" || !strings.Contains(res.Errors[0].Message, "use the highlight op with quotes") {
		t.Errorf("box over the doc: %+v", res)
	}
	_, res = apply(t, e, board, `[{"op":"mark","box":{"x":10,"y":500,"w":200,"h":20}}]`)
	if !res.OK {
		t.Errorf("box in empty space: %+v", res.Errors)
	}
}
