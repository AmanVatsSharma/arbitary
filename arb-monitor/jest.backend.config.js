// `nx test` and the root jest.config.ts never see src/**; this config does.
// It must use tsconfig.build.json: TypeScript 6 no longer auto-loads @types/*,
// and that file lists "types": ["jest"].
// The UI's pure-logic specs (arb-monitor-ui/src/lib) run here too. They must use relative imports only
// (no "@/" alias, no React) because this config knows nothing about Next.
module.exports = {
  testEnvironment: 'node',
  testMatch: [
    '<rootDir>/src/**/*.spec.ts',
    '<rootDir>/arb-monitor-ui/src/lib/**/*.spec.ts',
  ],
  transform: {
    '^.+[.]ts$': ['ts-jest', { tsconfig: 'tsconfig.build.json' }],
  },
};
