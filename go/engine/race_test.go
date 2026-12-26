//go:build race

package engine

// The race detector slows goja down about tenfold.
const slowdown = 10
