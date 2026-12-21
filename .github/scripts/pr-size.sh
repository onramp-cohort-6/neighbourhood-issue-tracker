#!/usr/bin/env bash
# How large is a pull request, counted as a reviewer reads it?
#
#   .github/scripts/pr-size.sh <base> [<head>]
#
# Prints the changed lines (added plus removed) between the two commits, leaving out
# what nobody reviews line by line: lockfiles, recorded results, datasets, generated
# files and binary files. Exits 0 up to BLOCK_ABOVE lines and 1 above it. Between
# WARN_ABOVE and BLOCK_ABOVE it passes and prints a warning for the workflow to show.
#
# The numbers are the course's: aim for under 400, stop and split at 1 000.
set -euo pipefail

WARN_ABOVE="${WARN_ABOVE:-400}"
BLOCK_ABOVE="${BLOCK_ABOVE:-1000}"
base="${1:?usage: pr-size.sh <base> [<head>]}"
head="${2:-HEAD}"

# Three dots: what the branch changed since it left the base, not what the base did since.
lines=$(
  git diff --numstat "${base}...${head}" -- . \
    ':(exclude,glob)**/pnpm-lock.yaml' \
    ':(exclude,glob)**/package-lock.json' \
    ':(exclude)ai/eval/results' \
    ':(exclude)ai/eval/datasets' \
    ':(exclude)ai/openapi.json' |
    awk '$1 != "-" { total += $1 + $2 } END { print total + 0 }'
)

echo "Changed lines that count: ${lines} (warning above ${WARN_ABOVE}, failing above ${BLOCK_ABOVE})."
echo "Not counted: lockfiles, ai/eval/results, ai/eval/datasets, ai/openapi.json, binary files."

if [ "${lines}" -gt "${BLOCK_ABOVE}" ]; then
  echo "::error::This pull request changes ${lines} lines. Above ${BLOCK_ABOVE} a review stops being a review: split it."
  exit 1
fi
if [ "${lines}" -gt "${WARN_ABOVE}" ]; then
  echo "::warning::This pull request changes ${lines} lines. The aim is under ${WARN_ABOVE}: consider splitting it."
fi
