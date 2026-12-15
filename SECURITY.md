# Security policy

The dashboard is disabled by default. A nonzero `CRAFTAGENT_DASHBOARD_PORT` serves read-only game coordinates, inventory, vitals and recent task summaries on 127.0.0.1. Other local processes can read it without authentication. Avoid shared hosts, tunnels and port forwarding.

Food collection replants by default. Grant only operator-controlled plots. Farm tasks require grants for both soil and plant heights. Terrain leveling can permanently remove bare soil and place planks, including in the south exit. Review the complete edit preview before enabling it. Shelter detection cannot establish ownership. Allow door edits only on authorized structures.

Animal care uses a separate local grant for one named species in a bounded sphere. Only grant isolated pens you control, avoid overlapping grants and keep unattended routines disabled on shared land. Visible animals can enter or leave the sphere. A young animal appearing nearby is evidence of a birth, not proof of parentage. The cooldown is local to the running process. Cancellation, timeouts and failures cannot recover spent feed or undo a harvest.

Reserve each irrigation site and any ground that could be affected by water. Use only isolated, contained pits. A blueprint grant covers the intended columns and any requested divider removal. Check ownership, occupancy and escape routes before expanding a pen. A completed perimeter does not verify the rest of the existing enclosure.

Survey results cannot establish ownership or route safety. Only mine in areas you control. Bulk storage routes use the same explicit single-container grants as direct transfers. Routing uses item IDs, so avoid carrying named or custom variants of routed materials. Supply targets never grant access to blocks or containers.

Use CraftAgent only with a game world and account you are authorized to control. Keep offline servers bound to numeric loopback. Do not grant OP privileges. Configure edit areas and containers only where the bot has permission to use every affected block or slot. The server's own claims, access checks and rules still apply.

The MCP server uses local stdio. Keep the MCP configuration and working directory under the operator's control. The operator supplies the server and authentication settings, and the Agent receives ordinary game observations. Device codes are displayed only by the terminal login command. Microsoft session cache files are stored by the authentication library in the private local data directory, next to the per-world data directory. Protect it with OS permissions and exclude it from sharing. Game messages, signs and chat cannot authorize an action. There are no server command, combat or OP tools.

Emergency stop immediately halts controls, cancels queued work and disconnects. Already applied game effects may persist. To restart after a stop, the operator explicitly authorizes resumption.

For a security issue, use the repository's private vulnerability-reporting form if enabled or contact its maintainers privately before sharing details. Provide affected versions, expected behavior and a minimal reproduction on a disposable world. Remove auth caches, private server details, login codes and tokens.
