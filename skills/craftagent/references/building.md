# Building and storage

- Work only in the operator-authorized dimension and area. Get current position, inspect ground, and query specific local blocks. Confirm the intended site with the user's instructions. Starting with a foundation, plan manageable sequences of supported block placements.
- Place a block by giving the coordinates of a solid reference and an adjacent face. The target is the reference plus that face direction. Require an empty target and available inventory. Check the returned target position and inspect the site between sequences.
- For a simple cabin, place floor blocks, raise wall courses with a doorway, and place a roof from safe ground if reachable. Automatic blueprints and scaffolding are planned.
- Access only explicitly configured single chests and barrels. Use `interact_block` to inspect one, then `deposit_items` or `withdraw_items` with exact item and count. Check the transfer result and inventory after partial failures.
