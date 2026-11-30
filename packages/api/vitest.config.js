"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const config_1 = require("vitest/config");
const unplugin_swc_1 = require("unplugin-swc");
const path_1 = require("path");
exports.default = (0, config_1.defineConfig)({
    test: {
        globals: true,
        environment: 'node',
        setupFiles: ['./src/test-setup.ts'],
    },
    resolve: {
        alias: {
            '@work-diary/shared': (0, path_1.resolve)(__dirname, '../shared/src/index.ts'),
        },
    },
    plugins: [
        unplugin_swc_1.default.vite({
            jsc: {
                parser: { syntax: 'typescript', decorators: true },
                transform: { legacyDecorator: true, decoratorMetadata: true },
            },
        }),
    ],
});
//# sourceMappingURL=vitest.config.js.map