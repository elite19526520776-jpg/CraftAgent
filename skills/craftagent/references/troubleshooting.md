# Troubleshooting

- If CraftAgent tools are unavailable, check the local MCP configuration and the process working directory. Installing the Skill supplies instructions. Build, configure, and launch the MCP service to get the tools.
- `AUTH_REQUIRED` means the operator should run `npm run auth` in a local terminal. Never ask for or repeat login codes or tokens in the chat.
- `CONNECT_FAILED` warrants checking the exact Java version, host/port, allowlist, and account. Confirm authorization before trying to connect again.
- `NOT_AUTHORIZED` warrants checking the configured write area or exact storage point with the operator. The Agent cannot grant itself permissions.
- `NO_PATH` indicates an inaccessible goal. Check elevation, loaded chunks, physical obstructions and the activity radius. Move to a reachable nearby location before trying a different approach.
- `NO_RECIPE` warrants checking ingredients and the assigned table. Check inventory and placement before restarting a partially completed starter task.
- For `TIMEOUT` or `CANCELLED`, inspect inventory and the world for completed changes. For `BUSY`, let the active operation drain. A cancelled inventory transaction may disconnect the player. Reconnect only with operator authorization.
