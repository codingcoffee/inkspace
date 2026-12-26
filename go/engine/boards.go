package engine

import (
	"context"

	inkspace "github.com/codingcoffee/inkspace/go"
)

// Boards reads and edits the boards of a sync server. Edits are stored, sent live
// to everyone who has the board open, and shown with the agent's cursor.
type Boards struct {
	Server *inkspace.Server
	Engine *Engine
}

// Read describes a board (see Engine.Read).
func (b Boards) Read(ctx context.Context, boardID string, opts ReadOptions) (string, error) {
	updates, err := b.Server.Updates(ctx, boardID)
	if err != nil {
		return "", err
	}
	return b.Engine.Read(ctx, updates, opts)
}

// Apply applies a batch of ops (a JSON array) to a board. If any op is invalid,
// nothing changes and Result.Errors says why.
func (b Boards) Apply(ctx context.Context, boardID string, ops []byte, opts ApplyOptions) (Result, error) {
	return b.commit(ctx, boardID, opts, func(updates [][]byte) (Edit, error) {
		return b.Engine.Apply(ctx, updates, ops, opts)
	})
}

// ImportMermaid adds a Mermaid flowchart to a board as shapes, arrows and frames.
func (b Boards) ImportMermaid(ctx context.Context, boardID, source string, opts MermaidOptions) (Result, error) {
	return b.commit(ctx, boardID, opts.ApplyOptions, func(updates [][]byte) (Edit, error) {
		return b.Engine.ImportMermaid(ctx, updates, source, opts)
	})
}

func (b Boards) commit(ctx context.Context, boardID string, opts ApplyOptions, work func([][]byte) (Edit, error)) (Result, error) {
	var edit Edit
	err := b.Server.Edit(ctx, boardID, opts.User, func(updates [][]byte) ([]byte, error) {
		var err error
		edit, err = work(updates)
		return edit.Update, err
	})
	if err == nil && edit.Presence != nil {
		b.Server.Announce(boardID, "agent:"+agentName(opts), edit.Presence, 0)
	}
	return edit.Result, err
}

func agentName(o ApplyOptions) string {
	if o.Agent == "" {
		return "assistant"
	}
	return o.Agent
}
