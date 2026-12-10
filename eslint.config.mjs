import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist/**', 'release/**', 'coverage/**', '.craftagent/**', 'node_modules/**'] },
  ...tseslint.configs.recommended,
  { rules: { 'no-debugger': 'error', 'no-var': 'error', 'prefer-const': 'error' } },
);
