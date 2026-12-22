# Installing the fleet skill

1. Copy this folder into your Claude skills folder so you get `~/.claude/skills/fleet/SKILL.md`.
   From a repo made from claude-project-starter: `cp -r extras/fleet ~/.claude/skills/fleet`.
   (A copy in a project's `.claude/skills/` also works, but then `/fleet` is available in that project only, and the hook paths below must change.)
2. Make the helper executable: `chmod +x ~/.claude/skills/fleet/scripts/fleet`
3. Merge the `hooks` block from `settings-hooks.json` into `~/.claude/settings.json` (it wires up the context meter: soft/hard limits, and the block at the hard limit). If you already have hooks, add these entries next to yours. (The `matcher` on `UserPromptSubmit` is ignored by Claude Code and can be dropped.)
4. Needs `bash` and `jq`, plus one terminal backend for spawning workers: herdr, wezterm or ghostty.
   - Windows: install Git for Windows and make sure `bash` runs from a plain `cmd` prompt (Git's `bin` folder on the PATH), since the hook command is `bash …`. Install jq with `winget install jqlang.jq`, then open a new terminal (or copy `jq.exe` into a folder already on your PATH, such as `~/.local/bin`): sessions started before the install don't see the new PATH. Keep the hook as `bash …`: Claude Code's `"shell": "powershell"` option needs `pwsh`, which Windows doesn't ship.
5. Optional: set limits in `~/.config/claude-fleet/config`, e.g. `FLEET_CTX_SOFT=150000` and `FLEET_CTX_HARD=200000`.
6. Start it in a repo with `/fleet` (supervisor). Run `~/.claude/skills/fleet/scripts/fleet help` for the commands.
