package prepare_test

import (
	"context"

	"usespotlight.ai/data-plane/protocol"
	"usespotlight.ai/data-plane/runner/internal/account"
	"usespotlight.ai/data-plane/runner/internal/prepare"
)

func preparedAs(ctx context.Context, agent *account.User, checkouts []protocol.Checkout, opts prepare.Options) (string, error) {
	done, err := prepare.Checkouts(ctx, account.OwnerOf(agent), checkouts, opts)
	return done.Output, err
}
