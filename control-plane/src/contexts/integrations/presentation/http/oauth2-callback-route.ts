export const OAUTH2_CALLBACK_ROUTE = 'integrations/oauth/callback';

// Under the other one, so that the same cookie reaches it.
export const SLACK_CALLBACK_ROUTE = `${OAUTH2_CALLBACK_ROUTE}/slack`;
