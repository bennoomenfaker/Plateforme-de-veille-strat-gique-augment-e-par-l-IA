const tsJest = require('ts-jest').default;

const delegate = tsJest.createTransformer({
  useESM: true,
  tsconfig: {
    module: 'ESNext',
    target: 'ES2021',
    experimentalDecorators: true,
    emitDecoratorMetadata: true,
  },
});

module.exports = {
  process(source, sourcePath, transformOptions) {
    const transformed = delegate.process(source, sourcePath, transformOptions);
    const result =
      typeof transformed === 'string' ? { code: transformed } : transformed;
    const compatibilityPrelude = [
      "import { jest as __jest } from '@jest/globals';",
      "import { createRequire as __createRequire } from 'node:module';",
      "import { fileURLToPath as __fileURLToPath } from 'node:url';",
      "import { dirname as __dirnameFromPath } from 'node:path';",
      'const jest = __jest;',
      'const __filename = __fileURLToPath(import.meta.url);',
      'const __dirname = __dirnameFromPath(__filename);',
      'const require = __createRequire(import.meta.url);',
    ].join('\n');

    return {
      ...result,
      code: `${compatibilityPrelude}\n${result.code}`,
    };
  },
};
