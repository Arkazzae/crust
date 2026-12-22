# Contributing to Crust

Use English for code, documentation, commits and pull requests. Keep each commit focused on one change. Include a regression test with a fix when possible.

## Local checks

You need Git and a POSIX shell. Run these commands from the repository root.

```sh
git config --local core.hooksPath .githooks
sh test/contributions.sh
```

The hook checks the message before Git creates a commit. The tests exercise it in a temporary repository and leave your working tree alone.

## Studio development

Use Node.js 24 or newer with npm at the repository root. Run `npm ci` once and `npm run dev` for the local Vite server. The [standalone mockup](docs/mockup/) keeps its own build and dependencies.

```sh
npm run check
npm test
npm run build
npx playwright install chromium firefox webkit
npm run test:browser
npx playwright test --project=firefox
npx playwright test --project=webkit
```

The browser tests start a preview of the production build. Rebuild after a change. `npm run test:browser` runs them in Chromium. The other two lines run the same tests in the engines behind Firefox and Safari, which takes longer. Each PR runs all three. When a test passes in one engine only, fix Crust or state in the test what the engine cannot do. Use `npm run preview` to try it manually. Check the transport at desktop and phone widths, including pause, seeking and resuming after resize.

Those tests hand keys straight to the page. `test/window` presses them in a real browser window instead, to see which ones the browser keeps for itself, such as Ctrl+W. It needs Linux with a window manager and `xdotool`, so CI runs it on a virtual display.

For Code changes, open Studio with the network panel visible. Check that the first visit to **Code** requests Monaco and its worker, then try the [Cutoff round trip](docs/implementation-plan.md#start-with-one-knob). The editor is a large, separate dynamic import. Vite reports its size at build time.

The build writes a static site to `dist/`. Serve the complete directory over HTTP on localhost or HTTPS on a host. Keep `crust-source.zip` beside `index.html`. When adding a runtime dependency, include its notices in [the source archive](scripts/source.ts).

Each push to `main` runs the unit tests and the build, then publishes `dist/` to GitHub Pages through [the Pages workflow](.github/workflows/pages.yml). It then checks that the site serves every file of the build unchanged, including the workers and `crust-source.zip`. To check another copy, run `node scripts/check-site.ts dist <URL>`.

## Commit subjects and pull request titles

Use `type(scope): subject`. The scope is optional. Start the description with a lowercase verb, keep the full line within 72 characters and leave off the final period.

```text
docs: explain how to edit one repeat
fix(studio): keep the selected clip visible after zooming
test(editor): cover undo after an invalid edit
```

Types are `feat`, `fix`, `refactor`, `test`, `docs`, `build`, `ci`, `chore` and `perf`. Scopes use lowercase letters, digits and hyphens.

Commit under your own Git identity. Credit human collaborators with `Co-authored-by` when appropriate. Keep tool names, assistant signatures and generated-by lines out of commit messages and PR titles.

## Pull requests

Open a pull request against `main`. Describe the change and how you checked it. For an interface change include the steps to try it with a pointer and a keyboard. Explain how to reproduce any timing issue. Use material you can share.

The `commits` check validates incoming commits and the PR title, including title edits. Squash merges use the PR title and description. Rebase to retain individual commits.

For changes to instruments, effects or exports, run [the pastry test](ARCHITECTURE.md#the-pastry-test) and mention the result in your PR.

Describe the origin and license of any new dependency, preset or sample. Keep local sessions, credentials, recordings and build artifacts out of Git.
