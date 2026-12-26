// Package inkspace is the inkspace sync server for Go backends: it keeps inkspace
// boards in your database and syncs them live between the people looking at them,
// inside your existing HTTP server and behind your own login.
//
// It speaks the protocol of the inkspace browser SDK (@inkspace/core) and uses only
// the standard library. Boards are stored as Yjs updates that the server never
// needs to decode.
//
//	db, _ := sql.Open("pgx", os.Getenv("DATABASE_URL")) // any database/sql driver
//	store, _ := inkspace.SQLStorage(db, inkspace.Postgres, "")
//	store.CreateTable(ctx)
//
//	boards, _ := inkspace.New(inkspace.Options{
//		Storage: store,
//		Authorize: func(r *http.Request, boardID string) (inkspace.Access, error) {
//			user, ok := currentUser(r) // your session check
//			if !ok {
//				return inkspace.Access{}, inkspace.ErrUnauthorized
//			}
//			role := roleOn(user, boardID) // your permissions
//			if role == "" {
//				return inkspace.Access{}, inkspace.ErrForbidden
//			}
//			return inkspace.Access{
//				User:     inkspace.User{ID: user.ID, Name: user.Name},
//				CanWrite: role == "editor",
//			}, nil
//		},
//	})
//	mux.Handle("/sync/", boards)
//
// In the browser, point the board at it:
//
//	createInkspace(el, { sync: { url: 'wss://app.example.com/sync', docId: boardID } })
//
// The protocol is described in docs/sync-protocol.md in the inkspace repository.
package inkspace
