package shell

import (
	"bytes"
	"fmt"
)

// printed keeps what a command prints: all of it, or its first quarter and its end where keep limits it.
type printed struct {
	keep int
	head bytes.Buffer
	tail []byte
	size int
}

func (p *printed) Write(chunk []byte) (int, error) {
	written := len(chunk)
	p.size += written

	if p.keep == 0 {
		return p.head.Write(chunk)
	}

	if room := p.keep/4 - p.head.Len(); room > 0 {
		first := min(room, len(chunk))
		p.head.Write(chunk[:first])
		chunk = chunk[first:]
	}
	p.tail = append(p.tail, chunk...)
	if most := p.mostTail(); len(p.tail) > 2*most {
		p.tail = append(p.tail[:0], p.tail[len(p.tail)-most:]...)
	}

	return written, nil
}

func (p *printed) mostTail() int {
	return p.keep - p.keep/4
}

func (p *printed) String() string {
	tail := p.tail[max(0, len(p.tail)-p.mostTail()):]
	if cut := p.size - p.head.Len() - len(tail); cut > 0 {
		return fmt.Sprintf("%s\n… %d bytes cut …\n%s", p.head.String(), cut, tail)
	}

	return p.head.String() + string(tail)
}
