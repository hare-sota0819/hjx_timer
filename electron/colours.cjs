// The six colours a project is given unless another is chosen, and the six they took the place
// of in 0.21.0, in the same order: violet, blue, green, amber, rose, slate. src/utils.ts names the
// same six for the interface; a test holds the two lists together.
const PROJECT_COLOURS = ['#8a74cb', '#4f83cc', '#2d9c75', '#d79127', '#ca6983', '#718295'];
const RETIRED_COLOURS = ['#ac9ae6', '#82afd1', '#9abbab', '#d6ab79', '#cc92a6', '#a0b6cf'];

/** A colour from the palette before 0.21.0 as the one in its place; any other as it is. */
function renewed(color) {
  const at = RETIRED_COLOURS.indexOf(String(color || '').toLowerCase());
  return at < 0 ? color : PROJECT_COLOURS[at];
}

module.exports = { PROJECT_COLOURS, RETIRED_COLOURS, renewed };
