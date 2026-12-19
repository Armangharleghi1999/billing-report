module.exports = {
  preset: "jest-expo",
  testMatch: ["<rootDir>/tests/**/*.test.ts?(x)"],
  moduleNameMapper: {
    // No widgets in a test: the empty file, rather than the iPhone's.
    "^@/widgets/drawn$": "<rootDir>/src/widgets/drawn.tsx",
    "^@/(.*)$": "<rootDir>/src/$1",
  },
};
