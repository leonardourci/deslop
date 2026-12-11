<p align="center">
<img width="200" height="200" alt="image" src="https://github.com/user-attachments/assets/c97ae011-bb93-49f2-9779-160461c4d748" />
</p>

# deslop

Deslop is opinionated, shaped by Leo's experience reviewing code. It has a few switches; most choices are built in.

Give it committed work on a branch. A fresh agent reviews and fixes the diff, deslop runs your checks, and a git note records the result on the final commit. It works before a push or pull request exists.

## Install and run

Requires macOS or Linux, Node 22.18+, npm, Git, and a signed-in Codex, Claude or configured custom agent. GitHub checks and statuses also need the signed-in `gh` CLI.

```sh
curl -fsSL https://raw.githubusercontent.com/leonardourci/deslop/main/docs/install.sh | sh
deslop init
# Commit your config and work on a branch, then:
deslop
```

The [reference](docs/reference.md) covers pinned installs, commands, configuration, review questions and proof. Start with the [agent guide](docs/agents.md) when running deslop from an agent.

## Contributing

See [development and contribution instructions](docs/reference.md#developing-deslop), the [product contract](docs/spec.md), and the [test conventions](docs/testing.md).

[Apache-2.0 licensed](LICENSE).
