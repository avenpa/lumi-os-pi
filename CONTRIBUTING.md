# Contributing

Thanks for looking. The most useful thing right now is a report from real hardware: the Raspberry Pi 5 image has been built but not booted on a board, and motors have never been driven. See [lumi/docs/SUPPORTED.md](lumi/docs/SUPPORTED.md).

## Setting up

You need Node 22. The web version of the device runs on any machine:

```sh
cd lumi
LUMI_DATA=/tmp/lumi-data node server.mjs   # http://127.0.0.1:8790
```

The screen program and images need an arm64 Debian host (or the SDK chroot that `os/build.sh` creates). See [lumi/os/README.md](lumi/os/README.md).

## Tests

```sh
cd lumi
test/run.sh            # everything that needs no device and no AI
test/run.sh brain os   # just these
face/build.sh          # builds lumi-face in the SDK and runs face.test; then test/run.sh eyes compares its eyes with the web's
```

Some tests drive a browser and need Playwright: run `npm install` at the repository root first. The `sync` test is skipped unless `LUMI_SITE` points at the website project, which is not part of this repository.

## Code style

- JavaScript: Prettier with the repository's `.prettierrc.json` (`npx prettier --write <files>`).
- C++: keep the style of the file you are in.
- Comments explain why, briefly. The history of a change goes in the commit message.
- Text the device shows or says comes in both languages: `L('한국어', 'English')` in the server, `tr("한국어", "English")` in `lumi-face`.
- `lumi/server.mjs` holds only the route table; features go in a module under `lumi/srv/` (see the [software guide](lumi/docs/GUIDE.md)).

## Pull requests

Say what you ran it on: the web version, the emulator image, or a real board (which one).
