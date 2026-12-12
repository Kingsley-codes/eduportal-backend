import parser from "@typescript-eslint/parser";
export default [
  { ignores: ["dist/**", "node_modules/**"] },
  {
    files: ["src/**/*.ts", "test/**/*.ts"],
    languageOptions: {
      parser,
      parserOptions: { sourceType: "module", ecmaVersion: "latest" },
    },
    rules: {
      "no-unreachable": "error",
      "no-constant-condition": "error",
      "no-dupe-else-if": "error",
      eqeqeq: ["error", "always"],
      "no-var": "error",
      "prefer-const": "error",
    },
  },
];
