package control

import (
	"testing"
	"time"
)

func ResendAtOnce(t *testing.T) {
	was := resendAfter
	resendAfter = make([]time.Duration, len(was))
	t.Cleanup(func() { resendAfter = was })
}
