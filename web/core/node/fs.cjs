// node:fs for extras.cjs: there are no folders to write to.
const missing = () => {
  throw new Error('이 환경에서는 파일을 쓸 수 없어요.');
};
module.exports = {
  existsSync: () => false,
  statSync: missing,
  writeFileSync: missing,
  renameSync: missing,
  unlinkSync: missing,
};
