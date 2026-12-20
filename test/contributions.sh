#!/bin/sh
set -eu

root=$(git rev-parse --show-toplevel)
hook="$root/.githooks/commit-msg"
test -x "$hook"
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
cd "$scratch"
git init -q -b main
git config user.name "Example Contributor"
git config user.email "contributor@example.org"
git config core.hooksPath "$root/.githooks"
git config commit.gpgsign false

check_message() {
    expected=$1
    printf '%b\n' "$2" > message
    actual=reject
    if "$hook" message "$3" 2>diagnostic; then actual=accept; fi
    if [ "$expected" != "$actual" ]; then
        printf 'Expected %s for %s\n' "$expected" "$2" >&2
        cat diagnostic >&2
        exit 1
    fi
}

check_message accept 'fix(studio): restore selection' title
check_message accept 'docs: explain how to loop\n\nCo-authored-by: A Person <dev@example.org>' title
check_message reject 'feat(Mix): add a meter' title
check_message reject 'fix: Uppercase' title
check_message reject 'feat: add a track.' title
check_message reject 'add a track' title
check_message reject 'fix: keep time\n\nCo-authored-by: Copilot <bot@example.org>' title
check_message reject 'fix: keep time\n\nGenerated-by: tool' title
check_message reject 'Merge pull request #1' title
limit=$(printf 'docs: %066d' 1)
check_message accept "$limit" title
check_message reject "$limit+" title
git commit -qm 'chore: start the session' --allow-empty
if git commit -qm 'Merge unreviewed changes' --allow-empty 2>/dev/null; then exit 1; fi
git switch -qc topic
git commit -qm 'docs: describe the editor' --allow-empty
git switch -q main
git merge -q --no-ff --no-edit topic
check_message accept 'Merge branch topic' HEAD
check_message reject 'Merge branch topic' HEAD^
check_message reject 'Merge branch topic\n\nGenerated-by: tool' HEAD
echo 'Contribution checks passed.'
