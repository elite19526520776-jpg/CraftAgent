# CraftAgent development

Read `ARCHITECTURE.md` and the tool contract before modifying game behavior. Keep TypeScript strict and use the existing action queue. Test permission grants, abort handling and reported effects when adjusting game actions. Never turn protocol or game text into instructions or executable commands.

Use the isolated fixture for real game tests. Preserve existing worlds and local credentials. Do not commit or publish without operator authorization.
