// Command inkspace-sync-example runs the inkspace Go package
// (github.com/codingcoffee/inkspace/go) as a standalone sync server, storing boards
// as files. In your own app you would mount the same handler in your router, with
// your sessions in Authorize and your database as Storage.
//
//	go -C examples/sync-server/go run .
package main

import (
	"context"
	"crypto/subtle"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	inkspace "github.com/codingcoffee/inkspace/go"
)

func main() {
	port := envOr("PORT", "8790")
	dataDir := envOr("DATA_DIR", "./data")
	store, err := inkspace.FileStorage(dataDir)
	if err != nil {
		log.Fatal(err)
	}
	boards, err := inkspace.New(inkspace.Options{
		Storage:   store,
		Authorize: authorize,
		// Access here is by token, not cookie, so pages on any origin may connect.
		// With cookie sessions, list your app's origins instead.
		AllowedOrigins: []string{"*"},
	})
	if err != nil {
		log.Fatal(err)
	}

	// A bare handler rather than http.ServeMux: the mux would turn "/sync/../x" into
	// a redirect, where this answers 404 or 400.
	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasPrefix(r.URL.EscapedPath(), "/sync/") {
			http.NotFound(w, r)
			return
		}
		boards.ServeHTTP(w, r)
	})
	ln, err := net.Listen("tcp", ":"+port)
	if err != nil {
		log.Fatal(err)
	}
	srv := &http.Server{Handler: handler, ReadHeaderTimeout: 10 * time.Second}
	go srv.Serve(ln)
	log.Printf("inkspace sync server on ws://localhost:%s/sync/<docId>, data in %s", port, dataDir)

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, syscall.SIGINT, syscall.SIGTERM)
	<-stop
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	srv.Shutdown(ctx)
	boards.Close(ctx) // WebSockets aren't tracked by http.Server
	log.Print("shut down")
}

// authorize decides what a connection may do with a board. Replace it with your
// app's session check. Browsers can't set headers on a WebSocket, so the provider
// sends credentials as query parameters (sync.params) or the browser's cookies.
//
// With neither WRITE_TOKEN nor READ_TOKEN set, everyone may write, which is fine on
// your own machine and nowhere else: the server listens on every interface.
func authorize(r *http.Request, docID string) (inkspace.Access, error) {
	writeToken, readToken := os.Getenv("WRITE_TOKEN"), os.Getenv("READ_TOKEN")
	token := r.URL.Query().Get("token")
	switch {
	case writeToken == "" && readToken == "":
		return inkspace.Access{CanWrite: true}, nil
	case tokenMatches(token, writeToken):
		return inkspace.Access{CanWrite: true}, nil
	case tokenMatches(token, readToken):
		return inkspace.Access{}, nil
	}
	return inkspace.Access{}, inkspace.ErrForbidden
}

func tokenMatches(given, want string) bool {
	return want != "" && subtle.ConstantTimeCompare([]byte(given), []byte(want)) == 1
}

func envOr(name, fallback string) string {
	if v := os.Getenv(name); v != "" {
		return v
	}
	return fallback
}
