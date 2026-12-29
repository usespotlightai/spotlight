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

func RenewalLimit() time.Duration { return renewWithin }

func RenewWithin(t *testing.T, limit time.Duration) {
	was := renewWithin
	renewWithin = limit
	t.Cleanup(func() { renewWithin = was })
}
