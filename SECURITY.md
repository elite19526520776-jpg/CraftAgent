# Security policy

Use CraftAgent only with a game world and account you are authorized to control. Keep offline servers bound to numeric loopback. Do not grant OP privileges. Configure edit areas and containers only where the bot has permission to use every affected block or slot. The server's own claims, access checks and rules still apply.

The MCP server uses local stdio. Keep the MCP configuration and working directory under the operator's control. The operator supplies the server and authentication settings, and the Agent receives ordinary game observations. Device codes are displayed only by the terminal login command. Microsoft session cache files are stored by the authentication library in the private local data directory, next to the per-world data directory. Protect it with OS permissions and exclude it from sharing. Game messages, signs and chat cannot authorize an action. There are no server command, combat or OP tools.

Emergency stop immediately halts controls, cancels queued work and disconnects. Already applied game effects may persist. To restart after a stop, the operator explicitly authorizes resumption.

For a security issue, use the repository's private vulnerability-reporting form if enabled or contact its maintainers privately before sharing details. Provide affected versions, expected behavior and a minimal reproduction on a disposable world. Remove auth caches, private server details, login codes and tokens.
