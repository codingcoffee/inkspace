module inkspace-sync-example

go 1.22

require github.com/codingcoffee/inkspace/go v0.0.0

// Builds against the package in this repository. In your own app, drop this line
// and run: go get github.com/codingcoffee/inkspace/go
replace github.com/codingcoffee/inkspace/go => ../../../go
