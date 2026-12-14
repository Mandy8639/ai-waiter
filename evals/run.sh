#!/bin/sh
# Runs the AI waiter evaluation (evals/waiter.eval.ts). Takes only the
# provider keys (ANTHROPIC_API_KEY, OPENROUTER_API_KEY) from .env.local
# when they aren't already set: the suite never touches the database,
# so nothing else is loaded.
if [ -z "$ANTHROPIC_API_KEY" ] && [ -f .env.local ]; then
  ANTHROPIC_API_KEY=$(sed -n 's/^ANTHROPIC_API_KEY=//p' .env.local | tr -d "\"'")
  export ANTHROPIC_API_KEY
fi
if [ -z "$OPENROUTER_API_KEY" ] && [ -f .env.local ]; then
  OPENROUTER_API_KEY=$(sed -n 's/^OPENROUTER_API_KEY=//p' .env.local | tr -d "\"'")
  export OPENROUTER_API_KEY
fi
exec npx vitest run --config vitest.evals.config.ts "$@"
