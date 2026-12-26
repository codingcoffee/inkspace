package inkspace

// Message types of the inkspace sync protocol (docs/sync-protocol.md).
const (
	msgSync           = 0
	msgAwareness      = 1
	msgAuthDenied     = 2
	msgQueryAwareness = 3
	msgSession        = 4
	msgSaved          = 5

	syncStep1  = 0
	syncStep2  = 1
	syncUpdate = 2
)

var (
	emptyStep2 = []byte{msgSync, syncStep2, 2, 0, 0} // step 2 carrying an empty Yjs update
	emptyStep1 = []byte{msgSync, syncStep1, 1, 0}    // step 1 with an empty state vector: "send me everything"
)

// lib0 encoding: varuints are unsigned LEB128, and byte strings carry a varuint length.

func appendUint(buf []byte, v uint64) []byte {
	for v >= 0x80 {
		buf = append(buf, byte(v)|0x80)
		v >>= 7
	}
	return append(buf, byte(v))
}

func appendBytes(buf, b []byte) []byte {
	return append(appendUint(buf, uint64(len(b))), b...)
}

type decoder struct {
	buf []byte
	bad bool // set on malformed input; later reads return zero values
}

func (d *decoder) uint() uint64 {
	var v uint64
	for shift := 0; shift < 64 && len(d.buf) > 0; shift += 7 {
		b := d.buf[0]
		d.buf = d.buf[1:]
		v |= uint64(b&0x7f) << shift
		if b < 0x80 {
			return v
		}
	}
	d.bad = true
	return 0
}

func (d *decoder) bytes() []byte {
	n := d.uint()
	if d.bad || n > uint64(len(d.buf)) {
		d.bad = true
		return nil
	}
	b := d.buf[:n]
	d.buf = d.buf[n:]
	return b
}
