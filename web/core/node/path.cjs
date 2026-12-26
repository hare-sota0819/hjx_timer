// node:path for extras.cjs. Its file commands all stop at a cancelled dialog here.
module.exports = {
  join: (...parts) => parts.filter(Boolean).join('/'),
  extname: (name) => /[^/.](\.[^/.]*)$/.exec(name)?.[1] || '',
};
